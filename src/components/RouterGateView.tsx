import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Edit3,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  LogOut,
  Moon,
  Plus,
  Router,
  Server,
  ServerCog,
  Sun,
  Trash2,
  UserCog,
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
import { MOTION_EASE, MotionModal } from './MotionPrimitives';
import { NginxConfigPanel } from './NginxConfigPanel';

interface RouterGateViewProps {
  sessions: RouterSession[];
  dark: boolean;
  username?: string;
  onToggleDark: () => void;
  onOpenAdminProfile?: (tab?: 'profile' | 'password') => void;
  onSignOut?: () => void;
  onOpenRouter: (sessionId: string) => void;
  onSessionsChanged: () => Promise<void>;
}

export function RouterGateView({
  sessions,
  dark,
  username,
  onToggleDark,
  onOpenAdminProfile,
  onSignOut,
  onOpenRouter,
  onSessionsChanged,
}: RouterGateViewProps) {
  const [form, setForm] = useState({
    sessionName: '',
    mode: 'api' as ConnectionMode,
    host: '',
    port: 8728,
    username: 'admin',
    password: '',
    useTls: false,
    hotspotName: 'Hotspot WiFi',
    dnsName: 'hotspot.local',
    currency: 'USD',
    trafficInterface: 'auto',
    liveReport: true,
  });

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<
    Record<string, { ok: boolean; text: string }>
  >({});
  const [editingSession, setEditingSession] = useState<RouterSession | null>(null);
  const [editForm, setEditForm] = useState({
    sessionName: '',
    mode: 'api' as ConnectionMode,
    host: '',
    port: 8728,
    username: 'admin',
    password: '',
    useTls: false,
    hotspotName: 'Hotspot WiFi',
    dnsName: 'hotspot.local',
    currency: 'USD',
    trafficInterface: 'ether1',
  });
  const [savingEdit, setSavingEdit] = useState(false);
  const [nginxModalOpen, setNginxModalOpen] = useState(false);
  const [detectingAddDns, setDetectingAddDns] = useState(false);
  const [detectingAddWan, setDetectingAddWan] = useState(false);
  const [addProfiles, setAddProfiles] = useState<HotspotServerProfile[]>([]);
  const [addWanCandidates, setAddWanCandidates] = useState<WanCandidate[]>([]);
  const [addInterfaces, setAddInterfaces] = useState<RouterInterface[]>([]);
  const [showAddPassword, setShowAddPassword] = useState(false);
  const [detectingEditDns, setDetectingEditDns] = useState(false);
  const [detectingEditWan, setDetectingEditWan] = useState(false);
  const [editProfiles, setEditProfiles] = useState<HotspotServerProfile[]>([]);
  const [editWanCandidates, setEditWanCandidates] = useState<WanCandidate[]>([]);
  const [editInterfaces, setEditInterfaces] = useState<RouterInterface[]>([]);
  const [showEditPassword, setShowEditPassword] = useState(false);
  const [loadingEditPassword, setLoadingEditPassword] = useState(false);
  const [editPasswordRevealed, setEditPasswordRevealed] = useState(false);

  const handleDetectAddDns = async () => {
    if (!form.host.trim()) {
      setError('Enter Router IP / DDNS Host first to detect its Hotspot Server Profile DNS name.');
      return;
    }
    setDetectingAddDns(true);
    setError(null);
    try {
      const res = await mikrotikApi.detectHotspotConfig({
        mode: form.mode,
        host: form.host.trim(),
        port: form.port,
        username: form.username.trim(),
        password: form.password,
        useTls: form.useTls,
      });
      setAddProfiles(res.serverProfiles || []);
      if (res.wanCandidates?.length) {
        setAddWanCandidates(res.wanCandidates);
      }
      setForm((prev) => ({
        ...prev,
        dnsName: res.detectedDnsName || prev.dnsName,
        hotspotName:
          prev.hotspotName === 'Hotspot WiFi' && res.identity ? res.identity : prev.hotspotName,
        trafficInterface:
          (!prev.trafficInterface || prev.trafficInterface === 'auto') && res.detectedWanInterface
            ? res.detectedWanInterface
            : prev.trafficInterface,
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to detect Hotspot Server Profile DNS name');
    } finally {
      setDetectingAddDns(false);
    }
  };

  const handleDetectAddWan = async () => {
    if (!form.host.trim()) {
      setError('Enter Router IP / DDNS Host first to auto-detect the WAN interface.');
      return;
    }
    setDetectingAddWan(true);
    setError(null);
    try {
      const res = await mikrotikApi.detectWanInterface({
        mode: form.mode,
        host: form.host.trim(),
        port: form.port,
        username: form.username.trim(),
        password: form.password,
        useTls: form.useTls,
      });
      setAddWanCandidates(res.wanCandidates || []);
      if (res.interfaces?.length) {
        setAddInterfaces(res.interfaces);
      }
      if (res.detectedWanInterface) {
        setForm((prev) => ({ ...prev, trafficInterface: res.detectedWanInterface }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to auto-detect WAN interface');
    } finally {
      setDetectingAddWan(false);
    }
  };

  const handleDetectEditDns = async () => {
    if (!editingSession) return;
    setDetectingEditDns(true);
    setError(null);
    try {
      const res = await mikrotikApi.detectHotspotConfig(
        editForm.password
          ? {
              mode: editForm.mode,
              host: editForm.host.trim(),
              port: editForm.port,
              username: editForm.username.trim(),
              password: editForm.password,
              useTls: editForm.useTls,
            }
          : { sessionId: editingSession.id }
      );
      setEditProfiles(res.serverProfiles || []);
      if (res.wanCandidates?.length) {
        setEditWanCandidates(res.wanCandidates);
      }
      setEditForm((prev) => ({
        ...prev,
        dnsName: res.detectedDnsName || prev.dnsName,
        trafficInterface:
          (!prev.trafficInterface || prev.trafficInterface === 'auto') && res.detectedWanInterface
            ? res.detectedWanInterface
            : prev.trafficInterface,
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to detect Hotspot Server Profile DNS name');
    } finally {
      setDetectingEditDns(false);
    }
  };

  const handleDetectEditWan = async () => {
    if (!editingSession) return;
    setDetectingEditWan(true);
    setError(null);
    try {
      const res = await mikrotikApi.detectWanInterface(
        editForm.password
          ? {
              mode: editForm.mode,
              host: editForm.host.trim(),
              port: editForm.port,
              username: editForm.username.trim(),
              password: editForm.password,
              useTls: editForm.useTls,
            }
          : { sessionId: editingSession.id }
      );
      setEditWanCandidates(res.wanCandidates || []);
      if (res.interfaces?.length) {
        setEditInterfaces(res.interfaces);
      }
      if (res.detectedWanInterface) {
        setEditForm((prev) => ({ ...prev, trafficInterface: res.detectedWanInterface }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to auto-detect WAN interface');
    } finally {
      setDetectingEditWan(false);
    }
  };

  const handleAddAndConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await mikrotikApi.createSession({
        ...form,
        host: form.host.trim(),
      });
      await onSessionsChanged();
      onOpenRouter(res.session.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add router session');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id: string) => {
    setError(null);
    try {
      await mikrotikApi.deleteSession(id);
      await onSessionsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove router');
    }
  };

  const openEdit = (s: RouterSession) => {
    setEditingSession(s);
    setEditProfiles([]);
    setEditWanCandidates([]);
    setEditInterfaces([]);
    setShowEditPassword(false);
    setEditPasswordRevealed(false);
    setEditForm({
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
    });
  };

  const handleToggleEditPasswordVisibility = async () => {
    if (showEditPassword) {
      setShowEditPassword(false);
      return;
    }
    if (editingSession?.hasPassword && !editForm.password && !editPasswordRevealed) {
      setLoadingEditPassword(true);
      setError(null);
      try {
        const res = await mikrotikApi.getSessionPassword(editingSession.id);
        setEditForm((prev) => ({ ...prev, password: res.password || '' }));
        setEditPasswordRevealed(true);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to reveal saved router password');
        return;
      } finally {
        setLoadingEditPassword(false);
      }
    }
    setShowEditPassword(true);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSession) return;
    setSavingEdit(true);
    setError(null);
    try {
      await mikrotikApi.updateSession(editingSession.id, {
        sessionName: editForm.sessionName.trim(),
        mode: editForm.mode,
        host: editForm.host.trim(),
        port: editForm.port,
        username: editForm.username.trim(),
        ...(editForm.password ? { password: editForm.password } : {}),
        useTls: editForm.useTls,
        hotspotName: editForm.hotspotName.trim(),
        dnsName: editForm.dnsName.trim(),
        currency: editForm.currency,
        trafficInterface: editForm.trafficInterface.trim() || 'auto',
      });
      setEditingSession(null);
      await onSessionsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update router session');
    } finally {
      setSavingEdit(false);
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
          text: `${res.identity} (${res.boardName} · ${res.version})`,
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
    <div className="min-h-screen bg-transparent text-slate-900 dark:text-slate-100 flex flex-col">
      <header className="h-14 px-4 sm:px-6 bg-white/85 dark:bg-slate-900/85 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between gap-4 sticky top-0 z-30">
        <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0">
          MikroMon
        </span>

        <span className="hidden md:inline text-xs text-slate-500 dark:text-slate-400">
          Add or select a live MikroTik RouterOS device to open hotspot management
        </span>

        <div className="flex items-center gap-2 shrink-0">
          {onOpenAdminProfile && (
            <>
              <button
                type="button"
                onClick={() => onOpenAdminProfile('profile')}
                className="inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[34px] px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 hover:border-slate-300 dark:hover:border-slate-600 transition-all duration-150 whitespace-nowrap"
              >
                <UserCog className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{username || 'Admin Profile'}</span>
                <span className="sm:hidden">Profile</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenAdminProfile('password')}
                title="Admin Password Settings"
                className="inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[34px] px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 hover:border-slate-300 dark:hover:border-slate-600 transition-all duration-150 whitespace-nowrap"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Password</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setNginxModalOpen(true)}
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[34px] px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 hover:border-slate-300 dark:hover:border-slate-600 transition-all duration-150 whitespace-nowrap"
          >
            <ServerCog className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Nginx Config</span>
            <span className="sm:hidden">Nginx</span>
          </button>

          <button
            type="button"
            onClick={onToggleDark}
            className="inline-flex items-center justify-center gap-2 min-h-[40px] sm:min-h-[34px] px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 hover:border-slate-300 dark:hover:border-slate-600 transition-all duration-150 whitespace-nowrap shrink-0"
          >
            {dark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            {dark ? 'Light' : 'Dark'}
          </button>

          {onSignOut && (
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[34px] px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-red-50 dark:hover:bg-red-950/40 hover:text-red-600 dark:hover:text-red-400 hover:border-red-200 dark:hover:border-red-900 transition-all duration-150 whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
        <div className="mb-6">
          <h1 className="text-xl sm:text-2xl font-semibold text-slate-900 dark:text-white tracking-tight">
            Add &amp; Connect MikroTik Router
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            Add a new MikroTik RouterOS (v5, v6, or v7) gateway or open a saved session to manage Hotspot, PPPoE, Voucher Studio, IP/ARP/DHCP, and live interface traffic.
          </p>
        </div>

        {error && (
          <div className="mb-5 p-3.5 text-xs rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Add Router Form */}
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.24, ease: MOTION_EASE }}
            className="lg:col-span-5 bg-white/92 dark:bg-slate-900/92 backdrop-blur-md border border-slate-200/90 dark:border-slate-800/90 rounded-xl p-4 sm:p-5 transition-colors duration-200 hover:border-slate-300 dark:hover:border-slate-700 hover:shadow-sm"
          >
            <div className="pb-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Add MikroTik Router
              </h2>
              <Plus className="w-4 h-4 text-slate-400" />
            </div>

            <form onSubmit={handleAddAndConnect} className="mt-4 space-y-3.5 text-xs">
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
                  className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="api">RouterOS API v5 / v6 / v7 (Port 8728 / 8729)</option>
                  <option value="rest">MikroTik RouterOS v7.1+ REST API (HTTP / HTTPS)</option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Session Name
                </label>
                <input
                  required
                  type="text"
                  value={form.sessionName}
                  onChange={(e) => setForm({ ...form, sessionName: e.target.value })}
                  placeholder="e.g. RB5009-Main-Hotspot"
                  className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Router IP / DDNS Host
                  </label>
                  <input
                    required
                    type="text"
                    value={form.host}
                    onChange={(e) => setForm({ ...form, host: e.target.value })}
                    placeholder="192.168.88.1 or router.sn.mynetname.net"
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Port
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
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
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
                    Password
                  </label>
                  <div className="relative">
                    <input
                      type={showAddPassword ? 'text' : 'password'}
                      value={form.password}
                      onChange={(e) => setForm({ ...form, password: e.target.value })}
                      placeholder="RouterOS password"
                      className="w-full h-11 sm:h-9 pl-3 pr-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setShowAddPassword((v) => !v)}
                      aria-label={showAddPassword ? 'Hide password' : 'Show password'}
                      title={showAddPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    >
                      {showAddPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Hotspot Name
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
                      DNS Login Host
                    </label>
                    <button
                      type="button"
                      disabled={detectingAddDns}
                      onClick={handleDetectAddDns}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-60"
                    >
                      <Globe className="w-3 h-3" />
                      {detectingAddDns ? 'Detecting...' : 'Detect DNS'}
                    </button>
                  </div>
                  <input
                    type="text"
                    value={form.dnsName}
                    onChange={(e) => setForm({ ...form, dnsName: e.target.value })}
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                  {addProfiles.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {addProfiles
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
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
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
                      WAN Interface
                    </label>
                    <button
                      type="button"
                      disabled={detectingAddWan}
                      onClick={handleDetectAddWan}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-60"
                    >
                      <Activity className="w-3 h-3" />
                      {detectingAddWan ? 'Loading...' : 'Detect / Load'}
                    </button>
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <select
                        aria-label="Choose WAN mode or interface"
                        value={
                          form.trafficInterface === 'auto'
                            ? 'auto'
                            : addInterfaces.some((i) => i.name === form.trafficInterface)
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
                        className="h-11 sm:h-9 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-xs shrink-0 max-w-[125px]"
                      >
                        <option value="auto">Auto WAN</option>
                        {addInterfaces.map((iface) => (
                          <option key={iface.id} value={iface.name}>
                            {iface.name} {iface.running ? '(up)' : '(down)'}
                          </option>
                        ))}
                        <option value="__manual__">Manual...</option>
                      </select>
                      <input
                        type="text"
                        value={form.trafficInterface}
                        onChange={(e) => setForm({ ...form, trafficInterface: e.target.value })}
                        placeholder="auto or ether1"
                        className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                      />
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {form.trafficInterface && form.trafficInterface !== 'auto'
                        ? `Manual saved WAN: ${form.trafficInterface}`
                        : 'Auto-detects active WAN gateway'}
                    </p>
                  </div>
                  {addWanCandidates.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {addWanCandidates.map((c) => (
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

              <label className="inline-flex items-center gap-2 min-h-[36px] cursor-pointer text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={form.useTls}
                  onChange={(e) => setForm({ ...form, useTls: e.target.checked })}
                  className="w-4 h-4 rounded border-slate-300 text-blue-600"
                />
                Use TLS / HTTPS (API-SSL 8729)
              </label>

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[44px] px-4 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-medium inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
              >
                {submitting ? 'Saving Router...' : 'Add & Open Management'}
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          </motion.div>

          {/* Right: Saved Routers List */}
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.26, delay: 0.05, ease: MOTION_EASE }}
            className="lg:col-span-7 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Saved Router Sessions ({sessions.length})
              </h2>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Persisted locally on this server
              </span>
            </div>

            {sessions.length === 0 ? (
              <div className="bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border border-dashed border-slate-300 dark:border-slate-700 rounded-xl p-8 text-center space-y-2.5">
                <div className="w-11 h-11 rounded-full bg-slate-100 dark:bg-slate-800 mx-auto flex items-center justify-center text-slate-500 dark:text-slate-400">
                  <Server className="w-5 h-5" />
                </div>
                <div className="text-sm font-semibold text-slate-900 dark:text-white">
                  No Routers Configured Yet
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                  Enter your MikroTik router host/IP, RouterOS API or v7 REST port, and credentials on the form to save your first live gateway.
                </p>
              </div>
            ) : (
              sessions.map((s, idx) => {
                const test = testResults[s.id];
                return (
                  <motion.div
                    key={s.id}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.22, delay: Math.min(idx * 0.04, 0.2), ease: MOTION_EASE }}
                    whileHover={{ y: -2 }}
                    className="bg-white/92 dark:bg-slate-900/92 backdrop-blur-md border border-slate-200/90 dark:border-slate-800/90 rounded-xl p-4 space-y-3 transition-colors duration-200 hover:border-slate-300 dark:hover:border-slate-700 hover:shadow-md"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-300 shrink-0">
                          <Router className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {s.sessionName}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate">
                            {s.mode.toUpperCase()} · {s.host}:{s.port} · {s.hotspotName} · WAN:{' '}
                            {s.trafficInterface && s.trafficInterface !== 'auto'
                              ? s.trafficInterface
                              : 'Auto'}
                            {s.versionHint ? ` · v${s.versionHint}` : ''}
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-4 sm:flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={testingId === s.id}
                          onClick={() => handleTest(s.id)}
                          className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[34px] px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <Wifi className={`w-3.5 h-3.5 ${testingId === s.id ? 'animate-pulse text-blue-600' : ''}`} />
                          <span className="hidden xs:inline">{testingId === s.id ? '...' : 'Ping'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => openEdit(s)}
                          title="Edit router settings"
                          className="inline-flex items-center justify-center gap-1 min-h-[44px] sm:min-h-[34px] px-2.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">Edit</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleDelete(s.id)}
                          title="Delete router"
                          className="inline-flex items-center justify-center min-h-[44px] sm:min-h-[34px] px-2.5 text-xs rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>

                        <motion.button
                          whileTap={{ scale: 0.97 }}
                          type="button"
                          onClick={() => onOpenRouter(s.id)}
                          className="col-span-4 sm:col-span-1 inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[34px] px-3.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 transition-colors whitespace-nowrap"
                        >
                          Open Management
                          <ArrowRight className="w-3.5 h-3.5" />
                        </motion.button>
                      </div>
                    </div>

                    <AnimatePresence>
                      {test && (
                        <motion.div
                          initial={{ opacity: 0, y: -4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -4 }}
                          transition={{ duration: 0.16, ease: MOTION_EASE }}
                          className={`p-2.5 rounded-lg text-xs flex items-center gap-2 ${
                            test.ok
                              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900'
                              : 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900'
                          }`}
                        >
                          {test.ok ? (
                            <CheckCircle2 className="w-4 h-4 shrink-0" />
                          ) : (
                            <XCircle className="w-4 h-4 shrink-0" />
                          )}
                          <span>{test.text}</span>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </motion.div>
                );
              })
            )}
          </motion.div>
        </div>
      </main>

      {/* Edit Router Modal */}
      <MotionModal
        open={Boolean(editingSession)}
        onBackdropClick={() => setEditingSession(null)}
        backdropClassName="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-slate-950/60 backdrop-blur-xs"
        panelClassName="w-full sm:max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl overflow-hidden max-h-[92vh] flex flex-col"
      >
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Edit Router Session
          </h2>
          <button
            type="button"
            onClick={() => setEditingSession(null)}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

            <form onSubmit={handleSaveEdit} className="p-5 overflow-y-auto space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Session Name
                  </label>
                  <input
                    required
                    type="text"
                    value={editForm.sessionName}
                    onChange={(e) => setEditForm({ ...editForm, sessionName: e.target.value })}
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Connection Mode
                  </label>
                  <select
                    value={editForm.mode}
                    onChange={(e) => {
                      const nextMode = e.target.value as ConnectionMode;
                      setEditForm({
                        ...editForm,
                        mode: nextMode,
                        port: nextMode === 'rest' ? 443 : 8728,
                      });
                    }}
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  >
                    <option value="api">RouterOS API (8728/8729)</option>
                    <option value="rest">RouterOS REST API</option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Router Host / IP
                  </label>
                  <input
                    required
                    type="text"
                    value={editForm.host}
                    onChange={(e) => setEditForm({ ...editForm, host: e.target.value })}
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Port
                  </label>
                  <input
                    required
                    type="number"
                    min="1"
                    max="65535"
                    value={editForm.port}
                    onChange={(e) =>
                      setEditForm({ ...editForm, port: Number(e.target.value) })
                    }
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Username
                  </label>
                  <input
                    required
                    type="text"
                    value={editForm.username}
                    onChange={(e) => setEditForm({ ...editForm, username: e.target.value })}
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Password {!editPasswordRevealed ? '(blank keeps current)' : ''}
                  </label>
                  <div className="relative">
                    <input
                      type={showEditPassword ? 'text' : 'password'}
                      value={editForm.password}
                      onChange={(e) => setEditForm({ ...editForm, password: e.target.value })}
                      placeholder={
                        editingSession?.hasPassword && !editPasswordRevealed
                          ? 'Saved password hidden (click eye)'
                          : 'RouterOS password'
                      }
                      className="w-full h-11 sm:h-9 pl-3 pr-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                    />
                    <button
                      type="button"
                      disabled={loadingEditPassword}
                      onClick={handleToggleEditPasswordVisibility}
                      aria-label={showEditPassword ? 'Hide router password' : 'Show router password'}
                      title={showEditPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-50"
                    >
                      {showEditPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Hotspot Name
                  </label>
                  <input
                    type="text"
                    value={editForm.hotspotName}
                    onChange={(e) => setEditForm({ ...editForm, hotspotName: e.target.value })}
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block font-medium text-slate-700 dark:text-slate-300">
                      DNS Login Host
                    </label>
                    <button
                      type="button"
                      disabled={detectingEditDns}
                      onClick={handleDetectEditDns}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-60"
                    >
                      <Globe className="w-3 h-3" />
                      {detectingEditDns ? 'Detecting...' : 'Detect DNS'}
                    </button>
                  </div>
                  <input
                    type="text"
                    value={editForm.dnsName}
                    onChange={(e) => setEditForm({ ...editForm, dnsName: e.target.value })}
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                  {editProfiles.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {editProfiles
                        .filter((p) => p.dnsName || p.hotspotAddress)
                        .map((p) => {
                          const targetDns = p.dnsName || p.hotspotAddress;
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() =>
                                setEditForm((prev) => ({ ...prev, dnsName: targetDns }))
                              }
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
                    value={editForm.currency}
                    onChange={(currency) => setEditForm({ ...editForm, currency })}
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block font-medium text-slate-700 dark:text-slate-300">
                      WAN / Traffic Interface
                    </label>
                    <button
                      type="button"
                      disabled={detectingEditWan}
                      onClick={handleDetectEditWan}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-60"
                    >
                      <Activity className="w-3 h-3" />
                      {detectingEditWan ? 'Loading...' : 'Detect / Load'}
                    </button>
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <select
                        aria-label="Choose WAN mode or interface"
                        value={
                          editForm.trafficInterface === 'auto'
                            ? 'auto'
                            : editInterfaces.some((i) => i.name === editForm.trafficInterface)
                              ? editForm.trafficInterface
                              : '__manual__'
                        }
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val === 'auto') {
                            setEditForm((prev) => ({ ...prev, trafficInterface: 'auto' }));
                          } else if (val === '__manual__') {
                            setEditForm((prev) => ({
                              ...prev,
                              trafficInterface:
                                prev.trafficInterface === 'auto' ? 'ether1' : prev.trafficInterface,
                            }));
                          } else {
                            setEditForm((prev) => ({ ...prev, trafficInterface: val }));
                          }
                        }}
                        className="h-11 sm:h-9 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-xs shrink-0 max-w-[125px]"
                      >
                        <option value="auto">Auto WAN</option>
                        {editInterfaces.map((iface) => (
                          <option key={iface.id} value={iface.name}>
                            {iface.name} {iface.running ? '(up)' : '(down)'}
                          </option>
                        ))}
                        <option value="__manual__">Manual...</option>
                      </select>
                      <input
                        type="text"
                        value={editForm.trafficInterface}
                        onChange={(e) =>
                          setEditForm({ ...editForm, trafficInterface: e.target.value })
                        }
                        placeholder="auto or ether1"
                        className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                      />
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {editForm.trafficInterface && editForm.trafficInterface !== 'auto'
                        ? `Manual saved WAN: ${editForm.trafficInterface}`
                        : 'Auto-detects active WAN gateway'}
                    </p>
                  </div>
                  {editWanCandidates.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {editWanCandidates.map((c) => (
                        <button
                          key={c.name}
                          type="button"
                          onClick={() =>
                            setEditForm((prev) => ({ ...prev, trafficInterface: c.name }))
                          }
                          title={c.reason}
                          className={`px-2 py-0.5 text-[10px] font-mono rounded border ${
                            editForm.trafficInterface === c.name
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

              <label className="inline-flex items-center gap-2 min-h-[36px] cursor-pointer text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={editForm.useTls}
                  onChange={(e) => setEditForm({ ...editForm, useTls: e.target.checked })}
                  className="w-4 h-4 rounded border-slate-300 text-blue-600"
                />
                Use TLS / HTTPS (API-SSL 8729)
              </label>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setEditingSession(null)}
                  className="min-h-[44px] sm:min-h-[36px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="min-h-[44px] sm:min-h-[36px] px-5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-medium disabled:opacity-60"
                >
                  {savingEdit ? 'Saving...' : 'Save Router'}
                </button>
              </div>
            </form>
      </MotionModal>

      {/* Nginx Reverse Proxy Config Modal */}
      <MotionModal
        open={nginxModalOpen}
        onBackdropClick={() => setNginxModalOpen(false)}
        backdropClassName="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-slate-950/60 backdrop-blur-xs"
        panelClassName="w-full sm:max-w-4xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl overflow-hidden max-h-[92vh] flex flex-col"
      >
        <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Nginx Reverse Proxy Configurator
          </h2>
          <button
            type="button"
            onClick={() => setNginxModalOpen(false)}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 overflow-y-auto">
          <NginxConfigPanel compact />
        </div>
      </MotionModal>
    </div>
  );
}
