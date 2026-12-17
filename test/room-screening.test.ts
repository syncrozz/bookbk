import assert from 'node:assert/strict';
import {
  AdHocBooking,
  RoomRequirementConfig,
  ScreeningDraftMap,
} from '../src/types';
import { INITIAL_ROOMS, INITIAL_ROOM_SCREENING_CONFIGS } from '../src/data/initialData';
import { checkRoomAvailability, formatWhatsAppMessage } from '../src/utils/availabilityEngine';
import {
  buildBookingScreeningResponses,
  buildPicCommunicationInfo,
  buildPreBookingPicWhatsappUrl,
  evaluatePicCommunicationRequired,
  formatScreeningSummaryText,
  getActiveRoomScreeningConfig,
  getActiveScreeningQuestions,
  getRoomScreeningConfig,
  getTriggeredPriorPermissionConfig,
  getVisibleFollowUps,
  hasPreBookingModalPicHandled,
  hydrateLegacyRoomScreeningConfigs,
  normalizeWhatsappNumber,
  resolveRoomScreeningSyncDecision,
  shouldShowPicWhatsappAction,
  validatePositiveWholeNumber,
  validateRoomRequirementConfig,
  validateScreeningResponses,
} from '../src/utils/screeningEngine';
import { sanitizeForFirestore, sanitizeRoomRequirementConfig } from '../src/lib/firebase';

