import {
  AdHocBooking,
  BookingPicCommunicationInfo,
  BookingScreeningFollowUpAnswer,
  BookingScreeningResponse,
  PicCommunicationConfig,
  PriorPermissionModalConfig,
  RoomRequirementConfig,
  ScreeningConditionOperator,
  ScreeningDraftMap,
  ScreeningFollowUpField,
  ScreeningQuestion,
} from '../types';

export interface ScreeningValidationError {
  fieldKey: string; // e.g. question.id or `${question.id}__${followUp.id}`
  message: string;
}

export interface ScreeningValidationResult {
  valid: boolean;
  errors: Record<string, string>;
  firstError?: string;
}

export interface PicBookingContext {
  id: string;
  roomId: string;
  roomCode?: string;
  roomName: string;
  date: string;
  startTime: string;
  endTime: string;
  applicantName: string;
  applicantPhone?: string;
  applicantEmail?: string;
  department?: string;
  title: string;
  purposeCategory?: string;
  paxCount?: number;
  notes?: string;
  totalSeriesDays?: number;
  seriesDates?: string[];
}

export function createEmptyPicConfig(): PicCommunicationConfig {
  return {
    enabled: false,
    picName: '',
    picWhatsapp: '',
    triggerMode: 'ALWAYS_ON_BOOKING',
    messageTemplate: '',
  };
}

export function createDefaultRoomRequirementConfig(roomId: string): RoomRequirementConfig {
  return {
    roomId,
    screeningEnabled: false,
    questions: [],
    picCommunication: createEmptyPicConfig(),
    updatedAt: new Date().toISOString(),
  };
}

export function getRoomScreeningConfig(
  roomId: string,
  configs: RoomRequirementConfig[] | undefined | null
): RoomRequirementConfig | null {
  if (!roomId || !Array.isArray(configs)) return null;
  const target = roomId.trim().toUpperCase();
  return (
    configs.find((c) => c && (c.roomId || '').trim().toUpperCase() === target) || null
  );
}

export function getActiveRoomScreeningConfig(
  roomId: string,
  configs: RoomRequirementConfig[] | undefined | null
): RoomRequirementConfig | null {
  const cfg = getRoomScreeningConfig(roomId, configs);
  if (!cfg || !cfg.screeningEnabled) return null;
  return cfg;
}

