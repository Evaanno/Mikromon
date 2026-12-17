import { useEffect, useRef, useState } from 'react';
import { Check, Trash2, Upload, X } from 'lucide-react';
import {
  TEMPLATE_COLOR_SWATCHES,
  createEmptyCustomTemplate,
  processLogoFileToDataUrl,
  sanitizeHexColor,
} from '../lib/voucherTemplates';
import type {
  CustomVoucherTemplate,
  HotspotProfile,
  HotspotUser,
  VoucherBorderStyle,
  VoucherDensity,
  VoucherHeaderStyle,
  VoucherLayoutType,
  VoucherRadiusStyle,
} from '../types/mikrotik';
import { MotionModal } from './MotionPrimitives';
import { VoucherCardPreview } from './VoucherCardPreview';

interface VoucherTemplateDesignerModalProps {
  open: boolean;
  mode?: 'create' | 'edit';
  editingTemplate: CustomVoucherTemplate | null;
  defaultLogoUrl?: string;
  sampleUser?: HotspotUser;
  sampleProfile?: HotspotProfile;
  hotspotName: string;
  dnsName: string;
  currency: string;
  onClose: () => void;
  onSave: (template: CustomVoucherTemplate) => void;
}

const LAYOUT_OPTIONS: Array<{ value: VoucherLayoutType; label: string }> = [
  { value: 'card-qr', label: 'QR Voucher Card' },
  { value: 'classic-box', label: 'Classic Mikhmon Box' },
  { value: 'header-banner', label: 'Accent Header Banner' },
  { value: 'ticket-stub', label: 'Perforated Ticket Stub' },
  { value: 'thermal-roll', label: 'Thermal 58/80mm Roll' },
  { value: 'compact-grid', label: 'Compact A4 Grid' },
  { value: 'minimal-mono', label: 'Minimal Ink-Saver' },
  { value: 'hospitality-pass', label: 'Cafe & Hotel Pass' },
];