function runRoomScreeningTests() {
  console.log('========================================================================');
  console.log('TEST SUITE: Generic Room Requirement Screening & PIC Communication');
  console.log('========================================================================\n');

  const configs: RoomRequirementConfig[] = [
    ...INITIAL_ROOM_SCREENING_CONFIGS.map((cfg) => ({
      ...cfg,
      questions: cfg.questions.map((q) => ({
        ...q,
        priorPermissionModal: q.priorPermissionModal ? { ...q.priorPermissionModal } : undefined,
      })),
      picCommunication: { ...cfg.picCommunication },
    })),
    {
      roomId: 'MAKMAL_ALFA',
      screeningEnabled: true,
      questions: [
        {
          id: 'Q_SOFTWARE',
          prompt: 'Apakah perisian khusus yang diperlukan?',
          answerType: 'DROPDOWN',
          options: ['VS Code & Node.js', 'SQL Server / Oracle', 'Lain-lain'],
          required: true,
          order: 1,
          active: true,
          followUpFields: [
            {
              id: 'F_SOFTWARE_OTHER',
              label: 'Nyatakan nama perisian dan versi',
              inputType: 'SHORT_TEXT',
              required: true,
              triggerOperator: 'EQUALS',
              triggerValue: 'Lain-lain',
            },
          ],
        },
        {
          id: 'Q_PC_COUNT',
          prompt: 'Bilangan stesen PC diperlukan',
          answerType: 'NUMBER',
          required: true,
          order: 2,
          active: true,
        },
        {
          id: 'Q_TECH_NOTE',
          prompt: 'Catatan teknikal tambahan',
          answerType: 'SHORT_TEXT',
          required: false,
          order: 3,
          active: true,
        },
      ],
      picCommunication: {
        enabled: false,
        picName: '',
        picWhatsapp: '',
        triggerMode: 'ALWAYS_ON_BOOKING',
      },
      updatedAt: '2026-06-01T00:00:00.000Z',
    },
    {
      roomId: 'BK05',
      screeningEnabled: false,
      questions: [],
      picCommunication: {
        enabled: true,
        picName: 'Penjaga Blok A',
        picWhatsapp: '012-3456789',
        triggerMode: 'ALWAYS_ON_BOOKING',
        messageTemplate: 'Makluman {{id}} untuk {{roomName}} pada {{date}} ({{time}}) oleh {{applicantName}}.',
      },
      updatedAt: '2026-06-01T00:00:00.000Z',
    },
    {
      roomId: 'AUDITORIUM',
      screeningEnabled: true,
      questions: [
        {
          id: 'Q_AV_TECH',
          prompt: 'Adakah memerlukan sokongan teknikal AV khas?',
          answerType: 'YES_NO',
          options: ['Ya', 'Tidak'],
          required: true,
          order: 1,
          active: true,
        },
      ],
      picCommunication: {
        enabled: true,
        picName: 'Unit AV',
        picWhatsapp: '013-7778899',
        triggerMode: 'SPECIFIC_ANSWER',
        triggerCondition: {
          questionId: 'Q_AV_TECH',
          operator: 'EQUALS',
          value: 'Ya',
        },
      },
      updatedAt: '2026-06-01T00:00:00.000Z',
    },
  ];

  // -------------------------------------------------------------------------
  // Scenario A: Room without screening configuration
  // -------------------------------------------------------------------------
  const unconfiguredActive = getActiveRoomScreeningConfig('BK01', configs);
  assert.equal(unconfiguredActive, null, 'Room without screening config returns null');
  assert.deepEqual(getActiveScreeningQuestions(unconfiguredActive), [], 'No screening questions for unconfigured room');
  const unconfiguredPic = buildPicCommunicationInfo(
    {
      id: 'BK-2026-001',
      roomId: 'BK01',
      roomName: 'BK01',
      date: '2026-08-10',
      startTime: '09:30',
      endTime: '10:30',
      applicantName: 'En. Ali',
      title: 'Kelas (BK01)',
    },
    getRoomScreeningConfig('BK01', configs),
    []
  );
  assert.equal(unconfiguredPic, undefined, 'No PIC info for unconfigured room');
  console.log('✔ Scenario A PASSED: Room without screening retains normal booking & zero PIC prompt.');

  // -------------------------------------------------------------------------
  // Scenario B: Screening YES -> Prior Permission Popup, Pre-Booking WA URL & Self-Declaration
  // -------------------------------------------------------------------------
  const dewanCfg = getActiveRoomScreeningConfig('DEWAN_BESAR', configs);
  assert.ok(dewanCfg, 'DEWAN_BESAR initial config exists');
  const dewanQuestions = getActiveScreeningQuestions(dewanCfg);
  assert.equal(dewanQuestions.length, 1);

  const triggeredModal = getTriggeredPriorPermissionConfig(dewanQuestions[0], 'Ya');
  assert.ok(triggeredModal, 'YES triggers prior-permission popup config');
  assert.equal(
    triggeredModal.warningText,
    'Sila dapatkan kebenaran pihak UPPK terlebih dahulu untuk tempahan Meja Biru.'
  );
  assert.equal(triggeredModal.quantityLabel, 'Bilangan meja biru diperlukan');
  assert.equal(triggeredModal.picButtonLabel, 'Hubungi PIC UPPK');
  assert.equal(
    triggeredModal.declarationQuestion,
    'Adakah anda telah mendapatkan kebenaran UPPK untuk tempahan Meja Biru?'
  );
  assert.equal(triggeredModal.confirmButtonLabel, 'Sudah dan teruskan');

  assert.equal(normalizeWhatsappNumber('014-5313 756'), '60145313756');

  // Single-day pre-booking WhatsApp URL check
  const preBookingWaSingle = buildPreBookingPicWhatsappUrl({
    config: dewanCfg,
    question: dewanQuestions[0],
    modalConfig: triggeredModal,
    requestedQuantity: 20,
    roomName: 'Dewan Besar (Dewan Utama)',
    dateDisplay: '2026-09-15',
    timeDisplay: '14:30 - 17:30',
    applicantName: 'Pn. Tahira Mohamed',
    purpose: 'Seminar Keusahawanan (Taklimat / Program)',
  });
  assert.ok(preBookingWaSingle, 'Pre-booking PIC WhatsApp payload generated');
  assert.ok(preBookingWaSingle.whatsappUrl.startsWith('https://wa.me/60145313756?text='), 'Valid wa.me URL');
  const decodedSingle = decodeURIComponent(preBookingWaSingle.whatsappUrl.split('?text=')[1]);
  assert.ok(decodedSingle.includes('Dewan Besar'), 'Pre-booking WA includes room name');
  assert.ok(decodedSingle.includes('2026-09-15'), 'Pre-booking WA includes booking date');
  assert.ok(decodedSingle.includes('14:30 - 17:30'), 'Pre-booking WA includes booking time');
  assert.ok(decodedSingle.includes('Pn. Tahira Mohamed'), 'Pre-booking WA includes applicant name');
  assert.ok(decodedSingle.includes('Seminar Keusahawanan'), 'Pre-booking WA includes programme/purpose');
  assert.ok(decodedSingle.includes('Memerlukan penggunaan meja biru?'), 'Pre-booking WA references meja biru');
  assert.ok(decodedSingle.includes('Bilangan meja biru diperlukan'), 'Pre-booking WA includes meja biru qty label');
  assert.ok(decodedSingle.includes('20 pcs'), 'Pre-booking WA includes requested quantity & unit');
  assert.equal(decodedSingle.toLowerCase().includes('kerusi'), false, 'Pre-booking WA has zero kerusi references');

  // Multi-day pre-booking WhatsApp URL check
  const preBookingWaMulti = buildPreBookingPicWhatsappUrl({
    config: dewanCfg,
    question: dewanQuestions[0],
    modalConfig: triggeredModal,
    requestedQuantity: 45,
    roomName: 'Dewan Besar (Dewan Utama)',
    dateDisplay: '2026-10-11 hingga 2026-10-13 (3 hari)',
    timeDisplay: '16:00 - 23:00',
    applicantName: 'En. Zaki',
    purpose: 'Program 3 Hari',
  });
  assert.ok(preBookingWaMulti);
  const decodedMulti = decodeURIComponent(preBookingWaMulti.whatsappUrl.split('?text=')[1]);
  assert.ok(decodedMulti.includes('2026-10-11 hingga 2026-10-13 (3 hari)'));
  assert.ok(decodedMulti.includes('45 pcs'));
  assert.equal(decodedMulti.toLowerCase().includes('kerusi'), false);

  const validYesDraft: ScreeningDraftMap = {
    Q_BLUE_CHAIRS: {
      answer: 'Ya',
      followUps: {},
      priorPermission: {
        quantity: '20',
        declared: true,
        declaredAt: '2026-09-01T08:00:00.000Z',
      },
    },
  };
  assert.equal(validateScreeningResponses(dewanQuestions, validYesDraft).valid, true);
  const savedYesResponses = buildBookingScreeningResponses(dewanQuestions, validYesDraft);
  assert.equal(savedYesResponses.length, 1);
  assert.equal(savedYesResponses[0].answer, 'Ya');
  assert.equal(savedYesResponses[0].requestedQuantity, 20);
  assert.equal(savedYesResponses[0].quantityUnit, 'pcs');
  assert.equal(savedYesResponses[0].selfDeclaration?.declared, true);
  assert.equal(
    savedYesResponses[0].selfDeclaration?.declarationQuestion,
    'Adakah anda telah mendapatkan kebenaran UPPK untuk tempahan Meja Biru?'
  );
  console.log('✔ Scenario B PASSED: Screening YES triggers popup, builds pre-booking WA URL, & saves declaration.');

  // -------------------------------------------------------------------------
  // Scenario C: Screening NO -> no popup, clears stale priorPermission, saves cleanly
  // -------------------------------------------------------------------------
  const triggeredNo = getTriggeredPriorPermissionConfig(dewanQuestions[0], 'Tidak');
  assert.equal(triggeredNo, null, 'NO does not trigger prior-permission popup');

  const staleNoDraft: ScreeningDraftMap = {
    Q_BLUE_CHAIRS: {
      answer: 'Tidak',
      followUps: {},
      priorPermission: {
        quantity: '20',
        declared: true,
        declaredAt: '2026-09-01T08:00:00.000Z',
      },
    },
  };
  assert.equal(validateScreeningResponses(dewanQuestions, staleNoDraft).valid, true);
  const savedNoResponses = buildBookingScreeningResponses(dewanQuestions, staleNoDraft);
  assert.equal(savedNoResponses.length, 1);
  assert.equal(savedNoResponses[0].answer, 'Tidak');
  assert.equal(savedNoResponses[0].requestedQuantity, undefined, 'NO must NOT save requestedQuantity');
  assert.equal(savedNoResponses[0].selfDeclaration, undefined, 'NO must NOT save selfDeclaration');
  console.log('✔ Scenario C PASSED: Screening NO skips popup, ignores stale declaration, and saves cleanly.');

  // -------------------------------------------------------------------------
  // Scenario D: Positive whole-number validation, No-Bypass enforcement, & generic followUpFields
  // -------------------------------------------------------------------------
  for (const invalidQty of ['', '0', '-5', '2.5', 'abc', ' 0 ']) {
    assert.equal(
      validatePositiveWholeNumber(invalidQty).valid,
      false,
      `Quantity "${invalidQty}" must be rejected`
    );
    const badQtyDraft: ScreeningDraftMap = {
      Q_BLUE_CHAIRS: {
        answer: 'Ya',
        followUps: {},
        priorPermission: {
          quantity: invalidQty,
          declared: true,
        },
      },
    };
    assert.equal(
      validateScreeningResponses(dewanQuestions, badQtyDraft).valid,
      false,
      `Booking submission must reject invalid quantity "${invalidQty}"`
    );
  }
  assert.equal(validatePositiveWholeNumber('1').value, 1);
  assert.equal(validatePositiveWholeNumber('20').value, 20);

  // Bypass prevention: Ya + valid quantity + declared: false MUST fail validation
  const bypassDraft: ScreeningDraftMap = {
    Q_BLUE_CHAIRS: {
      answer: 'Ya',
      followUps: {},
      priorPermission: {
        quantity: '20',
        declared: false,
      },
    },
  };
  const bypassCheck = validateScreeningResponses(dewanQuestions, bypassDraft);
  assert.equal(bypassCheck.valid, false, 'Cannot bypass popup without self-declaration');
  assert.ok(bypassCheck.errors['Q_BLUE_CHAIRS']);

  // Generic inline conditional followUpFields still works independently (MAKMAL_ALFA)
  const labCfg = getActiveRoomScreeningConfig('MAKMAL_ALFA', configs);
  const labQuestions = getActiveScreeningQuestions(labCfg);
  assert.equal(getVisibleFollowUps(labQuestions[0], 'Lain-lain').length, 1);
  assert.equal(getVisibleFollowUps(labQuestions[0], 'VS Code & Node.js').length, 0);

  const missingLabFollowUp: ScreeningDraftMap = {
    Q_SOFTWARE: { answer: 'Lain-lain', followUps: {} },
    Q_PC_COUNT: { answer: '30', followUps: {} },
  };
  assert.equal(validateScreeningResponses(labQuestions, missingLabFollowUp).valid, false);

  const labDraft: ScreeningDraftMap = {
    Q_SOFTWARE: { answer: 'Lain-lain', followUps: { F_SOFTWARE_OTHER: 'Android Studio 2025' } },
    Q_PC_COUNT: { answer: '30', followUps: {} },
    Q_TECH_NOTE: { answer: 'Perlu akses internet', followUps: {} },
  };
  assert.equal(validateScreeningResponses(labQuestions, labDraft).valid, true);
  const labResponses = buildBookingScreeningResponses(labQuestions, labDraft);
  assert.equal(labResponses.length, 3);
  assert.equal(labResponses[0].followUps?.[0]?.value, 'Android Studio 2025');
  console.log('✔ Scenario D PASSED: Whole-number validation, popup no-bypass guard, and inline follow-ups verified.');

  // -------------------------------------------------------------------------
  // Scenario E: Post-booking PIC Suppression for Pre-Booking Modal + Generic Post-Booking PIC Preserved
  // -------------------------------------------------------------------------
  // DEWAN_BESAR pre-booking modal handles PIC WhatsApp -> no duplicate post-booking PIC button
  assert.equal(hasPreBookingModalPicHandled(dewanCfg, savedYesResponses), true);
  assert.equal(evaluatePicCommunicationRequired(dewanCfg, savedYesResponses), false);
  const dewanPostBookingPicYes = buildPicCommunicationInfo(
    {
      id: 'BK-2026-9901',
      roomId: 'DEWAN_BESAR',
      roomName: 'Dewan Besar (Dewan Utama)',
      date: '2026-09-15',
      startTime: '14:30',
      endTime: '17:30',
      applicantName: 'Pn. Tahira Mohamed',
      title: 'Seminar Keusahawanan',
    },
    dewanCfg,
    savedYesResponses
  );
  assert.equal(
    dewanPostBookingPicYes,
    undefined,
    'Duplicate post-booking PIC WhatsApp button omitted when pre-booking modal handles PIC contact'
  );

  // DEWAN_BESAR with Tidak -> no post-booking PIC either
  assert.equal(evaluatePicCommunicationRequired(dewanCfg, savedNoResponses), false);
  assert.equal(
    buildPicCommunicationInfo(
      {
        id: 'BK-2026-9903',
        roomId: 'DEWAN_BESAR',
        roomName: 'Dewan Besar (Dewan Utama)',
        date: '2026-09-15',
        startTime: '08:30',
        endTime: '10:30',
        applicantName: 'Pn. Tahira Mohamed',
        title: 'Taklimat',
      },
      dewanCfg,
      savedNoResponses
    ),
    undefined
  );

  // Generic post-booking SPECIFIC_ANSWER room (AUDITORIUM without priorPermissionModal) still works
  const audCfg = getActiveRoomScreeningConfig('AUDITORIUM', configs)!;
  const audQuestions = getActiveScreeningQuestions(audCfg);
  const audResponses = buildBookingScreeningResponses(audQuestions, {
    Q_AV_TECH: { answer: 'Ya', followUps: {} },
  });
  const audPic = buildPicCommunicationInfo(
    {
      id: 'BK-2026-9905',
      roomId: 'AUDITORIUM',
      roomName: 'Auditorium',
      date: '2026-09-18',
      startTime: '09:00',
      endTime: '12:00',
      applicantName: 'Dr. Aminah',
      title: 'Konvensyen Inovasi',
    },
    audCfg,
    audResponses
  );
  assert.ok(audPic, 'Post-booking PIC WhatsApp still triggers for non-modal SPECIFIC_ANSWER rooms');
  assert.ok(audPic.whatsappUrl.startsWith('https://wa.me/60137778899?text='));

  // PIC-only room without screening (BK05 ALWAYS_ON_BOOKING + custom template)
  const bk05Cfg = getRoomScreeningConfig('BK05', configs);
  const bk05Pic = buildPicCommunicationInfo(
    {
      id: 'BK-2026-9902',
      roomId: 'BK05',
      roomName: 'BK05',
      date: '2026-09-16',
      startTime: '08:30',
      endTime: '10:30',
      applicantName: 'En. Hafiz',
      title: 'Kelas (BK05)',
    },
    bk05Cfg,
    []
  );
  assert.ok(bk05Pic, 'PIC-only room without screening triggers ALWAYS_ON_BOOKING');
  assert.equal(bk05Pic.picWhatsapp, '60123456789');
  assert.equal(
    bk05Pic.prefilledMessage,
    'Makluman BK-2026-9902 untuk BK05 pada 2026-09-16 (08:30 - 10:30) oleh En. Hafiz.'
  );

  // Screening-only room without PIC (MAKMAL_ALFA)
  assert.equal(
    buildPicCommunicationInfo(
      {
        id: 'BK-2026-9904',
        roomId: 'MAKMAL_ALFA',
        roomName: 'LAB ALFA',
        date: '2026-09-17',
        startTime: '10:30',
        endTime: '12:30',
        applicantName: 'En. Faris',
        title: 'Bengkel',
      },
      labCfg,
      labResponses
    ),
    undefined,
    'Screening-only room without PIC does NOT emit PIC communication info'
  );
  console.log('✔ Scenario E PASSED: Post-booking deduplication & generic PIC configurations verified.');

  // -------------------------------------------------------------------------
  // Scenario F: Multi-room config isolation & historical snapshot immutability
  // -------------------------------------------------------------------------
  assert.equal(getActiveScreeningQuestions(getActiveRoomScreeningConfig('DEWAN_BESAR', configs))[0].id, 'Q_BLUE_CHAIRS');
  assert.equal(getActiveScreeningQuestions(getActiveRoomScreeningConfig('MAKMAL_ALFA', configs))[0].id, 'Q_SOFTWARE');
  assert.equal(getActiveRoomScreeningConfig('BK05', configs), null);

  const savedHistoricalBooking: AdHocBooking = {
    id: 'BK-2026-HIST-1',
    roomId: 'DEWAN_BESAR',
    roomName: 'Dewan Besar (Dewan Utama)',
    date: '2026-09-15',
    startTime: '14:30',
    endTime: '17:30',
    applicantName: 'Pn. Tahira Mohamed',
    applicantRole: 'Pensyarah',
    department: 'Jabatan Perdagangan',
    purposeCategory: 'Taklimat',
    title: 'Taklimat',
    paxCount: 200,
    status: 'CONFIRMED',
    createdAt: '2026-09-01T08:00:00.000Z',
    screeningResponses: savedYesResponses,
  };
  // Admin modifies DEWAN_BESAR config later -> existing saved booking retains its own snapshot
  configs[0].questions[0].prompt = 'Soalan Baharu Selepas Kemaskini';
  configs[0].questions[0].priorPermissionModal!.declarationQuestion = 'Soalan Pengakuan Baharu';
  assert.equal(
    savedHistoricalBooking.screeningResponses?.[0].questionPrompt,
    'Memerlukan penggunaan meja biru?',
    'Historical booking keeps original question text snapshot'
  );
  assert.equal(
    savedHistoricalBooking.screeningResponses?.[0].requestedQuantity,
    20,
    'Historical booking keeps requestedQuantity snapshot'
  );
  assert.equal(
    savedHistoricalBooking.screeningResponses?.[0].selfDeclaration?.declarationQuestion,
    'Adakah anda telah mendapatkan kebenaran UPPK untuk tempahan Meja Biru?',
    'Historical booking keeps selfDeclaration snapshot'
  );
  const legacySavedSnapshotBooking: AdHocBooking = {
    ...savedHistoricalBooking,
    id: 'BK-2026-HIST-LEGACY',
    screeningResponses: [
      {
        questionId: 'Q_BLUE_CHAIRS',
        questionPrompt: 'Adakah tempahan ini memerlukan penggunaan kerusi biru?',
        answerType: 'YES_NO',
        answer: 'Ya',
        requestedQuantity: 15,
        quantityUnit: 'pcs',
      },
    ],
  };
  assert.equal(
    legacySavedSnapshotBooking.screeningResponses?.[0].questionPrompt,
    'Adakah tempahan ini memerlukan penggunaan kerusi biru?',
    'Pre-migration historical booking snapshot remains untouched'
  );
  console.log('✔ Scenario F PASSED: Multi-room isolation and historical booking snapshot immutability verified.');

  // -------------------------------------------------------------------------
  // Scenario G: Availability regression, summary formatting, Firestore sanitization, & admin config validation
  // -------------------------------------------------------------------------
  const dewanRoom = INITIAL_ROOMS.find((r) => r.id === 'DEWAN_BESAR')!;
  const availCheck = checkRoomAvailability(dewanRoom, '2026-10-11', '16:00', '23:00', [], [savedHistoricalBooking], []);
  assert.equal(availCheck.status, 'AVAILABLE', 'Availability engine unaffected by screening fields');

  const summaryText = formatScreeningSummaryText(savedYesResponses);
  assert.ok(summaryText.includes('20 pcs'), 'Summary includes requestedQuantity & unit');
  assert.ok(summaryText.includes('Pengakuan Pemohon'), 'Summary labels self-declaration accurately');

  const waShareMsg = formatWhatsAppMessage(savedHistoricalBooking);
  assert.ok(waShareMsg.includes('Saringan Keperluan') && waShareMsg.includes('20 pcs'));
  assert.ok(waShareMsg.includes('Pengakuan Pemohon'));

  const sanitizedCfg = sanitizeForFirestore(sanitizeRoomRequirementConfig(configs[0]));
  assert.equal(JSON.stringify(sanitizedCfg).includes('undefined'), false);

  assert.equal(validateRoomRequirementConfig(configs[0]).valid, true);
  assert.equal(validateRoomRequirementConfig(configs[1]).valid, true);
  assert.equal(
    validateRoomRequirementConfig({
      roomId: 'BK01',
      screeningEnabled: false,
      questions: [],
      picCommunication: {
        enabled: true,
        picName: 'Admin',
        picWhatsapp: '0123456789',
        triggerMode: 'SPECIFIC_ANSWER',
      },
      updatedAt: '2026-06-01T00:00:00.000Z',
    }).valid,
    false,
    'Rejects SPECIFIC_ANSWER PIC trigger when screening is disabled'
  );
  assert.equal(
    validateRoomRequirementConfig({
      roomId: 'BK01',
      screeningEnabled: true,
      questions: [
        {
          id: 'Q1',
          prompt: 'Soalan Uji',
          answerType: 'YES_NO',
          options: ['Ya', 'Tidak'],
          required: true,
          order: 1,
          active: true,
          priorPermissionModal: {
            enabled: true,
            triggerOperator: 'EQUALS',
            triggerValue: 'Ya',
            warningText: '',
            quantityLabel: 'Kuantiti',
            declarationQuestion: 'Sudah?',
          },
        },
      ],
      picCommunication: {
        enabled: false,
        picName: '',
        picWhatsapp: '',
        triggerMode: 'ALWAYS_ON_BOOKING',
      },
      updatedAt: '2026-06-01T00:00:00.000Z',
    }).valid,
    false,
    'Rejects priorPermissionModal missing warningText'
  );
  console.log('✔ Scenario G PASSED: Availability regression, summary, Firestore sanitization, and admin validation verified.');

  // -------------------------------------------------------------------------
  // Scenario H: Gate defect guards (sync_failed guard, sync freshness, E.164 bounds)
  // -------------------------------------------------------------------------
  assert.equal(normalizeWhatsappNumber('+60 014-5313756'), '60145313756');
  assert.equal(normalizeWhatsappNumber('00600145313756'), '60145313756');
  assert.equal(
    validateRoomRequirementConfig({
      roomId: 'BK02',
      screeningEnabled: false,
      questions: [],
      picCommunication: {
        enabled: true,
        picName: 'PIC',
        picWhatsapp: '601234567890123456',
        triggerMode: 'ALWAYS_ON_BOOKING',
      },
      updatedAt: '2026-06-01T00:00:00.000Z',
    }).valid,
    false,
    'Rejects >15-digit E.164 WhatsApp numbers'
  );

  assert.equal(
    shouldShowPicWhatsappAction({
      status: 'CONFIRMED',
      syncStatus: 'synced',
      picCommunication: audPic,
    }),
    true
  );
  assert.equal(
    shouldShowPicWhatsappAction({
      status: 'PENDING',
      syncStatus: 'sync_failed',
      picCommunication: audPic,
    }),
    false,
    'Failed booking submissions (sync_failed) must NEVER trigger PIC WhatsApp action'
  );
  assert.equal(
    shouldShowPicWhatsappAction({
      status: 'REJECTED',
      syncStatus: 'synced',
      picCommunication: audPic,
    }),
    false,
    'Rejected bookings must NEVER trigger PIC WhatsApp action'
  );
  assert.equal(
    shouldShowPicWhatsappAction({
      status: 'CANCELLED',
      syncStatus: 'synced',
      picCommunication: audPic,
    }),
    false,
    'Cancelled bookings must NEVER trigger PIC WhatsApp action'
  );

  const staleCloudCfg: RoomRequirementConfig = {
    ...dewanCfg!,
    updatedAt: '2026-06-01T08:00:00.000Z',
  };
  const newerOfflineCfg: RoomRequirementConfig = {
    ...dewanCfg!,
    updatedAt: '2026-06-02T09:00:00.000Z',
  };
  assert.equal(
    resolveRoomScreeningSyncDecision({
      cloudConfigs: [staleCloudCfg],
      cloudDocUpdatedAtMs: Date.parse('2026-06-01T08:00:00.000Z'),
      localConfigs: [newerOfflineCfg],
      hasPendingLocalSync: true,
    }).source,
    'local',
    'Newer unsynced local config is not overwritten by stale cloud snapshot'
  );
  assert.equal(
    resolveRoomScreeningSyncDecision({
      cloudConfigs: [staleCloudCfg],
      cloudDocUpdatedAtMs: Date.parse('2026-06-03T10:00:00.000Z'),
      localConfigs: [newerOfflineCfg],
      hasPendingLocalSync: true,
    }).source,
    'cloud',
    'Newer cloud snapshot takes precedence over older local config'
  );
  assert.equal(
    resolveRoomScreeningSyncDecision({
      cloudConfigs: [],
      localConfigs: [newerOfflineCfg],
      hasPendingLocalSync: false,
    }).source,
    'cloud',
    'Authoritative cloud deletion/reset applies when no pending local offline sync exists'
  );
  console.log('✔ Scenario H PASSED: Gate verification guards (failed-submission block, sync freshness, E.164 bounds) verified.');

  // -------------------------------------------------------------------------
  // Scenario I: Legacy Firestore/localStorage Config Hydration & Explicit Opt-Out
  // -------------------------------------------------------------------------
  const legacyCloudSnapshot: RoomRequirementConfig[] = [
    {
      roomId: 'DEWAN_BESAR',
      screeningEnabled: true,
      updatedAt: '2026-12-17T03:36:44.430Z',
      updatedBy: 'Admin KPMBP',
      questions: [
        {
          id: 'Q_BLUE_CHAIRS',
          prompt: 'Menggunakan kerusi biru?',
          answerType: 'YES_NO',
          options: ['Ya', 'Tidak'],
          required: true,
          order: 1,
          active: true,
          helperText: 'Sila nyatakan keperluan kerusi tambahan bagi tujuan penyusunan dewan.',
          followUpFields: [
            {
              id: 'F_BLUE_CHAIRS_QTY',
              label: 'Bilangan yang diperlukan',
              inputType: 'NUMBER',
              required: true,
              triggerOperator: 'EQUALS',
              triggerValue: 'Ya',
              min: 1,
              max: 1000,
            },
          ],
        },
      ],
      picCommunication: {
        enabled: true,
        picName: 'Nur Syahida Binti Rahamad',
        picWhatsapp: '60126623364',
        triggerMode: 'SPECIFIC_ANSWER',
        triggerCondition: {
          questionId: 'Q_BLUE_CHAIRS',
          operator: 'EQUALS',
          value: 'Ya',
        },
        messageTemplate: '',
      },
    },
  ];

  const hydrated = hydrateLegacyRoomScreeningConfigs(legacyCloudSnapshot, INITIAL_ROOM_SCREENING_CONFIGS);
  const hydratedDewan = getActiveRoomScreeningConfig('DEWAN_BESAR', hydrated)!;
  const hydratedQ = getActiveScreeningQuestions(hydratedDewan)[0];
  assert.equal(hydratedQ.prompt, 'Memerlukan penggunaan meja biru?', 'Legacy question prompt migrated to Meja Biru');
  assert.equal(
    hydratedQ.helperText,
    'Sila nyatakan keperluan meja biru bagi tujuan penyusunan dewan.',
    'Legacy helperText migrated to meja biru'
  );
  assert.equal(hydratedDewan.picCommunication.picName, 'Nur Syahida Binti Rahamad', 'Admin custom PIC name preserved');
  assert.equal(hydratedDewan.picCommunication.picWhatsapp, '60126623364', 'Admin custom PIC WhatsApp preserved');
  assert.equal(hydratedQ.followUpFields?.length, 0, 'Superseded legacy numeric follow-up field removed');

  const hydratedModal = getTriggeredPriorPermissionConfig(hydratedQ, 'Ya');
  assert.ok(hydratedModal, 'Selecting Ya triggers PriorPermissionModal on hydrated legacy config');
  assert.equal(
    hydratedModal.warningText,
    'Sila dapatkan kebenaran pihak UPPK terlebih dahulu untuk tempahan Meja Biru.'
  );
  assert.equal(hydratedModal.quantityLabel, 'Bilangan meja biru diperlukan');
  assert.equal(
    hydratedModal.declarationQuestion,
    'Adakah anda telah mendapatkan kebenaran UPPK untuk tempahan Meja Biru?'
  );
  assert.equal(getTriggeredPriorPermissionConfig(hydratedQ, 'Tidak'), null, 'Selecting Tidak does not trigger popup');

  const hydratedWa = buildPreBookingPicWhatsappUrl({
    config: hydratedDewan,
    question: hydratedQ,
    modalConfig: hydratedModal,
    requestedQuantity: 20,
    roomName: 'Dewan Besar (Dewan Utama)',
    dateDisplay: '2026-09-15',
    timeDisplay: '08:30 - 09:30',
    applicantName: 'En. Ali',
    purpose: 'Taklimat',
  });
  assert.ok(hydratedWa?.whatsappUrl.startsWith('https://wa.me/60126623364?text='), 'Pre-booking WA uses admin-configured PIC number');
  assert.ok(hydratedWa.message.toLowerCase().includes('meja biru'), 'Hydrated WA message uses meja biru');
  assert.equal(hydratedWa.message.toLowerCase().includes('kerusi'), false, 'Hydrated WA message contains no kerusi');

  // Idempotency check: re-hydrating already-migrated config retains Meja Biru wording
  const rehydrated = hydrateLegacyRoomScreeningConfigs(hydrated, INITIAL_ROOM_SCREENING_CONFIGS);
  assert.equal(rehydrated[0].questions[0].prompt, 'Memerlukan penggunaan meja biru?');
  assert.equal(
    rehydrated[0].questions[0].priorPermissionModal?.warningText,
    'Sila dapatkan kebenaran pihak UPPK terlebih dahulu untuk tempahan Meja Biru.'
  );

  // Explicit admin opt-out (enabled: false) must NEVER be overridden, while old terminology still updates cleanly
  const explicitDisabledSnapshot: RoomRequirementConfig[] = [
    {
      ...legacyCloudSnapshot[0],
      questions: [
        {
          ...legacyCloudSnapshot[0].questions[0],
          priorPermissionModal: {
            enabled: false,
            triggerOperator: 'EQUALS',
            triggerValue: 'Ya',
            warningText: 'Sila dapatkan kebenaran pihak UPPK terlebih dahulu untuk tempahan Kerusi Biru.',
            quantityLabel: 'Bilangan kerusi biru diperlukan',
            declarationQuestion: 'Adakah anda telah mendapatkan kebenaran UPPK?',
          },
        },
      ],
    },
  ];
  const afterOptOut = hydrateLegacyRoomScreeningConfigs(explicitDisabledSnapshot, INITIAL_ROOM_SCREENING_CONFIGS);
  assert.equal(
    getTriggeredPriorPermissionConfig(afterOptOut[0].questions[0], 'Ya'),
    null,
    'Explicit admin disabled priorPermissionModal is respected'
  );
  assert.equal(
    afterOptOut[0].questions[0].priorPermissionModal?.warningText,
    'Sila dapatkan kebenaran pihak UPPK terlebih dahulu untuk tempahan Meja Biru.',
    'Explicitly disabled priorPermissionModal still updates Kerusi Biru -> Meja Biru wording'
  );
  assert.equal(
    afterOptOut[0].questions[0].priorPermissionModal?.quantityLabel,
    'Bilangan meja biru diperlukan'
  );
  console.log('✔ Scenario I PASSED: Legacy config hydration, Meja Biru terminology migration, idempotency, and opt-out respect verified.\n');

  console.log('========================================================================');
  console.log('ALL ROOM SCREENING & PIC COMMUNICATION TESTS PASSED SUCCESSFULLY!');
  console.log('========================================================================');
}

runRoomScreeningTests();
