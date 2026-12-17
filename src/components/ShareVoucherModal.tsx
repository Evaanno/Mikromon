import { useEffect, useState } from 'react';
import {
  Download,
  FileText,
  Image as ImageIcon,
  Share2,
  X,
} from 'lucide-react';
import {
  renderVoucherPdfBlob,
  renderVoucherPngBlob,
  shareVoucherFile,
  triggerBlobDownload,
  type VoucherExportOptions,
  type VoucherRenderItem,
} from '../lib/voucherExport';
import { MotionModal } from './MotionPrimitives';
import { VoucherCardPreview } from './VoucherCardPreview';

interface ShareVoucherModalProps {
  open: boolean;
  items: VoucherRenderItem[];
  exportOptions: VoucherExportOptions;
  onClose: () => void;
}

export function ShareVoucherModal({
  open,
  items,
  exportOptions,
  onClose,
}: ShareVoucherModalProps) {
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [displayItems, setDisplayItems] = useState<VoucherRenderItem[]>(items);

  useEffect(() => {
    if (open && items.length > 0) {
      setDisplayItems(items);
      setStatusMessage(null);
    }
  }, [open, items]);

  const activeItems = items.length > 0 ? items : displayItems;
  const isOpen = open && items.length > 0;
  const isSingle = activeItems.length === 1;
  const first = activeItems[0];
  const baseName = first
    ? isSingle
      ? `voucher-${first.user.name}`
      : `vouchers-${activeItems.length}-${new Date().toISOString().slice(0, 10)}`
    : 'vouchers';

  const handleDownloadPng = async () => {
    setBusyAction('dl-png');
    setStatusMessage(null);
    try {
      const blob = await renderVoucherPngBlob(items, exportOptions);
      triggerBlobDownload(blob, `${baseName}.png`);
      setStatusMessage(`Downloaded ${baseName}.png`);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Failed to export PNG');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadPdf = async () => {
    setBusyAction('dl-pdf');
    setStatusMessage(null);
    try {
      const blob = await renderVoucherPdfBlob(items, exportOptions);
      triggerBlobDownload(blob, `${baseName}.pdf`);
      setStatusMessage(`Downloaded ${baseName}.pdf`);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Failed to export PDF');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSharePng = async () => {
    setBusyAction('share-png');
    setStatusMessage(null);
    try {
      const blob = await renderVoucherPngBlob(items, exportOptions);
      const outcome = await shareVoucherFile(
        blob,
        `${baseName}.png`,
        `${exportOptions.brandTitle} WiFi Voucher`
      );
      if (outcome === 'shared') {
        setStatusMessage('Shared voucher PNG via system share sheet.');
      } else if (outcome === 'fallback-downloaded') {
        setStatusMessage(
          'Browser file-sharing is unavailable here, so the PNG was downloaded for manual sharing.'
        );
      }
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Unable to share PNG');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSharePdf = async () => {
    setBusyAction('share-pdf');
    setStatusMessage(null);
    try {
      const blob = await renderVoucherPdfBlob(items, exportOptions);
      const outcome = await shareVoucherFile(
        blob,
        `${baseName}.pdf`,
        `${exportOptions.brandTitle} WiFi Voucher PDF`
      );
      if (outcome === 'shared') {
        setStatusMessage('Shared voucher PDF via system share sheet.');
      } else if (outcome === 'fallback-downloaded') {
        setStatusMessage(
          'Browser file-sharing is unavailable here, so the PDF was downloaded for manual sharing.'
        );
      }
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Unable to share PDF');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <MotionModal
      open={isOpen}
      onBackdropClick={onClose}
      backdropClassName="no-print fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/65 backdrop-blur-xs"
      panelClassName="w-full max-w-2xl max-h-[92vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl overflow-hidden flex flex-col shadow-xl"
    >
      {first && (
        <>
        <div className="px-5 sm:px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
          <div className="min-w-0 pr-2">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white truncate">
              {isSingle
                ? `Share & Download Voucher · ${first.user.name}`
                : `Share & Download ${activeItems.length} Vouchers`}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Export or share as high-resolution PNG image or print-ready PDF document
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 sm:p-6 overflow-y-auto space-y-5 text-xs">
          {/* Card Preview */}
          <div className="p-4 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col items-center gap-2">
            <div className="w-full max-w-[340px]">
              <VoucherCardPreview
                template={exportOptions.template}
                user={first.user}
                profile={first.profile}
                index={first.index}
                dnsName={exportOptions.dnsName}
                currency={exportOptions.currency}
                brandTitleOverride={exportOptions.brandTitle}
                ssidOverride={exportOptions.ssidLabel}
                headerNoteOverride={exportOptions.headerNote}
                footerNoteOverride={exportOptions.footerNote}
                logoDataUrlOverride={exportOptions.logoDataUrl}
                showLogoOverride={exportOptions.showLogo}
                logoSizeOverride={exportOptions.logoSize}
              />
            </div>
            {!isSingle && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Showing card 1 of {activeItems.length} · Full PDF includes all {activeItems.length} vouchers (PNG batch includes up to 48)
              </p>
            )}
          </div>

          {/* Share & Download Buttons */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={handleSharePng}
              className="inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-medium transition-colors disabled:opacity-60 whitespace-nowrap"
            >
              <Share2 className="w-4 h-4" />
              {busyAction === 'share-png' ? 'Preparing PNG...' : 'Share as PNG Image'}
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={handleSharePdf}
              className="inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 font-medium transition-colors disabled:opacity-60 whitespace-nowrap"
            >
              <Share2 className="w-4 h-4" />
              {busyAction === 'share-pdf' ? 'Preparing PDF...' : 'Share as PDF Document'}
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={handleDownloadPng}
              className="inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium transition-colors disabled:opacity-60 whitespace-nowrap"
            >
              <ImageIcon className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              {busyAction === 'dl-png' ? 'Rendering PNG...' : 'Download PNG'}
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={handleDownloadPdf}
              className="inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium transition-colors disabled:opacity-60 whitespace-nowrap"
            >
              <FileText className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              {busyAction === 'dl-pdf' ? 'Generating PDF...' : 'Download PDF'}
            </button>
          </div>

          {statusMessage && (
            <div className="p-3 rounded-lg border border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-300">
              {statusMessage}
            </div>
          )}
        </div>

        <div className="px-5 sm:px-6 py-3.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs shrink-0">
          <span className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
            <Download className="w-3.5 h-3.5" />
            High-DPI white-paper export
          </span>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] sm:min-h-[36px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-medium"
          >
            Done
          </button>
        </div>
        </>
      )}
    </MotionModal>
  );
}
