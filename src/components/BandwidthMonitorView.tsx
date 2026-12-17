import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BellRing,
  Cable,
  CheckCircle2,
  Edit3,
  Link2,
  Link2Off,
  Plus,
  Power,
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
import { buildMonotoneAreaPath } from '../lib/trafficCurve';
import type {
  CableTestResult,
  RouterInterface,
  SimpleQueue,
  TrafficSample,
} from '../types/mikrotik';
import { LiveTrafficChart } from './LiveTrafficChart';
import { MOTION_EASE, MotionModal } from './MotionPrimitives';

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
  onOpenQueueManager?: () => void;
}

function MiniSparkline({
  points,
  alertLevel = 'normal',
}: {
  points: Array<{ rx: number; tx: number }>;
  alertLevel?: 'normal' | 'warning' | 'exceeded';
}) {
  const uid = useId().replace(/:/g, '');
  const safe = points || [];
  if (safe.length < 2) {
    return (
      <div className="h-9 flex items-center text-[11px] font-mono text-slate-400">
        Sampling...
      </div>
    );
  }
  const w = 180;
  const h = 36;
  const padTop = 4;
  const base = h - 2;
  const usableH = base - padTop;
  const maxVal = Math.max(
    1_000_000,
    ...safe.map((p) => Math.max(p.rx, p.tx))
  );

  const rxPts = safe.map((p, i) => ({
    x: (i / (safe.length - 1)) * w,
    y: base - (p.rx / maxVal) * usableH,
  }));
  const txPts = safe.map((p, i) => ({
    x: (i / (safe.length - 1)) * w,
    y: base - (p.tx / maxVal) * usableH,
  }));

  const rxCurve = buildMonotoneAreaPath(rxPts, base, padTop);
  const txCurve = buildMonotoneAreaPath(txPts, base, padTop);

  let peakRxPt = rxPts[0];
  let sumRx = 0;
  for (let i = 0; i < safe.length; i += 1) {
    sumRx += safe[i].rx;
    if (rxPts[i].y < peakRxPt.y) peakRxPt = rxPts[i];
  }
  const avgRx = sumRx / safe.length;
  const latestRxPt = rxPts[rxPts.length - 1];
  const hasSpike = Math.max(...safe.map((p) => p.rx)) > Math.max(avgRx * 1.18, 25_000);
  const spikeCutY = Math.min(base - 4, peakRxPt.y + (base - peakRxPt.y) * 0.36);

  const rxPeakColor =
    alertLevel === 'exceeded'
      ? '#F87171'
      : alertLevel === 'warning'
        ? '#FBBF24'
        : '#38BDF8';
  const txPeakColor =
    alertLevel === 'exceeded'
      ? '#FB7185'
      : alertLevel === 'warning'
        ? '#FCD34D'
        : '#34D399';

  const ids = {
    rxStroke: `sp-rx-s-${uid}`,
    txStroke: `sp-tx-s-${uid}`,
    rxArea: `sp-rx-a-${uid}`,
    txArea: `sp-tx-a-${uid}`,
    glow: `sp-glow-${uid}`,
    spikeClip: `sp-clip-${uid}`,
  };

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-9 overflow-visible">
      <defs>
        <filter id={ids.glow} x="-15%" y="-40%" width="130%" height="180%">
          <feGaussianBlur in="SourceGraphic" stdDeviation="2.4" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <linearGradient id={ids.rxStroke} gradientUnits="userSpaceOnUse" x1="0" y1={padTop} x2="0" y2={base}>
          <stop offset="0%" stopColor={rxPeakColor} />
          <stop offset="55%" stopColor="#2563EB" />
          <stop offset="100%" stopColor="#1D4ED8" />
        </linearGradient>
        <linearGradient id={ids.txStroke} gradientUnits="userSpaceOnUse" x1="0" y1={padTop} x2="0" y2={base}>
          <stop offset="0%" stopColor={txPeakColor} />
          <stop offset="55%" stopColor="#10B981" />
          <stop offset="100%" stopColor="#059669" />
        </linearGradient>
        <linearGradient id={ids.rxArea} gradientUnits="userSpaceOnUse" x1="0" y1={padTop} x2="0" y2={base}>
          <stop offset="0%" stopColor={rxPeakColor} stopOpacity="0.34" />
          <stop offset="100%" stopColor="#2563EB" stopOpacity="0.01" />
        </linearGradient>
        <linearGradient id={ids.txArea} gradientUnits="userSpaceOnUse" x1="0" y1={padTop} x2="0" y2={base}>
          <stop offset="0%" stopColor={txPeakColor} stopOpacity="0.22" />
          <stop offset="100%" stopColor="#10B981" stopOpacity="0.01" />
        </linearGradient>
        <clipPath id={ids.spikeClip}>
          <rect x={0} y={0} width={w} height={Math.max(0, spikeCutY)} />
        </clipPath>
      </defs>

      <path d={rxCurve.area} fill={`url(#${ids.rxArea})`} />
      <path d={txCurve.area} fill={`url(#${ids.txArea})`} />

      {hasSpike && (
        <path
          d={rxCurve.line}
          fill="none"
          stroke={rxPeakColor}
          strokeWidth="3.5"
          strokeOpacity="0.58"
          strokeLinecap="round"
          clipPath={`url(#${ids.spikeClip})`}
          filter={`url(#${ids.glow})`}
        />
      )}

      <path
        d={rxCurve.line}
        fill="none"
        stroke={`url(#${ids.rxStroke})`}
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <path
        d={txCurve.line}
        fill="none"
        stroke={`url(#${ids.txStroke})`}
        strokeWidth="1.5"
        strokeLinecap="round"
      />

      <motion.circle
        cx={latestRxPt.x}
        cy={latestRxPt.y}
        r={2.5}
        fill={rxPeakColor}
        animate={{ cx: latestRxPt.x, cy: latestRxPt.y }}
        transition={{ type: 'spring', stiffness: 240, damping: 24 }}
      />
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
  onOpenQueueManager,
}: BandwidthMonitorViewProps) {
  const safeInterfaces = useMemo(() => (Array.isArray(interfaces) ? interfaces : []), [interfaces]);
  const [linkDetails, setLinkDetails] = useState<RouterInterface[] | null>(null);
  const [detectingLinks, setDetectingLinks] = useState(false);
  const [linkCheckedAt, setLinkCheckedAt] = useState<string | null>(null);
  const [togglingIfaceId, setTogglingIfaceId] = useState<string | null>(null);
  const [cableTestModal, setCableTestModal] = useState<{
    iface: RouterInterface;
    loading: boolean;
    result: CableTestResult | null;
    error: string | null;
  } | null>(null);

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

  const loadLinkStatus = useCallback(async () => {
    setDetectingLinks(true);
    try {
      const res = await mikrotikApi.getInterfacesLinkStatus(sessionId);
      setLinkDetails(Array.isArray(res.interfaces) ? res.interfaces : null);
      setLinkCheckedAt(res.checkedAt || new Date().toISOString());
    } catch {
      // Fall back to base interface telemetry if ethernet monitor isn't available
    } finally {
      setDetectingLinks(false);
    }
  }, [sessionId]);

  useEffect(() => {
    setLinkDetails(null);
    loadLinkStatus();
  }, [loadLinkStatus]);

  const displayInterfaces = useMemo<RouterInterface[]>(() => {
    if (!linkDetails || linkDetails.length === 0) return safeInterfaces;
    const byName = new Map<string, RouterInterface>();
    for (const item of linkDetails) {
      byName.set(item.name, item);
    }
    return safeInterfaces.map((live): RouterInterface => {
      const rich = byName.get(live.name);
      if (!rich) return live;
      const resolvedCableStatus: RouterInterface['cableStatus'] = live.disabled
        ? 'disabled'
        : rich.cableStatus === 'virtual'
          ? 'virtual'
          : live.running
            ? rich.cableStatus === 'degraded'
              ? 'degraded'
              : 'connected'
            : 'unplugged';
      return {
        ...rich,
        rxByte: live.rxByte,
        txByte: live.txByte,
        rxPacket: live.rxPacket,
        txPacket: live.txPacket,
        rxBitsPerSecond: live.rxBitsPerSecond,
        txBitsPerSecond: live.txBitsPerSecond,
        running: live.running,
        disabled: live.disabled,
        cableStatus: resolvedCableStatus,
      };
    });
  }, [safeInterfaces, linkDetails]);

  const linkSummary = useMemo(() => {
    let connected = 0;
    let unplugged = 0;
    let degraded = 0;
    let disabled = 0;
    let virtual = 0;
    for (const iface of displayInterfaces) {
      if (iface.cableStatus === 'disabled' || iface.disabled) disabled += 1;
      else if (iface.cableStatus === 'virtual') virtual += 1;
      else if (iface.cableStatus === 'degraded') degraded += 1;
      else if (iface.cableStatus === 'connected' || iface.running) connected += 1;
      else unplugged += 1;
    }
    return { connected, unplugged, degraded, disabled, virtual };
  }, [displayInterfaces]);

  const handleRunCableTest = async (iface: RouterInterface) => {
    setCableTestModal({ iface, loading: true, result: null, error: null });
    try {
      const res = await mikrotikApi.runCableTest(sessionId, iface.name);
      setCableTestModal({ iface, loading: false, result: res, error: null });
      loadLinkStatus();
    } catch (err) {
      setCableTestModal({
        iface,
        loading: false,
        result: null,
        error: err instanceof Error ? err.message : 'Cable test failed',
      });
    }
  };

  const handleToggleInterfaceDisabled = async (iface: RouterInterface) => {
    setTogglingIfaceId(iface.id);
    setError(null);
    try {
      await mikrotikApi.updateInterface(sessionId, iface.id, { disabled: !iface.disabled });
      onInterfacesChanged();
      await loadLinkStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle interface state');
    } finally {
      setTogglingIfaceId(null);
    }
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
      await loadLinkStatus();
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
                <MiniSparkline points={pts} alertLevel={ev?.level || 'normal'} />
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
                    <div className="w-full h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                      <motion.div
                        className={`h-full w-full origin-left rounded-full ${
                          isExceeded
                            ? 'bg-gradient-to-r from-red-500 to-rose-400 shadow-[0_0_8px_rgba(239,68,68,0.65)]'
                            : isWarning
                              ? 'bg-gradient-to-r from-amber-500 to-yellow-400 shadow-[0_0_6px_rgba(245,158,11,0.5)]'
                              : 'bg-gradient-to-r from-blue-600 to-sky-400'
                        }`}
                        initial={false}
                        animate={{ scaleX: Math.max(0.02, Math.min(1, maxUtilPct / 100)) }}
                        transition={{ type: 'spring', stiffness: 180, damping: 24 }}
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

      {/* Interfaces Status & Cable Link Diagnostics (Mobile Cards + Desktop Table) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Network Interfaces &amp; Physical Cable Link Status
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-2">
              <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                {linkSummary.connected} Link Up
              </span>
              <span aria-hidden="true">·</span>
              <span className={linkSummary.unplugged > 0 ? 'text-amber-600 dark:text-amber-400 font-medium' : ''}>
                {linkSummary.unplugged} Unplugged / No Carrier
              </span>
              {linkSummary.degraded > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-red-600 dark:text-red-400 font-medium">
                    {linkSummary.degraded} Degraded
                  </span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span>{linkSummary.disabled} Disabled</span>
              <span aria-hidden="true">·</span>
              <span>{linkSummary.virtual} Virtual/Bridge</span>
              {linkCheckedAt && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-[11px]">
                    Scanned {new Date(linkCheckedAt).toTimeString().slice(0, 8)}
                  </span>
                </>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={loadLinkStatus}
            disabled={detectingLinks}
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[34px] px-3.5 text-xs font-medium rounded-lg border border-blue-200 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300 hover:bg-blue-100/80 dark:hover:bg-blue-950/50 transition-colors whitespace-nowrap disabled:opacity-60"
          >
            <Cable className={`w-3.5 h-3.5 ${detectingLinks ? 'animate-pulse' : ''}`} />
            {detectingLinks ? 'Scanning Links...' : 'Detect Links & Cable'}
          </button>
        </div>

        {/* Mobile Interface Cards */}
        <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
          {displayInterfaces.map((iface) => {
            const isSelected = iface.name === selectedInterface;
            const ev = interfaceEvaluations.get(iface.name);
            const isExceeded = ev?.level === 'exceeded';
            const isWarning = ev?.level === 'warning';
            const errTotal = (iface.rxErrors ?? 0) + (iface.txErrors ?? 0);
            const dropTotal = (iface.rxDrops ?? 0) + (iface.txDrops ?? 0);
            const canCableTest = iface.isEthernet || iface.type.toLowerCase() === 'ether';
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
                      {detectedWanInterface === iface.name && (
                        <span className="text-[10px] font-semibold text-blue-600 dark:text-blue-400">
                          WAN
                        </span>
                      )}
                      {isExceeded && (
                        <AlertTriangle className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0 animate-pulse" />
                      )}
                      {!isExceeded && isWarning && (
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {iface.type}
                      {iface.bridge ? ` · Bridge: ${iface.bridge}` : ''}
                      {iface.comment ? ` · ${iface.comment}` : ''}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                      {iface.macAddress || '--'}
                      {iface.mtu ? ` · MTU ${iface.actualMtu || iface.mtu}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                    {canCableTest && (
                      <button
                        type="button"
                        onClick={() => handleRunCableTest(iface)}
                        className="inline-flex items-center justify-center min-w-[40px] min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/30"
                        title="Run cable & link test"
                      >
                        <Cable className="w-4 h-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openThresholdEditorFor(iface.name)}
                      className="inline-flex items-center justify-center min-w-[40px] min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      title="Set threshold limit"
                    >
                      <SlidersHorizontal className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditInterface(iface)}
                      className="inline-flex items-center justify-center min-w-[40px] min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      title="Edit interface"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Cable Link Telemetry Row */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-1 border-t border-slate-100 dark:border-slate-800/80">
                  <span
                    className={`inline-flex items-center gap-1.5 font-medium ${
                      iface.cableStatus === 'disabled'
                        ? 'text-slate-400'
                        : iface.cableStatus === 'connected'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : iface.cableStatus === 'degraded'
                            ? 'text-red-600 dark:text-red-400'
                            : iface.cableStatus === 'virtual'
                              ? 'text-blue-600 dark:text-blue-400'
                              : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {iface.cableStatus === 'connected' ? (
                      <Link2 className="w-3.5 h-3.5" />
                    ) : iface.cableStatus === 'unplugged' || iface.cableStatus === 'disabled' ? (
                      <Link2Off className="w-3.5 h-3.5" />
                    ) : (
                      <Activity className="w-3.5 h-3.5" />
                    )}
                    {iface.cableStatus === 'disabled'
                      ? 'Port Disabled'
                      : iface.cableStatus === 'virtual'
                        ? iface.running
                          ? 'Virtual Up'
                          : 'Virtual Standby'
                        : iface.cableStatus === 'connected'
                          ? `Cable Linked${iface.speed ? ` · ${iface.speed}` : ''}${iface.fullDuplex ? ' Full' : ''}`
                          : iface.cableStatus === 'degraded'
                            ? `Degraded Link${iface.speed ? ` · ${iface.speed}` : ''}${iface.fullDuplex === false ? ' Half-Duplex' : ''}`
                            : 'Unplugged / No Carrier'}
                  </span>
                  <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    Downs {iface.linkDowns} · Err {errTotal} · Drop {dropTotal}
                  </span>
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
                <th className="py-2.5 px-5">Interface &amp; Role</th>
                <th className="py-2.5 px-3">Cable &amp; Physical Link</th>
                <th className="py-2.5 px-3">Errors / Downs</th>
                <th className="py-2.5 px-3 text-right">Live Rx</th>
                <th className="py-2.5 px-3 text-right">Live Tx</th>
                <th className="py-2.5 px-3">Threshold Alert</th>
                <th className="py-2.5 px-3 text-right">Total Rx / Tx</th>
                <th className="py-2.5 px-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {displayInterfaces.map((iface) => {
                const isSelected = iface.name === selectedInterface;
                const ev = interfaceEvaluations.get(iface.name);
                const isExceeded = ev?.level === 'exceeded';
                const isWarning = ev?.level === 'warning';
                const maxUtil = ev ? Math.round(Math.max(ev.rxPct, ev.txPct)) : 0;
                const errTotal = (iface.rxErrors ?? 0) + (iface.txErrors ?? 0);
                const dropTotal = (iface.rxDrops ?? 0) + (iface.txDrops ?? 0);
                const canCableTest = iface.isEthernet || iface.type.toLowerCase() === 'ether';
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
                        {iface.bridge && (
                          <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                            ({iface.bridge})
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        {iface.type}
                        {iface.macAddress ? ` · ${iface.macAddress}` : ''}
                        {iface.comment ? ` · ${iface.comment}` : ''}
                      </div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        {iface.cableStatus === 'disabled' ? (
                          <span className="inline-flex items-center gap-1 text-slate-400">
                            <Link2Off className="w-3.5 h-3.5" />
                            Disabled
                          </span>
                        ) : iface.cableStatus === 'connected' ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Link OK
                            {iface.speed ? ` · ${iface.speed}` : ''}
                            {iface.fullDuplex ? ' Full' : ''}
                          </span>
                        ) : iface.cableStatus === 'degraded' ? (
                          <span className="inline-flex items-center gap-1 text-red-600 dark:text-red-400 font-medium">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            Degraded
                            {iface.speed ? ` · ${iface.speed}` : ''}
                            {iface.fullDuplex === false ? ' Half-Duplex' : ''}
                          </span>
                        ) : iface.cableStatus === 'virtual' ? (
                          <span
                            className={`inline-flex items-center gap-1 font-medium ${
                              iface.running
                                ? 'text-blue-600 dark:text-blue-400'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            <Activity className="w-3.5 h-3.5" />
                            {iface.running ? 'Virtual Up' : 'Virtual Standby'}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 font-medium">
                            <Link2Off className="w-3.5 h-3.5" />
                            Unplugged / No Link
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                        {iface.autoNegotiation ? `Auto-Neg: ${iface.autoNegotiation}` : `MTU ${iface.actualMtu || iface.mtu || 1500}`}
                        {iface.poeOut && iface.poeOut !== 'off' ? ` · PoE: ${iface.poeOut}` : ''}
                        {iface.sfpModulePresent ? ` · SFP ${iface.sfpRxPower || ''}` : ''}
                      </div>
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums whitespace-nowrap">
                      <div className={errTotal > 0 ? 'text-amber-600 dark:text-amber-400 font-semibold' : 'text-slate-600 dark:text-slate-300'}>
                        Err {errTotal} · Drop {dropTotal}
                      </div>
                      <div className="text-[11px] text-slate-400 dark:text-slate-500">
                        Downs: {iface.linkDowns}
                        {iface.lastLinkUpTime ? ` · Up ${iface.lastLinkUpTime.split(' ').pop()}` : ''}
                      </div>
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
                      className="py-3 px-5 text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-1">
                        {canCableTest && (
                          <button
                            type="button"
                            onClick={() => handleRunCableTest(iface)}
                            className="p-1.5 rounded-md text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                            title="Run TDR cable link test"
                          >
                            <Cable className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={togglingIfaceId === iface.id}
                          onClick={() => handleToggleInterfaceDisabled(iface)}
                          className={`p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 ${
                            iface.disabled
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-500 hover:text-amber-600 dark:hover:text-amber-400'
                          }`}
                          title={iface.disabled ? 'Enable interface' : 'Disable interface'}
                        >
                          <Power className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditInterface(iface)}
                          className="p-1.5 rounded-md text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                          title="Edit interface"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Simple Queues Summary + Link to Full Queue Manager */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Simple Queues &amp; Rate Shaping ({queues.length})
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onOpenQueueManager && (
              <button
                type="button"
                onClick={onOpenQueueManager}
                className="inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-[34px] px-3.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                Full Queue Manager
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={openCreateQueue}
              className="inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-[34px] px-3.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Queue
            </button>
          </div>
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

      {/* Cable Link & TDR Diagnostics Modal */}
      <MotionModal
        open={Boolean(cableTestModal)}
        onBackdropClick={() => setCableTestModal(null)}
        panelClassName="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl overflow-hidden max-h-[92vh] flex flex-col"
      >
        {cableTestModal && (
          <>
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <Cable className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  Cable &amp; Physical Link Diagnostics: {cableTestModal.iface.name}
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Ethernet negotiation, duplex, wire-pair TDR health, and optical/PoE telemetry
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCableTestModal(null)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              {cableTestModal.loading ? (
                <div className="py-10 text-center space-y-2 text-slate-500 dark:text-slate-400">
                  <RefreshCw className="w-5 h-5 mx-auto animate-spin text-blue-600 dark:text-blue-400" />
                  <div>Running RouterOS cable &amp; physical link diagnostics on {cableTestModal.iface.name}...</div>
                </div>
              ) : cableTestModal.error ? (
                <div className="p-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300">
                  {cableTestModal.error}
                </div>
              ) : cableTestModal.result ? (
                <>
                  {cableTestModal.result.note && (
                    <div className="p-3 rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50/80 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300">
                      {cableTestModal.result.note}
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-3 p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-100 dark:border-slate-800 font-mono tabular-nums">
                    <div>
                      <span className="text-[11px] text-slate-400 block">Link Status</span>
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {cableTestModal.result.status}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-400 block">Link Rate / Duplex</span>
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {cableTestModal.result.rate || 'No carrier'}
                        {cableTestModal.result.fullDuplex !== undefined
                          ? cableTestModal.result.fullDuplex
                            ? ' · Full Duplex'
                            : ' · Half Duplex'
                          : ''}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-400 block">Auto-Negotiation</span>
                      <span className="text-slate-700 dark:text-slate-300">
                        {cableTestModal.result.autoNegotiation || '--'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-400 block">Link Partner Caps</span>
                      <span className="text-slate-700 dark:text-slate-300 break-words">
                        {cableTestModal.result.linkPartnerAdvertising || '--'}
                      </span>
                    </div>
                  </div>

                  {cableTestModal.result.pairs.length > 0 && (
                    <div className="space-y-2">
                      <div className="font-semibold text-slate-800 dark:text-slate-200">
                        Copper Wire Pairs (TDR)
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        {cableTestModal.result.pairs.map((p) => {
                          const ok = p.status.toLowerCase().includes('normal');
                          return (
                            <div
                              key={p.pair}
                              className={`p-2.5 rounded-lg border font-mono ${
                                ok
                                  ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20'
                                  : 'border-amber-200 dark:border-amber-900/60 bg-amber-50/50 dark:bg-amber-950/20'
                              }`}
                            >
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {p.pair}
                              </div>
                              <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                                {p.status}
                                {p.distanceMeters !== undefined ? ` · ${p.distanceMeters}m` : ''}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {cableTestModal.result.sfpModulePresent && (
                    <div className="p-3 rounded-lg border border-blue-200 dark:border-blue-900/60 bg-blue-50/40 dark:bg-blue-950/20 space-y-1 font-mono">
                      <div className="font-semibold text-blue-800 dark:text-blue-300">
                        SFP / Optical Transceiver
                      </div>
                      <div className="text-slate-700 dark:text-slate-300">
                        {[
                          cableTestModal.result.sfpVendorName,
                          cableTestModal.result.sfpType,
                          cableTestModal.result.sfpTemperature ? `Temp ${cableTestModal.result.sfpTemperature}` : '',
                          cableTestModal.result.sfpRxPower ? `Rx ${cableTestModal.result.sfpRxPower}` : '',
                          cableTestModal.result.sfpTxPower ? `Tx ${cableTestModal.result.sfpTxPower}` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </div>
                  )}
                </>
              ) : null}

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => handleRunCableTest(cableTestModal.iface)}
                  disabled={cableTestModal.loading}
                  className="min-h-[36px] px-3.5 rounded-lg border border-blue-200 dark:border-blue-900 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40 font-medium disabled:opacity-60"
                >
                  Re-run Test
                </button>
                <button
                  type="button"
                  onClick={() => setCableTestModal(null)}
                  className="min-h-[36px] px-4 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-medium"
                >
                  Close
                </button>
              </div>
            </div>
          </>
        )}
      </MotionModal>
    </div>
  );
}