export function VoucherTemplateDesignerModal({
  open,
  mode,
  editingTemplate,
  defaultLogoUrl = '',
  sampleUser,
  sampleProfile,
  hotspotName,
  dnsName,
  currency,
  onClose,
  onSave,
}: VoucherTemplateDesignerModalProps) {
  const effectiveMode = mode || (editingTemplate && !editingTemplate.isBuiltin ? 'edit' : 'create');
  const [draft, setDraft] = useState<CustomVoucherTemplate>(() => createEmptyCustomTemplate());
  const [previewMode, setPreviewMode] = useState<'vc' | 'up'>('vc');
  const [logoError, setLogoError] = useState<string | null>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setLogoError(null);
    if (editingTemplate) {
      setDraft({
        ...editingTemplate,
        logoDataUrl: editingTemplate.logoDataUrl || defaultLogoUrl,
        showLogo: editingTemplate.showLogo ?? true,
        logoSize: editingTemplate.logoSize ?? 26,
        isBuiltin: Boolean(editingTemplate.isBuiltin),
      });
    } else {
      setDraft(
        createEmptyCustomTemplate({
          name: 'My Custom Voucher',
          brandTitle: hotspotName,
          footerNote: `http://${dnsName}`,
          logoDataUrl: defaultLogoUrl,
          showLogo: Boolean(defaultLogoUrl),
          logoSize: 26,
        })
      );
    }
  }, [open, editingTemplate, hotspotName, dnsName, defaultLogoUrl]);

  const fallbackUser: HotspotUser = sampleUser || {
    id: 'preview-1',
    server: 'hotspot1',
    name: 'vc-8492k',
    password: previewMode === 'vc' ? 'vc-8492k' : 'p94x21',
    profile: sampleProfile?.name || '24H-10Mbps',
    macAddress: '',
    uptime: '0s',
    limitUptime: '1d',
    limitBytesTotal: 0,
    bytesIn: 0,
    bytesOut: 0,
    comment: 'batch-preview',
    disabled: false,
    createdAt: '',
  };

  const previewUser: HotspotUser =
    previewMode === 'up' && fallbackUser.name === fallbackUser.password
      ? { ...fallbackUser, password: 'px-4821' }
      : previewMode === 'vc'
      ? { ...fallbackUser, password: fallbackUser.name }
      : fallbackUser;

  const previewProfile: HotspotProfile = sampleProfile || {
    id: 'prof-preview',
    name: previewUser.profile || '24H-10Mbps',
    addressPool: 'hs-pool-1',
    sharedUsers: 1,
    rateLimit: '10M/10M',
    parentQueue: 'none',
    expiredMode: 'rem',
    validity: '1d',
    price: 1.5,
    sellingPrice: 2.0,
    lockUser: true,
    lockServer: false,
    onLoginScript: '',
    onLogoutScript: '',
    userCount: 0,
    activeCount: 0,
  };

  const handleLogoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLogoError(null);
    try {
      const dataUrl = await processLogoFileToDataUrl(file);
      setDraft((prev) => ({ ...prev, logoDataUrl: dataUrl, showLogo: true }));
    } catch (err) {
      setLogoError(err instanceof Error ? err.message : 'Unable to upload logo');
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      ...draft,
      name: draft.name.trim() || 'Custom Voucher',
      description: draft.description.trim() || 'Custom voucher template',
      accentColor: sanitizeHexColor(draft.accentColor),
      isBuiltin: Boolean(draft.isBuiltin),
    });
  };

  return (
    <MotionModal
      open={open}
      onBackdropClick={onClose}
      backdropClassName="no-print fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/65 backdrop-blur-xs"
      panelClassName="w-full max-w-5xl max-h-[92vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl overflow-hidden flex flex-col shadow-xl"
    >
        <div className="px-5 sm:px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
          <div className="min-w-0 pr-2">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white truncate">
              {effectiveMode === 'edit' && editingTemplate
                ? `Edit Template · ${editingTemplate.name}`
                : 'Create Voucher Template Design'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Design layout, cut borders, colors, QR sizing, and printed fields with live preview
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

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-12">
          {/* Left: Designer Controls */}
          <div className="lg:col-span-7 p-5 sm:p-6 space-y-5 text-xs border-b lg:border-b-0 lg:border-r border-slate-100 dark:border-slate-800">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Template Name
                </label>
                <input
                  required
                  type="text"
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  placeholder="e.g. Cafe VIP Gold"
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Short Description
                </label>
                <input
                  type="text"
                  value={draft.description}
                  onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                  placeholder="2-column ticket with QR"
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Base Layout Structure
                </label>
                <select
                  value={draft.layout}
                  onChange={(e) => {
                    const nextLayout = e.target.value as VoucherLayoutType;
                    setDraft({
                      ...draft,
                      layout: nextLayout,
                      columns:
                        nextLayout === 'thermal-roll'
                          ? 1
                          : nextLayout === 'ticket-stub'
                          ? 2
                          : nextLayout === 'compact-grid'
                          ? 4
                          : draft.columns,
                    });
                  }}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  {LAYOUT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Print Grid Columns
                </label>
                <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  {([1, 2, 3, 4] as const).map((cols) => (
                    <button
                      key={cols}
                      type="button"
                      onClick={() => setDraft({ ...draft, columns: cols })}
                      className={`py-1 rounded font-mono font-medium transition-colors ${
                        draft.columns === cols
                          ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {cols} Col
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Accent Color */}
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Accent Color
              </label>
              <div className="flex flex-wrap items-center gap-2">
                {TEMPLATE_COLOR_SWATCHES.map((sw) => {
                  const active = draft.accentColor.toLowerCase() === sw.hex.toLowerCase();
                  return (
                    <button
                      key={sw.hex}
                      type="button"
                      title={sw.name}
                      onClick={() => setDraft({ ...draft, accentColor: sw.hex })}
                      className="w-7 h-7 rounded-md border border-slate-300 dark:border-slate-600 flex items-center justify-center transition-transform hover:scale-105"
                      style={{ backgroundColor: sw.hex }}
                    >
                      {active && <Check className="w-3.5 h-3.5 text-white" />}
                    </button>
                  );
                })}
                <div className="flex items-center gap-1.5 ml-1">
                  <input
                    type="color"
                    aria-label="Custom color picker"
                    value={sanitizeHexColor(draft.accentColor)}
                    onChange={(e) => setDraft({ ...draft, accentColor: e.target.value })}
                    className="w-8 h-8 p-0.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 cursor-pointer"
                  />
                  <input
                    type="text"
                    value={draft.accentColor}
                    onChange={(e) => setDraft({ ...draft, accentColor: e.target.value })}
                    className="w-24 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
              </div>
            </div>

            {/* Visual Style Row */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Header Fill
                </label>
                <select
                  value={draft.headerStyle}
                  onChange={(e) =>
                    setDraft({ ...draft, headerStyle: e.target.value as VoucherHeaderStyle })
                  }
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  <option value="plain">Plain White</option>
                  <option value="tinted">Soft Tint</option>
                  <option value="solid">Solid Accent</option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Cut Border
                </label>
                <select
                  value={draft.borderStyle}
                  onChange={(e) =>
                    setDraft({ ...draft, borderStyle: e.target.value as VoucherBorderStyle })
                  }
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  <option value="solid">Solid Line</option>
                  <option value="dashed">Dashed Cut</option>
                  <option value="dotted">Dotted Cut</option>
                  <option value="double">Double Frame</option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Corner Radius
                </label>
                <select
                  value={draft.radius}
                  onChange={(e) =>
                    setDraft({ ...draft, radius: e.target.value as VoucherRadiusStyle })
                  }
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  <option value="sharp">Sharp (0px)</option>
                  <option value="subtle">Subtle (4px)</option>
                  <option value="rounded">Rounded (8px)</option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Padding
                </label>
                <select
                  value={draft.density}
                  onChange={(e) =>
                    setDraft({ ...draft, density: e.target.value as VoucherDensity })
                  }
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  <option value="compact">Compact</option>
                  <option value="normal">Normal</option>
                  <option value="spacious">Spacious</option>
                </select>
              </div>
            </div>

            {/* Sizing & Copy */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Voucher Code Size
                </label>
                <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  {(
                    [
                      { key: 'sm', label: 'Small' },
                      { key: 'md', label: 'Medium' },
                      { key: 'lg', label: 'Large' },
                    ] as const
                  ).map((sz) => (
                    <button
                      key={sz.key}
                      type="button"
                      onClick={() => setDraft({ ...draft, codeSize: sz.key })}
                      className={`py-1 rounded font-medium transition-colors ${
                        draft.codeSize === sz.key
                          ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {sz.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  QR Code Size ({draft.qrSize}px)
                </label>
                <input
                  type="range"
                  min={48}
                  max={104}
                  step={4}
                  value={draft.qrSize}
                  onChange={(e) => setDraft({ ...draft, qrSize: Number(e.target.value) })}
                  className="w-full mt-2 accent-blue-600"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Default Brand Title
                </label>
                <input
                  type="text"
                  value={draft.brandTitle}
                  onChange={(e) => setDraft({ ...draft, brandTitle: e.target.value })}
                  placeholder={hotspotName}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  WiFi SSID Label (optional)
                </label>
                <input
                  type="text"
                  value={draft.ssidLabel}
                  onChange={(e) => setDraft({ ...draft, ssidLabel: e.target.value })}
                  placeholder="Guest-WiFi-5G"
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Header Instruction
                </label>
                <input
                  type="text"
                  value={draft.headerNote}
                  onChange={(e) => setDraft({ ...draft, headerNote: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Footer / Portal Text
                </label>
                <input
                  type="text"
                  value={draft.footerNote}
                  onChange={(e) => setDraft({ ...draft, footerNote: e.target.value })}
                  placeholder={`http://${dnsName}`}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>
            </div>

            {/* Field Visibility Toggles */}
            <div>
              <div className="font-medium text-slate-700 dark:text-slate-300 mb-2">
                Visible Voucher Fields
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-slate-700 dark:text-slate-300">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.showQr}
                    onChange={(e) => setDraft({ ...draft, showQr: e.target.checked })}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  QR Login Code
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.showPrice}
                    onChange={(e) => setDraft({ ...draft, showPrice: e.target.checked })}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  Selling Price
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.showRateLimit}
                    onChange={(e) => setDraft({ ...draft, showRateLimit: e.target.checked })}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  Speed Limit
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.showValidity}
                    onChange={(e) => setDraft({ ...draft, showValidity: e.target.checked })}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  Validity
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.showProfile}
                    onChange={(e) => setDraft({ ...draft, showProfile: e.target.checked })}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  Profile Name
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.showSerial}
                    onChange={(e) => setDraft({ ...draft, showSerial: e.target.checked })}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  Serial (#1)
                </label>
              </div>
            </div>

            {/* ISP Logo Stamp */}
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  ISP Logo Stamp
                </span>
                <div className="flex items-center gap-2">
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                    onChange={handleLogoFileChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => logoInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {draft.logoDataUrl ? 'Replace Logo' : 'Upload ISP Logo'}
                  </button>
                  {draft.logoDataUrl && (
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({ ...prev, logoDataUrl: '', showLogo: false }))
                      }
                      className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remove
                    </button>
                  )}
                </div>
              </div>

              {logoError && (
                <div className="p-2 rounded border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300">
                  {logoError}
                </div>
              )}

              {draft.logoDataUrl && (
                <div className="flex flex-wrap items-center gap-4 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <img
                    src={draft.logoDataUrl}
                    alt="ISP Logo preview"
                    className="w-9 h-9 object-contain bg-white rounded border border-slate-200 p-0.5 shrink-0"
                  />
                  <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={draft.showLogo !== false}
                      onChange={(e) => setDraft({ ...draft, showLogo: e.target.checked })}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    Stamp Logo on Cards
                  </label>
                  <div className="flex items-center gap-2 flex-1 min-w-[140px]">
                    <span className="text-[11px] text-slate-500 whitespace-nowrap">
                      Size ({draft.logoSize ?? 26}px)
                    </span>
                    <input
                      type="range"
                      min={18}
                      max={38}
                      step={2}
                      value={draft.logoSize ?? 26}
                      onChange={(e) =>
                        setDraft({ ...draft, logoSize: Number(e.target.value) })
                      }
                      className="w-full accent-blue-600"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right: Live Preview Pane */}
          <div className="lg:col-span-5 p-6 bg-slate-100 dark:bg-slate-950 flex flex-col justify-between gap-4">
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Live Print Preview
                </span>
                <div className="flex items-center p-0.5 rounded-lg bg-slate-200 dark:bg-slate-800 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setPreviewMode('vc')}
                    className={`px-2.5 py-1 rounded-md font-medium ${
                      previewMode === 'vc'
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    PIN Mode
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewMode('up')}
                    className={`px-2.5 py-1 rounded-md font-medium ${
                      previewMode === 'up'
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    User + Pass
                  </button>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-white/80 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 flex items-center justify-center min-h-[260px]">
                <div
                  className={
                    draft.layout === 'thermal-roll'
                      ? 'w-[250px]'
                      : draft.layout === 'ticket-stub'
                      ? 'w-full max-w-[380px]'
                      : draft.columns === 4
                      ? 'w-full max-w-[235px]'
                      : 'w-full max-w-[330px]'
                  }
                >
                  <VoucherCardPreview
                    template={draft}
                    user={previewUser}
                    profile={previewProfile}
                    index={0}
                    dnsName={dnsName}
                    currency={currency}
                    brandTitleOverride={draft.brandTitle || hotspotName}
                    footerNoteOverride={draft.footerNote || `http://${dnsName}`}
                  />
                </div>
              </div>

              <div className="text-[11px] text-slate-500 dark:text-slate-400 space-y-1">
                <div>
                  Layout: <span className="font-medium text-slate-700 dark:text-slate-300">{LAYOUT_OPTIONS.find((l) => l.value === draft.layout)?.label}</span> · {draft.columns} column{draft.columns > 1 ? 's' : ''} per row
                </div>
                <div>
                  Saved custom templates stay stored in your browser for future voucher batches.
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-4 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] sm:min-h-[36px] px-4 text-xs rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[44px] sm:min-h-[36px] px-5 text-xs rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-medium"
              >
                {effectiveMode === 'edit' && editingTemplate
                  ? 'Save Template Changes'
                  : 'Save Template Design'}
              </button>
            </div>
          </div>
        </form>
    </MotionModal>
  );
}
