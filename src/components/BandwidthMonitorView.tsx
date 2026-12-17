import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  AlertTriangle,
  BellRing,
  Edit3,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { mikrotikApi } from '../lib/api';
import {
  bpsToUnitValue,
  evaluateInterfaceThreshold,
  loadBandwidthThresholds,
  saveBandwidthThresholds,
  unitValueToBps,
  type BandwidthThresholdSettings,
  type BandwidthUnit,
} from '../lib/bandwidthThresholds';
import { formatBps, formatBytes } from '../lib/format';
import type { RouterInterface, SimpleQueue, TrafficSample } from '../types/mikrotik';
import { LiveTrafficChart } from './LiveTrafficChart';
import { MOTION_EASE } from './MotionPrimitives';

interface BandwidthMonitorViewProps {
  sessionId: string;
  samples: TrafficSample[];
  interfaces: RouterInterface[];
  interfaceHistory: Record<string, Array<{ rx: number; tx: number }>>;
  selectedInterface: string;
  onSelectInterface: (iface: string) => void;
  detectedWanInterface?: string;
  savedWanInterface?: string;
  wanMethod?: string;
  detectingWan?: boolean;
  savingWan?: boolean;
  onAutoDetectWan?: () => void;
  onSaveManualWan?: (iface: string) => void;
  isPolling: boolean;
  onTogglePolling: () => void;
  pollIntervalMs: number;
  onChangeInterval: (ms: number) => void;
  onInterfacesChanged: () => void;
}

