import React, { useState, useEffect } from 'react';
import {
  PriorPermissionModalConfig,
  Room,
  RoomRequirementConfig,
  ScreeningQuestion,
} from '../types';
import {
  buildPreBookingPicWhatsappUrl,
  normalizeWhatsappNumber,
  validatePositiveWholeNumber,
} from '../utils/screeningEngine';
import { WhatsAppIcon } from './WhatsAppIcon';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  ShieldCheck,
  X,
} from 'lucide-react';

interface PriorPermissionModalProps {
  room: Room;
  config: RoomRequirementConfig;
  question: ScreeningQuestion;
  modalConfig: PriorPermissionModalConfig;
  initialQuantity?: string;
  dateDisplay: string;
  timeDisplay: string;
  applicantName: string;
  purpose: string;
  notes?: string;
  onConfirm: (quantity: number) => void;
  onCancel: () => void;
}

export const PriorPermissionModal: React.FC<PriorPermissionModalProps> = ({
  room,
  config,
  question,
  modalConfig,
  initialQuantity = '',
  dateDisplay,
  timeDisplay,
  applicantName,
  purpose,
  notes,
  onConfirm,
  onCancel,
}) => {
  const [quantityInput, setQuantityInput] = useState<string>(initialQuantity);
  const [hasInteracted, setHasInteracted] = useState<boolean>(Boolean(initialQuantity));
  const [picNotice, setPicNotice] = useState<string | null>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [onCancel]);

  const qtyValidation = validatePositiveWholeNumber(quantityInput);
  const hasValidPicPhone =
    Boolean(config.picCommunication?.enabled) &&
    normalizeWhatsappNumber(config.picCommunication?.picWhatsapp).length >= 8;

  const picWhatsappData =
    hasValidPicPhone && qtyValidation.valid && qtyValidation.value !== undefined
      ? buildPreBookingPicWhatsappUrl({
          config,
          question,
          modalConfig,
          requestedQuantity: qtyValidation.value,
          roomName: `${room.name} (${room.code})`,
          dateDisplay,
          timeDisplay,
          applicantName,
          purpose,
          notes,
        })
      : null;

  const handleConfirmClick = () => {
    setHasInteracted(true);
    if (!qtyValidation.valid || qtyValidation.value === undefined) return;
    onConfirm(qtyValidation.value);
  };

  const handlePicClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (!picWhatsappData) {
      e.preventDefault();
      setHasInteracted(true);
      setPicNotice(
        qtyValidation.error ||
          'Sila masukkan kuantiti nombor bulat positif terlebih dahulu sebelum menghubungi PIC.'
      );
      return;
    }
    setPicNotice(null);
  };

  const picBtnLabel = (modalConfig.picButtonLabel || '').trim() || 'Hubungi PIC';
  const confirmBtnLabel = (modalConfig.confirmButtonLabel || '').trim() || 'Sudah dan teruskan';

  return (
    <div
      className="fixed inset-0 bg-slate-950/80 backdrop-blur-xs z-[60] flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="prior-permission-modal-title"
    >
      <div className="bg-white rounded-2xl sm:rounded-3xl max-w-md w-full p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4 my-auto animate-in fade-in zoom-in duration-150">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-amber-700">
              Keperluan Kebenaran Awal
            </span>
            <h4
              id="prior-permission-modal-title"
              className="text-base font-extrabold text-slate-900 leading-snug mt-0.5"
            >
              {question.prompt}
            </h4>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {room.name} • {dateDisplay} ({timeDisplay})
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="text-slate-400 hover:text-slate-600 p-1 rounded-full hover:bg-slate-100 transition cursor-pointer shrink-0"
            title="Tutup"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Warning / Remark */}
        <div className="bg-amber-50 border-2 border-amber-300 rounded-xl p-3.5 flex items-start gap-2.5 text-amber-950">
          <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <p className="text-xs font-bold leading-relaxed">{modalConfig.warningText}</p>
        </div>

        {/* Quantity Input (Positive whole number) */}
        <div className="space-y-1.5">
          <label
            htmlFor="prior-permission-quantity-input"
            className="block text-xs font-extrabold text-slate-800"
          >
            {modalConfig.quantityLabel || 'Kuantiti Diperlukan'}
            <span className="text-rose-600 ml-1">*</span>
          </label>
          <div className="flex items-center gap-2">
            <input
              id="prior-permission-quantity-input"
              type="text"
              inputMode="numeric"
              value={quantityInput}
              onChange={(e) => {
                setQuantityInput(e.target.value);
                setHasInteracted(true);
                setPicNotice(null);
              }}
              placeholder={modalConfig.quantityPlaceholder || 'Contoh: 20'}
              className={`flex-1 bg-slate-50 border rounded-xl px-3.5 py-2.5 text-sm font-bold text-slate-900 outline-none focus:ring-2 ${
                hasInteracted && !qtyValidation.valid
                  ? 'border-rose-400 bg-rose-50/40 focus:ring-rose-500'
                  : 'border-slate-300 focus:ring-indigo-500 focus:bg-white'
              }`}
              autoFocus
            />
            {modalConfig.quantityUnit && (
              <span className="px-3 py-2.5 bg-slate-100 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 shrink-0">
                {modalConfig.quantityUnit}
              </span>
            )}
          </div>
          {hasInteracted && !qtyValidation.valid && (
            <p className="text-[11px] font-semibold text-rose-600">
              {qtyValidation.error}
            </p>
          )}
        </div>

        {/* PIC WhatsApp Action */}
        {hasValidPicPhone && (
          <div className="bg-emerald-50/80 border border-emerald-200 rounded-xl p-3.5 space-y-2">
            <div className="text-[11px] text-emerald-950 leading-relaxed">
              <strong className="block text-emerald-900">
                PIC: {config.picCommunication.picName}
              </strong>
              <span>
                Tekan butang di bawah untuk membuka WhatsApp bersama maklumat tempahan dan kuantiti, kemudian tekan <strong>Hantar</strong> secara manual.
              </span>
            </div>

            <a
              href={picWhatsappData?.whatsappUrl || '#'}
              target={picWhatsappData ? '_blank' : undefined}
              rel={picWhatsappData ? 'noopener noreferrer' : undefined}
              onClick={handlePicClick}
              className={`w-full font-extrabold py-2.5 px-4 rounded-xl transition flex items-center justify-center gap-2 text-xs shadow-sm ${
                picWhatsappData
                  ? 'bg-[#25D366] hover:bg-[#20bd5a] text-white active:scale-98 cursor-pointer'
                  : 'bg-emerald-600/80 hover:bg-emerald-600 text-white cursor-pointer'
              }`}
            >
              <WhatsAppIcon className="w-4 h-4 shrink-0" />
              <span>{picBtnLabel}</span>
              <ExternalLink className="w-3.5 h-3.5 text-white/90" />
            </a>

            {picNotice && (
              <p className="text-[11px] font-semibold text-rose-600">{picNotice}</p>
            )}
          </div>
        )}

        {/* Self-Declaration & Confirmation */}
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3">
          <div className="flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="text-xs font-extrabold text-slate-900">
                {modalConfig.declarationQuestion}
              </p>
              <p className="text-[10.5px] text-slate-500 leading-relaxed">
                Pengesahan ini direkodkan sebagai pengakuan pemohon. Pemohon bertanggungjawab mendapatkan kebenaran pihak berkaitan sebelum penggunaan ruang.
              </p>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onCancel}
              className="px-3.5 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 font-bold rounded-xl text-xs transition cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={!qtyValidation.valid}
              onClick={handleConfirmClick}
              className="flex-1 py-2.5 px-4 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed text-white font-extrabold rounded-xl text-xs shadow-sm transition flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{confirmBtnLabel}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
