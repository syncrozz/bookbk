import React, { useState, useEffect, useMemo } from 'react';
import {
  PicTriggerMode,
  Room,
  RoomRequirementConfig,
  ScreeningAnswerType,
  ScreeningConditionOperator,
  ScreeningFollowUpField,
  ScreeningFollowUpInputType,
  ScreeningQuestion,
} from '../types';
import {
  createDefaultRoomRequirementConfig,
  getQuestionOptions,
  getRoomScreeningConfig,
  normalizeWhatsappNumber,
  validateRoomRequirementConfig,
} from '../utils/screeningEngine';
import { WhatsAppIcon } from './WhatsAppIcon';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ClipboardList,
  Copy,
  Plus,
  Save,
  Search,
  Settings2,
  Trash2,
} from 'lucide-react';

interface AdminScreeningConfigSectionProps {
  rooms: Room[];
  configs: RoomRequirementConfig[];
  onSaveConfigs?: (configs: RoomRequirementConfig[]) => Promise<void> | void;
}

const ANSWER_TYPE_LABELS: Record<ScreeningAnswerType, string> = {
  YES_NO: 'Ya / Tidak',
  NUMBER: 'Nombor',
  SHORT_TEXT: 'Teks Ringkas',
  DROPDOWN: 'Pilihan Senarai (Dropdown)',
};

const FOLLOWUP_TYPE_LABELS: Record<ScreeningFollowUpInputType, string> = {
  NUMBER: 'Nombor',
  SHORT_TEXT: 'Teks Ringkas',
  TEXTAREA: 'Teks Panjang',
  DROPDOWN: 'Pilihan Senarai',
};

const OPERATOR_LABELS: Record<ScreeningConditionOperator, string> = {
  EQUALS: 'Sama dengan (=)',
  NOT_EMPTY: 'Tidak kosong (Diisi)',
  GREATER_THAN: 'Lebih besar daripada (>)',
};

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function cloneConfigForEditing(cfg: RoomRequirementConfig): RoomRequirementConfig {
  return JSON.parse(JSON.stringify(cfg));
}

