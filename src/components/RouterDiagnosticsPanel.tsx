import { useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Play,
  RefreshCw,
  Route,
  Terminal,
  Trash2,
  XCircle,
} from 'lucide-react';
import { mikrotikApi } from '../lib/api';
import type {
  PingDiagnosticResult,
  RouterInterface,
  RouterSession,
  TracerouteDiagnosticResult,
} from '../types/mikrotik';

interface RouterDiagnosticsPanelProps {
  sessions: RouterSession[];
  activeSessionId: string;
  interfaces?: RouterInterface[];
}

type DiagnosticMode = 'ping' | 'traceroute';

export function RouterDiagnosticsPanel({
  sessions,
  activeSessionId,
  interfaces = [],
}: RouterDiagnosticsPanelProps) {
  const [selectedSessionId, setSelectedSessionId] = useState(
    activeSessionId || sessions[0]?.id || ''
  );
  const [mode, setMode] = useState<DiagnosticMode>('ping');
  const [target, setTarget] = useState('1.1.1.1');
  const [interfaceName, setInterfaceName] = useState('');
  const [pingCount, setPingCount] = useState(4);
  const [packetSize, setPacketSize] = useState(56);
  const [maxHops, setMaxHops] = useState(15);
  const [traceProbes, setTraceProbes] = useState(1);

  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pingResult, setPingResult] = useState<PingDiagnosticResult | null>(null);
  const [traceResult, setTraceResult] = useState<TracerouteDiagnosticResult | null>(null);

  useEffect(() => {
    if (activeSessionId && sessions.some((s) => s.id === activeSessionId)) {
      setSelectedSessionId(activeSessionId);
    } else if (sessions.length > 0 && !sessions.some((s) => s.id === selectedSessionId)) {
      setSelectedSessionId(sessions[0].id);
    }
  }, [activeSessionId, sessions, selectedSessionId]);

  const targetSession = sessions.find((s) => s.id === selectedSessionId) || null;
  const availableInterfaces = selectedSessionId === activeSessionId ? interfaces : [];

  const handleRun = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSessionId) {
      setError('Select a saved router session first.');
      return;
    }
    const cleanTarget = target.trim();
    if (!cleanTarget) {
      setError('Enter a target IP address or domain name.');
      return;
    }

    setRunning(true);
    setError(null);

    try {
      if (mode === 'ping') {
        const res = await mikrotikApi.runPing(selectedSessionId, {
          target: cleanTarget,
          count: pingCount,
          size: packetSize,
          ...(interfaceName ? { interfaceName } : {}),
        });
        setPingResult(res);
      } else {
        const res = await mikrotikApi.runTraceroute(selectedSessionId, {
          target: cleanTarget,
          maxHops,
          count: traceProbes,
          ...(interfaceName ? { interfaceName } : {}),
        });
        setTraceResult(res);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Diagnostic command failed.');
    } finally {
      setRunning(false);
    }
  };

  const quickTargets = [
    { label: '1.1.1.1 (Cloudflare)', value: '1.1.1.1' },
    { label: '8.8.8.8 (Google DNS)', value: '8.8.8.8' },
    { label: '9.9.9.9 (Quad9)', value: '9.9.9.9' },
    ...(targetSession?.host
      ? [{ label: `Router (${targetSession.host})`, value: targetSession.host }]
      : []),
  ];

  const maxHopLatency = traceResult
    ? Math.max(1, ...traceResult.hops.map((h) => h.avgMs ?? 0))
    : 1;

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <Terminal className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Router Network Diagnostics — Ping &amp; Traceroute
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Execute live ICMP Ping and Traceroute directly from the selected MikroTik RouterOS gateway
            </p>
          </div>
        </div>

        {/* Mode Segmented Toggle */}
        <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-0.5">
          <button
            type="button"
            onClick={() => setMode('ping')}
            className={`inline-flex items-center gap-1.5 min-h-[34px] px-3 text-xs font-medium rounded-md transition-all duration-150 ${
              mode === 'ping'
                ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-2xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            ICMP Ping
          </button>
          <button
            type="button"
            onClick={() => setMode('traceroute')}
            className={`inline-flex items-center gap-1.5 min-h-[34px] px-3 text-xs font-medium rounded-md transition-all duration-150 ${
              mode === 'traceroute'
                ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-2xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Route className="w-3.5 h-3.5" />
            Traceroute
          </button>
        </div>
      </div>

      {/* Diagnostic Controls Form */}
      <form onSubmit={handleRun} className="space-y-3 text-xs">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
          <div className="lg:col-span-3">
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Run From Router
            </label>
            <select
              value={selectedSessionId}
              onChange={(e) => {
                setSelectedSessionId(e.target.value);
                setInterfaceName('');
              }}
              className="w-full h-10 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
            >
              {sessions.length === 0 ? (
                <option value="">No router sessions saved</option>
              ) : (
                sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.sessionName} ({s.host})
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="lg:col-span-4">
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Target IP / Hostname
            </label>
            <input
              required
              type="text"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              placeholder="e.g. 1.1.1.1 or google.com"
              className="w-full h-10 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
            />
          </div>

          <div className="lg:col-span-2">
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Source Interface
            </label>
            {availableInterfaces.length > 0 ? (
              <select
                value={interfaceName}
                onChange={(e) => setInterfaceName(e.target.value)}
                className="w-full h-10 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
              >
                <option value="">Default Route</option>
                {availableInterfaces.map((iface) => (
                  <option key={iface.id} value={iface.name}>
                    {iface.name}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={interfaceName}
                onChange={(e) => setInterfaceName(e.target.value)}
                placeholder="Default (auto)"
                className="w-full h-10 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
              />
            )}
          </div>

          {mode === 'ping' ? (
            <>
              <div className="lg:col-span-1">
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Count
                </label>
                <select
                  value={pingCount}
                  onChange={(e) => setPingCount(Number(e.target.value))}
                  className="w-full h-10 sm:h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                >
                  {[2, 4, 6, 8].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </div>
              <div className="lg:col-span-2 flex items-center gap-2">
                <div className="flex-1 min-w-0">
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Size (B)
                  </label>
                  <input
                    type="number"
                    min={28}
                    max={1500}
                    value={packetSize}
                    onChange={(e) => setPacketSize(Number(e.target.value) || 56)}
                    className="w-full h-10 sm:h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="lg:col-span-1">
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Max Hops
                </label>
                <select
                  value={maxHops}
                  onChange={(e) => setMaxHops(Number(e.target.value))}
                  className="w-full h-10 sm:h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                >
                  {[10, 15, 20].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </div>
              <div className="lg:col-span-2">
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Probes / Hop
                </label>
                <select
                  value={traceProbes}
                  onChange={(e) => setTraceProbes(Number(e.target.value))}
                  className="w-full h-10 sm:h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                >
                  {[1, 2, 3].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}
        </div>

        {/* Quick Target Presets + Action Buttons */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1">
              Quick Targets:
            </span>
            {quickTargets.map((qt) => (
              <button
                key={qt.value}
                type="button"
                onClick={() => setTarget(qt.value)}
                className={`px-2.5 py-1 text-[11px] font-mono rounded-md border transition-colors ${
                  target.trim() === qt.value
                    ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-blue-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {qt.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            {(pingResult || traceResult || error) && (
              <button
                type="button"
                disabled={running}
                onClick={() => {
                  setError(null);
                  if (mode === 'ping') setPingResult(null);
                  else setTraceResult(null);
                }}
                className="inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear
              </button>
            )}
            <button
              type="submit"
              disabled={running || !selectedSessionId}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[34px] px-4 rounded-lg bg-blue-600 text-white hover:bg-blue-700 hover:shadow-md hover:shadow-blue-600/20 font-medium disabled:opacity-60 whitespace-nowrap"
            >
              {running ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              {running
                ? mode === 'ping'
                  ? 'Pinging...'
                  : 'Tracing Route...'
                : mode === 'ping'
                  ? 'Run Ping'
                  : 'Run Traceroute'}
            </button>
          </div>
        </div>
      </form>

      {error && (
        <div className="p-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
          <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Ping Output */}
      {mode === 'ping' && pingResult && (
        <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-slate-200 dark:bg-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden text-xs">
            <div className="p-3 bg-slate-50/70 dark:bg-slate-950/60">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Sent / Received</div>
              <div className="font-mono font-semibold text-sm text-slate-900 dark:text-white mt-0.5 tabular-nums">
                {pingResult.sent} / {pingResult.received}
              </div>
            </div>
            <div className="p-3 bg-slate-50/70 dark:bg-slate-950/60">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Packet Loss</div>
              <div
                className={`font-mono font-semibold text-sm mt-0.5 tabular-nums ${
                  pingResult.packetLossPct === 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : pingResult.packetLossPct < 100
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-red-600 dark:text-red-400'
                }`}
              >
                {pingResult.packetLossPct}%
              </div>
            </div>
            <div className="p-3 bg-slate-50/70 dark:bg-slate-950/60">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Min / Avg RTT</div>
              <div className="font-mono font-semibold text-sm text-slate-900 dark:text-white mt-0.5 tabular-nums">
                {pingResult.minRttMs !== null ? `${pingResult.minRttMs}ms` : '--'} /{' '}
                {pingResult.avgRttMs !== null ? `${pingResult.avgRttMs}ms` : '--'}
              </div>
            </div>
            <div className="p-3 bg-slate-50/70 dark:bg-slate-950/60">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Max RTT</div>
              <div className="font-mono font-semibold text-sm text-slate-900 dark:text-white mt-0.5 tabular-nums">
                {pingResult.maxRttMs !== null ? `${pingResult.maxRttMs}ms` : '--'}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            {/* Mobile Replies Stack */}
            <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {pingResult.replies.map((r) => (
                <div key={r.seq} className="p-3 flex items-center justify-between gap-2">
                  <div className="font-mono">
                    <div className="text-slate-900 dark:text-white font-medium">
                      #{r.seq + 1} · {r.host}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {r.size}B · TTL {r.ttl ?? '--'}
                    </div>
                  </div>
                  <div className="text-right font-mono tabular-nums">
                    <div
                      className={
                        r.rttMs !== null
                          ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                          : 'text-red-600 dark:text-red-400 font-semibold'
                      }
                    >
                      {r.rttMs !== null ? `${r.rttMs} ms` : 'Timeout'}
                    </div>
                    <div className="text-[11px] text-slate-400">{r.status}</div>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Replies Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-2 px-4">Seq</th>
                    <th className="py-2 px-3">Host</th>
                    <th className="py-2 px-3 text-right">Size</th>
                    <th className="py-2 px-3 text-right">TTL</th>
                    <th className="py-2 px-3 text-right">RTT</th>
                    <th className="py-2 px-4 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                  {pingResult.replies.map((r) => (
                    <tr key={r.seq}>
                      <td className="py-2 px-4 text-slate-500 dark:text-slate-400">#{r.seq + 1}</td>
                      <td className="py-2 px-3 text-slate-900 dark:text-white">{r.host}</td>
                      <td className="py-2 px-3 text-right text-slate-600 dark:text-slate-300">
                        {r.size} B
                      </td>
                      <td className="py-2 px-3 text-right text-slate-600 dark:text-slate-300">
                        {r.ttl ?? '--'}
                      </td>
                      <td className="py-2 px-3 text-right font-semibold text-slate-900 dark:text-white">
                        {r.rttMs !== null ? `${r.rttMs} ms` : '--'}
                      </td>
                      <td className="py-2 px-4 text-right">
                        <span
                          className={
                            r.rttMs !== null
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-600 dark:text-red-400'
                          }
                        >
                          {r.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {pingResult.replies.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-6 text-center font-sans text-slate-400">
                        Router returned no packet replies.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Traceroute Output */}
      {mode === 'traceroute' && traceResult && (
        <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              {traceResult.reachedTarget ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <Activity className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              )}
              <span className="font-medium text-slate-900 dark:text-white">
                Trace to <span className="font-mono">{traceResult.target}</span>
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                · {traceResult.hopCount} {traceResult.hopCount === 1 ? 'hop' : 'hops'} ·{' '}
                {traceResult.reachedTarget ? 'Destination reached' : 'Partial trace'}
              </span>
            </div>
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
              Completed in {(traceResult.durationMs / 1000).toFixed(2)}s
            </span>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            {/* Mobile Hops Stack */}
            <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {traceResult.hops.map((h) => (
                <div key={h.hop} className="p-3 space-y-1.5 font-mono tabular-nums">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-slate-900 dark:text-white font-semibold truncate">
                      Hop {h.hop}: {h.address}
                    </div>
                    <span
                      className={
                        h.address === '*'
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }
                    >
                      {h.avg}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 flex justify-between">
                    <span>Loss: {h.loss}</span>
                    <span>
                      Best {h.best} · Worst {h.worst}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Hops Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-2 px-4">Hop</th>
                    <th className="py-2 px-3">Address</th>
                    <th className="py-2 px-3 text-right">Loss</th>
                    <th className="py-2 px-3 text-right">Last</th>
                    <th className="py-2 px-3 text-right">Avg</th>
                    <th className="py-2 px-3 text-right">Best</th>
                    <th className="py-2 px-3 text-right">Worst</th>
                    <th className="py-2 px-4 w-36">Latency</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                  {traceResult.hops.map((h) => {
                    const barPct =
                      h.avgMs !== null ? Math.max(6, Math.round((h.avgMs / maxHopLatency) * 100)) : 0;
                    return (
                      <tr key={h.hop}>
                        <td className="py-2 px-4 text-slate-500 dark:text-slate-400">{h.hop}</td>
                        <td
                          className={`py-2 px-3 font-medium ${
                            h.address === '*'
                              ? 'text-slate-400'
                              : h.address === traceResult.target
                                ? 'text-blue-600 dark:text-blue-400'
                                : 'text-slate-900 dark:text-white'
                          }`}
                        >
                          {h.address === '*' ? '* (Request timed out)' : h.address}
                        </td>
                        <td
                          className={`py-2 px-3 text-right ${
                            h.loss === '0%'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {h.loss}
                        </td>
                        <td className="py-2 px-3 text-right text-slate-700 dark:text-slate-300">
                          {h.last}
                        </td>
                        <td className="py-2 px-3 text-right font-semibold text-slate-900 dark:text-white">
                          {h.avg}
                        </td>
                        <td className="py-2 px-3 text-right text-slate-500 dark:text-slate-400">
                          {h.best}
                        </td>
                        <td className="py-2 px-3 text-right text-slate-500 dark:text-slate-400">
                          {h.worst}
                        </td>
                        <td className="py-2 px-4">
                          <div className="w-full h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                            {barPct > 0 && (
                              <div
                                className="h-full bg-blue-600 rounded-full transition-all duration-300"
                                style={{ width: `${barPct}%` }}
                              />
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {traceResult.hops.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-6 text-center font-sans text-slate-400">
                        Router returned no traceroute hops.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