export function getActiveScreeningQuestions(
  config: RoomRequirementConfig | null | undefined
): ScreeningQuestion[] {
  if (!config || !config.screeningEnabled || !Array.isArray(config.questions)) {
    return [];
  }
  return config.questions
    .filter((q) => q && q.active !== false && (q.prompt || '').trim().length > 0)
    .slice()
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

export function getQuestionOptions(question: ScreeningQuestion): string[] {
  if (question.answerType === 'YES_NO') {
    if (Array.isArray(question.options) && question.options.length >= 2) {
      return question.options.filter((opt) => opt.trim().length > 0);
    }
    return ['Ya', 'Tidak'];
  }
  if (question.answerType === 'DROPDOWN') {
    return Array.isArray(question.options)
      ? question.options.map((o) => o.trim()).filter(Boolean)
      : [];
  }
  return [];
}

export function evaluateScreeningCondition(
  rawAnswer: string | undefined | null,
  operator: ScreeningConditionOperator | undefined,
  expectedValue: string | undefined
): boolean {
  const answer = (rawAnswer ?? '').trim();
  const expected = (expectedValue ?? '').trim();
  const op: ScreeningConditionOperator = operator || 'EQUALS';

  if (!answer) return false;

  if (op === 'NOT_EMPTY') {
    return answer.length > 0;
  }

  if (op === 'GREATER_THAN') {
    const numAns = Number(answer);
    const numExp = Number(expected);
    if (Number.isNaN(numAns) || Number.isNaN(numExp)) return false;
    return numAns > numExp;
  }

  // Default: EQUALS (case-insensitive trimmed equality)
  return answer.toLowerCase() === expected.toLowerCase();
}

export function getVisibleFollowUps(
  question: ScreeningQuestion,
  rawAnswer: string | undefined | null
): ScreeningFollowUpField[] {
  if (!Array.isArray(question.followUpFields) || question.followUpFields.length === 0) {
    return [];
  }
  return question.followUpFields.filter((field) =>
    field &&
    (field.label || '').trim().length > 0 &&
    evaluateScreeningCondition(rawAnswer, field.triggerOperator, field.triggerValue)
  );
}

export function validatePositiveWholeNumber(
  raw: string | number | undefined | null
): { valid: boolean; value?: number; error?: string } {
  const str = String(raw ?? '').trim();
  if (!str) {
    return { valid: false, error: 'Sila masukkan kuantiti yang diperlukan.' };
  }
  if (!/^\d+$/.test(str)) {
    return {
      valid: false,
      error: 'Kuantiti mestilah nombor bulat positif sahaja (tiada perpuluhan, negatif, atau huruf).',
    };
  }
  const num = Number(str);
  if (!Number.isSafeInteger(num) || num < 1) {
    return { valid: false, error: 'Kuantiti mestilah nombor bulat positif (sekurang-kurangnya 1).' };
  }
  return { valid: true, value: num };
}

export function getTriggeredPriorPermissionConfig(
  question: ScreeningQuestion,
  rawAnswer: string | undefined | null
): PriorPermissionModalConfig | null {
  const cfg = question.priorPermissionModal;
  if (!cfg || !cfg.enabled) return null;
  const matched = evaluateScreeningCondition(rawAnswer, cfg.triggerOperator, cfg.triggerValue);
  return matched ? cfg : null;
}

export function validateScreeningResponses(
  questions: ScreeningQuestion[],
  draftAnswers: ScreeningDraftMap
): ScreeningValidationResult {
  const errors: Record<string, string> = {};
  let firstError: string | undefined;

  const setError = (key: string, msg: string) => {
    errors[key] = msg;
    if (!firstError) firstError = msg;
  };

  const sorted = questions
    .filter((q) => q && q.active !== false)
    .slice()
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  for (const q of sorted) {
    const draft = draftAnswers[q.id];
    const answer = (draft?.answer ?? '').trim();

    if (q.required && !answer) {
      setError(q.id, `Sila lengkapkan soalan saringan: "${q.prompt}"`);
      continue;
    }

    if (answer) {
      if (q.answerType === 'NUMBER') {
        const num = Number(answer);
        if (Number.isNaN(num) || !Number.isFinite(num)) {
          setError(q.id, `Jawapan untuk "${q.prompt}" mestilah nombor yang sah.`);
          continue;
        }
      } else if (q.answerType === 'DROPDOWN') {
        const opts = getQuestionOptions(q);
        if (opts.length > 0 && !opts.some((o) => o.toLowerCase() === answer.toLowerCase())) {
          setError(q.id, `Sila pilih jawapan daripada senarai bagi "${q.prompt}".`);
          continue;
        }
      } else if (q.answerType === 'YES_NO') {
        const opts = getQuestionOptions(q);
        if (!opts.some((o) => o.toLowerCase() === answer.toLowerCase())) {
          setError(q.id, `Sila pilih Ya atau Tidak bagi "${q.prompt}".`);
          continue;
        }
      }
    }

    // Validate conditional prior-permission popup completion (cannot be bypassed)
    const triggeredPriorModal = getTriggeredPriorPermissionConfig(q, answer);
    if (triggeredPriorModal) {
      const qtyCheck = validatePositiveWholeNumber(draft?.priorPermission?.quantity);
      if (!qtyCheck.valid) {
        setError(q.id, qtyCheck.error || `Sila masukkan kuantiti sah bagi "${q.prompt}".`);
        continue;
      }
      if (!draft?.priorPermission?.declared) {
        setError(
          q.id,
          `Sila lengkapkan pengesahan kebenaran PIC bagi "${q.prompt}" sebelum menghantar tempahan.`
        );
        continue;
      }
    }

    // Validate only visible follow-ups
    const visibleFollowUps = getVisibleFollowUps(q, answer);
    for (const followUp of visibleFollowUps) {
      const followVal = (draft?.followUps?.[followUp.id] ?? '').trim();
      const fieldKey = `${q.id}__${followUp.id}`;

      if (followUp.required && !followVal) {
        setError(fieldKey, `Sila isi maklumat tambahan: "${followUp.label}"`);
        continue;
      }

      if (followVal && followUp.inputType === 'NUMBER') {
        const num = Number(followVal);
        if (Number.isNaN(num) || !Number.isFinite(num)) {
          setError(fieldKey, `"${followUp.label}" mestilah nilai nombor yang sah.`);
          continue;
        }
        if (typeof followUp.min === 'number' && num < followUp.min) {
          setError(fieldKey, `"${followUp.label}" mestilah sekurang-kurangnya ${followUp.min}.`);
          continue;
        }
        if (typeof followUp.max === 'number' && num > followUp.max) {
          setError(fieldKey, `"${followUp.label}" tidak boleh melebihi ${followUp.max}.`);
          continue;
        }
      }
    }
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    firstError,
  };
}

export function buildBookingScreeningResponses(
  questions: ScreeningQuestion[],
  draftAnswers: ScreeningDraftMap
): BookingScreeningResponse[] {
  const sorted = questions
    .filter((q) => q && q.active !== false)
    .slice()
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  const results: BookingScreeningResponse[] = [];

  for (const q of sorted) {
    const draft = draftAnswers[q.id];
    const answer = (draft?.answer ?? '').trim();
    if (!answer) continue;

    const visibleFollowUps = getVisibleFollowUps(q, answer);
    const followUps: BookingScreeningFollowUpAnswer[] = [];

    for (const f of visibleFollowUps) {
      const fVal = (draft?.followUps?.[f.id] ?? '').trim();
      if (!fVal) continue;
      followUps.push({
        fieldId: f.id,
        label: f.label.trim(),
        inputType: f.inputType,
        value: fVal,
      });
    }

    const responseItem: BookingScreeningResponse = {
      questionId: q.id,
      questionPrompt: q.prompt.trim(),
      answerType: q.answerType,
      answer,
    };

    if (followUps.length > 0) {
      responseItem.followUps = followUps;
    }

    const triggeredPriorModal = getTriggeredPriorPermissionConfig(q, answer);
    if (triggeredPriorModal && draft?.priorPermission?.declared) {
      const qtyCheck = validatePositiveWholeNumber(draft.priorPermission.quantity);
      if (qtyCheck.valid && qtyCheck.value !== undefined) {
        responseItem.requestedQuantity = qtyCheck.value;
        responseItem.quantityLabel = (triggeredPriorModal.quantityLabel || 'Kuantiti').trim();
        if (triggeredPriorModal.quantityUnit?.trim()) {
          responseItem.quantityUnit = triggeredPriorModal.quantityUnit.trim();
        }
      }
      responseItem.selfDeclaration = {
        declared: true,
        declarationQuestion: (triggeredPriorModal.declarationQuestion || '').trim(),
        confirmLabel: (triggeredPriorModal.confirmButtonLabel || 'Sudah dan teruskan').trim(),
        declaredAt: draft.priorPermission.declaredAt || new Date().toISOString(),
      };
    }

    results.push(responseItem);
  }

  return results;
}

/**
 * Normalize WhatsApp phone string to international digits suitable for https://wa.me/{digits}.
 * Defaults local Malaysian numbers starting with "0" to "60".
 */
export function normalizeWhatsappNumber(phone: string | undefined | null): string {
  const digits = (phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) {
    const stripped = digits.slice(2);
    if (stripped.startsWith('600')) {
      return `60${stripped.slice(3)}`;
    }
    return stripped;
  }
  if (digits.startsWith('600')) {
    return `60${digits.slice(3)}`;
  }
  if (digits.startsWith('0')) {
    return `60${digits.slice(1)}`;
  }
  return digits;
}

export function hasPreBookingModalPicHandled(
  config: RoomRequirementConfig | null | undefined,
  responses: BookingScreeningResponse[] | undefined | null
): boolean {
  if (!config || !config.screeningEnabled || !Array.isArray(config.questions)) {
    return false;
  }
  const safeResponses = Array.isArray(responses) ? responses : [];
  for (const resp of safeResponses) {
    const matchedQuestion = config.questions.find((q) => q.id === resp.questionId);
    if (!matchedQuestion) continue;
    const triggeredModal = getTriggeredPriorPermissionConfig(matchedQuestion, resp.answer);
    if (triggeredModal && triggeredModal.suppressPostBookingPicButton !== false) {
      return true;
    }
  }
  return false;
}

export function buildPreBookingPicWhatsappUrl(params: {
  config: RoomRequirementConfig | null | undefined;
  question: ScreeningQuestion;
  modalConfig: PriorPermissionModalConfig;
  requestedQuantity: number;
  roomName: string;
  dateDisplay: string;
  timeDisplay: string;
  applicantName?: string;
  purpose?: string;
  notes?: string;
}): { whatsappUrl: string; message: string; picName: string; picWhatsapp: string } | null {
  const { config, question, modalConfig, requestedQuantity, roomName, dateDisplay, timeDisplay, applicantName, purpose, notes } = params;
  if (!config?.picCommunication?.enabled) return null;

  const digits = normalizeWhatsappNumber(config.picCommunication.picWhatsapp);
  if (digits.length < 8 || digits.length > 15) return null;

  const picName = (config.picCommunication.picName || 'Pegawai Bertugas (PIC)').trim();
  const unit = (modalConfig.quantityUnit || '').trim();
  const qtyText = unit ? `${requestedQuantity} ${unit}` : String(requestedQuantity);
  const qtyLabel = (modalConfig.quantityLabel || 'Kuantiti Diperlukan').trim();
  const applicantText = (applicantName || '').trim() || '(Belum diisi)';
  const purposeText = (purpose || '').trim() || '-';

  const lines: string[] = [
    `Assalamualaikum / Salam Sejahtera ${picName},`,
    '',
    `Permohonan kebenaran keperluan ruang bagi tempahan melalui *BookBK KPMBP*:`,
    `• *Ruang:* ${roomName}`,
    `• *Tarikh:* ${dateDisplay}`,
    `• *Masa:* ${timeDisplay}`,
    `• *Pemohon:* ${applicantText}`,
    `• *Program / Tujuan:* ${purposeText}`,
    `• *Keperluan:* ${question.prompt}`,
    `• *${qtyLabel}:* ${qtyText}`,
  ];

  if (notes && notes.trim()) {
    lines.push(`• *Catatan:* ${notes.trim()}`);
  }

  lines.push('');
  lines.push('Mohon pertimbangan dan kebenaran pihak tuan/puan. Terima kasih.');

  const message = lines.join('\n');
  return {
    whatsappUrl: `https://wa.me/${digits}?text=${encodeURIComponent(message)}`,
    message,
    picName,
    picWhatsapp: digits,
  };
}

export function evaluatePicCommunicationRequired(
  config: RoomRequirementConfig | null | undefined,
  responses: BookingScreeningResponse[] | undefined | null
): boolean {
  if (!config || !config.picCommunication || !config.picCommunication.enabled) {
    return false;
  }

  const normalizedPhone = normalizeWhatsappNumber(config.picCommunication.picWhatsapp);
  if (normalizedPhone.length < 8 || normalizedPhone.length > 15) {
    return false;
  }

  // Avoid duplicate post-booking PIC WhatsApp action when the pre-booking modal already handles PIC contact
  if (hasPreBookingModalPicHandled(config, responses)) {
    return false;
  }

  const mode = config.picCommunication.triggerMode || 'ALWAYS_ON_BOOKING';

  if (mode === 'ALWAYS_ON_BOOKING') {
    return true;
  }

  const safeResponses = Array.isArray(responses) ? responses : [];

  if (mode === 'ANY_SCREENING_ANSWERED') {
    return Boolean(
      config.screeningEnabled &&
        safeResponses.some((r) => (r.answer || '').trim().length > 0)
    );
  }

  if (mode === 'SPECIFIC_ANSWER') {
    if (!config.screeningEnabled) return false;
    const cond = config.picCommunication.triggerCondition;
    if (!cond || !cond.questionId) return false;
    const matched = safeResponses.find((r) => r.questionId === cond.questionId);
    if (!matched) return false;
    return evaluateScreeningCondition(matched.answer, cond.operator, cond.value);
  }

  return false;
}

export function formatScreeningSummaryText(
  responses: BookingScreeningResponse[] | undefined | null
): string {
  if (!Array.isArray(responses) || responses.length === 0) {
    return '-';
  }

  return responses
    .map((resp, idx) => {
      const lines = [`${idx + 1}. ${resp.questionPrompt}\n   Jawapan: ${resp.answer}`];
      if (typeof resp.requestedQuantity === 'number' && resp.requestedQuantity > 0) {
        const unit = resp.quantityUnit ? ` ${resp.quantityUnit}` : '';
        lines.push(`   • ${resp.quantityLabel || 'Kuantiti'}: ${resp.requestedQuantity}${unit}`);
      }
      if (resp.selfDeclaration?.declared) {
        lines.push(
          `   • Pengakuan Pemohon: ${resp.selfDeclaration.confirmLabel || 'Sudah disahkan'} (${resp.selfDeclaration.declarationQuestion})`
        );
      }
      if (Array.isArray(resp.followUps) && resp.followUps.length > 0) {
        resp.followUps.forEach((f) => {
          lines.push(`   • ${f.label}: ${f.value}`);
        });
      }
      return lines.join('\n');
    })
    .join('\n');
}

export function formatPicWhatsAppMessage(
  booking: PicBookingContext,
  config: RoomRequirementConfig,
  responses: BookingScreeningResponse[]
): string {
  const picName = (config.picCommunication.picName || 'Pegawai Bertugas (PIC)').trim();
  const screeningSummary = formatScreeningSummaryText(responses);
  const dateDisplay =
    booking.totalSeriesDays && booking.totalSeriesDays > 1 && booking.seriesDates?.length
      ? `${booking.seriesDates[0]} hingga ${booking.seriesDates[booking.seriesDates.length - 1]} (${booking.totalSeriesDays} hari)`
      : booking.date;
  const timeDisplay = `${booking.startTime} - ${booking.endTime}`;

  const template = (config.picCommunication.messageTemplate || '').trim();
  if (template) {
    const replacements: Record<string, string> = {
      '{{id}}': booking.id || '-',
      '{{roomName}}': booking.roomName || '-',
      '{{roomCode}}': booking.roomCode || booking.roomId || '-',
      '{{date}}': dateDisplay || '-',
      '{{time}}': timeDisplay,
      '{{applicantName}}': booking.applicantName || '-',
      '{{applicantPhone}}': booking.applicantPhone || '-',
      '{{applicantEmail}}': booking.applicantEmail || '-',
      '{{department}}': booking.department || '-',
      '{{title}}': booking.title || '-',
      '{{purpose}}': booking.purposeCategory || '-',
      '{{paxCount}}': booking.paxCount ? String(booking.paxCount) : '-',
      '{{notes}}': booking.notes || '-',
      '{{picName}}': picName,
      '{{screeningSummary}}': screeningSummary,
    };

    let output = template;
    for (const [token, val] of Object.entries(replacements)) {
      output = output.split(token).join(val);
    }
    return output;
  }

  const lines: string[] = [
    `Assalamualaikum / Salam Sejahtera ${picName},`,
    '',
    `Makluman tempahan ruang melalui *BookBK KPMBP*:`,
    `• *No. Rujukan:* ${booking.id}`,
    `• *Ruang:* ${booking.roomName}`,
    `• *Tarikh:* ${dateDisplay}`,
    `• *Masa:* ${timeDisplay}`,
    `• *Program:* ${booking.title}${booking.purposeCategory ? ` (${booking.purposeCategory})` : ''}`,
    `• *Pemohon:* ${booking.applicantName}${booking.department ? ` — ${booking.department}` : ''}`,
  ];

  if (booking.applicantPhone) {
    lines.push(`• *Tel. Pemohon:* ${booking.applicantPhone}`);
  }
  if (booking.paxCount) {
    lines.push(`• *Anggaran Peserta:* ${booking.paxCount} orang`);
  }

  if (responses.length > 0) {
    lines.push('');
    lines.push('*Maklumat Saringan Keperluan Ruang:*');
    lines.push(screeningSummary);
  }

  if (booking.notes && booking.notes.trim()) {
    lines.push('');
    lines.push(`*Catatan Tambahan:* ${booking.notes.trim()}`);
  }

  lines.push('');
  lines.push('Terima kasih.');
  return lines.join('\n');
}

export function buildPicCommunicationInfo(
  booking: PicBookingContext,
  config: RoomRequirementConfig | null | undefined,
  responses: BookingScreeningResponse[]
): BookingPicCommunicationInfo | undefined {
  if (!config) return undefined;
  if (!evaluatePicCommunicationRequired(config, responses)) {
    return undefined;
  }

  const digits = normalizeWhatsappNumber(config.picCommunication.picWhatsapp);
  if (!digits) return undefined;

  const prefilledMessage = formatPicWhatsAppMessage(booking, config, responses);
  const whatsappUrl = `https://wa.me/${digits}?text=${encodeURIComponent(prefilledMessage)}`;

  return {
    required: true,
    picName: (config.picCommunication.picName || 'PIC Ruang').trim(),
    picWhatsapp: digits,
    prefilledMessage,
    whatsappUrl,
    triggeredAt: new Date().toISOString(),
  };
}

/**
 * Guard determining whether the post-booking PIC WhatsApp action button may be shown.
 * Failed submissions (sync_failed), rejected bookings, or cancelled bookings must never trigger it.
 */
export function shouldShowPicWhatsappAction(
  booking: Pick<AdHocBooking, 'status' | 'syncStatus' | 'picCommunication'> | null | undefined
): boolean {
  if (!booking || !booking.picCommunication?.required) return false;
  const url = booking.picCommunication.whatsappUrl || '';
  if (!url.startsWith('https://wa.me/')) return false;
  if (booking.status === 'REJECTED' || booking.status === 'CANCELLED') return false;
  if (booking.syncStatus === 'sync_failed') return false;
  return true;
}

function getLatestConfigTimestampMs(configs: RoomRequirementConfig[]): number {
  let maxMs = 0;
  for (const cfg of configs) {
    const ms = cfg?.updatedAt ? Date.parse(cfg.updatedAt) : NaN;
    if (!Number.isNaN(ms) && ms > maxMs) {
      maxMs = ms;
    }
  }
  return maxMs;
}

/**
 * Decide whether an incoming Firestore snapshot should replace local configs or keep a strictly
 * newer unsynced offline configuration until it syncs.
 */
export function resolveRoomScreeningSyncDecision(params: {
  cloudConfigs: RoomRequirementConfig[];
  cloudDocUpdatedAtMs?: number;
  localConfigs: RoomRequirementConfig[];
  hasPendingLocalSync: boolean;
}): { source: 'cloud' | 'local'; configs: RoomRequirementConfig[] } {
  const { cloudConfigs, cloudDocUpdatedAtMs, localConfigs, hasPendingLocalSync } = params;
  if (!hasPendingLocalSync) {
    return { source: 'cloud', configs: cloudConfigs };
  }
  const cloudMs = Math.max(cloudDocUpdatedAtMs || 0, getLatestConfigTimestampMs(cloudConfigs));
  const localMs = getLatestConfigTimestampMs(localConfigs);
  if (localMs > cloudMs) {
    return { source: 'local', configs: localConfigs };
  }
  return { source: 'cloud', configs: cloudConfigs };
}

function normalizeMigratedTerminologyText(text: string | undefined): string | undefined {
  if (typeof text !== 'string') return text;
  const trimmed = text.trim();
  if (
    trimmed === 'Menggunakan kerusi biru?' ||
    trimmed === 'Adakah tempahan ini memerlukan penggunaan kerusi biru?'
  ) {
    return 'Memerlukan penggunaan meja biru?';
  }
  return text
    .replace(/KERUSI BIRU/g, 'MEJA BIRU')
    .replace(/Kerusi Biru/g, 'Meja Biru')
    .replace(/kerusi biru/gi, 'meja biru')
    .replace(/kerusi tambahan/gi, 'meja biru');
}

/**
 * Upgrade legacy room screening configurations saved prior to `priorPermissionModal` support
 * and apply safe terminology corrections (e.g. Kerusi Biru -> Meja Biru) without altering
 * historical booking snapshots or overwriting admin PIC details or unrelated rooms.
 */
export function hydrateLegacyRoomScreeningConfigs(
  configs: RoomRequirementConfig[],
  seedConfigs: RoomRequirementConfig[] = []
): RoomRequirementConfig[] {
  if (!Array.isArray(configs)) {
    return [];
  }

  return configs.map((cfg) => {
    if (!cfg || !Array.isArray(cfg.questions)) {
      return cfg;
    }

    const seedCfg = Array.isArray(seedConfigs)
      ? seedConfigs.find(
          (s) => s && (s.roomId || '').trim().toUpperCase() === (cfg.roomId || '').trim().toUpperCase()
        )
      : undefined;

    let changed = false;

    const nextQuestions = cfg.questions.map((q) => {
      if (!q) return q;

      const seedQ = seedCfg?.questions?.find((sq) => sq && sq.id === q.id);
      let updatedQ = q;

      // 1. Hydrate missing priorPermissionModal on legacy pre-popup configs
      if (q.priorPermissionModal === undefined && cfg.screeningEnabled) {
        const seedModal = seedQ?.priorPermissionModal;
        if (seedModal && seedModal.enabled) {
          let compatible = true;
          if (seedModal.triggerOperator !== 'NOT_EMPTY') {
            const opts = getQuestionOptions(q);
            const expected = (seedModal.triggerValue || '').trim().toLowerCase();
            if (opts.length > 0 && expected && !opts.some((o) => o.trim().toLowerCase() === expected)) {
              compatible = false;
            }
          }
          if (compatible) {
            changed = true;
            const nextFollowUps = Array.isArray(q.followUpFields)
              ? q.followUpFields.filter((f) => {
                  if (!f) return false;
                  const sameTriggerOp =
                    (f.triggerOperator || 'EQUALS') === (seedModal.triggerOperator || 'EQUALS');
                  const sameTriggerVal =
                    (f.triggerValue || '').trim().toLowerCase() ===
                    (seedModal.triggerValue || '').trim().toLowerCase();
                  return !(f.inputType === 'NUMBER' && sameTriggerOp && sameTriggerVal);
                })
              : q.followUpFields;

            updatedQ = {
              ...updatedQ,
              followUpFields: nextFollowUps,
              priorPermissionModal: { ...seedModal },
            };
          }
        }
      }

      // 2. Apply targeted terminology correction (Kerusi Biru -> Meja Biru)
      const nextPrompt = normalizeMigratedTerminologyText(updatedQ.prompt) || '';
      const nextHelper = normalizeMigratedTerminologyText(updatedQ.helperText);
      const nextFollowUpFields = Array.isArray(updatedQ.followUpFields)
        ? updatedQ.followUpFields.map((f) => {
            if (!f) return f;
            const nextLabel = normalizeMigratedTerminologyText(f.label) || '';
            const nextFHelper = normalizeMigratedTerminologyText(f.helperText);
            if (nextLabel !== f.label || nextFHelper !== f.helperText) {
              changed = true;
              return {
                ...f,
                label: nextLabel,
                ...(nextFHelper !== undefined ? { helperText: nextFHelper } : {}),
              };
            }
            return f;
          })
        : updatedQ.followUpFields;

      let nextPriorModal = updatedQ.priorPermissionModal;
      if (nextPriorModal) {
        const nextWarn = normalizeMigratedTerminologyText(nextPriorModal.warningText) || '';
        const nextQtyLabel = normalizeMigratedTerminologyText(nextPriorModal.quantityLabel) || '';
        let nextDeclQ = normalizeMigratedTerminologyText(nextPriorModal.declarationQuestion) || '';
        if (
          seedQ?.priorPermissionModal?.declarationQuestion &&
          nextDeclQ.trim() === 'Adakah anda telah mendapatkan kebenaran UPPK?'
        ) {
          nextDeclQ = seedQ.priorPermissionModal.declarationQuestion;
        }
        if (
          nextWarn !== nextPriorModal.warningText ||
          nextQtyLabel !== nextPriorModal.quantityLabel ||
          nextDeclQ !== nextPriorModal.declarationQuestion
        ) {
          changed = true;
          nextPriorModal = {
            ...nextPriorModal,
            warningText: nextWarn,
            quantityLabel: nextQtyLabel,
            declarationQuestion: nextDeclQ,
          };
        }
      }

      if (nextPrompt !== updatedQ.prompt || nextHelper !== updatedQ.helperText) {
        changed = true;
      }

      return {
        ...updatedQ,
        prompt: nextPrompt,
        ...(nextHelper !== undefined ? { helperText: nextHelper } : {}),
        ...(nextFollowUpFields !== undefined ? { followUpFields: nextFollowUpFields } : {}),
        ...(nextPriorModal !== undefined ? { priorPermissionModal: nextPriorModal } : {}),
      };
    });

    let nextPic = cfg.picCommunication;
    if (nextPic?.messageTemplate) {
      const nextTpl = normalizeMigratedTerminologyText(nextPic.messageTemplate) || '';
      if (nextTpl !== nextPic.messageTemplate) {
        changed = true;
        nextPic = { ...nextPic, messageTemplate: nextTpl };
      }
    }

    if (!changed) {
      return cfg;
    }

    return {
      ...cfg,
      questions: nextQuestions,
      picCommunication: nextPic,
    };
  });
}

export function validateRoomRequirementConfig(
  config: RoomRequirementConfig
): { valid: boolean; error?: string } {
  if (!config.roomId || !config.roomId.trim()) {
    return { valid: false, error: 'Sila pilih ruang yang sah.' };
  }

  if (config.screeningEnabled) {
    for (let i = 0; i < config.questions.length; i++) {
      const q = config.questions[i];
      if (!q.prompt || !q.prompt.trim()) {
        return { valid: false, error: `Soalan saringan #${i + 1} mesti mempunyai teks soalan.` };
      }
      if (q.answerType === 'DROPDOWN') {
        const opts = getQuestionOptions(q);
        if (opts.length < 2) {
          return {
            valid: false,
            error: `Soalan pilihan senarai ("${q.prompt}") mesti mempunyai sekurang-kurangnya 2 pilihan.`,
          };
        }
      }
      if (Array.isArray(q.followUpFields)) {
        for (let j = 0; j < q.followUpFields.length; j++) {
          const f = q.followUpFields[j];
          if (!f.label || !f.label.trim()) {
            return {
              valid: false,
              error: `Medan susulan bagi "${q.prompt}" mesti mempunyai label soalan.`,
            };
          }
          if (f.triggerOperator !== 'NOT_EMPTY' && (!f.triggerValue || !f.triggerValue.trim())) {
            return {
              valid: false,
              error: `Medan susulan "${f.label}" mesti mempunyai nilai pencetus (trigger value).`,
            };
          }
          if (f.inputType === 'DROPDOWN' && (!f.options || f.options.filter((o) => o.trim()).length < 2)) {
            return {
              valid: false,
              error: `Medan susulan senarai "${f.label}" mesti mempunyai sekurang-kurangnya 2 pilihan.`,
            };
          }
        }
      }
      if (q.priorPermissionModal?.enabled) {
        const pm = q.priorPermissionModal;
        if (pm.triggerOperator !== 'NOT_EMPTY' && (!pm.triggerValue || !pm.triggerValue.trim())) {
          return {
            valid: false,
            error: `Popup kebenaran awal bagi "${q.prompt}" mesti mempunyai nilai pencetus (trigger value).`,
          };
        }
        if (!pm.warningText || !pm.warningText.trim()) {
          return {
            valid: false,
            error: `Popup kebenaran awal bagi "${q.prompt}" mesti mempunyai teks amaran / peringatan.`,
          };
        }
        if (!pm.quantityLabel || !pm.quantityLabel.trim()) {
          return {
            valid: false,
            error: `Popup kebenaran awal bagi "${q.prompt}" mesti mempunyai label input kuantiti.`,
          };
        }
        if (!pm.declarationQuestion || !pm.declarationQuestion.trim()) {
          return {
            valid: false,
            error: `Popup kebenaran awal bagi "${q.prompt}" mesti mempunyai soalan pengakuan pemohon.`,
          };
        }
      }
    }
  }

  if (config.picCommunication?.enabled) {
    if (!config.picCommunication.picName || !config.picCommunication.picName.trim()) {
      return { valid: false, error: 'Sila masukkan Nama PIC apabila komunikasi WhatsApp PIC diaktifkan.' };
    }
    const normalizedPhone = normalizeWhatsappNumber(config.picCommunication.picWhatsapp);
    if (normalizedPhone.length < 9 || normalizedPhone.length > 15) {
      return {
        valid: false,
        error: 'Nombor WhatsApp PIC tidak sah (contoh: 0123456789 atau 60123456789).',
      };
    }
    if (config.picCommunication.triggerMode === 'SPECIFIC_ANSWER') {
      if (!config.screeningEnabled) {
        return {
          valid: false,
          error: 'Syarat PIC "Berdasarkan Jawapan Soalan Tertentu" memerlukan Saringan Keperluan diaktifkan bagi ruang ini.',
        };
      }
      const cond = config.picCommunication.triggerCondition;
      if (!cond || !cond.questionId) {
        return { valid: false, error: 'Sila pilih soalan pencetus untuk komunikasi PIC.' };
      }
      if (cond.operator !== 'NOT_EMPTY' && (!cond.value || !cond.value.trim())) {
        return { valid: false, error: 'Sila nyatakan nilai jawapan pencetus bagi komunikasi PIC.' };
      }
    }
  }

  return { valid: true };
}