export const AdminScreeningConfigSection: React.FC<AdminScreeningConfigSectionProps> = ({
  rooms,
  configs,
  onSaveConfigs,
}) => {
  const defaultRoomId = useMemo(() => {
    const withCfg = configs.find((c) => c.screeningEnabled || c.picCommunication?.enabled);
    if (withCfg) return withCfg.roomId;
    return rooms[0]?.id || 'DEWAN_BESAR';
  }, [rooms, configs]);

  const [selectedRoomId, setSelectedRoomId] = useState<string>(defaultRoomId);
  const [roomFilterSearch, setRoomFilterSearch] = useState<string>('');
  const [copySourceRoomId, setCopySourceRoomId] = useState<string>('');

  const [draftConfig, setDraftConfig] = useState<RoomRequirementConfig>(() => {
    const existing = getRoomScreeningConfig(defaultRoomId, configs);
    return existing ? cloneConfigForEditing(existing) : createDefaultRoomRequirementConfig(defaultRoomId);
  });
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState<boolean>(false);

  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const updateDraft = (updater: (prev: RoomRequirementConfig) => RoomRequirementConfig) => {
    setHasUnsavedChanges(true);
    setDraftConfig(updater);
  };

  useEffect(() => {
    if (!selectedRoomId && rooms.length > 0) {
      setSelectedRoomId(rooms[0].id);
    }
  }, [rooms, selectedRoomId]);

  const loadRoomConfig = (roomId: string) => {
    setSelectedRoomId(roomId);
    const existing = getRoomScreeningConfig(roomId, configs);
    setDraftConfig(existing ? cloneConfigForEditing(existing) : createDefaultRoomRequirementConfig(roomId));
    setHasUnsavedChanges(false);
    setFeedback(null);
    setCopySourceRoomId('');
  };

  // Keep untouched draft synced with latest external/Firestore configs so stale state cannot overwrite newer configs
  useEffect(() => {
    if (hasUnsavedChanges) return;
    const existing = getRoomScreeningConfig(selectedRoomId, configs);
    setDraftConfig(
      existing ? cloneConfigForEditing(existing) : createDefaultRoomRequirementConfig(selectedRoomId)
    );
  }, [configs, selectedRoomId, hasUnsavedChanges]);

  const selectedRoom = rooms.find((r) => r.id === selectedRoomId);

  const filteredRooms = useMemo(() => {
    const q = roomFilterSearch.trim().toLowerCase();
    if (!q) return rooms;
    return rooms.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.code.toLowerCase().includes(q) ||
        r.id.toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q)
    );
  }, [rooms, roomFilterSearch]);

  const configuredCount = useMemo(
    () => configs.filter((c) => c.screeningEnabled || c.picCommunication?.enabled).length,
    [configs]
  );

  // Question CRUD
  const handleAddQuestion = () => {
    const nextOrder = draftConfig.questions.length + 1;
    const newQ: ScreeningQuestion = {
      id: makeId('Q'),
      prompt: '',
      answerType: 'YES_NO',
      options: ['Ya', 'Tidak'],
      required: true,
      order: nextOrder,
      active: true,
      followUpFields: [],
    };
    updateDraft((prev) => ({
      ...prev,
      screeningEnabled: true,
      questions: [...prev.questions, newQ],
    }));
    setFeedback(null);
  };

  const handleUpdateQuestion = (qId: string, patch: Partial<ScreeningQuestion>) => {
    updateDraft((prev) => ({
      ...prev,
      questions: prev.questions.map((q) => {
        if (q.id !== qId) return q;
        const updated: ScreeningQuestion = { ...q, ...patch };
        if (patch.answerType === 'YES_NO' && (!updated.options || updated.options.length < 2)) {
          updated.options = ['Ya', 'Tidak'];
        }
        return updated;
      }),
    }));
    setFeedback(null);
  };

  const handleMoveQuestion = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= draftConfig.questions.length) return;
    updateDraft((prev) => {
      const next = prev.questions.slice();
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return {
        ...prev,
        questions: next.map((q, idx) => ({ ...q, order: idx + 1 })),
      };
    });
  };

  const handleDeleteQuestion = (qId: string) => {
    updateDraft((prev) => {
      const remaining = prev.questions
        .filter((q) => q.id !== qId)
        .map((q, idx) => ({ ...q, order: idx + 1 }));
      const clearTrigger =
        prev.picCommunication?.triggerCondition?.questionId === qId
          ? { ...prev.picCommunication, triggerCondition: undefined }
          : prev.picCommunication;
      return {
        ...prev,
        questions: remaining,
        picCommunication: clearTrigger,
      };
    });
    setFeedback(null);
  };

  // Follow-up CRUD
  const handleAddFollowUp = (qId: string) => {
    const parentQ = draftConfig.questions.find((q) => q.id === qId);
    const defaultTriggerVal = parentQ?.answerType === 'YES_NO' ? 'Ya' : '';
    const newField: ScreeningFollowUpField = {
      id: makeId('FU'),
      label: '',
      inputType: 'NUMBER',
      required: true,
      triggerOperator: 'EQUALS',
      triggerValue: defaultTriggerVal,
      placeholder: '',
    };
    updateDraft((prev) => ({
      ...prev,
      questions: prev.questions.map((q) =>
        q.id === qId
          ? { ...q, followUpFields: [...(q.followUpFields || []), newField] }
          : q
      ),
    }));
    setFeedback(null);
  };

  const handleUpdateFollowUp = (
    qId: string,
    fId: string,
    patch: Partial<ScreeningFollowUpField>
  ) => {
    updateDraft((prev) => ({
      ...prev,
      questions: prev.questions.map((q) =>
        q.id === qId
          ? {
              ...q,
              followUpFields: (q.followUpFields || []).map((f) =>
                f.id === fId ? { ...f, ...patch } : f
              ),
            }
          : q
      ),
    }));
    setFeedback(null);
  };

  const handleDeleteFollowUp = (qId: string, fId: string) => {
    updateDraft((prev) => ({
      ...prev,
      questions: prev.questions.map((q) =>
        q.id === qId
          ? {
              ...q,
              followUpFields: (q.followUpFields || []).filter((f) => f.id !== fId),
            }
          : q
      ),
    }));
  };

  const handleCopyFromRoom = () => {
    if (!copySourceRoomId) return;
    const sourceCfg = getRoomScreeningConfig(copySourceRoomId, configs);
    if (!sourceCfg) {
      setFeedback({ type: 'error', text: 'Ruang sumber yang dipilih tidak mempunyai konfigurasi aktif.' });
      return;
    }
    const cloned = cloneConfigForEditing(sourceCfg);
    cloned.roomId = selectedRoomId;
    cloned.updatedAt = new Date().toISOString();
    setHasUnsavedChanges(true);
    setDraftConfig(cloned);
    setFeedback({
      type: 'success',
      text: `Konfigurasi disalin daripada ruang ${copySourceRoomId}. Klik "Simpan Konfigurasi Ruang" untuk mengaktifkan.`,
    });
  };

  const handleSave = async () => {
    setFeedback(null);
    const normalizedQuestions = draftConfig.questions.map((q, idx) => ({
      ...q,
      order: idx + 1,
      ...(Array.isArray(q.options)
        ? { options: q.options.map((o) => o.trim()).filter(Boolean) }
        : {}),
      ...(Array.isArray(q.followUpFields)
        ? {
            followUpFields: q.followUpFields.map((f) => ({
              ...f,
              ...(Array.isArray(f.options)
                ? { options: f.options.map((o) => o.trim()).filter(Boolean) }
                : {}),
            })),
          }
        : {}),
    }));
    const payloadToValidate: RoomRequirementConfig = {
      ...draftConfig,
      roomId: selectedRoomId,
      questions: normalizedQuestions,
      updatedAt: new Date().toISOString(),
      updatedBy: 'Admin KPMBP',
    };

    const validation = validateRoomRequirementConfig(payloadToValidate);
    if (!validation.valid) {
      setFeedback({ type: 'error', text: validation.error || 'Konfigurasi tidak lengkap.' });
      return;
    }

    setIsSaving(true);
    try {
      const targetUpper = selectedRoomId.trim().toUpperCase();
      const withoutCurrent = configs.filter(
        (c) => (c.roomId || '').trim().toUpperCase() !== targetUpper
      );
      const nextConfigs = [...withoutCurrent, payloadToValidate];
      if (onSaveConfigs) {
        await onSaveConfigs(nextConfigs);
      }
      setHasUnsavedChanges(false);
      setDraftConfig(cloneConfigForEditing(payloadToValidate));
      setFeedback({
        type: 'success',
        text: `Konfigurasi saringan & PIC bagi ruang ${selectedRoom?.name || selectedRoomId} berjaya disimpan.`,
      });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'Gagal menyimpan konfigurasi saringan ruang.',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleClearRoomConfig = async () => {
    const resetCfg = createDefaultRoomRequirementConfig(selectedRoomId);
    setIsSaving(true);
    try {
      const targetUpper = selectedRoomId.trim().toUpperCase();
      const nextConfigs = configs.filter(
        (c) => (c.roomId || '').trim().toUpperCase() !== targetUpper
      );
      if (onSaveConfigs) {
        await onSaveConfigs(nextConfigs);
      }
      setHasUnsavedChanges(false);
      setDraftConfig(resetCfg);
      setFeedback({
        type: 'success',
        text: `Konfigurasi khas bagi ${selectedRoom?.name || selectedRoomId} telah dinyahaktifkan (kembali kepada tempahan biasa).`,
      });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        text: err?.message || 'Gagal memadam konfigurasi ruang.',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const copyCandidates = configs.filter(
    (c) =>
      c.roomId !== selectedRoomId &&
      (c.screeningEnabled || c.picCommunication?.enabled || c.questions.length > 0)
  );

  const picNormalizedPreview = normalizeWhatsappNumber(draftConfig.picCommunication?.picWhatsapp);
  const selectedTriggerQuestion = draftConfig.questions.find(
    (q) => q.id === draftConfig.picCommunication?.triggerCondition?.questionId
  );

  return (
    <div
      id="section-admin-screening"
      className="bg-white rounded-2xl p-6 shadow-md border border-slate-200 space-y-6"
    >
      {/* Header */}
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4 border-b border-slate-100 pb-4">
        <div>
          <div className="flex items-center gap-2 text-slate-900 font-extrabold text-lg">
            <ClipboardList className="w-5 h-5 text-indigo-600" />
            <h3>Konfigurasi Saringan Keperluan Ruang &amp; Komunikasi PIC</h3>
          </div>
          <p className="text-xs text-slate-500 mt-1 leading-relaxed">
            Tetapkan soalan saringan bersyarat dan makluman WhatsApp PIC secara berasingan bagi setiap ruang. Ruang tanpa konfigurasi kekal menggunakan aliran tempahan biasa.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0 text-xs">
          <span className="bg-indigo-50 text-indigo-800 border border-indigo-200 font-bold px-3 py-1.5 rounded-xl">
            {configuredCount} Ruang Dikonfigurasi
          </span>
        </div>
      </div>

      {/* Room Picker + Copy Tool */}
      <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3 text-xs">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 items-end">
          <div>
            <label className="block font-bold text-slate-700 mb-1">
              Tapis Senarai Ruang:
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              <input
                type="text"
                value={roomFilterSearch}
                onChange={(e) => setRoomFilterSearch(e.target.value)}
                placeholder="Cari ruang (cth: Dewan Besar, BK01)..."
                className="w-full bg-white border border-slate-300 rounded-xl pl-8 pr-3 py-2 text-slate-900 outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          <div>
            <label className="block font-bold text-slate-700 mb-1">
              Pilih Ruang Untuk Dikonfigurasi:
            </label>
            <select
              value={selectedRoomId}
              onChange={(e) => loadRoomConfig(e.target.value)}
              className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-slate-900 font-bold outline-none focus:ring-2 focus:ring-indigo-500 cursor-pointer"
            >
              {filteredRooms.map((r) => {
                const cfg = getRoomScreeningConfig(r.id, configs);
                const tags: string[] = [];
                if (cfg?.screeningEnabled) tags.push('Saringan');
                if (cfg?.picCommunication?.enabled) tags.push('PIC');
                return (
                  <option key={r.id} value={r.id}>
                    {r.name} ({r.code}){tags.length > 0 ? ` — [${tags.join(' + ')}]` : ''}
                  </option>
                );
              })}
            </select>
          </div>

          <div>
            <label className="block font-bold text-slate-700 mb-1">
              Guna Semula / Salin Dari Ruang Lain:
            </label>
            <div className="flex items-center gap-2">
              <select
                value={copySourceRoomId}
                onChange={(e) => setCopySourceRoomId(e.target.value)}
                className="flex-1 bg-white border border-slate-300 rounded-xl px-2.5 py-2 text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500 cursor-pointer"
              >
                <option value="">-- Pilih sumber --</option>
                {copyCandidates.map((c) => {
                  const rm = rooms.find((r) => r.id === c.roomId);
                  return (
                    <option key={c.roomId} value={c.roomId}>
                      {rm ? `${rm.name} (${rm.code})` : c.roomId}
                    </option>
                  );
                })}
              </select>
              <button
                type="button"
                disabled={!copySourceRoomId}
                onClick={handleCopyFromRoom}
                className="px-3 py-2 bg-slate-800 hover:bg-slate-900 disabled:opacity-40 text-white font-bold rounded-xl transition flex items-center gap-1 cursor-pointer shrink-0"
                title="Salin konfigurasi saringan dan PIC ke ruang ini"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Salin</span>
              </button>
            </div>
          </div>
        </div>

        {/* Active Room Quick Status Chips */}
        {configs.some((c) => c.screeningEnabled || c.picCommunication?.enabled) && (
          <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-bold text-slate-600 mr-1">Ruang Aktif:</span>
            {configs
              .filter((c) => c.screeningEnabled || c.picCommunication?.enabled)
              .map((c) => {
                const rm = rooms.find((r) => r.id === c.roomId);
                const isSelected = c.roomId === selectedRoomId;
                return (
                  <button
                    key={c.roomId}
                    type="button"
                    onClick={() => loadRoomConfig(c.roomId)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                      isSelected
                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                        : 'bg-white hover:bg-indigo-50 text-slate-700 border-slate-300'
                    }`}
                  >
                    {rm?.code || c.roomId}
                    {c.screeningEnabled ? ' • Saringan' : ''}
                    {c.picCommunication?.enabled ? ' • PIC' : ''}
                  </button>
                );
              })}
          </div>
        )}
      </div>

      {/* SECTION A: Screening Configuration */}
      <div className="border border-indigo-200 rounded-2xl p-4 sm:p-5 space-y-4 bg-indigo-50/20">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-indigo-100 pb-3">
          <div className="flex items-center gap-2">
            <Settings2 className="w-4 h-4 text-indigo-600 shrink-0" />
            <div>
              <h4 className="font-extrabold text-slate-900 text-sm">
                A. Konfigurasi Saringan Keperluan ({selectedRoom?.name || selectedRoomId})
              </h4>
              <p className="text-[11px] text-slate-500">
                Soalan saringan dipaparkan dalam borang tempahan sebelum tempahan disimpan.
              </p>
            </div>
          </div>

          <label className="inline-flex items-center gap-2 bg-white border border-indigo-200 px-3 py-1.5 rounded-xl cursor-pointer select-none shadow-2xs">
            <input
              type="checkbox"
              checked={draftConfig.screeningEnabled}
              onChange={(e) =>
                updateDraft((prev) => ({ ...prev, screeningEnabled: e.target.checked }))
              }
              className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer"
            />
            <span className="text-xs font-extrabold text-slate-900">
              {draftConfig.screeningEnabled ? 'Saringan Diaktifkan' : 'Saringan Dimatikan'}
            </span>
          </label>
        </div>

        {draftConfig.screeningEnabled ? (
          <div className="space-y-3">
            {draftConfig.questions.length === 0 ? (
              <div className="bg-white border border-dashed border-indigo-300 rounded-xl p-6 text-center text-xs text-slate-500 space-y-2">
                <p className="font-bold text-slate-700">Tiada soalan saringan ditambah lagi untuk ruang ini.</p>
                <p>Klik butang di bawah untuk menambah soalan saringan pertama.</p>
              </div>
            ) : (
              draftConfig.questions.map((q, qIdx) => {
                const parentOptions = getQuestionOptions(q);
                return (
                  <div
                    key={q.id}
                    className={`bg-white border rounded-xl p-4 space-y-3 text-xs shadow-2xs ${
                      q.active ? 'border-slate-200' : 'border-slate-200 opacity-60 bg-slate-50'
                    }`}
                  >
                    {/* Question Header Controls */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                      <div className="flex items-center gap-2">
                        <span className="bg-indigo-600 text-white font-black px-2 py-0.5 rounded text-[10.5px]">
                          Soalan #{qIdx + 1}
                        </span>
                        <label className="inline-flex items-center gap-1 font-bold text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={q.required}
                            onChange={(e) =>
                              handleUpdateQuestion(q.id, { required: e.target.checked })
                            }
                            className="rounded text-indigo-600 cursor-pointer"
                          />
                          <span>Wajib Dijawab</span>
                        </label>
                        <label className="inline-flex items-center gap-1 font-semibold text-slate-600 cursor-pointer ml-2">
                          <input
                            type="checkbox"
                            checked={q.active !== false}
                            onChange={(e) =>
                              handleUpdateQuestion(q.id, { active: e.target.checked })
                            }
                            className="rounded text-emerald-600 cursor-pointer"
                          />
                          <span>Aktif</span>
                        </label>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleMoveQuestion(qIdx, -1)}
                          disabled={qIdx === 0}
                          className="p-1.5 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 rounded-lg text-slate-700 cursor-pointer"
                          title="Naikkan urutan"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMoveQuestion(qIdx, 1)}
                          disabled={qIdx === draftConfig.questions.length - 1}
                          className="p-1.5 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 rounded-lg text-slate-700 cursor-pointer"
                          title="Turunkan urutan"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteQuestion(q.id)}
                          className="p-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 rounded-lg cursor-pointer ml-1"
                          title="Padam soalan"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Prompt + Answer Type */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div className="md:col-span-2">
                        <label className="block font-bold text-slate-700 mb-1">
                          Teks Soalan Saringan:
                        </label>
                        <input
                          type="text"
                          value={q.prompt}
                          onChange={(e) => handleUpdateQuestion(q.id, { prompt: e.target.value })}
                          placeholder="cth: Adakah tempahan ini memerlukan penggunaan peralatan khas?"
                          className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-semibold outline-none focus:ring-2 focus:ring-indigo-500"
                        />
                      </div>

                      <div>
                        <label className="block font-bold text-slate-700 mb-1">
                          Jenis Jawapan:
                        </label>
                        <select
                          value={q.answerType}
                          onChange={(e) =>
                            handleUpdateQuestion(q.id, {
                              answerType: e.target.value as ScreeningAnswerType,
                            })
                          }
                          className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-bold outline-none focus:ring-2 focus:ring-indigo-500 cursor-pointer"
                        >
                          {(Object.keys(ANSWER_TYPE_LABELS) as ScreeningAnswerType[]).map((t) => (
                            <option key={t} value={t}>
                              {ANSWER_TYPE_LABELS[t]}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {/* Dropdown Options or Helper Text */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {q.answerType === 'DROPDOWN' && (
                        <div>
                          <label className="block font-bold text-slate-700 mb-1">
                            Senarai Pilihan (dipisahkan dengan koma):
                          </label>
                          <input
                            type="text"
                            value={(q.options || []).join(', ')}
                            onChange={(e) =>
                              handleUpdateQuestion(q.id, {
                                options: e.target.value.split(',').map((s) => s.trimStart()),
                              })
                            }
                            placeholder="cth: Susunan Teater, Susunan Banquet, U-Shape"
                            className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-1.5 text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500"
                          />
                        </div>
                      )}

                      <div className={q.answerType === 'DROPDOWN' ? '' : 'md:col-span-2'}>
                        <label className="block font-bold text-slate-700 mb-1">
                          Teks Panduan Ringkas (Pilihan):
                        </label>
                        <input
                          type="text"
                          value={q.helperText || ''}
                          onChange={(e) =>
                            handleUpdateQuestion(q.id, { helperText: e.target.value })
                          }
                          placeholder="cth: Maklumat ini membantu penyelaras menyediakan ruang lebih awal."
                          className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-1.5 text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500"
                        />
                      </div>
                    </div>

                    {/* Conditional Follow-Up Inputs */}
                    <div className="pt-2 border-t border-slate-100 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-indigo-900 text-[11px]">
                          Medan Susulan Bersyarat ({(q.followUpFields || []).length})
                        </span>
                        <button
                          type="button"
                          onClick={() => handleAddFollowUp(q.id)}
                          className="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 font-bold rounded-lg text-[11px] flex items-center gap-1 cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                          <span>Tambah Medan Susulan</span>
                        </button>
                      </div>

                      {(q.followUpFields || []).map((f) => (
                        <div
                          key={f.id}
                          className="bg-indigo-50/50 border border-indigo-200 rounded-xl p-3 space-y-2.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[10.5px] font-extrabold text-indigo-800 uppercase">
                              Syarat Paparan Medan Susulan
                            </span>
                            <div className="flex items-center gap-2">
                              <label className="inline-flex items-center gap-1 font-bold text-slate-700 cursor-pointer text-[11px]">
                                <input
                                  type="checkbox"
                                  checked={f.required}
                                  onChange={(e) =>
                                    handleUpdateFollowUp(q.id, f.id, { required: e.target.checked })
                                  }
                                  className="rounded text-indigo-600 cursor-pointer"
                                />
                                <span>Wajib Jika Dipapar</span>
                              </label>
                              <button
                                type="button"
                                onClick={() => handleDeleteFollowUp(q.id, f.id)}
                                className="text-rose-600 hover:text-rose-800 p-1 rounded cursor-pointer"
                                title="Padam medan susulan"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <div>
                              <label className="block text-[10.5px] font-bold text-slate-600 mb-0.5">
                                Apabila Jawapan:
                              </label>
                              <select
                                value={f.triggerOperator}
                                onChange={(e) =>
                                  handleUpdateFollowUp(q.id, f.id, {
                                    triggerOperator: e.target.value as ScreeningConditionOperator,
                                  })
                                }
                                className="w-full bg-white border border-indigo-200 rounded-lg px-2.5 py-1.5 text-slate-800 font-semibold cursor-pointer"
                              >
                                {(Object.keys(OPERATOR_LABELS) as ScreeningConditionOperator[]).map(
                                  (op) => (
                                    <option key={op} value={op}>
                                      {OPERATOR_LABELS[op]}
                                    </option>
                                  )
                                )}
                              </select>
                            </div>

                            {f.triggerOperator !== 'NOT_EMPTY' && (
                              <div>
                                <label className="block text-[10.5px] font-bold text-slate-600 mb-0.5">
                                  Nilai Pencetus:
                                </label>
                                {q.answerType === 'YES_NO' ||
                                (q.answerType === 'DROPDOWN' && parentOptions.length > 0) ? (
                                  <select
                                    value={f.triggerValue}
                                    onChange={(e) =>
                                      handleUpdateFollowUp(q.id, f.id, {
                                        triggerValue: e.target.value,
                                      })
                                    }
                                    className="w-full bg-white border border-indigo-200 rounded-lg px-2.5 py-1.5 text-slate-900 font-bold cursor-pointer"
                                  >
                                    <option value="">-- Pilih nilai --</option>
                                    {parentOptions.map((opt) => (
                                      <option key={opt} value={opt}>
                                        {opt}
                                      </option>
                                    ))}
                                  </select>
                                ) : (
                                  <input
                                    type="text"
                                    value={f.triggerValue}
                                    onChange={(e) =>
                                      handleUpdateFollowUp(q.id, f.id, {
                                        triggerValue: e.target.value,
                                      })
                                    }
                                    placeholder="Nilai jawapan pencetus"
                                    className="w-full bg-white border border-indigo-200 rounded-lg px-2.5 py-1.5 text-slate-900 font-semibold"
                                  />
                                )}
                              </div>
                            )}
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <div className="sm:col-span-2">
                              <label className="block text-[10.5px] font-bold text-slate-600 mb-0.5">
                                Label Input Susulan:
                              </label>
                              <input
                                type="text"
                                value={f.label}
                                onChange={(e) =>
                                  handleUpdateFollowUp(q.id, f.id, { label: e.target.value })
                                }
                                placeholder="cth: Anggaran bilangan unit yang diperlukan"
                                className="w-full bg-white border border-indigo-200 rounded-lg px-2.5 py-1.5 text-slate-900 font-semibold"
                              />
                            </div>

                            <div>
                              <label className="block text-[10.5px] font-bold text-slate-600 mb-0.5">
                                Jenis Input:
                              </label>
                              <select
                                value={f.inputType}
                                onChange={(e) =>
                                  handleUpdateFollowUp(q.id, f.id, {
                                    inputType: e.target.value as ScreeningFollowUpInputType,
                                  })
                                }
                                className="w-full bg-white border border-indigo-200 rounded-lg px-2.5 py-1.5 text-slate-900 font-semibold cursor-pointer"
                              >
                                {(Object.keys(FOLLOWUP_TYPE_LABELS) as ScreeningFollowUpInputType[]).map(
                                  (ft) => (
                                    <option key={ft} value={ft}>
                                      {FOLLOWUP_TYPE_LABELS[ft]}
                                    </option>
                                  )
                                )}
                              </select>
                            </div>
                          </div>

                          {f.inputType === 'DROPDOWN' && (
                            <div>
                              <label className="block text-[10.5px] font-bold text-slate-600 mb-0.5">
                                Pilihan Medan Susulan (dipisahkan dengan koma):
                              </label>
                              <input
                                type="text"
                                value={(f.options || []).join(', ')}
                                onChange={(e) =>
                                  handleUpdateFollowUp(q.id, f.id, {
                                    options: e.target.value.split(',').map((s) => s.trimStart()),
                                  })
                                }
                                className="w-full bg-white border border-indigo-200 rounded-lg px-2.5 py-1.5 text-slate-800"
                              />
                            </div>
                          )}
                        </div>
                      ))}
                    </div>

                    {/* Conditional Prior-Permission Popup Configuration */}
                    <div className="pt-2 border-t border-slate-100 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-amber-900 text-[11px]">
                          Popup Kebenaran Awal &amp; Pengakuan Pemohon (Pra-Tempahan)
                        </span>
                        <label className="inline-flex items-center gap-1.5 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg cursor-pointer text-[11px] font-bold text-amber-950">
                          <input
                            type="checkbox"
                            checked={Boolean(q.priorPermissionModal?.enabled)}
                            onChange={(e) => {
                              const enabled = e.target.checked;
                              handleUpdateQuestion(q.id, {
                                priorPermissionModal: {
                                  enabled,
                                  triggerOperator: q.priorPermissionModal?.triggerOperator || 'EQUALS',
                                  triggerValue:
                                    q.priorPermissionModal?.triggerValue ||
                                    (q.answerType === 'YES_NO' ? 'Ya' : ''),
                                  warningText: q.priorPermissionModal?.warningText || '',
                                  quantityLabel: q.priorPermissionModal?.quantityLabel || '',
                                  quantityUnit: q.priorPermissionModal?.quantityUnit || '',
                                  quantityPlaceholder: q.priorPermissionModal?.quantityPlaceholder || '',
                                  picButtonLabel: q.priorPermissionModal?.picButtonLabel || 'Hubungi PIC',
                                  declarationQuestion: q.priorPermissionModal?.declarationQuestion || '',
                                  confirmButtonLabel:
                                    q.priorPermissionModal?.confirmButtonLabel || 'Sudah dan teruskan',
                                  suppressPostBookingPicButton:
                                    q.priorPermissionModal?.suppressPostBookingPicButton !== false,
                                },
                              });
                            }}
                            className="rounded text-amber-600 cursor-pointer"
                          />
                          <span>Aktifkan Popup Pra-Tempahan</span>
                        </label>
                      </div>

                      {q.priorPermissionModal?.enabled && (
                        <div className="bg-amber-50/60 border border-amber-200 rounded-xl p-3 space-y-2.5">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <div>
                              <label className="block text-[10.5px] font-bold text-slate-600 mb-0.5">
                                Pencetus Popup Apabila Jawapan:
                              </label>
                              <select
                                value={q.priorPermissionModal.triggerOperator}
                                onChange={(e) =>
                                  handleUpdateQuestion(q.id, {
                                    priorPermissionModal: {
                                      ...q.priorPermissionModal!,
                                      triggerOperator: e.target.value as ScreeningConditionOperator,
                                    },
                                  })
                                }
                                className="w-full bg-white border border-amber-200 rounded-lg px-2.5 py-1.5 text-slate-800 font-semibold cursor-pointer"
                              >
                                {(Object.keys(OPERATOR_LABELS) as ScreeningConditionOperator[]).map(
                                  (op) => (
                                    <option key={op} value={op}>
                                      {OPERATOR_LABELS[op]}
                                    </option>
                                  )
                                )}
                              </select>
                            </div>

                            {q.priorPermissionModal.triggerOperator !== 'NOT_EMPTY' && (
                              <div>
                                <label className="block text-[10.5px] font-bold text-slate-600 mb-0.5">
                                  Nilai Jawapan Pencetus:
                                </label>
                                {q.answerType === 'YES_NO' ||
                                (q.answerType === 'DROPDOWN' && parentOptions.length > 0) ? (
                                  <select
                                    value={q.priorPermissionModal.triggerValue}
                                    onChange={(e) =>
                                      handleUpdateQuestion(q.id, {
                                        priorPermissionModal: {
                                          ...q.priorPermissionModal!,
                                          triggerValue: e.target.value,
                                        },
                                      })
                                    }
                                    className="w-full bg-white border border-amber-200 rounded-lg px-2.5 py-1.5 text-slate-900 font-bold cursor-pointer"
                                  >
                                    <option value="">-- Pilih nilai --</option>
                                    {parentOptions.map((opt) => (
                                      <option key={opt} value={opt}>
                                        {opt}
                                      </option>
                                    ))}
                                  </select>
                                ) : (
                                  <input
                                    type="text"
                                    value={q.priorPermissionModal.triggerValue}
                                    onChange={(e) =>
                                      handleUpdateQuestion(q.id, {
                                        priorPermissionModal: {
                                          ...q.priorPermissionModal!,
                                          triggerValue: e.target.value,
                                        },
                                      })
                                    }
                                    placeholder="Nilai pencetus"
                                    className="w-full bg-white border border-amber-200 rounded-lg px-2.5 py-1.5 text-slate-900 font-semibold"
                                  />
                                )}
                              </div>
                            )}
                          </div>

                          <div>
                            <label className="block text-[10.5px] font-bold text-slate-600 mb-0.5">
                              Teks Amaran / Peringatan Dalam Popup:
                            </label>
                            <textarea
                              rows={2}
                              value={q.priorPermissionModal.warningText}
                              onChange={(e) =>
                                handleUpdateQuestion(q.id, {
                                  priorPermissionModal: {
                                    ...q.priorPermissionModal!,
                                    warningText: e.target.value,
                                  },
                                })
                              }
                              placeholder="cth: Sila dapatkan kebenaran pihak berkenaan terlebih dahulu..."
                              className="w-full bg-white border border-amber-200 rounded-lg px-2.5 py-1.5 text-slate-900 font-semibold"
                            />
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <div className="sm:col-span-2">
                              <label className="block text-[10.5px] font-bold text-slate-600 mb-0.5">
                                Label Input Kuantiti (Nombor Bulat Positif):
                              </label>
                              <input
                                type="text"
                                value={q.priorPermissionModal.quantityLabel}
                                onChange={(e) =>
                                  handleUpdateQuestion(q.id, {
                                    priorPermissionModal: {
                                      ...q.priorPermissionModal!,
                                      quantityLabel: e.target.value,
                                    },
                                  })
                                }
                                placeholder="cth: Bilangan Unit Diperlukan"
                                className="w-full bg-white border border-amber-200 rounded-lg px-2.5 py-1.5 text-slate-900 font-semibold"
                              />
                            </div>
                            <div>
                              <label className="block text-[10.5px] font-bold text-slate-600 mb-0.5">
                                Unit (Pilihan):
                              </label>
                              <input
                                type="text"
                                value={q.priorPermissionModal.quantityUnit || ''}
                                onChange={(e) =>
                                  handleUpdateQuestion(q.id, {
                                    priorPermissionModal: {
                                      ...q.priorPermissionModal!,
                                      quantityUnit: e.target.value,
                                    },
                                  })
                                }
                                placeholder="cth: pcs"
                                className="w-full bg-white border border-amber-200 rounded-lg px-2.5 py-1.5 text-slate-900 font-semibold"
                              />
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <div>
                              <label className="block text-[10.5px] font-bold text-slate-600 mb-0.5">
                                Label Butang WhatsApp PIC:
                              </label>
                              <input
                                type="text"
                                value={q.priorPermissionModal.picButtonLabel || ''}
                                onChange={(e) =>
                                  handleUpdateQuestion(q.id, {
                                    priorPermissionModal: {
                                      ...q.priorPermissionModal!,
                                      picButtonLabel: e.target.value,
                                    },
                                  })
                                }
                                placeholder="cth: Hubungi PIC"
                                className="w-full bg-white border border-amber-200 rounded-lg px-2.5 py-1.5 text-slate-900 font-semibold"
                              />
                            </div>
                            <div>
                              <label className="block text-[10.5px] font-bold text-slate-600 mb-0.5">
                                Soalan Pengakuan Pemohon:
                              </label>
                              <input
                                type="text"
                                value={q.priorPermissionModal.declarationQuestion}
                                onChange={(e) =>
                                  handleUpdateQuestion(q.id, {
                                    priorPermissionModal: {
                                      ...q.priorPermissionModal!,
                                      declarationQuestion: e.target.value,
                                    },
                                  })
                                }
                                placeholder="cth: Adakah anda telah mendapatkan kebenaran?"
                                className="w-full bg-white border border-amber-200 rounded-lg px-2.5 py-1.5 text-slate-900 font-semibold"
                              />
                            </div>
                            <div>
                              <label className="block text-[10.5px] font-bold text-slate-600 mb-0.5">
                                Teks Butang Pengesahan:
                              </label>
                              <input
                                type="text"
                                value={q.priorPermissionModal.confirmButtonLabel || ''}
                                onChange={(e) =>
                                  handleUpdateQuestion(q.id, {
                                    priorPermissionModal: {
                                      ...q.priorPermissionModal!,
                                      confirmButtonLabel: e.target.value,
                                    },
                                  })
                                }
                                placeholder="cth: Sudah dan teruskan"
                                className="w-full bg-white border border-amber-200 rounded-lg px-2.5 py-1.5 text-slate-900 font-semibold"
                              />
                            </div>
                          </div>

                          <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={q.priorPermissionModal.suppressPostBookingPicButton !== false}
                              onChange={(e) =>
                                handleUpdateQuestion(q.id, {
                                  priorPermissionModal: {
                                    ...q.priorPermissionModal!,
                                    suppressPostBookingPicButton: e.target.checked,
                                  },
                                })
                              }
                              className="rounded text-amber-600 cursor-pointer"
                            />
                            <span>
                              Jadikan butang WhatsApp dalam popup ini sebagai tindakan PIC utama (elak butang PIC berganda selepas tempahan disimpan)
                            </span>
                          </label>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}

            <button
              type="button"
              onClick={handleAddQuestion}
              className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl text-xs transition flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
            >
              <Plus className="w-4 h-4" />
              <span>Tambah Soalan Saringan</span>
            </button>
          </div>
        ) : (
          <p className="text-xs text-slate-500 italic">
            Saringan keperluan dimatikan bagi ruang ini. Tempahan akan diteruskan secara biasa tanpa soalan tambahan.
          </p>
        )}
      </div>

      {/* SECTION B: Independent PIC Communication Configuration */}
      <div className="border border-emerald-200 rounded-2xl p-4 sm:p-5 space-y-4 bg-emerald-50/20">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-emerald-100 pb-3">
          <div className="flex items-center gap-2">
            <WhatsAppIcon className="w-4 h-4 text-emerald-600 shrink-0" />
            <div>
              <h4 className="font-extrabold text-slate-900 text-sm">
                B. Konfigurasi Komunikasi PIC (WhatsApp)
              </h4>
              <p className="text-[11px] text-slate-500">
                Dikonfigurasi secara berasingan. Butang WhatsApp hanya dipaparkan selepas tempahan berjaya disimpan dan syarat dipenuhi.
              </p>
            </div>
          </div>

          <label className="inline-flex items-center gap-2 bg-white border border-emerald-200 px-3 py-1.5 rounded-xl cursor-pointer select-none shadow-2xs">
            <input
              type="checkbox"
              checked={Boolean(draftConfig.picCommunication?.enabled)}
              onChange={(e) =>
                updateDraft((prev) => ({
                  ...prev,
                  picCommunication: {
                    ...prev.picCommunication,
                    enabled: e.target.checked,
                  },
                }))
              }
              className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 cursor-pointer"
            />
            <span className="text-xs font-extrabold text-slate-900">
              {draftConfig.picCommunication?.enabled ? 'Komunikasi PIC Aktif' : 'Komunikasi PIC Dimatikan'}
            </span>
          </label>
        </div>

        {draftConfig.picCommunication?.enabled ? (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Nama PIC / Pegawai Bertanggungjawab:
                </label>
                <input
                  type="text"
                  value={draftConfig.picCommunication.picName}
                  onChange={(e) =>
                    updateDraft((prev) => ({
                      ...prev,
                      picCommunication: {
                        ...prev.picCommunication,
                        picName: e.target.value,
                      },
                    }))
                  }
                  placeholder="cth: En. Ahmad / Unit Pengurusan Dewan"
                  className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-slate-900 font-semibold outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Nombor WhatsApp PIC:
                </label>
                <input
                  type="text"
                  value={draftConfig.picCommunication.picWhatsapp}
                  onChange={(e) =>
                    updateDraft((prev) => ({
                      ...prev,
                      picCommunication: {
                        ...prev.picCommunication,
                        picWhatsapp: e.target.value,
                      },
                    }))
                  }
                  placeholder="cth: 0145313756 atau 60145313756"
                  className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-slate-900 font-mono font-bold outline-none focus:ring-2 focus:ring-emerald-500"
                />
                {picNormalizedPreview && (
                  <span className="text-[10.5px] text-emerald-700 font-mono mt-1 block">
                    Format URL: https://wa.me/{picNormalizedPreview}
                  </span>
                )}
              </div>
            </div>

            {/* Trigger Mode */}
            <div className="bg-white border border-emerald-200 rounded-xl p-3.5 space-y-2.5">
              <label className="block font-bold text-slate-800">
                Syarat Memaparkan Butang WhatsApp PIC Selepas Tempahan:
              </label>
              <select
                value={draftConfig.picCommunication.triggerMode || 'ALWAYS_ON_BOOKING'}
                onChange={(e) => {
                  const nextMode = e.target.value as PicTriggerMode;
                  updateDraft((prev) => ({
                    ...prev,
                    picCommunication: {
                      ...prev.picCommunication,
                      triggerMode: nextMode,
                      triggerCondition:
                        nextMode === 'SPECIFIC_ANSWER'
                          ? prev.picCommunication.triggerCondition || {
                              questionId: prev.questions[0]?.id || '',
                              operator: 'EQUALS',
                              value:
                                prev.questions[0]?.answerType === 'YES_NO' ? 'Ya' : '',
                            }
                          : undefined,
                    },
                  }));
                }}
                className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-slate-900 font-bold outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
              >
                <option value="ALWAYS_ON_BOOKING">
                  Setiap kali tempahan ruang ini berjaya disimpan
                </option>
                <option value="ANY_SCREENING_ANSWERED">
                  Apabila mana-mana soalan saringan diisi
                </option>
                <option value="SPECIFIC_ANSWER">
                  Apabila jawapan soalan saringan tertentu memenuhi syarat
                </option>
              </select>

              {draftConfig.picCommunication.triggerMode === 'SPECIFIC_ANSWER' && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2 pt-1">
                  <div>
                    <label className="block text-[10.5px] font-bold text-slate-600 mb-0.5">
                      Soalan Saringan:
                    </label>
                    <select
                      value={draftConfig.picCommunication.triggerCondition?.questionId || ''}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          picCommunication: {
                            ...prev.picCommunication,
                            triggerCondition: {
                              questionId: e.target.value,
                              operator:
                                prev.picCommunication.triggerCondition?.operator || 'EQUALS',
                              value: prev.picCommunication.triggerCondition?.value || '',
                            },
                          },
                        }))
                      }
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-slate-900 font-semibold cursor-pointer"
                    >
                      <option value="">-- Pilih soalan --</option>
                      {draftConfig.questions.map((q, idx) => (
                        <option key={q.id} value={q.id}>
                          #{idx + 1}: {q.prompt || '(Tiada teks)'}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10.5px] font-bold text-slate-600 mb-0.5">
                      Syarat:
                    </label>
                    <select
                      value={
                        draftConfig.picCommunication.triggerCondition?.operator || 'EQUALS'
                      }
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          picCommunication: {
                            ...prev.picCommunication,
                            triggerCondition: {
                              questionId:
                                prev.picCommunication.triggerCondition?.questionId || '',
                              operator: e.target.value as ScreeningConditionOperator,
                              value: prev.picCommunication.triggerCondition?.value || '',
                            },
                          },
                        }))
                      }
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-slate-900 font-semibold cursor-pointer"
                    >
                      {(Object.keys(OPERATOR_LABELS) as ScreeningConditionOperator[]).map((op) => (
                        <option key={op} value={op}>
                          {OPERATOR_LABELS[op]}
                        </option>
                      ))}
                    </select>
                  </div>

                  {draftConfig.picCommunication.triggerCondition?.operator !== 'NOT_EMPTY' && (
                    <div>
                      <label className="block text-[10.5px] font-bold text-slate-600 mb-0.5">
                        Nilai Jawapan Pencetus:
                      </label>
                      {selectedTriggerQuestion &&
                      (selectedTriggerQuestion.answerType === 'YES_NO' ||
                        (selectedTriggerQuestion.answerType === 'DROPDOWN' &&
                          getQuestionOptions(selectedTriggerQuestion).length > 0)) ? (
                        <select
                          value={draftConfig.picCommunication.triggerCondition?.value || ''}
                          onChange={(e) =>
                            updateDraft((prev) => ({
                              ...prev,
                              picCommunication: {
                                ...prev.picCommunication,
                                triggerCondition: {
                                  questionId:
                                    prev.picCommunication.triggerCondition?.questionId || '',
                                  operator:
                                    prev.picCommunication.triggerCondition?.operator || 'EQUALS',
                                  value: e.target.value,
                                },
                              },
                            }))
                          }
                          className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-slate-900 font-bold cursor-pointer"
                        >
                          <option value="">-- Pilih nilai --</option>
                          {getQuestionOptions(selectedTriggerQuestion).map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          value={draftConfig.picCommunication.triggerCondition?.value || ''}
                          onChange={(e) =>
                            updateDraft((prev) => ({
                              ...prev,
                              picCommunication: {
                                ...prev.picCommunication,
                                triggerCondition: {
                                  questionId:
                                    prev.picCommunication.triggerCondition?.questionId || '',
                                  operator:
                                    prev.picCommunication.triggerCondition?.operator || 'EQUALS',
                                  value: e.target.value,
                                },
                              },
                            }))
                          }
                          placeholder="cth: Ya"
                          className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-slate-900 font-semibold"
                        />
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Optional Message Template */}
            <div>
              <label className="block font-bold text-slate-700 mb-1">
                Templat Mesej WhatsApp (Pilihan — kosongkan untuk format standard automatik):
              </label>
              <textarea
                rows={3}
                value={draftConfig.picCommunication.messageTemplate || ''}
                onChange={(e) =>
                  updateDraft((prev) => ({
                    ...prev,
                    picCommunication: {
                      ...prev.picCommunication,
                      messageTemplate: e.target.value,
                    },
                  }))
                }
                placeholder="Contoh: Salam {{picName}}, tempahan {{id}} bagi {{roomName}} pada {{date}} ({{time}}) oleh {{applicantName}}. Saringan: {{screeningSummary}}"
                className="w-full bg-white border border-slate-300 rounded-xl p-3 text-slate-800 outline-none focus:ring-2 focus:ring-emerald-500 font-mono text-[11px]"
              />
              <div className="flex flex-wrap items-center gap-1 mt-1.5">
                <span className="text-[10px] font-bold text-slate-500 mr-1">Pembolehubah:</span>
                {[
                  '{{id}}',
                  '{{roomName}}',
                  '{{date}}',
                  '{{time}}',
                  '{{applicantName}}',
                  '{{title}}',
                  '{{picName}}',
                  '{{screeningSummary}}',
                ].map((token) => (
                  <button
                    key={token}
                    type="button"
                    onClick={() =>
                      updateDraft((prev) => ({
                        ...prev,
                        picCommunication: {
                          ...prev.picCommunication,
                          messageTemplate: `${prev.picCommunication.messageTemplate || ''}${
                            prev.picCommunication.messageTemplate ? ' ' : ''
                          }${token}`,
                        },
                      }))
                    }
                    className="px-1.5 py-0.5 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded text-[10px] font-mono text-slate-700 cursor-pointer"
                  >
                    {token}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <p className="text-xs text-slate-500 italic">
            Komunikasi PIC dimatikan bagi ruang ini. Tiada butang WhatsApp PIC akan dipaparkan selepas tempahan disimpan.
          </p>
        )}
      </div>

      {/* Feedback & Action Buttons */}
      {feedback && (
        <div
          className={`p-3 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
        <button
          type="button"
          onClick={handleClearRoomConfig}
          disabled={isSaving}
          className="px-3.5 py-2 bg-slate-100 hover:bg-rose-50 text-slate-600 hover:text-rose-700 border border-slate-200 hover:border-rose-200 font-bold rounded-xl text-xs transition cursor-pointer disabled:opacity-50"
        >
          Nyahaktif &amp; Kosongkan Konfigurasi Ruang Ini
        </button>

        <button
          type="button"
          onClick={handleSave}
          disabled={isSaving}
          className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold rounded-xl text-xs shadow-md transition flex items-center gap-2 cursor-pointer disabled:opacity-50"
        >
          <Save className="w-4 h-4" />
          <span>{isSaving ? 'Menyimpan...' : 'Simpan Konfigurasi Ruang'}</span>
        </button>
      </div>
    </div>
  );
};
