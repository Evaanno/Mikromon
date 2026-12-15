import { useState } from 'react';
import {
  Activity,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Globe,
  Plus,
  Router,
  Trash2,
  Wifi,
  X,
  XCircle,
} from 'lucide-react';
import { mikrotikApi } from '../lib/api';
import type {
  ConnectionMode,
  HotspotServerProfile,
  RouterInterface,
  RouterSession,
  WanCandidate,
} from '../types/mikrotik';
import { CurrencySelect } from './CurrencySelect';
import { NginxConfigPanel } from './NginxConfigPanel';
import { RouterDiagnosticsPanel } from './RouterDiagnosticsPanel';

interface RouterSessionsViewProps {
  sessions: RouterSession[];
  activeSessionId: string;
  interfaces?: RouterInterface[];
  onSelectSession: (id: string) => void;
  onSessionsChanged: () => void;
}

interface SessionForm {
  id?: string;
  sessionName: string;
  mode: ConnectionMode;
  host: string;
  port: number;
  username: string;
  password: string;
  useTls: boolean;
  hotspotName: string;
  dnsName: string;
  currency: string;
  trafficInterface: string;
  liveReport: boolean;
}

const EMPTY_SESSION: SessionForm = {
  sessionName: '',
  mode: 'api',
  host: '',
  port: 8728,
  username: 'admin',
  password: '',
  useTls: false,
  hotspotName: 'My Hotspot',
  dnsName: 'hotspot.local',
  currency: 'USD',
  trafficInterface: 'auto',
  liveReport: true,
};