function MiniSparkline({ points }: { points: Array<{ rx: number; tx: number }> }) {
  const safe = points || [];
  if (safe.length < 2) {
    return (
      <div className="h-8 flex items-center text-[11px] font-mono text-slate-400">
        Sampling...
      </div>
    );
  }
  const w = 180;
  const h = 32;
  const maxVal = Math.max(
    1_000_000,
    ...safe.map((p) => Math.max(p.rx, p.tx))
  );
  const rxPath = safe
    .map((p, i) => {
      const x = (i / (safe.length - 1)) * w;
      const y = h - (p.rx / maxVal) * (h - 4) - 2;
      return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ');
  const txPath = safe
    .map((p, i) => {
      const x = (i / (safe.length - 1)) * w;
      const y = h - (p.tx / maxVal) * (h - 4) - 2;
      return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-8 overflow-visible">
      <path d={rxPath} fill="none" stroke="#2563EB" strokeWidth="1.5" />
      <path d={txPath} fill="none" stroke="#16A34A" strokeWidth="1.5" />
    </svg>
  );
}

export function BandwidthMonitorView({
  sessionId,
  samples,
  interfaces,
  interfaceHistory,
  selectedInterface,
  onSelectInterface,
  detectedWanInterface,
  savedWanInterface,
  wanMethod,
  detectingWan,
  savingWan,
  onAutoDetectWan,
  onSaveManualWan,
  isPolling,
  onTogglePolling,
  pollIntervalMs,
  onChangeInterval,
  onInterfacesChanged,
}: BandwidthMonitorViewProps) {
  const safeInterfaces = Array.isArray(interfaces) ? interfaces : [];
  const [queues, setQueues] = useState<SimpleQueue[]>([]);
  const [loadingQueues, setLoadingQueues] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [editingIface, setEditingIface] = useState<RouterInterface | null>(null);
  const [ifaceForm, setIfaceForm] = useState({ name: '', comment: '', disabled: false });
  const [savingIface, setSavingIface] = useState(false);

  const [queueModalOpen, setQueueModalOpen] = useState(false);
  const [editingQueue, setEditingQueue] = useState<SimpleQueue | null>(null);
  const [queueForm, setQueueForm] = useState({
    name: '',
    target: '10.50.10.0/24',
    maxLimit: '10M/10M',
    burstLimit: '',
    comment: '',
    disabled: false,
  });
  const [savingQueue, setSavingQueue] = useState(false);

  const [thresholdSettings, setThresholdSettings] = useState<BandwidthThresholdSettings>(() =>
    loadBandwidthThresholds(sessionId)
  );
  const [thresholdsPanelOpen, setThresholdsPanelOpen] = useState(false);
  const [thresholdScope, setThresholdScope] = useState<string>('__default__');
  const [rxDraftValue, setRxDraftValue] = useState<string>('100');
  const [rxDraftUnit, setRxDraftUnit] = useState<BandwidthUnit>('Mbps');
  const [txDraftValue, setTxDraftValue] = useState<string>('50');
  const [txDraftUnit, setTxDraftUnit] = useState<BandwidthUnit>('Mbps');
  const [warningPctDraft, setWarningPctDraft] = useState<number>(80);
  const [thresholdSavedMsg, setThresholdSavedMsg] = useState<string | null>(null);

  const syncDraftsFromScope = (
    settings: BandwidthThresholdSettings,
    scope: string
  ) => {
    const rule =
      scope !== '__default__' && settings.overrides[scope]
        ? settings.overrides[scope]
        : settings.defaultRule;
    const rx = bpsToUnitValue(rule.rxLimitBps);
    const tx = bpsToUnitValue(rule.txLimitBps);
    setRxDraftValue(String(rx.value));
    setRxDraftUnit(rx.unit);
    setTxDraftValue(String(tx.value));
    setTxDraftUnit(tx.unit);
    setWarningPctDraft(settings.warningPct);
  };

  useEffect(() => {
    const loaded = loadBandwidthThresholds(sessionId);
    setThresholdSettings(loaded);
    setThresholdScope('__default__');
    syncDraftsFromScope(loaded, '__default__');
  }, [sessionId]);

  const interfaceEvaluations = useMemo(() => {
    const map = new Map<string, ReturnType<typeof evaluateInterfaceThreshold>>();
    for (const iface of safeInterfaces) {
      map.set(iface.name, evaluateInterfaceThreshold(iface, thresholdSettings));
    }
    return map;
  }, [safeInterfaces, thresholdSettings]);

  const exceededInterfaces = useMemo(
    () =>
      safeInterfaces.filter(
        (iface) => interfaceEvaluations.get(iface.name)?.level === 'exceeded'
      ),
    [safeInterfaces, interfaceEvaluations]
  );

  const warningInterfaces = useMemo(
    () =>
      safeInterfaces.filter(
        (iface) => interfaceEvaluations.get(iface.name)?.level === 'warning'
      ),
    [safeInterfaces, interfaceEvaluations]
  );

  const selectedRule = useMemo(
    () =>
      thresholdSettings.overrides[selectedInterface] || thresholdSettings.defaultRule,
    [thresholdSettings, selectedInterface]
  );

  const handleToggleAlertsEnabled = () => {
    const next: BandwidthThresholdSettings = {
      ...thresholdSettings,
      enabled: !thresholdSettings.enabled,
    };
    setThresholdSettings(next);
    saveBandwidthThresholds(sessionId, next);
  };

  const handleSaveThresholds = (e: React.FormEvent) => {
    e.preventDefault();
    const nextRule = {
      rxLimitBps: unitValueToBps(Number(rxDraftValue), rxDraftUnit),
      txLimitBps: unitValueToBps(Number(txDraftValue), txDraftUnit),
    };
    const next: BandwidthThresholdSettings = {
      ...thresholdSettings,
      enabled: true,
      warningPct: warningPctDraft,
      defaultRule:
        thresholdScope === '__default__' ? nextRule : thresholdSettings.defaultRule,
      overrides:
        thresholdScope === '__default__'
          ? thresholdSettings.overrides
          : {
              ...thresholdSettings.overrides,
              [thresholdScope]: nextRule,
            },
    };
    setThresholdSettings(next);
    saveBandwidthThresholds(sessionId, next);
    setThresholdSavedMsg(
      thresholdScope === '__default__'
        ? 'Saved default bandwidth threshold limits.'
        : `Saved custom threshold limits for ${thresholdScope}.`
    );
  };

  const handleRemoveOverride = (ifaceName: string) => {
    const nextOverrides = { ...thresholdSettings.overrides };
    delete nextOverrides[ifaceName];
    const next: BandwidthThresholdSettings = {
      ...thresholdSettings,
      overrides: nextOverrides,
    };
    setThresholdSettings(next);
    saveBandwidthThresholds(sessionId, next);
    syncDraftsFromScope(next, ifaceName);
    setThresholdSavedMsg(`Reset ${ifaceName} to use default threshold limits.`);
  };

  const openThresholdEditorFor = (scope: string) => {
    setThresholdScope(scope);
    syncDraftsFromScope(thresholdSettings, scope);
    setThresholdSavedMsg(null);
    setThresholdsPanelOpen(true);
  };

  const loadQueues = async () => {
    setLoadingQueues(true);
    try {
      const res = await mikrotikApi.getQueues(sessionId);
      setQueues(Array.isArray(res.queues) ? res.queues : []);
    } catch {
      // ignore transient error
    } finally {
      setLoadingQueues(false);
    }
  };

  useEffect(() => {
    loadQueues();
  }, [sessionId]);

  const openEditInterface = (iface: RouterInterface) => {
    setEditingIface(iface);
    setIfaceForm({
      name: iface.name,
      comment: iface.comment || '',
      disabled: iface.disabled,
    });
    setError(null);
  };

  const handleSaveInterface = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingIface) return;
    setSavingIface(true);
    setError(null);
    try {
      await mikrotikApi.updateInterface(sessionId, editingIface.id, ifaceForm);
      setEditingIface(null);
      onInterfacesChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update interface');
    } finally {
      setSavingIface(false);
    }
  };

  const openCreateQueue = () => {
    setEditingQueue(null);
    setQueueForm({
      name: '',
      target: '10.50.10.0/24',
      maxLimit: '10M/10M',
      burstLimit: '',
      comment: '',
      disabled: false,
    });
    setQueueModalOpen(true);
  };

  const openEditQueue = (q: SimpleQueue) => {
    setEditingQueue(q);
    setQueueForm({
      name: q.name,
      target: q.target,
      maxLimit: q.maxLimit,
      burstLimit: q.burstLimit === '0/0' ? '' : q.burstLimit,
      comment: q.comment || '',
      disabled: q.disabled,
    });
    setQueueModalOpen(true);
  };

  const handleSaveQueue = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingQueue(true);
    setError(null);
    try {
      if (editingQueue) {
        await mikrotikApi.updateQueue(sessionId, editingQueue.id, queueForm);
      } else {
        await mikrotikApi.createQueue(sessionId, queueForm);
      }
      setQueueModalOpen(false);
      await loadQueues();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save queue');
    } finally {
      setSavingQueue(false);
    }
  };

  const handleDeleteQueue = async (id: string) => {
    try {
      await mikrotikApi.deleteQueue(sessionId, id);
      await loadQueues();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete queue');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-white tracking-tight">
            All-Interface Live Bandwidth Monitor
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Live Rx/Tx throughput across every router interface, editable interface configs, and Simple Queues
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => {
              if (!thresholdsPanelOpen) {
                syncDraftsFromScope(thresholdSettings, thresholdScope);
                setThresholdSavedMsg(null);
              }
              setThresholdsPanelOpen((o) => !o);
            }}
            className={`inline-flex items-center justify-center gap-2 min-h-[44px] sm:min-h-[36px] px-3.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 flex-1 sm:flex-initial ${
              exceededInterfaces.length > 0
                ? 'border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 hover:bg-red-100/80 dark:hover:bg-red-950/60'
                : warningInterfaces.length > 0
                  ? 'border-amber-300 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 hover:bg-amber-100/80'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {exceededInterfaces.length > 0 ? (
              <AlertTriangle className="w-3.5 h-3.5 animate-pulse" />
            ) : (
              <BellRing className="w-3.5 h-3.5" />
            )}
            <span>
              {exceededInterfaces.length > 0
                ? `Threshold Alerts (${exceededInterfaces.length})`
                : warningInterfaces.length > 0
                  ? `Near Limit (${warningInterfaces.length})`
                  : 'Alert Limits'}
            </span>
          </button>

          {onAutoDetectWan && (
            <button
              type="button"
              onClick={onAutoDetectWan}
              disabled={detectingWan}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] sm:min-h-[36px] px-3.5 text-xs font-medium rounded-lg border border-blue-200 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300 hover:bg-blue-100/70 dark:hover:bg-blue-950/50 transition-colors whitespace-nowrap shrink-0 flex-1 sm:flex-initial disabled:opacity-60"
            >
              <Activity className={`w-3.5 h-3.5 ${detectingWan ? 'animate-pulse' : ''}`} />
              {detectingWan
                ? 'Detecting WAN...'
                : detectedWanInterface
                  ? `Auto-Detect WAN (${detectedWanInterface})`
                  : 'Auto-Detect WAN'}
            </button>
          )}
          <button
            type="button"
            onClick={loadQueues}
            disabled={loadingQueues}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] sm:min-h-[36px] px-3.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 flex-1 sm:flex-initial"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingQueues ? 'animate-spin' : ''}`} />
            Sync Queues
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 text-xs rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Traffic Threshold Configuration Panel */}
      <AnimatePresence initial={false}>
        {thresholdsPanelOpen && (
          <motion.form
            key="threshold-config-panel"
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.2, ease: MOTION_EASE }}
            onSubmit={handleSaveThresholds}
            className="bg-white/92 dark:bg-slate-900/92 backdrop-blur-xs border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-4 text-xs"
          >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                Traffic Threshold Alert Limits
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Highlight interfaces and live waveforms when Rx download or Tx upload exceeds your specified limits (0 disables direction limit)
              </p>
            </div>
            <div className="flex items-center gap-3">
              <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={thresholdSettings.enabled}
                  onChange={handleToggleAlertsEnabled}
                  className="w-4 h-4 rounded border-slate-300 text-blue-600"
                />
                Alerts Enabled
              </label>
              <button
                type="button"
                onClick={() => setThresholdsPanelOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                aria-label="Close threshold settings"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {thresholdSavedMsg && (
            <div className="p-2.5 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300">
              {thresholdSavedMsg}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 items-end">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Target Scope
              </label>
              <select
                value={thresholdScope}
                onChange={(e) => {
                  const nextScope = e.target.value;
                  setThresholdScope(nextScope);
                  syncDraftsFromScope(thresholdSettings, nextScope);
                  setThresholdSavedMsg(null);
                }}
                className="w-full h-10 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              >
                <option value="__default__">Default (All Interfaces)</option>
                {safeInterfaces.map((iface) => (
                  <option key={iface.id} value={iface.name}>
                    {iface.name}
                    {thresholdSettings.overrides[iface.name] ? ' (Custom Override)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Rx Download Limit
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={rxDraftValue}
                  onChange={(e) => setRxDraftValue(e.target.value)}
                  className="w-full h-10 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                />
                <select
                  aria-label="Rx limit unit"
                  value={rxDraftUnit}
                  onChange={(e) => setRxDraftUnit(e.target.value as BandwidthUnit)}
                  className="h-10 sm:h-9 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                >
                  <option value="Kbps">Kbps</option>
                  <option value="Mbps">Mbps</option>
                  <option value="Gbps">Gbps</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Tx Upload Limit
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={txDraftValue}
                  onChange={(e) => setTxDraftValue(e.target.value)}
                  className="w-full h-10 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                />
                <select
                  aria-label="Tx limit unit"
                  value={txDraftUnit}
                  onChange={(e) => setTxDraftUnit(e.target.value as BandwidthUnit)}
                  className="h-10 sm:h-9 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                >
                  <option value="Kbps">Kbps</option>
                  <option value="Mbps">Mbps</option>
                  <option value="Gbps">Gbps</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Early Warning Level
              </label>
              <select
                value={warningPctDraft}
                onChange={(e) => setWarningPctDraft(Number(e.target.value))}
                className="w-full h-10 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
              >
                <option value={70}>70% of limit</option>
                <option value={80}>80% of limit</option>
                <option value={90}>90% of limit</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1">
                Quick Presets:
              </span>
              {[
                { label: '10M / 10M', rx: 10, rxU: 'Mbps' as BandwidthUnit, tx: 10, txU: 'Mbps' as BandwidthUnit },
                { label: '50M / 25M', rx: 50, rxU: 'Mbps' as BandwidthUnit, tx: 25, txU: 'Mbps' as BandwidthUnit },
                { label: '100M / 50M', rx: 100, rxU: 'Mbps' as BandwidthUnit, tx: 50, txU: 'Mbps' as BandwidthUnit },
                { label: '500M / 250M', rx: 500, rxU: 'Mbps' as BandwidthUnit, tx: 250, txU: 'Mbps' as BandwidthUnit },
                { label: '1G / 1G', rx: 1, rxU: 'Gbps' as BandwidthUnit, tx: 1, txU: 'Gbps' as BandwidthUnit },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setRxDraftValue(String(preset.rx));
                    setRxDraftUnit(preset.rxU);
                    setTxDraftValue(String(preset.tx));
                    setTxDraftUnit(preset.txU);
                  }}
                  className="px-2 py-1 text-[11px] font-mono rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-400"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              {thresholdScope !== '__default__' && thresholdSettings.overrides[thresholdScope] && (
                <button
                  type="button"
                  onClick={() => handleRemoveOverride(thresholdScope)}
                  className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium"
                >
                  Use Default
                </button>
              )}
              <button
                type="submit"
                className="min-h-[36px] px-4 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-medium"
              >
                Save Limits
              </button>
            </div>
          </div>
          </motion.form>
        )}
      </AnimatePresence>

      {/* Active Threshold Exceeded / Warning Banner */}
      <AnimatePresence initial={false}>
        {thresholdSettings.enabled &&
          (exceededInterfaces.length > 0 || warningInterfaces.length > 0) && (
            <motion.div
              key="threshold-alert-banner"
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.2, ease: MOTION_EASE }}
              className={`rounded-xl border p-3.5 sm:p-4 space-y-2 text-xs backdrop-blur-xs ${
                exceededInterfaces.length > 0
                  ? 'border-red-300 dark:border-red-900 bg-red-50/90 dark:bg-red-950/35 text-red-900 dark:text-red-200'
                  : 'border-amber-300 dark:border-amber-900 bg-amber-50/90 dark:bg-amber-950/35 text-amber-900 dark:text-amber-200'
              }`}
            >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold">
                <AlertTriangle
                  className={`w-4 h-4 shrink-0 ${
                    exceededInterfaces.length > 0
                      ? 'text-red-600 dark:text-red-400 animate-pulse'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                />
                <span>
                  {exceededInterfaces.length > 0
                    ? `${exceededInterfaces.length} ${exceededInterfaces.length === 1 ? 'interface has' : 'interfaces have'} exceeded bandwidth threshold`
                    : `${warningInterfaces.length} ${warningInterfaces.length === 1 ? 'interface is' : 'interfaces are'} approaching bandwidth threshold`}
                </span>
              </div>
              <button
                type="button"
                onClick={() => openThresholdEditorFor('__default__')}
                className="text-[11px] font-medium underline hover:opacity-80"
              >
                Configure Thresholds
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              {[...exceededInterfaces, ...warningInterfaces].map((iface) => {
                const ev = interfaceEvaluations.get(iface.name);
                if (!ev) return null;
                const isExceeded = ev.level === 'exceeded';
                const parts: string[] = [];
                if (ev.rxStatus !== 'normal') {
                  parts.push(
                    `Rx ${formatBps(iface.rxBitsPerSecond)} / ${formatBps(ev.rule.rxLimitBps)} (${Math.round(ev.rxPct)}%)`
                  );
                }
                if (ev.txStatus !== 'normal') {
                  parts.push(
                    `Tx ${formatBps(iface.txBitsPerSecond)} / ${formatBps(ev.rule.txLimitBps)} (${Math.round(ev.txPct)}%)`
                  );
                }
                return (
                  <button
                    key={iface.id}
                    type="button"
                    onClick={() => onSelectInterface(iface.name)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-mono text-[11px] transition-colors ${
                      isExceeded
                        ? 'border-red-300 dark:border-red-800 bg-white/80 dark:bg-slate-900/80 text-red-700 dark:text-red-300 hover:bg-white'
                        : 'border-amber-300 dark:border-amber-800 bg-white/80 dark:bg-slate-900/80 text-amber-800 dark:text-amber-300 hover:bg-white'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        isExceeded ? 'bg-red-500 animate-pulse' : 'bg-amber-500'
                      }`}
                    />
                    <span className="font-semibold">{iface.name}:</span>
                    <span>{parts.join(' · ')}</span>
                  </button>
                );
              })}
            </div>
            </motion.div>
          )}
      </AnimatePresence>

      {/* All-Interface Live Traffic Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
        {safeInterfaces.map((iface, idx) => {
          const isSelected = iface.name === selectedInterface;
          const pts = interfaceHistory[iface.name] || [];
          const ev = interfaceEvaluations.get(iface.name);
          const isExceeded = ev?.level === 'exceeded';
          const isWarning = ev?.level === 'warning';
          const maxUtilPct = ev ? Math.max(ev.rxPct, ev.txPct) : 0;

          return (
            <motion.button
              key={iface.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, delay: Math.min(idx * 0.025, 0.2), ease: MOTION_EASE }}
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.985 }}
              type="button"
              onClick={() => onSelectInterface(iface.name)}
              className={`text-left bg-white/92 dark:bg-slate-900/92 backdrop-blur-xs rounded-xl p-4 border transition-colors duration-200 hover:shadow-md ${
                isExceeded
                  ? 'border-red-500 ring-1 ring-red-500/30 bg-red-50/40 dark:bg-red-950/25'
                  : isWarning
                    ? 'border-amber-400 dark:border-amber-600 ring-1 ring-amber-400/25 bg-amber-50/25 dark:bg-amber-950/15'
                    : isSelected
                      ? 'border-blue-500 ring-1 ring-blue-500/20 shadow-xs'
                      : 'border-slate-200 dark:border-slate-800 hover:border-blue-400/70 dark:hover:border-blue-500/50'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                  <span className="truncate">{iface.name}</span>
                  {detectedWanInterface === iface.name && (
                    <span
                      title={wanMethod || 'Auto-detected WAN'}
                      className="text-[10px] font-semibold text-blue-600 dark:text-blue-400 shrink-0"
                    >
                      WAN
                    </span>
                  )}
                </span>
                <span className="inline-flex items-center gap-1.5 shrink-0">
                  {isExceeded && (
                    <span
                      title="Traffic threshold exceeded"
                      className="inline-flex items-center gap-1 text-[10px] font-semibold text-red-600 dark:text-red-400"
                    >
                      <AlertTriangle className="w-3 h-3 animate-pulse" />
                      ALERT
                    </span>
                  )}
                  {!isExceeded && isWarning && (
                    <span
                      title="Approaching traffic threshold"
                      className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-600 dark:text-amber-400"
                    >
                      <AlertTriangle className="w-3 h-3" />
                      {Math.round(maxUtilPct)}%
                    </span>
                  )}
                  <span
                    className={`text-[11px] font-medium ${
                      iface.disabled
                        ? 'text-slate-400'
                        : iface.running
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {iface.disabled ? 'Off' : iface.running ? 'Up' : 'Down'}
                  </span>
                </span>
              </div>

              <div className="mt-2">
                <MiniSparkline points={pts} />
              </div>

              <div className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-2 text-[11px] font-mono tabular-nums">
                <div>
                  <span className="text-slate-400 block">Rx</span>
                  <span
                    className={`font-semibold ${
                      ev?.rxStatus === 'exceeded'
                        ? 'text-red-600 dark:text-red-400'
                        : ev?.rxStatus === 'warning'
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-blue-600 dark:text-blue-400'
                    }`}
                  >
                    {formatBps(iface.rxBitsPerSecond)}
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-slate-400 block">Tx</span>
                  <span
                    className={`font-semibold ${
                      ev?.txStatus === 'exceeded'
                        ? 'text-red-600 dark:text-red-400'
                        : ev?.txStatus === 'warning'
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {formatBps(iface.txBitsPerSecond)}
                  </span>
                </div>
              </div>

              {thresholdSettings.enabled &&
                ev &&
                (ev.rule.rxLimitBps > 0 || ev.rule.txLimitBps > 0) &&
                !iface.disabled && (
                  <div className="mt-2 space-y-1">
                    <div className="w-full h-1 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all duration-300 ${
                          isExceeded
                            ? 'bg-red-500'
                            : isWarning
                              ? 'bg-amber-500'
                              : 'bg-blue-500/70'
                        }`}
                        style={{ width: `${Math.min(100, maxUtilPct)}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 dark:text-slate-500">
                      <span className="truncate">
                        Limit {ev.rule.rxLimitBps > 0 ? formatBps(ev.rule.rxLimitBps) : '∞'} /{' '}
                        {ev.rule.txLimitBps > 0 ? formatBps(ev.rule.txLimitBps) : '∞'}
                      </span>
                      <span
                        className={
                          isExceeded
                            ? 'text-red-600 dark:text-red-400 font-semibold'
                            : isWarning
                              ? 'text-amber-600 dark:text-amber-400 font-semibold'
                              : ''
                        }
                      >
                        {Math.round(maxUtilPct)}%
                      </span>
                    </div>
                  </div>
                )}
            </motion.button>
          );
        })}
      </div>

      {/* Focused Interface Waveform */}
      <LiveTrafficChart
        samples={samples}
        interfaces={safeInterfaces}
        selectedInterface={selectedInterface}
        onSelectInterface={onSelectInterface}
        detectedWanInterface={detectedWanInterface}
        savedWanInterface={savedWanInterface}
        detectingWan={detectingWan}
        savingWan={savingWan}
        onAutoDetectWan={onAutoDetectWan}
        onSaveManualWan={onSaveManualWan}
        isPolling={isPolling}
        onTogglePolling={onTogglePolling}
        pollIntervalMs={pollIntervalMs}
        onChangeInterval={onChangeInterval}
        rxThresholdBps={selectedRule.rxLimitBps}
        txThresholdBps={selectedRule.txLimitBps}
        warningPct={thresholdSettings.warningPct}
        alertsEnabled={thresholdSettings.enabled}
        height={270}
      />

      {/* Interfaces List (Mobile Cards + Desktop Table) with Edit */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Network Interfaces (All Live Traffic)
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Tap to chart · Edit to rename or toggle port
          </span>
        </div>

        {/* Mobile Interface Cards */}
        <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
          {safeInterfaces.map((iface) => {
            const isSelected = iface.name === selectedInterface;
            const ev = interfaceEvaluations.get(iface.name);
            const isExceeded = ev?.level === 'exceeded';
            const isWarning = ev?.level === 'warning';
            return (
              <div
                key={iface.id}
                onClick={() => onSelectInterface(iface.name)}
                className={`p-4 space-y-2.5 text-xs cursor-pointer transition-colors ${
                  isExceeded
                    ? 'bg-red-50/40 dark:bg-red-950/20'
                    : isSelected
                      ? 'bg-blue-50/60 dark:bg-blue-950/30'
                      : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-sm text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                      <span className="truncate">{iface.name}</span>
                      {isExceeded && (
                        <AlertTriangle className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0 animate-pulse" />
                      )}
                      {!isExceeded && isWarning && (
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {iface.type}
                      {iface.comment ? ` · ${iface.comment}` : ''}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                      {iface.macAddress || '--'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0" onClick={(e) => e.stopPropagation()}>
                    <span
                      className={`text-xs font-medium ${
                        iface.disabled
                          ? 'text-slate-400'
                          : iface.running
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {iface.disabled ? 'Disabled' : iface.running ? 'Running' : 'No Link'}
                    </span>
                    <button
                      type="button"
                      onClick={() => openThresholdEditorFor(iface.name)}
                      className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      title="Set threshold limit"
                    >
                      <SlidersHorizontal className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditInterface(iface)}
                      className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      title="Edit interface"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 font-mono tabular-nums pt-1 border-t border-slate-100 dark:border-slate-800/80">
                  <div>
                    <span className="text-[11px] text-slate-400 block">Live Rx</span>
                    <span
                      className={`font-semibold ${
                        ev?.rxStatus === 'exceeded'
                          ? 'text-red-600 dark:text-red-400'
                          : ev?.rxStatus === 'warning'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-blue-600 dark:text-blue-400'
                      }`}
                    >
                      {formatBps(iface.rxBitsPerSecond)}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-[11px] text-slate-400 block">Live Tx</span>
                    <span
                      className={`font-semibold ${
                        ev?.txStatus === 'exceeded'
                          ? 'text-red-600 dark:text-red-400'
                          : ev?.txStatus === 'warning'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {formatBps(iface.txBitsPerSecond)}
                    </span>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  <span>Total: {formatBytes(iface.rxByte)} / {formatBytes(iface.txByte)}</span>
                  {thresholdSettings.enabled && ev && (ev.rule.rxLimitBps > 0 || ev.rule.txLimitBps > 0) && (
                    <span
                      className={
                        isExceeded
                          ? 'text-red-600 dark:text-red-400 font-semibold'
                          : isWarning
                            ? 'text-amber-600 dark:text-amber-400 font-semibold'
                            : ''
                      }
                    >
                      {isExceeded
                        ? 'Exceeded'
                        : isWarning
                          ? 'Near Limit'
                          : `${Math.round(Math.max(ev.rxPct, ev.txPct))}%`}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Desktop Interface Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-950/40">
                <th className="py-2.5 px-5">Interface</th>
                <th className="py-2.5 px-3">MAC Address</th>
                <th className="py-2.5 px-3">Link State</th>
                <th className="py-2.5 px-3 text-right">Live Rx</th>
                <th className="py-2.5 px-3 text-right">Live Tx</th>
                <th className="py-2.5 px-3">Threshold Alert</th>
                <th className="py-2.5 px-3 text-right">Total Rx / Tx</th>
                <th className="py-2.5 px-5 text-right">Edit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {safeInterfaces.map((iface) => {
                const isSelected = iface.name === selectedInterface;
                const ev = interfaceEvaluations.get(iface.name);
                const isExceeded = ev?.level === 'exceeded';
                const isWarning = ev?.level === 'warning';
                const maxUtil = ev ? Math.round(Math.max(ev.rxPct, ev.txPct)) : 0;
                return (
                  <tr
                    key={iface.id}
                    onClick={() => onSelectInterface(iface.name)}
                    className={`cursor-pointer transition-colors ${
                      isExceeded
                        ? 'bg-red-50/40 dark:bg-red-950/20 hover:bg-red-50/70 dark:hover:bg-red-950/30'
                        : isSelected
                          ? 'bg-blue-50/60 dark:bg-blue-950/30'
                          : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <td className="py-3 px-5">
                      <div className="font-medium text-slate-900 dark:text-white whitespace-nowrap flex items-center gap-1.5">
                        <span>{iface.name}</span>
                        {detectedWanInterface === iface.name && (
                          <span className="text-[10px] font-semibold text-blue-600 dark:text-blue-400">
                            WAN
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {iface.type}
                        {iface.comment ? ` · ${iface.comment}` : ''}
                      </div>
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {iface.macAddress || '--'}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      {iface.disabled ? (
                        <span className="text-slate-400">Disabled</span>
                      ) : iface.running ? (
                        <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                          Running
                        </span>
                      ) : (
                        <span className="text-amber-600 dark:text-amber-400 font-medium">
                          No Link
                        </span>
                      )}
                    </td>
                    <td
                      className={`py-3 px-3 text-right font-mono tabular-nums font-medium ${
                        ev?.rxStatus === 'exceeded'
                          ? 'text-red-600 dark:text-red-400 font-semibold'
                          : ev?.rxStatus === 'warning'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-blue-600 dark:text-blue-400'
                      }`}
                    >
                      {formatBps(iface.rxBitsPerSecond)}
                    </td>
                    <td
                      className={`py-3 px-3 text-right font-mono tabular-nums font-medium ${
                        ev?.txStatus === 'exceeded'
                          ? 'text-red-600 dark:text-red-400 font-semibold'
                          : ev?.txStatus === 'warning'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {formatBps(iface.txBitsPerSecond)}
                    </td>
                    <td
                      className="py-3 px-3 whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {!thresholdSettings.enabled || iface.disabled ? (
                        <span className="text-[11px] text-slate-400">Off</span>
                      ) : ev && (ev.rule.rxLimitBps > 0 || ev.rule.txLimitBps > 0) ? (
                        <button
                          type="button"
                          onClick={() => openThresholdEditorFor(iface.name)}
                          title="Customize interface threshold limits"
                          className="inline-flex items-center gap-1.5 text-left hover:underline"
                        >
                          {isExceeded ? (
                            <span className="inline-flex items-center gap-1 font-semibold text-red-600 dark:text-red-400">
                              <AlertTriangle className="w-3.5 h-3.5 animate-pulse" />
                              Exceeded ({maxUtil}%)
                            </span>
                          ) : isWarning ? (
                            <span className="inline-flex items-center gap-1 font-semibold text-amber-600 dark:text-amber-400">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              Near Limit ({maxUtil}%)
                            </span>
                          ) : (
                            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              OK ({maxUtil}%) ·{' '}
                              {ev.rule.rxLimitBps > 0 ? formatBps(ev.rule.rxLimitBps) : '∞'}/
                              {ev.rule.txLimitBps > 0 ? formatBps(ev.rule.txLimitBps) : '∞'}
                            </span>
                          )}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => openThresholdEditorFor(iface.name)}
                          className="text-[11px] text-slate-400 hover:text-blue-600 dark:hover:text-blue-400"
                        >
                          Unlimited
                        </button>
                      )}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {formatBytes(iface.rxByte)} / {formatBytes(iface.txByte)}
                    </td>
                    <td
                      className="py-3 px-5 text-right"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => openEditInterface(iface)}
                        className="p-1.5 rounded-md text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                        title="Edit interface"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Simple Queues (Mobile Cards + Desktop Table) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Simple Queues &amp; Rate Shaping
            </h2>
          </div>
          <button
            type="button"
            onClick={openCreateQueue}
            className="inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-[34px] px-3.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Queue
          </button>
        </div>

        {/* Mobile Simple Queue Cards */}
        <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
          {queues.map((q) => (
            <div key={q.id} className="p-4 space-y-2.5 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold text-sm text-slate-900 dark:text-white truncate">
                    {q.name}
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    {q.target}
                  </div>
                  {q.comment && (
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {q.comment}
                    </div>
                  )}
                </div>
                <span className="font-mono tabular-nums text-blue-600 dark:text-blue-400 font-semibold shrink-0">
                  {q.rate}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px] font-mono tabular-nums pt-1 border-t border-slate-100 dark:border-slate-800/80">
                <div>
                  <span className="text-slate-400">Max: </span>
                  <span className="text-slate-800 dark:text-slate-200">{q.maxLimit}</span>
                </div>
                <div className="text-right">
                  <span className="text-slate-400">Burst: </span>
                  <span className="text-slate-600 dark:text-slate-300">{q.burstLimit || '--'}</span>
                </div>
                <div className="col-span-2">
                  <span className="text-slate-400">Transferred: </span>
                  <span className="text-slate-700 dark:text-slate-300">{q.bytes}</span>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => openEditQueue(q)}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteQueue(q.id)}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] rounded-lg border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 font-medium"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete
                </button>
              </div>
            </div>
          ))}
          {queues.length === 0 && (
            <div className="py-8 text-center text-xs text-slate-400">
              No active Simple Queues reported on this router.
            </div>
          )}
        </div>

        {/* Desktop Simple Queues Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-950/40">
                <th className="py-2.5 px-5">Queue Name</th>
                <th className="py-2.5 px-3">Target Subnet / IP</th>
                <th className="py-2.5 px-3">Max Limit (Up/Down)</th>
                <th className="py-2.5 px-3">Burst Limit</th>
                <th className="py-2.5 px-3 text-right">Current Rate</th>
                <th className="py-2.5 px-3 text-right">Transferred</th>
                <th className="py-2.5 px-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {queues.map((q) => (
                <tr key={q.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="py-3 px-5">
                    <div className="font-medium text-slate-900 dark:text-white">{q.name}</div>
                    {q.comment && (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {q.comment}
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    {q.target}
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-200">
                    {q.maxLimit}
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {q.burstLimit || '--'}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-blue-600 dark:text-blue-400 font-medium">
                    {q.rate}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    {q.bytes}
                  </td>
                  <td className="py-3 px-5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditQueue(q)}
                        className="p-1.5 rounded-md text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                        title="Edit queue"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteQueue(q.id)}
                        className="p-1.5 rounded-md text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                        title="Delete queue"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {queues.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-400">
                    No active Simple Queues reported on this router.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit Interface Modal */}
      {editingIface && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white truncate pr-2">
                Edit Interface: {editingIface.name}
              </h2>
              <button
                type="button"
                onClick={() => setEditingIface(null)}
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveInterface} className="p-5 overflow-y-auto space-y-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Interface Name
                </label>
                <input
                  required
                  type="text"
                  value={ifaceForm.name}
                  onChange={(e) => setIfaceForm({ ...ifaceForm, name: e.target.value })}
                  className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Comment / Description
                </label>
                <input
                  type="text"
                  value={ifaceForm.comment}
                  onChange={(e) => setIfaceForm({ ...ifaceForm, comment: e.target.value })}
                  className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>
              <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300 min-h-[36px]">
                <input
                  type="checkbox"
                  checked={ifaceForm.disabled}
                  onChange={(e) => setIfaceForm({ ...ifaceForm, disabled: e.target.checked })}
                  className="w-4 h-4 rounded border-slate-300 text-blue-600"
                />
                Disable Interface
              </label>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setEditingIface(null)}
                  className="min-h-[44px] sm:min-h-[36px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingIface}
                  className="min-h-[44px] sm:min-h-[36px] px-4 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-medium disabled:opacity-60"
                >
                  {savingIface ? 'Saving...' : 'Save Interface'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add / Edit Queue Modal */}
      {queueModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white truncate pr-2">
                {editingQueue ? `Edit Queue: ${editingQueue.name}` : 'Create Simple Queue'}
              </h2>
              <button
                type="button"
                onClick={() => setQueueModalOpen(false)}
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveQueue} className="p-5 overflow-y-auto space-y-3.5 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Queue Name
                </label>
                <input
                  required
                  type="text"
                  value={queueForm.name}
                  onChange={(e) => setQueueForm({ ...queueForm, name: e.target.value })}
                  placeholder="Guest-Limit"
                  className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Target IP / Subnet
                </label>
                <input
                  required
                  type="text"
                  value={queueForm.target}
                  onChange={(e) => setQueueForm({ ...queueForm, target: e.target.value })}
                  placeholder="10.50.10.0/24"
                  className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Max Limit (Up/Down)
                  </label>
                  <input
                    required
                    type="text"
                    value={queueForm.maxLimit}
                    onChange={(e) => setQueueForm({ ...queueForm, maxLimit: e.target.value })}
                    placeholder="20M/50M"
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Burst Limit
                  </label>
                  <input
                    type="text"
                    value={queueForm.burstLimit}
                    onChange={(e) => setQueueForm({ ...queueForm, burstLimit: e.target.value })}
                    placeholder="30M/75M"
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Comment
                </label>
                <input
                  type="text"
                  value={queueForm.comment}
                  onChange={(e) => setQueueForm({ ...queueForm, comment: e.target.value })}
                  className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setQueueModalOpen(false)}
                  className="min-h-[44px] sm:min-h-[36px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingQueue}
                  className="min-h-[44px] sm:min-h-[36px] px-4 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-medium disabled:opacity-60"
                >
                  {savingQueue ? 'Saving...' : editingQueue ? 'Save Queue' : 'Add Queue'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
