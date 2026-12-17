import { useId, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { Activity, AlertTriangle, Check, Pause, Play } from 'lucide-react';
import { evaluateDirectionThreshold } from '../lib/bandwidthThresholds';
import { formatBps } from '../lib/format';
import { buildMonotoneAreaPath, useSpringTrafficSeries } from '../lib/trafficCurve';
import type { RouterInterface, TrafficSample } from '../types/mikrotik';

interface LiveTrafficChartProps {
  samples: TrafficSample[];
  interfaces: RouterInterface[];
  selectedInterface: string;
  onSelectInterface: (iface: string) => void;
  detectedWanInterface?: string;
  savedWanInterface?: string;
  detectingWan?: boolean;
  savingWan?: boolean;
  onAutoDetectWan?: () => void;
  onSaveManualWan?: (iface: string) => void;
  isPolling: boolean;
  onTogglePolling: () => void;
  pollIntervalMs: number;
  onChangeInterval: (ms: number) => void;
  rxThresholdBps?: number;
  txThresholdBps?: number;
  warningPct?: number;
  alertsEnabled?: boolean;
  height?: number;
}

export function LiveTrafficChart({
  samples,
  interfaces,
  selectedInterface,
  onSelectInterface,
  detectedWanInterface,
  savedWanInterface,
  detectingWan,
  savingWan,
  onAutoDetectWan,
  onSaveManualWan,
  isPolling,
  onTogglePolling,
  pollIntervalMs,
  onChangeInterval,
  rxThresholdBps = 0,
  txThresholdBps = 0,
  warningPct = 80,
  alertsEnabled = false,
  height = 250,
}: LiveTrafficChartProps) {
  const rawUid = useId();
  const uid = rawUid.replace(/:/g, '');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const safeSamples = useMemo(
    () => (Array.isArray(samples) ? samples.filter(Boolean) : []),
    [samples]
  );
  const safeInterfaces = Array.isArray(interfaces) ? interfaces : [];

  const width = 760;
  const padLeft = 64;
  const padRight = 16;
  const padTop = 18;
  const padBottom = 28;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const baselineY = padTop + plotH;

  const latest = safeSamples[safeSamples.length - 1];

  const stats = useMemo(() => {
    if (safeSamples.length === 0) {
      return {
        maxBps: 10_000_000,
        peakRx: 0,
        peakTx: 0,
        peakRxIdx: -1,
        peakTxIdx: -1,
        avgRx: 0,
        avgTx: 0,
      };
    }
    let peakRx = -1;
    let peakTx = -1;
    let peakRxIdx = -1;
    let peakTxIdx = -1;
    let sumRx = 0;
    let sumTx = 0;
    safeSamples.forEach((s, idx) => {
      if (s.rxBps > peakRx) {
        peakRx = s.rxBps;
        peakRxIdx = idx;
      }
      if (s.txBps > peakTx) {
        peakTx = s.txBps;
        peakTxIdx = idx;
      }
      sumRx += s.rxBps;
      sumTx += s.txBps;
    });
    const safePeakRx = Math.max(0, peakRx);
    const safePeakTx = Math.max(0, peakTx);
    const rawMax = Math.max(safePeakRx, safePeakTx, 2_000_000);
    const maxBps = rawMax * 1.18;
    return {
      maxBps,
      peakRx: safePeakRx,
      peakTx: safePeakTx,
      peakRxIdx,
      peakTxIdx,
      avgRx: sumRx / safeSamples.length,
      avgTx: sumTx / safeSamples.length,
    };
  }, [safeSamples]);

  const { animatedSamples, animatedMaxBps } = useSpringTrafficSeries(
    safeSamples,
    stats.maxBps,
    selectedInterface
  );

  const displaySamples =
    animatedSamples.length === safeSamples.length ? animatedSamples : safeSamples;
  const displayMaxBps = Math.max(animatedMaxBps || stats.maxBps, 2_000_000);

  const { rxLine, rxArea, txLine, txArea, points } = useMemo(() => {
    if (displaySamples.length === 0) {
      return { rxLine: '', rxArea: '', txLine: '', txArea: '', points: [] };
    }
    const count = Math.max(displaySamples.length - 1, 1);
    const pts = displaySamples.map((s, idx) => {
      const x = padLeft + (idx / count) * plotW;
      const yRx =
        padTop + plotH - (Math.min(Math.max(s.rxBps, 0), displayMaxBps) / displayMaxBps) * plotH;
      const yTx =
        padTop + plotH - (Math.min(Math.max(s.txBps, 0), displayMaxBps) / displayMaxBps) * plotH;
      return {
        x,
        yRx,
        yTx,
        sample: safeSamples[idx] || s,
      };
    });

    const rx = buildMonotoneAreaPath(
      pts.map((p) => ({ x: p.x, y: p.yRx })),
      baselineY,
      padTop
    );
    const tx = buildMonotoneAreaPath(
      pts.map((p) => ({ x: p.x, y: p.yTx })),
      baselineY,
      padTop
    );

    return {
      rxLine: rx.line,
      rxArea: rx.area,
      txLine: tx.line,
      txArea: tx.area,
      points: pts,
    };
  }, [displaySamples, safeSamples, displayMaxBps, plotW, plotH, baselineY]);

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((frac) => ({
    y: padTop + plotH - frac * plotH,
    label: formatBps(displayMaxBps * frac),
  }));

  const hovered = hoverIdx !== null && points[hoverIdx] ? points[hoverIdx] : null;
  const latestPt = points.length > 0 ? points[points.length - 1] : null;
  const peakRxPt =
    stats.peakRxIdx >= 0 && stats.peakRx > 0 && points[stats.peakRxIdx]
      ? points[stats.peakRxIdx]
      : null;
  const peakTxPt =
    stats.peakTxIdx >= 0 && stats.peakTx > 0 && points[stats.peakTxIdx]
      ? points[stats.peakTxIdx]
      : null;

  const rxEval = alertsEnabled
    ? evaluateDirectionThreshold(latest?.rxBps ?? 0, rxThresholdBps, warningPct)
    : { status: 'normal' as const, pct: 0 };
  const txEval = alertsEnabled
    ? evaluateDirectionThreshold(latest?.txBps ?? 0, txThresholdBps, warningPct)
    : { status: 'normal' as const, pct: 0 };
  const overallAlert =
    rxEval.status === 'exceeded' || txEval.status === 'exceeded'
      ? 'exceeded'
      : rxEval.status === 'warning' || txEval.status === 'warning'
        ? 'warning'
        : 'normal';

  const rxLimitY =
    alertsEnabled && rxThresholdBps > 0 && rxThresholdBps <= displayMaxBps * 1.05
      ? padTop + plotH - (Math.min(rxThresholdBps, displayMaxBps) / displayMaxBps) * plotH
      : null;
  const txLimitY =
    alertsEnabled && txThresholdBps > 0 && txThresholdBps <= displayMaxBps * 1.05
      ? padTop + plotH - (Math.min(txThresholdBps, displayMaxBps) / displayMaxBps) * plotH
      : null;

  // Dynamic peak spike altitude zone (top ~34% of each active peak wave, or threshold alert floor)
  const peakRxFloorY = peakRxPt
    ? Math.min(baselineY - 6, peakRxPt.yRx + (baselineY - peakRxPt.yRx) * 0.34)
    : padTop + plotH * 0.35;
  const rxSpikeClipY =
    rxLimitY !== null ? Math.max(padTop + 4, Math.min(peakRxFloorY, rxLimitY + 12)) : peakRxFloorY;

  const peakTxFloorY = peakTxPt
    ? Math.min(baselineY - 6, peakTxPt.yTx + (baselineY - peakTxPt.yTx) * 0.34)
    : padTop + plotH * 0.35;
  const txSpikeClipY =
    txLimitY !== null ? Math.max(padTop + 4, Math.min(peakTxFloorY, txLimitY + 12)) : peakTxFloorY;

  const rxPeakIsHot = rxEval.status === 'exceeded';
  const rxPeakIsWarn = rxEval.status === 'warning';
  const txPeakIsHot = txEval.status === 'exceeded';
  const txPeakIsWarn = txEval.status === 'warning';

  const rxCrestColor = rxPeakIsHot
    ? '#F87171'
    : rxPeakIsWarn
      ? '#FBBF24'
      : '#38BDF8';
  const rxCrestHighlight = rxPeakIsHot
    ? '#FECACA'
    : rxPeakIsWarn
      ? '#FEF08A'
      : '#BAE6FD';
  const txCrestColor = txPeakIsHot
    ? '#F87171'
    : txPeakIsWarn
      ? '#FBBF24'
      : '#34D399';
  const txCrestHighlight = txPeakIsHot
    ? '#FECACA'
    : txPeakIsWarn
      ? '#FEF08A'
      : '#A7F3D0';

  const rxHasDistinctPeak =
    safeSamples.length > 2 && stats.peakRx > Math.max(stats.avgRx * 1.18, 25_000);
  const txHasDistinctPeak =
    safeSamples.length > 2 && stats.peakTx > Math.max(stats.avgTx * 1.18, 25_000);

  const ids = {
    rxFill: `rxFill-${uid}`,
    txFill: `txFill-${uid}`,
    rxStroke: `rxStroke-${uid}`,
    txStroke: `txStroke-${uid}`,
    rxPeakArea: `rxPeakArea-${uid}`,
    txPeakArea: `txPeakArea-${uid}`,
    rxGlowFilter: `rxPeakGlow-${uid}`,
    txGlowFilter: `txPeakGlow-${uid}`,
    rxSpikeClip: `rxSpikeClip-${uid}`,
    txSpikeClip: `txSpikeClip-${uid}`,
  };

  return (
    <div
      className={`bg-white/92 dark:bg-slate-900/92 backdrop-blur-xs border rounded-xl p-4 sm:p-5 transition-colors ${
        overallAlert === 'exceeded'
          ? 'border-red-400 dark:border-red-800/80 ring-1 ring-red-500/20'
          : overallAlert === 'warning'
            ? 'border-amber-300 dark:border-amber-700/80'
            : 'border-slate-200 dark:border-slate-800'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Real-Time Interface Traffic
            </h2>
            {isPolling && (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" aria-hidden="true" />
                Live
              </span>
            )}
            {overallAlert === 'exceeded' && (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-600 dark:text-red-400">
                <AlertTriangle className="w-3.5 h-3.5 animate-pulse" />
                Threshold Exceeded
              </span>
            )}
            {overallAlert === 'warning' && (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-600 dark:text-amber-400">
                <AlertTriangle className="w-3.5 h-3.5" />
                Near Limit
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Rx/Tx throughput sampled from {selectedInterface}
            {savedWanInterface && savedWanInterface !== 'auto' && selectedInterface === savedWanInterface
              ? ' (Saved Manual WAN)'
              : detectedWanInterface && selectedInterface === detectedWanInterface
                ? ' (Auto-detected WAN)'
                : savedWanInterface && savedWanInterface !== 'auto'
                  ? ` · Saved WAN: ${savedWanInterface}`
                  : detectedWanInterface
                    ? ` · Detected WAN: ${detectedWanInterface}`
                    : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <select
            aria-label="Select network interface"
            value={selectedInterface}
            onChange={(e) => onSelectInterface(e.target.value)}
            className="w-full sm:w-auto h-11 sm:h-9 px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            {safeInterfaces.map((iface) => (
              <option key={iface.id} value={iface.name}>
                {iface.name}
                {iface.name === savedWanInterface && savedWanInterface !== 'auto'
                  ? ' [Saved WAN]'
                  : iface.name === detectedWanInterface
                    ? ' [WAN]'
                    : ''}
                {iface.running ? ' (up)' : ' (down)'}
              </option>
            ))}
          </select>

          {onSaveManualWan && selectedInterface && (
            <button
              type="button"
              disabled={savingWan || savedWanInterface === selectedInterface}
              onClick={() => onSaveManualWan(selectedInterface)}
              title={`Save ${selectedInterface} as manual WAN interface for this router`}
              className={`inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[36px] px-3 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 disabled:opacity-70 ${
                savedWanInterface === selectedInterface
                  ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                  : 'border-blue-200 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300 hover:bg-blue-100/70 dark:hover:bg-blue-950/50'
              }`}
            >
              <Check className="w-3.5 h-3.5" />
              {savingWan
                ? 'Saving...'
                : savedWanInterface === selectedInterface
                  ? 'WAN Saved'
                  : 'Save WAN'}
            </button>
          )}

          {onAutoDetectWan && (
            <button
              type="button"
              disabled={detectingWan}
              onClick={onAutoDetectWan}
              title="Auto-detect active RouterOS WAN interface"
              className="inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[36px] px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              <Activity className={`w-3.5 h-3.5 ${detectingWan ? 'animate-pulse text-blue-500' : ''}`} />
              {detectingWan ? 'Detecting...' : 'Auto WAN'}
            </button>
          )}

          <div className="flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
            {[1000, 2000, 5000].map((ms) => (
              <button
                key={ms}
                type="button"
                onClick={() => onChangeInterval(ms)}
                className={`min-h-[36px] sm:min-h-0 px-2.5 py-1 text-xs font-mono rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  pollIntervalMs === ms
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {ms / 1000}s
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onTogglePolling}
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[36px] px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 flex-1 sm:flex-initial"
          >
            {isPolling ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {isPolling ? 'Pause' : 'Resume'}
          </button>
        </div>
      </div>

      {/* Current throughput strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-3.5 border-b border-slate-100 dark:border-slate-800">
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <span className="w-2.5 h-0.5 bg-gradient-to-r from-blue-600 to-sky-400 inline-block rounded-full" aria-hidden="true" />
            Rx Download
            {rxEval.status === 'exceeded' && (
              <span className="text-[10px] font-semibold text-red-600 dark:text-red-400">
                OVER LIMIT
              </span>
            )}
            {rxEval.status === 'warning' && (
              <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                {Math.round(rxEval.pct)}%
              </span>
            )}
          </div>
          <div
            className={`text-lg font-semibold font-mono tabular-nums mt-0.5 ${
              rxEval.status === 'exceeded'
                ? 'text-red-600 dark:text-red-400'
                : rxEval.status === 'warning'
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-slate-900 dark:text-white'
            }`}
          >
            {formatBps(latest?.rxBps ?? 0)}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            Peak {formatBps(stats.peakRx)} · {latest?.rxPps ?? 0} pps
            {alertsEnabled && rxThresholdBps > 0 ? ` · Limit ${formatBps(rxThresholdBps)}` : ''}
          </div>
        </div>

        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <span className="w-2.5 h-0.5 bg-gradient-to-r from-emerald-600 to-emerald-300 inline-block rounded-full" aria-hidden="true" />
            Tx Upload
            {txEval.status === 'exceeded' && (
              <span className="text-[10px] font-semibold text-red-600 dark:text-red-400">
                OVER LIMIT
              </span>
            )}
            {txEval.status === 'warning' && (
              <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                {Math.round(txEval.pct)}%
              </span>
            )}
          </div>
          <div
            className={`text-lg font-semibold font-mono tabular-nums mt-0.5 ${
              txEval.status === 'exceeded'
                ? 'text-red-600 dark:text-red-400'
                : txEval.status === 'warning'
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-slate-900 dark:text-white'
            }`}
          >
            {formatBps(latest?.txBps ?? 0)}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            Peak {formatBps(stats.peakTx)} · {latest?.txPps ?? 0} pps
            {alertsEnabled && txThresholdBps > 0 ? ` · Limit ${formatBps(txThresholdBps)}` : ''}
          </div>
        </div>

        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Window Avg Rx</div>
          <div className="text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
            {formatBps(stats.avgRx)}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            Last {safeSamples.length} samples
          </div>
        </div>

        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Window Avg Tx</div>
          <div className="text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
            {formatBps(stats.avgTx)}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {latest?.timeLabel || '--:--:--'}
          </div>
        </div>
      </div>

      {/* SVG Time-Series Chart with Smooth Splines & Peak Spike Glowing Gradients */}
      <div className="relative mt-3 w-full">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-auto overflow-visible select-none"
          onMouseLeave={() => setHoverIdx(null)}
        >
          <defs>
            {/* Glowing Peak Bloom Filters */}
            <filter id={ids.rxGlowFilter} x="-15%" y="-35%" width="130%" height="170%">
              <feGaussianBlur in="SourceGraphic" stdDeviation="4.5" result="blur" />
              <feColorMatrix
                in="blur"
                type="matrix"
                values="1 0 0 0 0   0 1 0 0 0   0 0 1 0 0   0 0 0 1.45 0"
                result="boosted"
              />
              <feMerge>
                <feMergeNode in="boosted" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>

            <filter id={ids.txGlowFilter} x="-15%" y="-35%" width="130%" height="170%">
              <feGaussianBlur in="SourceGraphic" stdDeviation="4" result="blur" />
              <feColorMatrix
                in="blur"
                type="matrix"
                values="1 0 0 0 0   0 1 0 0 0   0 0 1 0 0   0 0 0 1.35 0"
                result="boosted"
              />
              <feMerge>
                <feMergeNode in="boosted" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>

            {/* User-Space Vertical Stroke Gradients (brighter luminous crest at high peaks) */}
            <linearGradient
              id={ids.rxStroke}
              gradientUnits="userSpaceOnUse"
              x1={padLeft}
              y1={peakRxPt ? Math.max(padTop, peakRxPt.yRx) : padTop}
              x2={padLeft}
              y2={baselineY}
            >
              <stop offset="0%" stopColor={rxCrestHighlight} />
              <stop offset="22%" stopColor={rxCrestColor} />
              <stop offset="60%" stopColor="#2563EB" />
              <stop offset="100%" stopColor="#1D4ED8" />
            </linearGradient>

            <linearGradient
              id={ids.txStroke}
              gradientUnits="userSpaceOnUse"
              x1={padLeft}
              y1={peakTxPt ? Math.max(padTop, peakTxPt.yTx) : padTop}
              x2={padLeft}
              y2={baselineY}
            >
              <stop offset="0%" stopColor={txCrestHighlight} />
              <stop offset="22%" stopColor={txCrestColor} />
              <stop offset="60%" stopColor="#10B981" />
              <stop offset="100%" stopColor="#059669" />
            </linearGradient>

            {/* Radiant Area Gradients */}
            <linearGradient
              id={ids.rxFill}
              gradientUnits="userSpaceOnUse"
              x1={padLeft}
              y1={peakRxPt ? Math.max(padTop, peakRxPt.yRx) : padTop}
              x2={padLeft}
              y2={baselineY}
            >
              <stop offset="0%" stopColor={rxCrestColor} stopOpacity="0.38" />
              <stop offset="28%" stopColor="#3B82F6" stopOpacity="0.22" />
              <stop offset="72%" stopColor="#2563EB" stopOpacity="0.07" />
              <stop offset="100%" stopColor="#2563EB" stopOpacity="0.005" />
            </linearGradient>

            <linearGradient
              id={ids.txFill}
              gradientUnits="userSpaceOnUse"
              x1={padLeft}
              y1={peakTxPt ? Math.max(padTop, peakTxPt.yTx) : padTop}
              x2={padLeft}
              y2={baselineY}
            >
              <stop offset="0%" stopColor={txCrestColor} stopOpacity="0.32" />
              <stop offset="28%" stopColor="#10B981" stopOpacity="0.18" />
              <stop offset="72%" stopColor="#16A34A" stopOpacity="0.06" />
              <stop offset="100%" stopColor="#16A34A" stopOpacity="0.005" />
            </linearGradient>

            {/* Intense Spike-Crest Vertical Beam Gradient */}
            <linearGradient
              id={ids.rxPeakArea}
              gradientUnits="userSpaceOnUse"
              x1={padLeft}
              y1={peakRxPt ? peakRxPt.yRx : padTop}
              x2={padLeft}
              y2={rxSpikeClipY + 26}
            >
              <stop offset="0%" stopColor={rxCrestColor} stopOpacity="0.46" />
              <stop offset="100%" stopColor={rxCrestColor} stopOpacity="0" />
            </linearGradient>

            <linearGradient
              id={ids.txPeakArea}
              gradientUnits="userSpaceOnUse"
              x1={padLeft}
              y1={peakTxPt ? peakTxPt.yTx : padTop}
              x2={padLeft}
              y2={txSpikeClipY + 26}
            >
              <stop offset="0%" stopColor={txCrestColor} stopOpacity="0.40" />
              <stop offset="100%" stopColor={txCrestColor} stopOpacity="0" />
            </linearGradient>

            {/* Peak Spike Clipping Bands */}
            <clipPath id={ids.rxSpikeClip}>
              <rect x={padLeft - 4} y={0} width={plotW + 8} height={Math.max(0, rxSpikeClipY)} />
            </clipPath>
            <clipPath id={ids.txSpikeClip}>
              <rect x={padLeft - 4} y={0} width={plotW + 8} height={Math.max(0, txSpikeClipY)} />
            </clipPath>
          </defs>

          {/* Horizontal grid lines */}
          {yTicks.map((tick, idx) => (
            <g key={idx}>
              <line
                x1={padLeft}
                y1={tick.y}
                x2={width - padRight}
                y2={tick.y}
                className="stroke-slate-100 dark:stroke-slate-800"
                strokeWidth="1"
              />
              <text
                x={padLeft - 8}
                y={tick.y + 4}
                textAnchor="end"
                className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono tabular-nums"
              >
                {tick.label}
              </text>
            </g>
          ))}

          {/* Smooth Area Fills & Glowing Spike Layers */}
          {displaySamples.length > 1 && (
            <>
              <path d={rxArea} fill={`url(#${ids.rxFill})`} />
              <path d={txArea} fill={`url(#${ids.txFill})`} />

              {/* Radiant Spike Area Illumination (clipped strictly to peak crests) */}
              <path
                d={rxArea}
                fill={`url(#${ids.rxPeakArea})`}
                clipPath={`url(#${ids.rxSpikeClip})`}
              />
              <path
                d={txArea}
                fill={`url(#${ids.txPeakArea})`}
                clipPath={`url(#${ids.txSpikeClip})`}
              />

              {/* Peak Spike Bloom Halo (only glows where waveform enters peak spike band) */}
              <path
                d={rxLine}
                fill="none"
                stroke={rxCrestColor}
                strokeWidth="6"
                strokeOpacity="0.62"
                strokeLinecap="round"
                strokeLinejoin="round"
                clipPath={`url(#${ids.rxSpikeClip})`}
                filter={`url(#${ids.rxGlowFilter})`}
              />
              <path
                d={txLine}
                fill="none"
                stroke={txCrestColor}
                strokeWidth="5.5"
                strokeOpacity="0.56"
                strokeLinecap="round"
                strokeLinejoin="round"
                clipPath={`url(#${ids.txSpikeClip})`}
                filter={`url(#${ids.txGlowFilter})`}
              />

              {/* Primary Smooth Monotone Curves */}
              <path
                d={rxLine}
                fill="none"
                stroke={`url(#${ids.rxStroke})`}
                strokeWidth="2.35"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d={txLine}
                fill="none"
                stroke={`url(#${ids.txStroke})`}
                strokeWidth="2.15"
                strokeLinecap="round"
                strokeLinejoin="round"
              />

              {/* Crisp Luminous Core Highlight on Peak Spikes */}
              <path
                d={rxLine}
                fill="none"
                stroke={rxCrestHighlight}
                strokeWidth="1.25"
                strokeOpacity="0.72"
                strokeLinecap="round"
                clipPath={`url(#${ids.rxSpikeClip})`}
              />
              <path
                d={txLine}
                fill="none"
                stroke={txCrestHighlight}
                strokeWidth="1.15"
                strokeOpacity="0.68"
                strokeLinecap="round"
                clipPath={`url(#${ids.txSpikeClip})`}
              />
            </>
          )}

          {/* Peak Spike Crest Beacons */}
          {rxHasDistinctPeak && peakRxPt && (
            <g className="pointer-events-none">
              <motion.circle
                cx={peakRxPt.x}
                cy={peakRxPt.yRx}
                r={8}
                fill={rxCrestColor}
                fillOpacity={0.2}
                animate={{ cx: peakRxPt.x, cy: peakRxPt.yRx }}
                transition={{ type: 'spring', stiffness: 210, damping: 24 }}
                filter={`url(#${ids.rxGlowFilter})`}
              />
              <motion.circle
                cx={peakRxPt.x}
                cy={peakRxPt.yRx}
                r={3.25}
                fill={rxCrestHighlight}
                stroke={rxCrestColor}
                strokeWidth={1.5}
                animate={{ cx: peakRxPt.x, cy: peakRxPt.yRx }}
                transition={{ type: 'spring', stiffness: 210, damping: 24 }}
              />
            </g>
          )}

          {txHasDistinctPeak && peakTxPt && (
            <g className="pointer-events-none">
              <motion.circle
                cx={peakTxPt.x}
                cy={peakTxPt.yTx}
                r={7.5}
                fill={txCrestColor}
                fillOpacity={0.18}
                animate={{ cx: peakTxPt.x, cy: peakTxPt.yTx }}
                transition={{ type: 'spring', stiffness: 210, damping: 24 }}
                filter={`url(#${ids.txGlowFilter})`}
              />
              <motion.circle
                cx={peakTxPt.x}
                cy={peakTxPt.yTx}
                r={3}
                fill={txCrestHighlight}
                stroke={txCrestColor}
                strokeWidth={1.5}
                animate={{ cx: peakTxPt.x, cy: peakTxPt.yTx }}
                transition={{ type: 'spring', stiffness: 210, damping: 24 }}
              />
            </g>
          )}

          {/* Live Stream Head Tracer Beacons */}
          {isPolling && latestPt && displaySamples.length > 1 && (
            <g className="pointer-events-none">
              <motion.circle
                cx={latestPt.x}
                cy={latestPt.yRx}
                r={7}
                fill={rxCrestColor}
                fillOpacity={0.22}
                animate={{ cx: latestPt.x, cy: latestPt.yRx, scale: [1, 1.32, 1] }}
                transition={{
                  cx: { type: 'spring', stiffness: 260, damping: 24 },
                  cy: { type: 'spring', stiffness: 220, damping: 22 },
                  scale: { duration: 1.8, repeat: Infinity, ease: 'easeInOut' },
                }}
              />
              <motion.circle
                cx={latestPt.x}
                cy={latestPt.yRx}
                r={3.5}
                fill="#2563EB"
                stroke="#ffffff"
                strokeWidth={1.5}
                animate={{ cx: latestPt.x, cy: latestPt.yRx }}
                transition={{ type: 'spring', stiffness: 220, damping: 22 }}
              />

              <motion.circle
                cx={latestPt.x}
                cy={latestPt.yTx}
                r={6.5}
                fill={txCrestColor}
                fillOpacity={0.2}
                animate={{ cx: latestPt.x, cy: latestPt.yTx, scale: [1, 1.28, 1] }}
                transition={{
                  cx: { type: 'spring', stiffness: 260, damping: 24 },
                  cy: { type: 'spring', stiffness: 220, damping: 22 },
                  scale: { duration: 1.8, delay: 0.35, repeat: Infinity, ease: 'easeInOut' },
                }}
              />
              <motion.circle
                cx={latestPt.x}
                cy={latestPt.yTx}
                r={3.25}
                fill="#10B981"
                stroke="#ffffff"
                strokeWidth={1.5}
                animate={{ cx: latestPt.x, cy: latestPt.yTx }}
                transition={{ type: 'spring', stiffness: 220, damping: 22 }}
              />
            </g>
          )}

          {/* Threshold reference lines when in visible chart scale */}
          {rxLimitY !== null && (
            <g>
              <line
                x1={padLeft}
                y1={rxLimitY}
                x2={width - padRight}
                y2={rxLimitY}
                stroke="#EF4444"
                strokeDasharray="5 4"
                strokeWidth="1.25"
                opacity="0.85"
              />
              <text
                x={width - padRight - 4}
                y={Math.max(padTop + 10, rxLimitY - 4)}
                textAnchor="end"
                className="fill-red-600 dark:fill-red-400 text-[10px] font-mono font-semibold"
              >
                Rx Limit ({formatBps(rxThresholdBps)})
              </text>
            </g>
          )}
          {txLimitY !== null && (
            <g>
              <line
                x1={padLeft}
                y1={txLimitY}
                x2={width - padRight}
                y2={txLimitY}
                stroke="#D97706"
                strokeDasharray="4 4"
                strokeWidth="1.25"
                opacity="0.85"
              />
              <text
                x={width - padRight - 4}
                y={Math.min(padTop + plotH - 4, txLimitY + 11)}
                textAnchor="end"
                className="fill-amber-600 dark:fill-amber-400 text-[10px] font-mono font-semibold"
              >
                Tx Limit ({formatBps(txThresholdBps)})
              </text>
            </g>
          )}

          {/* X-axis timestamps */}
          {points
            .filter((_, idx) => idx === 0 || idx === Math.floor(points.length / 2) || idx === points.length - 1)
            .map((p, i) => (
              <text
                key={i}
                x={p.x}
                y={height - 6}
                textAnchor={i === 0 ? 'start' : i === 2 ? 'end' : 'middle'}
                className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono tabular-nums"
              >
                {p.sample.timeLabel}
              </text>
            ))}

          {/* Hover vertical guide & spring-tracked focus beacons */}
          {hovered && (
            <g className="pointer-events-none">
              <motion.line
                x1={hovered.x}
                y1={padTop}
                x2={hovered.x}
                y2={padTop + plotH}
                animate={{ x1: hovered.x, x2: hovered.x }}
                transition={{ type: 'spring', stiffness: 360, damping: 30 }}
                className="stroke-slate-400 dark:stroke-slate-500"
                strokeDasharray="3 3"
                strokeWidth="1"
              />
              <motion.circle
                cx={hovered.x}
                cy={hovered.yRx}
                r={5}
                fill="#2563EB"
                stroke="#ffffff"
                strokeWidth={1.75}
                animate={{ cx: hovered.x, cy: hovered.yRx }}
                transition={{ type: 'spring', stiffness: 360, damping: 28 }}
              />
              <motion.circle
                cx={hovered.x}
                cy={hovered.yTx}
                r={5}
                fill="#10B981"
                stroke="#ffffff"
                strokeWidth={1.75}
                animate={{ cx: hovered.x, cy: hovered.yTx }}
                transition={{ type: 'spring', stiffness: 360, damping: 28 }}
              />
            </g>
          )}

          {points.map((p, idx) => {
            const colW = plotW / Math.max(points.length, 1);
            return (
              <rect
                key={idx}
                x={p.x - colW / 2}
                y={padTop}
                width={Math.max(colW, 6)}
                height={plotH}
                fill="transparent"
                onMouseEnter={() => setHoverIdx(idx)}
              />
            );
          })}
        </svg>

        {hovered && (
          <motion.div
            initial={{ opacity: 0, y: -4, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ type: 'spring', stiffness: 320, damping: 26 }}
            className="absolute top-2 right-4 bg-slate-900/95 backdrop-blur-xs text-white text-xs rounded-lg px-3 py-2 border border-slate-700/90 shadow-lg pointer-events-none font-mono tabular-nums"
          >
            <div className="text-slate-400 text-[11px] mb-1">{hovered.sample.timeLabel}</div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-sky-400">Rx:</span>
              <span>{formatBps(hovered.sample.rxBps)}</span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-emerald-400">Tx:</span>
              <span>{formatBps(hovered.sample.txBps)}</span>
            </div>
          </motion.div>
        )}
      </div>
    </div>
  );
}
