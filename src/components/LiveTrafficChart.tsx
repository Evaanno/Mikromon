import { useMemo, useState } from 'react';
import { Activity, AlertTriangle, Check, Pause, Play } from 'lucide-react';
import { evaluateDirectionThreshold } from '../lib/bandwidthThresholds';
import { formatBps } from '../lib/format';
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
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const safeSamples = Array.isArray(samples) ? samples.filter(Boolean) : [];
  const safeInterfaces = Array.isArray(interfaces) ? interfaces : [];

  const width = 760;
  const padLeft = 64;
  const padRight = 16;
  const padTop = 18;
  const padBottom = 28;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const latest = safeSamples[safeSamples.length - 1];

  const stats = useMemo(() => {
    if (safeSamples.length === 0) {
      return { maxBps: 10_000_000, peakRx: 0, peakTx: 0, avgRx: 0, avgTx: 0 };
    }
    let peakRx = 0;
    let peakTx = 0;
    let sumRx = 0;
    let sumTx = 0;
    for (const s of safeSamples) {
      if (s.rxBps > peakRx) peakRx = s.rxBps;
      if (s.txBps > peakTx) peakTx = s.txBps;
      sumRx += s.rxBps;
      sumTx += s.txBps;
    }
    const rawMax = Math.max(peakRx, peakTx, 2_000_000);
    const maxBps = rawMax * 1.18;
    return {
      maxBps,
      peakRx,
      peakTx,
      avgRx: sumRx / safeSamples.length,
      avgTx: sumTx / safeSamples.length,
    };
  }, [safeSamples]);

  const { rxLine, rxArea, txLine, txArea, points } = useMemo(() => {
    if (safeSamples.length === 0) {
      return { rxLine: '', rxArea: '', txLine: '', txArea: '', points: [] };
    }
    const count = Math.max(safeSamples.length - 1, 1);
    const pts = safeSamples.map((s, idx) => {
      const x = padLeft + (idx / count) * plotW;
      const yRx = padTop + plotH - (Math.min(s.rxBps, stats.maxBps) / stats.maxBps) * plotH;
      const yTx = padTop + plotH - (Math.min(s.txBps, stats.maxBps) / stats.maxBps) * plotH;
      return { x, yRx, yTx, sample: s };
    });

    const rxPath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.yRx.toFixed(1)}`).join(' ');
    const txPath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.yTx.toFixed(1)}`).join(' ');
    const baseY = (padTop + plotH).toFixed(1);
    const firstX = pts[0].x.toFixed(1);
    const lastX = pts[pts.length - 1].x.toFixed(1);

    return {
      rxLine: rxPath,
      rxArea: `${rxPath} L ${lastX} ${baseY} L ${firstX} ${baseY} Z`,
      txLine: txPath,
      txArea: `${txPath} L ${lastX} ${baseY} L ${firstX} ${baseY} Z`,
      points: pts,
    };
  }, [safeSamples, stats.maxBps, plotW, plotH]);

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((frac) => ({
    y: padTop + plotH - frac * plotH,
    label: formatBps(stats.maxBps * frac),
  }));

  const hovered = hoverIdx !== null && points[hoverIdx] ? points[hoverIdx] : null;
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
    alertsEnabled && rxThresholdBps > 0 && rxThresholdBps <= stats.maxBps * 1.05
      ? padTop + plotH - (Math.min(rxThresholdBps, stats.maxBps) / stats.maxBps) * plotH
      : null;
  const txLimitY =
    alertsEnabled && txThresholdBps > 0 && txThresholdBps <= stats.maxBps * 1.05
      ? padTop + plotH - (Math.min(txThresholdBps, stats.maxBps) / stats.maxBps) * plotH
      : null;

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
            <span className="w-2.5 h-0.5 bg-blue-600 inline-block" aria-hidden="true" />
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
            <span className="w-2.5 h-0.5 bg-emerald-600 inline-block" aria-hidden="true" />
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

      {/* SVG Time-Series Chart */}
      <div className="relative mt-3 w-full">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-auto overflow-visible select-none"
          onMouseLeave={() => setHoverIdx(null)}
        >
          <defs>
            <linearGradient id="rxFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#2563EB" stopOpacity="0.24" />
              <stop offset="100%" stopColor="#2563EB" stopOpacity="0.01" />
            </linearGradient>
            <linearGradient id="txFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#16A34A" stopOpacity="0.20" />
              <stop offset="100%" stopColor="#16A34A" stopOpacity="0.01" />
            </linearGradient>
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
                className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono"
              >
                {tick.label}
              </text>
            </g>
          ))}

          {/* Area fills and lines */}
          {safeSamples.length > 1 && (
            <>
              <path d={rxArea} fill="url(#rxFill)" />
              <path d={txArea} fill="url(#txFill)" />
              <path d={rxLine} fill="none" stroke="#2563EB" strokeWidth="2" strokeLinejoin="round" />
              <path d={txLine} fill="none" stroke="#16A34A" strokeWidth="2" strokeLinejoin="round" />
            </>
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
                className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono"
              >
                {p.sample.timeLabel}
              </text>
            ))}

          {/* Hover vertical guide & interactive capture columns */}
          {hovered && (
            <g>
              <line
                x1={hovered.x}
                y1={padTop}
                x2={hovered.x}
                y2={padTop + plotH}
                className="stroke-slate-400 dark:stroke-slate-500"
                strokeDasharray="3 3"
                strokeWidth="1"
              />
              <circle cx={hovered.x} cy={hovered.yRx} r="4" fill="#2563EB" stroke="#ffffff" strokeWidth="1.5" />
              <circle cx={hovered.x} cy={hovered.yTx} r="4" fill="#16A34A" stroke="#ffffff" strokeWidth="1.5" />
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
          <div className="absolute top-2 right-4 bg-slate-900 text-white text-xs rounded-lg px-3 py-2 border border-slate-700 pointer-events-none font-mono tabular-nums">
            <div className="text-slate-400 text-[11px] mb-1">{hovered.sample.timeLabel}</div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-blue-400">Rx:</span>
              <span>{formatBps(hovered.sample.rxBps)}</span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-emerald-400">Tx:</span>
              <span>{formatBps(hovered.sample.txBps)}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