export function RouterSessionsView({
  sessions,
  activeSessionId,
  interfaces = [],
  onSelectSession,
  onSessionsChanged,
}: RouterSessionsViewProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<SessionForm>(EMPTY_SESSION);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<
    Record<string, { ok: boolean; text: string }>
  >({});
  const [testingId, setTestingId] = useState<string | null>(null);
  const [detectingDns, setDetectingDns] = useState(false);
  const [detectingWan, setDetectingWan] = useState(false);
  const [detectedProfiles, setDetectedProfiles] = useState<HotspotServerProfile[]>([]);
  const [wanCandidates, setWanCandidates] = useState<WanCandidate[]>([]);
  const [discoveredInterfaces, setDiscoveredInterfaces] = useState<RouterInterface[]>([]);
  const [showPassword, setShowPassword] = useState(false);
  const [loadingPassword, setLoadingPassword] = useState(false);
  const [passwordRevealedFromServer, setPasswordRevealedFromServer] = useState(false);
  const [hasSavedPassword, setHasSavedPassword] = useState(false);
  const [manualWanDrafts, setManualWanDrafts] = useState<Record<string, string>>({});
  const [savingWanId, setSavingWanId] = useState<string | null>(null);
  const [savedWanNotice, setSavedWanNotice] = useState<string | null>(null);

  const openCreate = () => {
    setForm(EMPTY_SESSION);
    setDetectedProfiles([]);
    setWanCandidates([]);
    setDiscoveredInterfaces([]);
    setShowPassword(false);
    setPasswordRevealedFromServer(false);
    setHasSavedPassword(false);
    setError(null);
    setModalOpen(true);
  };

  const openEdit = (s: RouterSession) => {
    setForm({
      id: s.id,
      sessionName: s.sessionName,
      mode: s.mode,
      host: s.host,
      port: s.port,
      username: s.username,
      password: '',
      useTls: s.useTls,
      hotspotName: s.hotspotName,
      dnsName: s.dnsName,
      currency: s.currency,
      trafficInterface: s.trafficInterface,
      liveReport: s.liveReport,
    });
    setDetectedProfiles([]);
    setWanCandidates([]);
    setDiscoveredInterfaces(s.id === activeSessionId ? interfaces : []);
    setShowPassword(false);
    setPasswordRevealedFromServer(false);
    setHasSavedPassword(Boolean(s.hasPassword));
    setError(null);
    setModalOpen(true);
  };

  const handleTogglePasswordVisibility = async () => {
    if (showPassword) {
      setShowPassword(false);
      return;
    }
    if (form.id && hasSavedPassword && !form.password && !passwordRevealedFromServer) {
      setLoadingPassword(true);
      setError(null);
      try {
        const res = await mikrotikApi.getSessionPassword(form.id);
        setForm((prev) => ({ ...prev, password: res.password || '' }));
        setPasswordRevealedFromServer(true);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to reveal saved router password');
        setLoadingPassword(false);
        return;
      } finally {
        setLoadingPassword(false);
      }
    }
    setShowPassword(true);
  };

  const handleDetectDns = async () => {
    if (!form.id && !form.host.trim()) {
      setError('Enter Router Host / IP first to detect Hotspot Server Profile DNS name.');
      return;
    }
    setDetectingDns(true);
    setError(null);
    try {
      const res = await mikrotikApi.detectHotspotConfig(
        form.id && !form.password
          ? { sessionId: form.id }
          : {
              mode: form.mode,
              host: form.host.trim(),
              port: form.port,
              username: form.username.trim(),
              password: form.password,
              useTls: form.useTls,
            }
      );
      setDetectedProfiles(res.serverProfiles || []);
      if (res.wanCandidates?.length) {
        setWanCandidates(res.wanCandidates);
      }
      setForm((prev) => ({
        ...prev,
        dnsName: res.detectedDnsName || prev.dnsName,
        hotspotName:
          prev.hotspotName === 'My Hotspot' && res.identity ? res.identity : prev.hotspotName,
        trafficInterface:
          (!prev.trafficInterface || prev.trafficInterface === 'auto') && res.detectedWanInterface
            ? res.detectedWanInterface
            : prev.trafficInterface,
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to detect Hotspot Server Profile DNS');
    } finally {
      setDetectingDns(false);
    }
  };

  const handleDetectWan = async () => {
    if (!form.id && !form.host.trim()) {
      setError('Enter Router Host / IP first to auto-detect the WAN interface.');
      return;
    }
    setDetectingWan(true);
    setError(null);
    try {
      const res = await mikrotikApi.detectWanInterface(
        form.id && !form.password
          ? { sessionId: form.id }
          : {
              mode: form.mode,
              host: form.host.trim(),
              port: form.port,
              username: form.username.trim(),
              password: form.password,
              useTls: form.useTls,
            }
      );
      setWanCandidates(res.wanCandidates || []);
      if (res.interfaces?.length) {
        setDiscoveredInterfaces(res.interfaces);
      }
      if (res.detectedWanInterface) {
        setForm((prev) => ({ ...prev, trafficInterface: res.detectedWanInterface }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to auto-detect WAN interface');
    } finally {
      setDetectingWan(false);
    }
  };

  const handleSaveManualWan = async (s: RouterSession, nextIface: string) => {
    const clean = nextIface.trim();
    if (!clean) {
      setError('Enter or select a valid WAN interface name before saving.');
      return;
    }
    setSavingWanId(s.id);
    setError(null);
    setSavedWanNotice(null);
    try {
      await mikrotikApi.updateSession(s.id, { trafficInterface: clean });
      setSavedWanNotice(`Saved WAN interface "${clean}" for ${s.sessionName}.`);
      onSessionsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save manual WAN interface');
    } finally {
      setSavingWanId(null);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload: SessionForm = {
        ...form,
        trafficInterface: form.trafficInterface.trim() || 'auto',
      };
      if (form.id) {
        await mikrotikApi.updateSession(form.id, payload);
      } else {
        const res = await mikrotikApi.createSession(payload);
        onSelectSession(res.session.id);
      }
      setModalOpen(false);
      onSessionsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save router session');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    setError(null);
    try {
      await mikrotikApi.deleteSession(id);
      if (activeSessionId === id) {
        const next = sessions.find((s) => s.id !== id);
        onSelectSession(next ? next.id : '');
      }
      onSessionsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete session');
    }
  };

  const handleTest = async (id: string) => {
    setTestingId(id);
    try {
      const res = await mikrotikApi.testSession(id);
      setTestResults((prev) => ({
        ...prev,
        [id]: {
          ok: res.connected,
          text: `${res.identity} (${res.boardName} · ${res.version}) — ${res.message}`,
        },
      }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [id]: {
          ok: false,
          text: err instanceof Error ? err.message : 'Connection failed',
        },
      }));
    } finally {
      setTestingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-lg sm:text-xl font-semibold text-slate-900 dark:text-white tracking-tight">
            Router Sessions &amp; Settings
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Manage live MikroTik RouterOS connections via Binary API (8728/8729) or v7 REST API
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-4 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Add Router
        </button>
      </div>

      {error && (
        <div className="p-3 text-xs rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {savedWanNotice && (
        <div className="p-3 text-xs rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-2">
          <span>{savedWanNotice}</span>
          <button
            type="button"
            onClick={() => setSavedWanNotice(null)}
            className="text-xs underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {sessions.map((s) => {
          const isActive = s.id === activeSessionId;
          const test = testResults[s.id];

          return (
            <div
              key={s.id}
              className={`bg-white dark:bg-slate-900 rounded-xl p-4 sm:p-5 border transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md ${
                isActive
                  ? 'border-blue-500 ring-1 ring-blue-500/20'
                  : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-300 shrink-0">
                    <Router className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {s.sessionName}
                    </h2>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono truncate">
                      {s.mode.toUpperCase()} · {s.host}:{s.port}
                    </div>
                  </div>
                </div>

                {isActive ? (
                  <span className="text-xs font-medium text-blue-600 dark:text-blue-400 whitespace-nowrap shrink-0">
                    Active Session
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => onSelectSession(s.id)}
                    className="min-h-[40px] sm:min-h-[32px] px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    Connect
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-y-2 text-xs mt-4 pt-4 border-t border-slate-100 dark:border-slate-800">
                <div className="text-slate-500 dark:text-slate-400">Hotspot Name</div>
                <div className="text-right font-medium text-slate-900 dark:text-slate-100 truncate">
                  {s.hotspotName}
                </div>
                <div className="text-slate-500 dark:text-slate-400">DNS Portal</div>
                <div className="text-right font-mono text-slate-900 dark:text-slate-100 truncate">
                  {s.dnsName}
                </div>
                <div className="text-slate-500 dark:text-slate-400">Currency / Report</div>
                <div className="text-right font-mono text-slate-900 dark:text-slate-100">
                  {s.currency} · {s.liveReport ? 'Enabled' : 'Off'}
                </div>
                <div className="text-slate-500 dark:text-slate-400">WAN Interface</div>
                <div className="text-right font-mono text-slate-900 dark:text-slate-100 truncate">
                  {s.trafficInterface && s.trafficInterface !== 'auto'
                    ? `${s.trafficInterface} (Manual Saved)`
                    : 'auto (Auto-detect)'}
                </div>
                {isActive && interfaces.length > 0 && (
                  <div className="col-span-2 pt-2 mt-1 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">
                      Save Manual WAN:
                    </span>
                    <div className="flex items-center gap-1.5">
                      <select
                        aria-label={`Select WAN interface for ${s.sessionName}`}
                        value={manualWanDrafts[s.id] ?? s.trafficInterface ?? 'auto'}
                        onChange={(e) =>
                          setManualWanDrafts((prev) => ({ ...prev, [s.id]: e.target.value }))
                        }
                        className="h-8 px-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                      >
                        <option value="auto">auto (Auto-detect)</option>
                        {interfaces.map((iface) => (
                          <option key={iface.id} value={iface.name}>
                            {iface.name} {iface.running ? '(up)' : '(down)'}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={savingWanId === s.id}
                        onClick={() =>
                          handleSaveManualWan(
                            s,
                            manualWanDrafts[s.id] ?? s.trafficInterface ?? 'auto'
                          )
                        }
                        className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap"
                      >
                        <Check className="w-3 h-3" />
                        {savingWanId === s.id ? 'Saving...' : 'Save WAN'}
                      </button>
                    </div>
                  </div>
                )}
                {(s.versionHint || s.boardHint) && (
                  <>
                    <div className="text-slate-500 dark:text-slate-400">RouterOS Hardware</div>
                    <div className="text-right font-mono text-slate-900 dark:text-slate-100 truncate">
                      {s.boardHint || 'MikroTik'} {s.versionHint ? `· ${s.versionHint}` : ''}
                    </div>
                  </>
                )}
              </div>

              {test && (
                <div
                  className={`mt-3 p-2.5 rounded-lg text-xs flex items-start gap-2 ${
                    test.ok
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900'
                      : 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900'
                  }`}
                >
                  {test.ok ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : (
                    <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <span>{test.text}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 mt-4 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  disabled={testingId === s.id}
                  onClick={() => handleTest(s.id)}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[34px] px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Wifi className="w-3.5 h-3.5" />
                  {testingId === s.id ? 'Testing...' : 'Ping / Test API'}
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openEdit(s)}
                    className="min-h-[44px] sm:min-h-[34px] px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(s.id)}
                    aria-label="Delete router"
                    className="min-h-[44px] min-w-[44px] sm:min-h-[34px] sm:min-w-[34px] flex items-center justify-center text-xs rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <RouterDiagnosticsPanel
        sessions={sessions}
        activeSessionId={activeSessionId}
        interfaces={interfaces}
      />

      <NginxConfigPanel />

      {/* Add / Edit Router Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="w-full sm:max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                {form.id ? `Edit Router: ${form.sessionName}` : 'Add MikroTik Router Session'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Session Name
                  </label>
                  <input
                    required
                    type="text"
                    value={form.sessionName}
                    onChange={(e) => setForm({ ...form, sessionName: e.target.value })}
                    placeholder="RB5009-Core"
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Connection Mode
                  </label>
                  <select
                    value={form.mode}
                    onChange={(e) => {
                      const nextMode = e.target.value as ConnectionMode;
                      setForm({
                        ...form,
                        mode: nextMode,
                        port: nextMode === 'rest' ? 443 : 8728,
                      });
                    }}
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  >
                    <option value="api">MikroTik RouterOS API (Port 8728 / 8729)</option>
                    <option value="rest">MikroTik RouterOS v7 REST API (HTTP/HTTPS)</option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Router IP / DDNS Hostname
                  </label>
                  <input
                    required
                    type="text"
                    value={form.host}
                    onChange={(e) => setForm({ ...form, host: e.target.value })}
                    placeholder="192.168.88.1"
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    API Port
                  </label>
                  <input
                    required
                    type="number"
                    min="1"
                    max="65535"
                    value={form.port}
                    onChange={(e) => setForm({ ...form, port: Number(e.target.value) })}
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    RouterOS Username
                  </label>
                  <input
                    required
                    type="text"
                    value={form.username}
                    onChange={(e) => setForm({ ...form, username: e.target.value })}
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    RouterOS Password {form.id && !passwordRevealedFromServer ? '(blank keeps saved)' : ''}
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={form.password}
                      onChange={(e) => setForm({ ...form, password: e.target.value })}
                      placeholder={
                        form.id && hasSavedPassword && !passwordRevealedFromServer
                          ? 'Saved password hidden (click eye to view)'
                          : 'RouterOS password'
                      }
                      className="w-full h-11 sm:h-9 pl-3 pr-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                    />
                    <button
                      type="button"
                      disabled={loadingPassword}
                      onClick={handleTogglePasswordVisibility}
                      aria-label={showPassword ? 'Hide router password' : 'Show router password'}
                      title={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-50"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Hotspot Display Name
                  </label>
                  <input
                    type="text"
                    value={form.hotspotName}
                    onChange={(e) => setForm({ ...form, hotspotName: e.target.value })}
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block font-medium text-slate-700 dark:text-slate-300">
                      Hotspot Login DNS Name
                    </label>
                    <button
                      type="button"
                      disabled={detectingDns}
                      onClick={handleDetectDns}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-60"
                    >
                      <Globe className="w-3 h-3" />
                      {detectingDns ? 'Detecting...' : 'Detect DNS'}
                    </button>
                  </div>
                  <input
                    type="text"
                    value={form.dnsName}
                    onChange={(e) => setForm({ ...form, dnsName: e.target.value })}
                    placeholder="hotspot.local"
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                  {detectedProfiles.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {detectedProfiles
                        .filter((p) => p.dnsName || p.hotspotAddress)
                        .map((p) => {
                          const targetDns = p.dnsName || p.hotspotAddress;
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => setForm((prev) => ({ ...prev, dnsName: targetDns }))}
                              className="px-2 py-0.5 text-[10px] font-mono rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-blue-500"
                            >
                              {p.name}: {targetDns}
                            </button>
                          );
                        })}
                    </div>
                  )}
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Currency (All Countries)
                  </label>
                  <CurrencySelect
                    value={form.currency}
                    onChange={(currency) => setForm({ ...form, currency })}
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block font-medium text-slate-700 dark:text-slate-300">
                      WAN / Traffic Interface
                    </label>
                    <button
                      type="button"
                      disabled={detectingWan}
                      onClick={handleDetectWan}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-60"
                    >
                      <Activity className="w-3 h-3" />
                      {detectingWan ? 'Loading...' : 'Detect / Load Interfaces'}
                    </button>
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <select
                        aria-label="Choose WAN mode or interface"
                        value={
                          form.trafficInterface === 'auto'
                            ? 'auto'
                            : discoveredInterfaces.some((i) => i.name === form.trafficInterface)
                              ? form.trafficInterface
                              : '__manual__'
                        }
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val === 'auto') {
                            setForm((prev) => ({ ...prev, trafficInterface: 'auto' }));
                          } else if (val === '__manual__') {
                            setForm((prev) => ({
                              ...prev,
                              trafficInterface:
                                prev.trafficInterface === 'auto' ? 'ether1' : prev.trafficInterface,
                            }));
                          } else {
                            setForm((prev) => ({ ...prev, trafficInterface: val }));
                          }
                        }}
                        className="h-11 sm:h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-xs shrink-0"
                      >
                        <option value="auto">Auto-detect WAN</option>
                        {discoveredInterfaces.map((iface) => (
                          <option key={iface.id} value={iface.name}>
                            {iface.name} {iface.running ? '(up)' : '(down)'}
                          </option>
                        ))}
                        <option value="__manual__">Manual Interface...</option>
                      </select>
                      <input
                        type="text"
                        value={form.trafficInterface}
                        onChange={(e) => setForm({ ...form, trafficInterface: e.target.value })}
                        placeholder="e.g. ether1, pppoe-out1, or auto"
                        className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                      />
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {form.trafficInterface && form.trafficInterface !== 'auto'
                        ? `Manual saved WAN interface: ${form.trafficInterface}`
                        : 'Auto-detects active WAN gateway interface on connect'}
                    </p>
                  </div>
                  {wanCandidates.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {wanCandidates.map((c) => (
                        <button
                          key={c.name}
                          type="button"
                          onClick={() => setForm((prev) => ({ ...prev, trafficInterface: c.name }))}
                          title={c.reason}
                          className={`px-2 py-0.5 text-[10px] font-mono rounded border ${
                            form.trafficInterface === c.name
                              ? 'border-blue-500 text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-blue-500'
                          }`}
                        >
                          {c.name} · {c.reason.split(' ')[0]}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-6 pt-1">
                <label className="inline-flex items-center gap-2 min-h-[36px] cursor-pointer text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={form.useTls}
                    onChange={(e) => setForm({ ...form, useTls: e.target.checked })}
                    className="w-4 h-4 rounded border-slate-300 text-blue-600"
                  />
                  Use TLS / HTTPS (API-SSL 8729)
                </label>
                <label className="inline-flex items-center gap-2 min-h-[36px] cursor-pointer text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={form.liveReport}
                    onChange={(e) => setForm({ ...form, liveReport: e.target.checked })}
                    className="w-4 h-4 rounded border-slate-300 text-blue-600"
                  />
                  Record Live Selling Reports
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="min-h-[44px] sm:min-h-[36px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[44px] sm:min-h-[36px] px-5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-medium disabled:opacity-60"
                >
                  {saving ? 'Saving...' : form.id ? 'Save Settings' : 'Add Router'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
