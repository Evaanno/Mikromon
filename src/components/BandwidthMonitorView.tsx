import { useEffect, useState } from 'react';
import { Activity, Edit3, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { mikrotikApi } from '../lib/api';
import { formatBps, formatBytes } from '../lib/format';
import type { RouterInterface, SimpleQueue, TrafficSample } from '../types/mikrotik';
import { LiveTrafficChart } from './LiveTrafficChart';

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

      {/* All-Interface Live Traffic Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
        {safeInterfaces.map((iface) => {
          const isSelected = iface.name === selectedInterface;
          const pts = interfaceHistory[iface.name] || [];
          return (
            <button
              key={iface.id}
              type="button"
              onClick={() => onSelectInterface(iface.name)}
              className={`text-left bg-white dark:bg-slate-900 rounded-xl p-4 border transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md ${
                isSelected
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
                <span
                  className={`text-[11px] font-medium shrink-0 ${
                    iface.disabled
                      ? 'text-slate-400'
                      : iface.running
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {iface.disabled ? 'Off' : iface.running ? 'Up' : 'Down'}
                </span>
              </div>

              <div className="mt-2">
                <MiniSparkline points={pts} />
              </div>

              <div className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-2 text-[11px] font-mono tabular-nums">
                <div>
                  <span className="text-slate-400 block">Rx</span>
                  <span className="text-blue-600 dark:text-blue-400 font-semibold">
                    {formatBps(iface.rxBitsPerSecond)}
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-slate-400 block">Tx</span>
                  <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                    {formatBps(iface.txBitsPerSecond)}
                  </span>
                </div>
              </div>
            </button>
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
            return (
              <div
                key={iface.id}
                onClick={() => onSelectInterface(iface.name)}
                className={`p-4 space-y-2.5 text-xs cursor-pointer transition-colors ${
                  isSelected
                    ? 'bg-blue-50/60 dark:bg-blue-950/30'
                    : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-sm text-slate-900 dark:text-white truncate">
                      {iface.name}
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
                    <span className="text-blue-600 dark:text-blue-400 font-semibold">
                      {formatBps(iface.rxBitsPerSecond)}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-[11px] text-slate-400 block">Live Tx</span>
                    <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                      {formatBps(iface.txBitsPerSecond)}
                    </span>
                  </div>
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  Total: {formatBytes(iface.rxByte)} / {formatBytes(iface.txByte)}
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
                <th className="py-2.5 px-3 text-right">Total Rx / Tx</th>
                <th className="py-2.5 px-5 text-right">Edit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {safeInterfaces.map((iface) => {
                const isSelected = iface.name === selectedInterface;
                return (
                  <tr
                    key={iface.id}
                    onClick={() => onSelectInterface(iface.name)}
                    className={`cursor-pointer transition-colors ${
                      isSelected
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
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-blue-600 dark:text-blue-400 font-medium">
                      {formatBps(iface.rxBitsPerSecond)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-medium">
                      {formatBps(iface.txBitsPerSecond)}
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
