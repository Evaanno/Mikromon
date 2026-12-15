import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Copy,
  Download,
  Edit3,
  FileText,
  Globe,
  Image as ImageIcon,
  Palette,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Share2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { mikrotikApi } from '../lib/api';
import { downloadCsv } from '../lib/format';
import {
  renderVoucherPdfBlob,
  renderVoucherPngBlob,
  triggerBlobDownload,
  type VoucherExportOptions,
  type VoucherRenderItem,
} from '../lib/voucherExport';
import {
  BUILTIN_VOUCHER_TEMPLATES,
  createEmptyCustomTemplate,
  loadRouterLogo,
  loadVoucherTemplatesGallery,
  processLogoFileToDataUrl,
  resetVoucherTemplatesGallery,
  saveRouterLogo,
  saveVoucherTemplatesGallery,
} from '../lib/voucherTemplates';
import type {
  CustomVoucherTemplate,
  HotspotProfile,
  HotspotUser,
  RouterSession,
} from '../types/mikrotik';
import { ShareVoucherModal } from './ShareVoucherModal';
import { VoucherCardPreview } from './VoucherCardPreview';
import { VoucherTemplateDesignerModal } from './VoucherTemplateDesignerModal';

interface VoucherStudioViewProps {
  session: RouterSession;
  initialSelection: HotspotUser[] | null;
  onClearInitialSelection: () => void;
  onSessionUpdated?: () => Promise<void> | void;
}

