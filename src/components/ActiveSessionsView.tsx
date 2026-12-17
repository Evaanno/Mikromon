import { useEffect, useMemo, useState } from 'react';
import { Cookie, LogOut, Pause, Play, RefreshCw, Search } from 'lucide-react';
import { mikrotikApi } from '../lib/api';
import { formatBps, formatBytes } from '../lib/format';
import type { ActiveSession } from '../types/mikrotik';

interface ActiveSessionsViewProps {
  sessionId: string;
  onSessionKicked: () => void;
  onOpenCookies?: () => void;
}

export function ActiveSessionsView({
  sessionId,
  onSessionKicked,
  onOpenCookies,
}: ActiveSessionsViewProps) {
  const [sessions, setSessions] = useState<ActiveSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [search, setSearch] = useState('');
  const [profileFilter, setProfileFilter] = useState('all');
  const [kickingId, setKickingId] = useState<string | null>(null);
  const [savingCookieId, setSavingCookieId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadActive = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await mikrotikApi.getActiveSessions(sessionId);
      setSessions(res.active);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load active sessions');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    loadActive();
  }, [sessionId]);

  useEffect(() => {
    if (!autoRefresh) return;
    let inFlight = false;
    let cancelled = false;
    const poll = async () => {
      if (inFlight || cancelled || document.visibilityState === 'hidden') return;
      inFlight = true;
      try {
        await loadActive(true);
      } finally {
        inFlight = false;
      }
    };
    const id = setInterval(poll, 2000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [autoRefresh, sessionId]);

  const profiles = useMemo(() => {
    const set = new Set(sessions.map((s) => s.profile).filter(Boolean));
    return Array.from(set);
  }, [sessions]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sessions.filter((s) => {
      if (profileFilter !== 'all' && s.profile !== profileFilter) return false;
      if (!q) return true;
      return (
        s.user.toLowerCase().includes(q) ||
        s.address.toLowerCase().includes(q) ||
        s.macAddress.toLowerCase().includes(q) ||
        s.profile.toLowerCase().includes(q)
      );
    });
  }, [sessions, search, profileFilter]);

  const handleKick = async (activeId: string) => {
    setKickingId(activeId);
    try {
      await mikrotikApi.kickActiveSession(sessionId, activeId);
      setSessions((prev) => prev.filter((s) => s.id !== activeId));
      onSessionKicked();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to disconnect user');
    } finally {
      setKickingId(null);
    }
  };

  const handleSaveMacCookie = async (s: ActiveSession) => {
    if (!s.macAddress) {
      setError(`No MAC address available for session "${s.user}".`);
      return;
    }
    setSavingCookieId(s.id);
    setError(null);
    try {
      await mikrotikApi.createMacCookie(sessionId, {
        user: s.user,
        macAddress: s.macAddress,
      });
      setNotice(`Saved MAC cookie for ${s.user} (${s.macAddress}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save MAC cookie');
    } finally {
      setSavingCookieId(null);
    }
  };

  const totalRx = filtered.reduce((acc, s) => acc + s.rxRate, 0);
  const totalTx = filtered.reduce((acc, s) => acc + s.txRate, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-white tracking-tight">
            Active Hotspot Sessions
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
            {autoRefresh && (
              <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400 font-medium">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" aria-hidden="true" />
                Live
              </span>
            )}
            <span>{filtered.length} online clients</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              Total Live RX{' '}
              <span className="text-blue-600 dark:text-blue-400 font-semibold">
                {formatBps(totalRx)}
              </span>{' '}
              · TX{' '}
              <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                {formatBps(totalTx)}
              </span>
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          {onOpenCookies && (
            <button
              type="button"
              onClick={onOpenCookies}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 flex-1 sm:flex-initial"
            >
              <Cookie className="w-3.5 h-3.5" />
              MAC Cookies
            </button>
          )}
          <button
            type="button"
            onClick={() => setAutoRefresh((v) => !v)}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 flex-1 sm:flex-initial"
          >
            {autoRefresh ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {autoRefresh ? 'Live 2s' : 'Paused'}
          </button>
          <button
            type="button"
            onClick={() => loadActive()}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 flex-1 sm:flex-initial"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="relative flex-1 sm:min-w-[240px] sm:max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by username, IP, or MAC address..."
            className="w-full h-11 sm:h-9 pl-9 pr-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        <select
          aria-label="Filter by profile"
          value={profileFilter}
          onChange={(e) => setProfileFilter(e.target.value)}
          className="w-full sm:w-auto h-11 sm:h-9 px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
        >
          <option value="all">All Profiles</option>
          {profiles.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
      </div>

      {notice && (
        <div className="p-3 text-xs rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 flex items-center justify-between">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="underline">
            Dismiss
          </button>
        </div>
      )}

      {error && (
        <div className="p-3.5 text-xs rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Sessions List (Mobile Cards + Desktop Table) */}
      <div className="bg-white/92 dark:bg-slate-900/92 backdrop-blur-xs border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {/* Mobile Card Stack */}
        <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
          {filtered.map((s) => (
            <div key={s.id} className="p-4 space-y-3 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-mono font-semibold text-sm text-slate-900 dark:text-white truncate">
                    {s.user}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {s.server} · {s.loginBy} · {s.profile || 'default'}
                  </div>
                </div>
                <span className="text-[11px] font-mono tabular-nums text-slate-700 dark:text-slate-300 shrink-0">
                  {formatBytes(s.bytesIn + s.bytesOut)}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-[11px] pt-1 border-t border-slate-100 dark:border-slate-800/80 font-mono tabular-nums">
                <div>
                  <span className="text-slate-400 block font-sans">IP / MAC</span>
                  <span className="text-slate-900 dark:text-slate-100 block">{s.address}</span>
                  <span className="text-slate-500 dark:text-slate-400 block">{s.macAddress}</span>
                </div>
                <div className="text-right">
                  <span className="text-slate-400 block font-sans">Uptime / Left</span>
                  <span className="text-slate-900 dark:text-slate-100 block">{s.uptime}</span>
                  <span className="text-slate-500 dark:text-slate-400 block">
                    Left: {s.sessionTimeLeft}
                  </span>
                </div>
                <div className="rounded-lg bg-blue-50/70 dark:bg-blue-950/30 border border-blue-100 dark:border-blue-900/50 px-2.5 py-1.5">
                  <span className="text-[10px] font-sans uppercase tracking-wide text-slate-500 dark:text-slate-400 block">
                    Live RX (Up)
                  </span>
                  <span className="text-blue-600 dark:text-blue-400 font-semibold text-xs block">
                    {formatBps(s.rxRate)}
                  </span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 block">
                    {formatBytes(s.bytesIn)}
                  </span>
                </div>
                <div className="rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-100 dark:border-emerald-900/50 px-2.5 py-1.5 text-right">
                  <span className="text-[10px] font-sans uppercase tracking-wide text-slate-500 dark:text-slate-400 block">
                    Live TX (Down)
                  </span>
                  <span className="text-emerald-700 dark:text-emerald-400 font-semibold text-xs block">
                    {formatBps(s.txRate)}
                  </span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 block">
                    {formatBytes(s.bytesOut)}
                  </span>
                </div>
                <div className="col-span-2 text-slate-500 dark:text-slate-400">
                  On: {s.startedAt || '--'} · Exp: {s.expiresAt || 'Unlimited'}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={savingCookieId === s.id || !s.macAddress}
                  onClick={() => handleSaveMacCookie(s)}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
                >
                  <Cookie className="w-3.5 h-3.5" />
                  {savingCookieId === s.id ? 'Saving...' : 'Save Cookie'}
                </button>
                <button
                  type="button"
                  disabled={kickingId === s.id}
                  onClick={() => handleKick(s.id)}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 text-xs font-medium rounded-lg border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 transition-colors"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Disconnect
                </button>
              </div>
            </div>
          ))}
          {!loading && filtered.length === 0 && (
            <div className="py-10 px-4 text-center text-xs text-slate-500 dark:text-slate-400">
              No active hotspot sessions match your current filter.
            </div>
          )}
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-950/40">
                <th className="py-2.5 px-5">Username</th>
                <th className="py-2.5 px-3">IP / MAC Address</th>
                <th className="py-2.5 px-3">Profile</th>
                <th className="py-2.5 px-3">Uptime / Left</th>
                <th className="py-2.5 px-3">Active / Expiry Date &amp; Time</th>
                <th className="py-2.5 px-3 text-right">Live RX (Upload)</th>
                <th className="py-2.5 px-3 text-right">Live TX (Download)</th>
                <th className="py-2.5 px-3 text-right">Session Data</th>
                <th className="py-2.5 px-5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {filtered.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="py-3 px-5">
                    <div className="font-mono font-semibold text-slate-900 dark:text-white">
                      {s.user}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {s.server} · {s.loginBy}
                    </div>
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums">
                    <div className="text-slate-900 dark:text-slate-100">{s.address}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">{s.macAddress}</div>
                  </td>
                  <td className="py-3 px-3 text-slate-700 dark:text-slate-300">
                    {s.profile || 'default'}
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums">
                    <div className="text-slate-900 dark:text-slate-100">{s.uptime}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Left: {s.sessionTimeLeft}
                    </div>
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums text-[11px] whitespace-nowrap">
                    <div className="text-slate-800 dark:text-slate-200">
                      On: {s.startedAt || '--'}
                    </div>
                    <div className="text-slate-500 dark:text-slate-400">
                      Exp: {s.expiresAt || 'Unlimited'}
                    </div>
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                    <div className="text-blue-600 dark:text-blue-400 font-semibold">
                      {formatBps(s.rxRate)}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {formatBytes(s.bytesIn)}
                    </div>
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                    <div className="text-emerald-700 dark:text-emerald-400 font-semibold">
                      {formatBps(s.txRate)}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {formatBytes(s.bytesOut)}
                    </div>
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    {formatBytes(s.bytesIn + s.bytesOut)}
                  </td>
                  <td className="py-3 px-5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={savingCookieId === s.id || !s.macAddress}
                        onClick={() => handleSaveMacCookie(s)}
                        title="Save persistent MAC Cookie for this client"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap disabled:opacity-50"
                      >
                        <Cookie className="w-3.5 h-3.5" />
                        {savingCookieId === s.id ? 'Saving...' : 'Save Cookie'}
                      </button>
                      <button
                        type="button"
                        disabled={kickingId === s.id}
                        onClick={() => handleKick(s.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 transition-colors whitespace-nowrap"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        Disconnect
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {!loading && filtered.length === 0 && (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-500 dark:text-slate-400">
                    No active hotspot sessions match your current filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