function getLocalDateWithOffset(daysOffset = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function VoucherStudioView({
  session,
  initialSelection,
  onClearInitialSelection,
  onSessionUpdated,
}: VoucherStudioViewProps) {
  const [allUsers, setAllUsers] = useState<HotspotUser[]>([]);
  const [profiles, setProfiles] = useState<HotspotProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [batchFilter, setBatchFilter] = useState<string>('unused');
  const [profileFilter, setProfileFilter] = useState<string>('all');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');

  const [allTemplates, setAllTemplates] = useState<CustomVoucherTemplate[]>(() =>
    loadVoucherTemplatesGallery()
  );
  const [activeTemplateId, setActiveTemplateId] = useState<string>(
    () => loadVoucherTemplatesGallery()[0]?.id || 'builtin-qr'
  );
  const [designerOpen, setDesignerOpen] = useState(false);
  const [designerMode, setDesignerMode] = useState<'create' | 'edit'>('create');
  const [editingTemplate, setEditingTemplate] = useState<CustomVoucherTemplate | null>(null);
  const [shareItems, setShareItems] = useState<VoucherRenderItem[] | null>(null);
  const [exportBusy, setExportBusy] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [detectingDns, setDetectingDns] = useState(false);

  // Live session overrides (for quick text & visibility tweaks on any template)
  const [brandTitle, setBrandTitle] = useState(session.hotspotName || 'MetroWave Hotspot');
  const [ssidLabel, setSsidLabel] = useState('');
  const [headerNote, setHeaderNote] = useState('Connect to WiFi & scan or enter PIN');
  const [footerNote, setFooterNote] = useState(`Login portal: http://${session.dnsName}`);
  const [showQr, setShowQr] = useState(true);
  const [showPrice, setShowPrice] = useState(true);
  const [showRateLimit, setShowRateLimit] = useState(true);
  const [showValidity, setShowValidity] = useState(true);
  const [showProfile, setShowProfile] = useState(true);
  const [showSerial, setShowSerial] = useState(true);
  const [logoDataUrl, setLogoDataUrl] = useState<string>(() => loadRouterLogo(session.id));
  const [showLogo, setShowLogo] = useState<boolean>(() => Boolean(loadRouterLogo(session.id)));
  const [logoSize, setLogoSize] = useState<number>(26);
  const logoInputRef = useRef<HTMLInputElement>(null);

  const hasBuiltinModifications = useMemo(
    () =>
      BUILTIN_VOUCHER_TEMPLATES.some((b) => {
        const current = allTemplates.find((t) => t.id === b.id);
        return !current || JSON.stringify(current) !== JSON.stringify(b);
      }),
    [allTemplates]
  );

  const activeTemplate = useMemo(
    () => allTemplates.find((t) => t.id === activeTemplateId) || allTemplates[0] || BUILTIN_VOUCHER_TEMPLATES[0],
    [allTemplates, activeTemplateId]
  );

  const applyTemplateDefaults = (tpl: CustomVoucherTemplate) => {
    setActiveTemplateId(tpl.id);
    setBrandTitle(tpl.brandTitle || session.hotspotName || 'MetroWave Hotspot');
    setSsidLabel(tpl.ssidLabel || '');
    setHeaderNote(tpl.headerNote || 'Connect to WiFi & scan or enter PIN');
    setFooterNote(tpl.footerNote || `Login portal: http://${session.dnsName}`);
    setShowQr(tpl.showQr);
    setShowPrice(tpl.showPrice);
    setShowRateLimit(tpl.showRateLimit);
    setShowValidity(tpl.showValidity);
    setShowProfile(tpl.showProfile);
    setShowSerial(tpl.showSerial);
    if (tpl.logoDataUrl) {
      setLogoDataUrl(tpl.logoDataUrl);
      setShowLogo(tpl.showLogo !== false);
      setLogoSize(tpl.logoSize ?? 26);
    } else {
      const routerLogo = loadRouterLogo(session.id);
      if (routerLogo) {
        setLogoDataUrl(routerLogo);
        setShowLogo(true);
      }
      setLogoSize(tpl.logoSize ?? 26);
    }
  };

  useEffect(() => {
    setBrandTitle(session.hotspotName || 'MetroWave Hotspot');
    setFooterNote(`Login portal: http://${session.dnsName}`);
    const savedLogo = loadRouterLogo(session.id);
    setLogoDataUrl(savedLogo);
    setShowLogo(Boolean(savedLogo));
  }, [session.id, session.hotspotName, session.dnsName]);

  const loadData = async () => {
    setLoading(true);
    try {
      const [uRes, pRes] = await Promise.all([
        mikrotikApi.getUsers(session.id),
        mikrotikApi.getProfiles(session.id),
      ]);
      setAllUsers(uRes.users);
      setProfiles(pRes.profiles);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [session.id]);

  const profileMap = useMemo(() => {
    const map = new Map<string, HotspotProfile>();
    for (const p of profiles) map.set(p.name, p);
    return map;
  }, [profiles]);

  const batches = useMemo(() => {
    const set = new Set(allUsers.map((u) => u.comment).filter(Boolean));
    return Array.from(set);
  }, [allUsers]);

  const printableVouchers = useMemo(() => {
    if (initialSelection && initialSelection.length > 0) {
      return initialSelection;
    }
    return allUsers.filter((u) => {
      if (u.disabled) return false;
      if (profileFilter !== 'all' && u.profile !== profileFilter) return false;
      if (batchFilter === 'unused') {
        if (!(u.uptime === '00:00:00' || u.uptime === '0s' || u.uptime === '')) {
          return false;
        }
      } else if (batchFilter !== 'all' && u.comment !== batchFilter) {
        return false;
      }
      if (dateFrom && (!u.createdAt || u.createdAt < dateFrom)) return false;
      if (dateTo && (!u.createdAt || u.createdAt > dateTo)) return false;
      return true;
    });
  }, [allUsers, initialSelection, batchFilter, profileFilter, dateFrom, dateTo]);

  const todayDate = getLocalDateWithOffset(0);
  const yesterdayDate = getLocalDateWithOffset(-1);
  const sevenDaysAgoDate = getLocalDateWithOffset(-6);
  const hasDateFilter = Boolean(dateFrom || dateTo);
  const isTodayActive = dateFrom === todayDate && dateTo === todayDate;
  const isYesterdayActive = dateFrom === yesterdayDate && dateTo === yesterdayDate;
  const isLast7Active = dateFrom === sevenDaysAgoDate && dateTo === todayDate;

  const effectiveTemplate: CustomVoucherTemplate = useMemo(
    () => ({
      ...activeTemplate,
      brandTitle,
      ssidLabel,
      headerNote,
      footerNote,
      logoDataUrl,
      showLogo,
      logoSize,
      showQr,
      showPrice,
      showRateLimit,
      showValidity,
      showProfile,
      showSerial,
    }),
    [
      activeTemplate,
      brandTitle,
      ssidLabel,
      headerNote,
      footerNote,
      logoDataUrl,
      showLogo,
      logoSize,
      showQr,
      showPrice,
      showRateLimit,
      showValidity,
      showProfile,
      showSerial,
    ]
  );

  const handlePrint = () => {
    window.print();
  };

  const handleDetectDns = async () => {
    setDetectingDns(true);
    setExportNotice(null);
    try {
      const res = await mikrotikApi.detectHotspotConfig({ sessionId: session.id });
      const detected = (res.detectedDnsName || '').trim();
      if (detected) {
        setFooterNote(`Login portal: http://${detected}`);
        if (detected !== session.dnsName) {
          await mikrotikApi.updateSession(session.id, { dnsName: detected });
          await onSessionUpdated?.();
        }
        setExportNotice(`Synced Hotspot Server Profile DNS: ${detected}`);
      } else {
        setExportNotice('No custom dns-name configured on router Hotspot Server Profiles.');
      }
    } catch (err) {
      setExportNotice(
        err instanceof Error ? err.message : 'Failed to detect Hotspot Server Profile DNS'
      );
    } finally {
      setDetectingDns(false);
    }
  };

  const exportOptions: VoucherExportOptions = useMemo(
    () => ({
      template: effectiveTemplate,
      dnsName: session.dnsName,
      currency: session.currency,
      brandTitle,
      ssidLabel,
      headerNote,
      footerNote,
      logoDataUrl,
      showLogo,
      logoSize,
    }),
    [
      effectiveTemplate,
      session.dnsName,
      session.currency,
      brandTitle,
      ssidLabel,
      headerNote,
      footerNote,
      logoDataUrl,
      showLogo,
      logoSize,
    ]
  );

  const printableItems: VoucherRenderItem[] = useMemo(
    () =>
      printableVouchers.map((u, idx) => ({
        user: u,
        profile: profileMap.get(u.profile),
        index: idx,
      })),
    [printableVouchers, profileMap]
  );

  const handleDownloadBatchPng = async (itemsToExport = printableItems) => {
    if (itemsToExport.length === 0) return;
    setExportBusy('png');
    setExportNotice(null);
    try {
      const blob = await renderVoucherPngBlob(itemsToExport, exportOptions);
      const name =
        itemsToExport.length === 1
          ? `voucher-${itemsToExport[0].user.name}.png`
          : `vouchers-${session.sessionName}-${new Date().toISOString().slice(0, 10)}.png`;
      triggerBlobDownload(blob, name);
      setExportNotice(`Downloaded ${name}`);
    } catch (err) {
      setExportNotice(err instanceof Error ? err.message : 'PNG download failed');
    } finally {
      setExportBusy(null);
    }
  };

  const handleDownloadBatchPdf = async (itemsToExport = printableItems) => {
    if (itemsToExport.length === 0) return;
    setExportBusy('pdf');
    setExportNotice(null);
    try {
      const blob = await renderVoucherPdfBlob(itemsToExport, exportOptions);
      const name =
        itemsToExport.length === 1
          ? `voucher-${itemsToExport[0].user.name}.pdf`
          : `vouchers-${session.sessionName}-${new Date().toISOString().slice(0, 10)}.pdf`;
      triggerBlobDownload(blob, name);
      setExportNotice(`Downloaded ${name}`);
    } catch (err) {
      setExportNotice(err instanceof Error ? err.message : 'PDF download failed');
    } finally {
      setExportBusy(null);
    }
  };

  const handleCopySingle = async (item: VoucherRenderItem) => {
    const isPin = item.user.name === item.user.password;
    const text = isPin
      ? item.user.name
      : `Username: ${item.user.name} | Password: ${item.user.password}`;
    try {
      await navigator.clipboard.writeText(text);
      setExportNotice(`Copied voucher ${item.user.name} credentials.`);
    } catch {
      setExportNotice('Clipboard write blocked by browser permissions.');
    }
  };

  const handleExportCsv = () => {
    downloadCsv(
      `vouchers-${session.sessionName}-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'Username',
        'Password',
        'Profile',
        'Rate Limit',
        'Validity',
        'Price',
        'Created Date',
        'Batch Comment',
        'Login URL',
      ],
      printableVouchers.map((u) => {
        const p = profileMap.get(u.profile);
        return [
          u.name,
          u.password,
          u.profile,
          p?.rateLimit || '',
          u.limitUptime || p?.validity || '',
          p ? p.sellingPrice : 0,
          u.createdAt || '',
          u.comment,
          `http://${session.dnsName}/login?username=${encodeURIComponent(
            u.name
          )}&password=${encodeURIComponent(u.password)}`,
        ];
      })
    );
  };

  const handleSaveTemplate = (saved: CustomVoucherTemplate) => {
    setAllTemplates((prev) => {
      const exists = prev.some((t) => t.id === saved.id);
      const next = exists
        ? prev.map((t) => (t.id === saved.id ? saved : t))
        : [...prev, saved];
      saveVoucherTemplatesGallery(next);
      return next;
    });
    setDesignerOpen(false);
    setEditingTemplate(null);
    applyTemplateDefaults(saved);
    setExportNotice(`Saved template "${saved.name}".`);
  };

  const handleDeleteTemplate = (id: string) => {
    const target = allTemplates.find((t) => t.id === id);
    const next = allTemplates.filter((t) => t.id !== id);
    saveVoucherTemplatesGallery(next);
    setAllTemplates(next);
    if (activeTemplateId === id) {
      applyTemplateDefaults(next[0] || BUILTIN_VOUCHER_TEMPLATES[0]);
    }
    if (target) {
      setExportNotice(`Deleted template "${target.name}".`);
    }
  };

  const handleResetDefaultTemplates = () => {
    const restored = resetVoucherTemplatesGallery();
    setAllTemplates(restored);
    applyTemplateDefaults(restored[0] || BUILTIN_VOUCHER_TEMPLATES[0]);
    setExportNotice('Restored all default template designs.');
  };

  const handleCloneAsNew = (tpl: CustomVoucherTemplate) => {
    const cloned = createEmptyCustomTemplate({
      ...tpl,
      brandTitle,
      ssidLabel,
      headerNote,
      footerNote,
      logoDataUrl,
      showLogo,
      logoSize,
      showQr,
      showPrice,
      showRateLimit,
      showValidity,
      showProfile,
      showSerial,
    });
    setDesignerMode('create');
    setEditingTemplate(cloned);
    setDesignerOpen(true);
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setExportNotice(null);
    try {
      const processed = await processLogoFileToDataUrl(file);
      setLogoDataUrl(processed);
      setShowLogo(true);
      saveRouterLogo(session.id, processed);
      setExportNotice('ISP logo stamped onto voucher templates.');
    } catch (err) {
      setExportNotice(err instanceof Error ? err.message : 'Unable to process logo image');
    }
  };

  const handleRemoveLogo = () => {
    setLogoDataUrl('');
    setShowLogo(false);
    saveRouterLogo(session.id, '');
    setExportNotice('Removed custom ISP logo stamp.');
  };

  const gridClass =
    effectiveTemplate.columns === 1 || effectiveTemplate.layout === 'thermal-roll'
      ? 'flex flex-col items-center gap-3 max-w-[300px] mx-auto'
      : effectiveTemplate.columns === 2
      ? 'grid grid-cols-1 sm:grid-cols-2 gap-4'
      : effectiveTemplate.columns === 4
      ? 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5'
      : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4';

  const firstSampleUser = printableVouchers[0] || allUsers[0];
  const firstSampleProfile = firstSampleUser ? profileMap.get(firstSampleUser.profile) : profiles[0];

  return (
    <div className="space-y-6">
      {/* Controls Header (hidden during print) */}
      <div className="no-print space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold text-slate-900 dark:text-white tracking-tight">
              Voucher Studio &amp; Templates
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Choose from {BUILTIN_VOUCHER_TEMPLATES.length} built-in print layouts or create custom voucher templates with live Hotspot QR codes
            </p>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => {
                setDesignerMode('create');
                setEditingTemplate(null);
                setDesignerOpen(true);
              }}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Create Template
            </button>
            <button
              type="button"
              onClick={() => setShareItems(printableItems)}
              disabled={printableVouchers.length === 0}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <Share2 className="w-3.5 h-3.5" />
              Share
            </button>
            <button
              type="button"
              onClick={() => handleDownloadBatchPng()}
              disabled={printableVouchers.length === 0 || exportBusy !== null}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <ImageIcon className="w-3.5 h-3.5" />
              {exportBusy === 'png' ? 'Rendering PNG...' : 'Download PNG'}
            </button>
            <button
              type="button"
              onClick={() => handleDownloadBatchPdf()}
              disabled={printableVouchers.length === 0 || exportBusy !== null}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <FileText className="w-3.5 h-3.5" />
              {exportBusy === 'pdf' ? 'Rendering PDF...' : 'Download PDF'}
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={printableVouchers.length === 0}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>
            <button
              type="button"
              onClick={handlePrint}
              disabled={printableVouchers.length === 0}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-4 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <Printer className="w-3.5 h-3.5" />
              Print {printableVouchers.length}
            </button>
          </div>
        </div>

        {exportNotice && (
          <div className="p-3 text-xs rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 flex items-center justify-between">
            <span>{exportNotice}</span>
            <button
              type="button"
              onClick={() => setExportNotice(null)}
              className="text-xs underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Template Selector Gallery */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Palette className="w-4 h-4 text-slate-500" />
              <h2 className="text-xs font-semibold text-slate-900 dark:text-white">
                Template Designs ({allTemplates.length})
              </h2>
              {hasBuiltinModifications && (
                <button
                  type="button"
                  onClick={handleResetDefaultTemplates}
                  title="Restore default template designs"
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reset Defaults
                </button>
              )}
            </div>

            {initialSelection && initialSelection.length > 0 ? (
              <div className="flex items-center gap-2 text-xs">
                <span className="text-blue-600 dark:text-blue-400 font-medium">
                  Showing {initialSelection.length} selected/generated vouchers
                </span>
                <button
                  type="button"
                  onClick={onClearInitialSelection}
                  className="text-slate-500 hover:text-slate-900 dark:hover:text-white underline"
                >
                  Show all batches
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                <select
                  aria-label="Filter batch"
                  value={batchFilter}
                  onChange={(e) => setBatchFilter(e.target.value)}
                  className="flex-1 sm:flex-initial h-11 sm:h-9 px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100"
                >
                  <option value="unused">All Unused Vouchers</option>
                  <option value="all">All Enabled Users</option>
                  {batches.map((b) => (
                    <option key={b} value={b}>
                      Batch: {b}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter profile"
                  value={profileFilter}
                  onChange={(e) => setProfileFilter(e.target.value)}
                  className="flex-1 sm:flex-initial h-11 sm:h-9 px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100"
                >
                  <option value="all">All Profiles</option>
                  {profiles.map((p) => (
                    <option key={p.id} value={p.name}>
                      {p.name}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={loadData}
                  title="Reload vouchers"
                  className="inline-flex items-center justify-center gap-1 min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-[36px] px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            )}
          </div>

          {/* Created Date Range Filter Strip */}
          {!(initialSelection && initialSelection.length > 0) && (
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300 mr-1">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" />
                  Created Date:
                </span>

                <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  <button
                    type="button"
                    onClick={() => {
                      setDateFrom('');
                      setDateTo('');
                    }}
                    className={`min-h-[32px] px-2.5 text-[11px] font-medium rounded-md transition-colors ${
                      !hasDateFilter
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    All Dates
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDateFrom(todayDate);
                      setDateTo(todayDate);
                    }}
                    className={`min-h-[32px] px-2.5 text-[11px] font-medium rounded-md transition-colors ${
                      isTodayActive
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDateFrom(yesterdayDate);
                      setDateTo(yesterdayDate);
                    }}
                    className={`min-h-[32px] px-2.5 text-[11px] font-medium rounded-md transition-colors ${
                      isYesterdayActive
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    Yesterday
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDateFrom(sevenDaysAgoDate);
                      setDateTo(todayDate);
                    }}
                    className={`min-h-[32px] px-2.5 text-[11px] font-medium rounded-md transition-colors ${
                      isLast7Active
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    Last 7 Days
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                    <span>From</span>
                    <input
                      type="date"
                      aria-label="Created from date"
                      value={dateFrom}
                      max={dateTo || undefined}
                      onChange={(e) => setDateFrom(e.target.value)}
                      className="h-9 sm:h-8 px-2.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                    />
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                    <span>To</span>
                    <input
                      type="date"
                      aria-label="Created to date"
                      value={dateTo}
                      min={dateFrom || undefined}
                      onChange={(e) => setDateTo(e.target.value)}
                      className="h-9 sm:h-8 px-2.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                    />
                  </label>
                  {hasDateFilter && (
                    <button
                      type="button"
                      onClick={() => {
                        setDateFrom('');
                        setDateTo('');
                      }}
                      title="Clear date range filter"
                      className="inline-flex items-center gap-1 h-9 sm:h-8 px-2.5 text-[11px] font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <X className="w-3 h-3" />
                      Clear
                    </button>
                  )}
                </div>
              </div>

              <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {printableVouchers.length} {printableVouchers.length === 1 ? 'voucher' : 'vouchers'} ready
              </span>
            </div>
          )}

          {allTemplates.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center space-y-2.5 text-xs text-slate-500 dark:text-slate-400">
              <p>No template designs left in your gallery.</p>
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={handleResetDefaultTemplates}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Restore Default Templates
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDesignerMode('create');
                    setEditingTemplate(null);
                    setDesignerOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-medium"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Create Template
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {allTemplates.map((tpl) => {
                const selected = tpl.id === activeTemplate.id;
                return (
                  <div
                    key={tpl.id}
                    onClick={() => applyTemplateDefaults(tpl)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        applyTemplateDefaults(tpl);
                      }
                    }}
                    className={`group rounded-lg border p-3 text-left transition-all duration-200 cursor-pointer flex flex-col justify-between gap-2 hover:-translate-y-0.5 hover:shadow-sm ${
                      selected
                        ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40 shadow-2xs'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className="w-2.5 h-2.5 rounded-xs shrink-0"
                            style={{ backgroundColor: tpl.accentColor }}
                          />
                          <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                            {tpl.name}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">
                          {tpl.description}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-1.5 border-t border-slate-100 dark:border-slate-800/80 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="font-mono">
                        {tpl.columns} Col · {tpl.isBuiltin ? 'Preset' : 'Custom'}
                      </span>

                      <div
                        className="flex items-center gap-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          title="Clone & customize template"
                          aria-label={`Clone ${tpl.name}`}
                          onClick={() => handleCloneAsNew(tpl)}
                          className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-white"
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          title="Edit template"
                          aria-label={`Edit ${tpl.name}`}
                          onClick={() => {
                            setDesignerMode('edit');
                            setEditingTemplate(tpl);
                            setDesignerOpen(true);
                          }}
                          className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-slate-700 text-slate-500 hover:text-blue-600 dark:hover:text-blue-400"
                        >
                          <Edit3 className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          title="Delete template"
                          aria-label={`Delete ${tpl.name}`}
                          onClick={() => handleDeleteTemplate(tpl.id)}
                          className="p-1 rounded hover:bg-red-100 dark:hover:bg-red-950/60 text-slate-500 hover:text-red-600 dark:hover:text-red-400"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Quick Customization Strip */}
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Hotspot Brand Title
                </label>
                <input
                  type="text"
                  value={brandTitle}
                  onChange={(e) => setBrandTitle(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  WiFi SSID Label (optional)
                </label>
                <input
                  type="text"
                  value={ssidLabel}
                  onChange={(e) => setSsidLabel(e.target.value)}
                  placeholder="e.g. MetroWave-5G"
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Header Instruction
                </label>
                <input
                  type="text"
                  value={headerNote}
                  onChange={(e) => setHeaderNote(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block font-medium text-slate-700 dark:text-slate-300">
                    Footer / Portal URL
                  </label>
                  <button
                    type="button"
                    onClick={handleDetectDns}
                    disabled={detectingDns}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                  >
                    <Globe className="w-3 h-3" />
                    {detectingDns ? 'Detecting...' : 'Detect DNS'}
                  </button>
                </div>
                <input
                  type="text"
                  value={footerNote}
                  onChange={(e) => setFooterNote(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 text-xs text-slate-700 dark:text-slate-300">
              <div className="flex flex-wrap items-center gap-5">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showQr}
                    onChange={(e) => setShowQr(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  Include Login QR Code
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showPrice}
                    onChange={(e) => setShowPrice(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  Price
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showRateLimit}
                    onChange={(e) => setShowRateLimit(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  Speed Limit
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showValidity}
                    onChange={(e) => setShowValidity(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  Validity
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showProfile}
                    onChange={(e) => setShowProfile(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  Profile Name
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showSerial}
                    onChange={(e) => setShowSerial(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  Serial (#)
                </label>
              </div>

              <button
                type="button"
                onClick={() => handleCloneAsNew(activeTemplate)}
                className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                Save Current Tweaks as New Template
              </button>
            </div>

            {/* Custom ISP Logo Stamp Bar */}
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                  onChange={handleLogoUpload}
                  className="hidden"
                />
                {logoDataUrl ? (
                  <img
                    src={logoDataUrl}
                    alt="Uploaded ISP logo"
                    className="w-8 h-8 object-contain rounded border border-slate-200 dark:border-slate-700 bg-white p-0.5 shrink-0"
                  />
                ) : null}
                <button
                  type="button"
                  onClick={() => logoInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-[32px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {logoDataUrl ? 'Change ISP Logo' : 'Upload ISP Logo'}
                </button>
                {logoDataUrl && (
                  <>
                    <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300 min-h-[36px]">
                      <input
                        type="checkbox"
                        checked={showLogo}
                        onChange={(e) => setShowLogo(e.target.checked)}
                        className="w-4 h-4 rounded border-slate-300 text-blue-600"
                      />
                      Stamp Logo
                    </label>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] text-slate-500 whitespace-nowrap">
                        Logo Size ({logoSize}px)
                      </span>
                      <input
                        type="range"
                        min={18}
                        max={38}
                        step={2}
                        value={logoSize}
                        onChange={(e) => setLogoSize(Number(e.target.value))}
                        className="w-24 accent-blue-600"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleRemoveLogo}
                      className="inline-flex items-center gap-1 min-h-[44px] sm:min-h-[32px] px-2.5 rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 whitespace-nowrap"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remove
                    </button>
                  </>
                )}
              </div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                PNG, JPG, WebP, or SVG · Automatically stamped onto print, PNG, and PDF exports
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Printable Voucher Sheet */}
      <div className="print-only-container">
        {printableVouchers.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3 text-xs text-slate-500">
            <p>No vouchers match the selected batch, profile, or date range filter.</p>
            {(hasDateFilter || profileFilter !== 'all' || batchFilter !== 'unused') && (
              <button
                type="button"
                onClick={() => {
                  setDateFrom('');
                  setDateTo('');
                  setProfileFilter('all');
                  setBatchFilter('unused');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium"
              >
                Reset Filters
              </button>
            )}
          </div>
        ) : (
          <div className={gridClass}>
            {printableItems.map((item) => (
              <div
                key={item.user.id}
                className="w-full flex flex-col gap-1.5 transition-transform duration-200 hover:-translate-y-0.5"
              >
                <VoucherCardPreview
                  template={effectiveTemplate}
                  user={item.user}
                  profile={item.profile}
                  index={item.index}
                  dnsName={session.dnsName}
                  currency={session.currency}
                  brandTitleOverride={brandTitle}
                  ssidOverride={ssidLabel}
                  headerNoteOverride={headerNote}
                  footerNoteOverride={footerNote}
                  logoDataUrlOverride={logoDataUrl}
                  showLogoOverride={showLogo}
                  logoSizeOverride={logoSize}
                />
                <div className="no-print flex items-center justify-between gap-1.5 px-1 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="font-mono tabular-nums text-[10px] text-slate-400 dark:text-slate-500 truncate">
                    {item.user.createdAt || ''}
                  </span>
                  <div className="flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShareItems([item])}
                      className="inline-flex items-center justify-center flex-1 sm:flex-initial gap-1 min-h-[40px] sm:min-h-0 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      <Share2 className="w-3 h-3" />
                      Share
                    </button>
                    <button
                      type="button"
                      disabled={exportBusy !== null}
                      onClick={() => handleDownloadBatchPng([item])}
                      className="inline-flex items-center justify-center flex-1 sm:flex-initial gap-1 min-h-[40px] sm:min-h-0 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      <ImageIcon className="w-3 h-3" />
                      PNG
                    </button>
                    <button
                      type="button"
                      disabled={exportBusy !== null}
                      onClick={() => handleDownloadBatchPdf([item])}
                      className="inline-flex items-center justify-center flex-1 sm:flex-initial gap-1 min-h-[40px] sm:min-h-0 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      <FileText className="w-3 h-3" />
                      PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopySingle(item)}
                      className="inline-flex items-center justify-center flex-1 sm:flex-initial gap-1 min-h-[40px] sm:min-h-0 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      <Copy className="w-3 h-3" />
                      Copy
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <ShareVoucherModal
        open={Boolean(shareItems && shareItems.length > 0)}
        items={shareItems || []}
        exportOptions={exportOptions}
        onClose={() => setShareItems(null)}
      />

      <VoucherTemplateDesignerModal
        open={designerOpen}
        mode={designerMode}
        editingTemplate={editingTemplate}
        defaultLogoUrl={logoDataUrl}
        sampleUser={firstSampleUser}
        sampleProfile={firstSampleProfile}
        hotspotName={session.hotspotName || 'MetroWave Hotspot'}
        dnsName={session.dnsName}
        currency={session.currency}
        onClose={() => {
          setDesignerOpen(false);
          setEditingTemplate(null);
        }}
        onSave={handleSaveTemplate}
      />
    </div>
  );
}
