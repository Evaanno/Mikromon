import { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  Check,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  Lock,
  Plus,
  Power,
  RefreshCw,
  Search,
  Server,
  Trash2,
  UserCheck,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { mikrotikApi } from '../lib/api';
import { formatBps, formatBytes } from '../lib/format';
import type {
  IpPool,
  PppoeActiveSession,
  PppoeProfile,
  PppoeSecret,
  PppoeServer,
  RouterInterface,
} from '../types/mikrotik';

interface PppoeManagementViewProps {
  sessionId: string;
  interfaces: RouterInterface[];
  onDataChanged?: () => void;
}

type PppoeTab = 'secrets' | 'active' | 'profiles' | 'servers';

const AUTH_OPTIONS = ['pap', 'chap', 'mschap1', 'mschap2'] as const;

export function PppoeManagementView({
  sessionId,
  interfaces,
  onDataChanged,
}: PppoeManagementViewProps) {
  const [tab, setTab] = useState<PppoeTab>('secrets');
  const [search, setSearch] = useState('');
  const [profileFilter, setProfileFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [secrets, setSecrets] = useState<PppoeSecret[]>([]);
  const [activeSessions, setActiveSessions] = useState<PppoeActiveSession[]>([]);
  const [profiles, setProfiles] = useState<PppoeProfile[]>([]);
  const [servers, setServers] = useState<PppoeServer[]>([]);
  const [pools, setPools] = useState<IpPool[]>([]);

  const [autoRefreshActive, setAutoRefreshActive] = useState(true);
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Secret Modal
  const [secretModal, setSecretModal] = useState(false);
  const [editingSecret, setEditingSecret] = useState<PppoeSecret | null>(null);
  const [secretForm, setSecretForm] = useState({
    name: '',
    password: '',
    service: 'pppoe',
    profile: 'default',
    callerId: '',
    localAddress: '',
    remoteAddress: '',
    routes: '',
    limitGbIn: 0,
    limitGbOut: 0,
    comment: '',
    disabled: false,
  });

  // Profile Modal
  const [profileModal, setProfileModal] = useState(false);
  const [editingProfile, setEditingProfile] = useState<PppoeProfile | null>(null);
  const [profileForm, setProfileForm] = useState({
    name: '',
    localAddress: '',
    remoteAddress: '',
    dnsServer: '',
    rateLimit: '',
    onlyOne: 'default',
    useEncryption: 'default',
    changeTcpMss: 'yes',
    parentQueue: 'none',
    comment: '',
  });

  // Server Modal
  const [serverModal, setServerModal] = useState(false);
  const [editingServer, setEditingServer] = useState<PppoeServer | null>(null);
  const [serverForm, setServerForm] = useState({
    serviceName: 'pppoe-service1',
    interfaceName: interfaces[0]?.name || 'ether1',
    maxMtu: 1480,
    maxMru: 1480,
    keepaliveTimeout: '10',
    defaultProfile: 'default',
    oneSessionPerHost: true,
    authMethods: ['pap', 'chap', 'mschap1', 'mschap2'] as string[],
    disabled: false,
  });

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [secRes, actRes, profRes, srvRes, poolRes] = await Promise.allSettled([
        mikrotikApi.getPppoeSecrets(sessionId),
        mikrotikApi.getPppoeActive(sessionId),
        mikrotikApi.getPppoeProfiles(sessionId),
        mikrotikApi.getPppoeServers(sessionId),
        mikrotikApi.getIpPools(sessionId),
      ]);

      const firstError = [secRes, actRes, profRes, srvRes].find((r) => r.status === 'rejected');
      if (firstError && firstError.status === 'rejected' && secRes.status === 'rejected') {
        throw secRes.reason;
      }

      if (secRes.status === 'fulfilled') setSecrets(secRes.value.secrets || []);
      if (actRes.status === 'fulfilled') setActiveSessions(actRes.value.active || []);
      if (profRes.status === 'fulfilled') setProfiles(profRes.value.profiles || []);
      if (srvRes.status === 'fulfilled') setServers(srvRes.value.servers || []);
      if (poolRes.status === 'fulfilled') setPools(poolRes.value.pools || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load PPPoE data from router');
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (tab !== 'active' || !autoRefreshActive) return;
    let inFlight = false;
    let cancelled = false;
    const timer = setInterval(async () => {
      if (inFlight || cancelled || document.visibilityState === 'hidden') return;
      inFlight = true;
      try {
        const res = await mikrotikApi.getPppoeActive(sessionId);
        if (!cancelled) {
          setActiveSessions(res.active || []);
        }
      } catch {
        // skip transient poll error
      } finally {
        inFlight = false;
      }
    }, 3000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [sessionId, tab, autoRefreshActive]);

  const activeNames = useMemo(
    () => new Set(activeSessions.map((a) => a.name)),
    [activeSessions]
  );

  const q = search.trim().toLowerCase();

  const filteredSecrets = useMemo(
    () =>
      secrets.filter((s) => {
        if (profileFilter !== 'all' && s.profile !== profileFilter) return false;
        if (!q) return true;
        return (
          s.name.toLowerCase().includes(q) ||
          s.profile.toLowerCase().includes(q) ||
          s.callerId.toLowerCase().includes(q) ||
          s.remoteAddress.toLowerCase().includes(q) ||
          s.comment.toLowerCase().includes(q)
        );
      }),
    [secrets, profileFilter, q]
  );

  const filteredActive = useMemo(
    () =>
      activeSessions.filter((a) => {
        if (!q) return true;
        return (
          a.name.toLowerCase().includes(q) ||
          a.address.toLowerCase().includes(q) ||
          a.callerId.toLowerCase().includes(q) ||
          a.sessionId.toLowerCase().includes(q)
        );
      }),
    [activeSessions, q]
  );

  const filteredProfiles = useMemo(
    () =>
      profiles.filter((p) => {
        if (!q) return true;
        return (
          p.name.toLowerCase().includes(q) ||
          p.localAddress.toLowerCase().includes(q) ||
          p.remoteAddress.toLowerCase().includes(q) ||
          p.rateLimit.toLowerCase().includes(q) ||
          p.comment.toLowerCase().includes(q)
        );
      }),
    [profiles, q]
  );

  const filteredServers = useMemo(
    () =>
      servers.filter((srv) => {
        if (!q) return true;
        return (
          srv.serviceName.toLowerCase().includes(q) ||
          srv.interfaceName.toLowerCase().includes(q) ||
          srv.defaultProfile.toLowerCase().includes(q)
        );
      }),
    [servers, q]
  );

  const showToast = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 2600);
  };

  const copyText = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  // Secret handlers
  const openAddSecret = (prefill?: Partial<typeof secretForm>) => {
    setEditingSecret(null);
    setSecretForm({
      name: prefill?.name || '',
      password: prefill?.password || '',
      service: prefill?.service || 'pppoe',
      profile: prefill?.profile || profiles[0]?.name || 'default',
      callerId: prefill?.callerId || '',
      localAddress: prefill?.localAddress || '',
      remoteAddress: prefill?.remoteAddress || '',
      routes: prefill?.routes || '',
      limitGbIn: 0,
      limitGbOut: 0,
      comment: prefill?.comment || '',
      disabled: false,
    });
    setSecretModal(true);
  };

  const openEditSecret = (s: PppoeSecret) => {
    setEditingSecret(s);
    setSecretForm({
      name: s.name,
      password: s.password,
      service: s.service || 'pppoe',
      profile: s.profile || 'default',
      callerId: s.callerId || '',
      localAddress: s.localAddress || '',
      remoteAddress: s.remoteAddress || '',
      routes: s.routes || '',
      limitGbIn: s.limitBytesIn > 0 ? Math.round((s.limitBytesIn / (1024 * 1024 * 1024)) * 100) / 100 : 0,
      limitGbOut: s.limitBytesOut > 0 ? Math.round((s.limitBytesOut / (1024 * 1024 * 1024)) * 100) / 100 : 0,
      comment: s.comment || '',
      disabled: s.disabled,
    });
    setSecretModal(true);
  };

  const saveSecret = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const payload: Partial<PppoeSecret> = {
      name: secretForm.name.trim(),
      password: secretForm.password,
      service: secretForm.service,
      profile: secretForm.profile,
      callerId: secretForm.callerId.trim(),
      localAddress: secretForm.localAddress.trim(),
      remoteAddress: secretForm.remoteAddress.trim(),
      routes: secretForm.routes.trim(),
      limitBytesIn:
        secretForm.limitGbIn > 0 ? Math.round(secretForm.limitGbIn * 1024 * 1024 * 1024) : 0,
      limitBytesOut:
        secretForm.limitGbOut > 0 ? Math.round(secretForm.limitGbOut * 1024 * 1024 * 1024) : 0,
      comment: secretForm.comment.trim(),
      disabled: secretForm.disabled,
    };
    try {
      if (editingSecret) {
        await mikrotikApi.updatePppoeSecret(sessionId, editingSecret.id, payload);
        showToast(`Updated PPPoE secret "${payload.name}"`);
      } else {
        await mikrotikApi.createPppoeSecret(sessionId, payload);
        showToast(`Created PPPoE secret "${payload.name}"`);
      }
      setSecretModal(false);
      await loadAll();
      onDataChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save PPPoE secret');
    } finally {
      setSaving(false);
    }
  };

  const toggleSecretDisabled = async (s: PppoeSecret) => {
    setError(null);
    try {
      await mikrotikApi.updatePppoeSecret(sessionId, s.id, { disabled: !s.disabled });
      showToast(`${s.name} ${s.disabled ? 'enabled' : 'disabled'}`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update PPPoE secret');
    }
  };

  const deleteSecret = async (s: PppoeSecret) => {
    setError(null);
    try {
      await mikrotikApi.deletePppoeSecret(sessionId, s.id);
      showToast(`Deleted PPPoE secret "${s.name}"`);
      await loadAll();
      onDataChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete PPPoE secret');
    }
  };

  const bindActiveMacToSecret = async (a: PppoeActiveSession) => {
    const match = secrets.find((s) => s.name === a.name);
    if (!match || !a.callerId) {
      openAddSecret({ name: a.name, callerId: a.callerId, remoteAddress: a.address });
      return;
    }
    setError(null);
    try {
      await mikrotikApi.updatePppoeSecret(sessionId, match.id, { callerId: a.callerId });
      showToast(`Bound Caller-ID ${a.callerId} to ${match.name}`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to bind Caller-ID');
    }
  };

  const disconnectActive = async (a: PppoeActiveSession) => {
    setError(null);
    try {
      await mikrotikApi.disconnectPppoeActive(sessionId, a.id);
      showToast(`Disconnected PPPoE client "${a.name}"`);
      await loadAll();
      onDataChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to disconnect PPPoE session');
    }
  };

  // Profile handlers
  const openAddProfile = () => {
    setEditingProfile(null);
    setProfileForm({
      name: '',
      localAddress: '',
      remoteAddress: pools[0]?.name || '',
      dnsServer: '8.8.8.8,1.1.1.1',
      rateLimit: '10M/10M',
      onlyOne: 'yes',
      useEncryption: 'default',
      changeTcpMss: 'yes',
      parentQueue: 'none',
      comment: '',
    });
    setProfileModal(true);
  };

  const openEditProfile = (p: PppoeProfile) => {
    setEditingProfile(p);
    setProfileForm({
      name: p.name,
      localAddress: p.localAddress || '',
      remoteAddress: p.remoteAddress || '',
      dnsServer: p.dnsServer || '',
      rateLimit: p.rateLimit || '',
      onlyOne: p.onlyOne || 'default',
      useEncryption: p.useEncryption || 'default',
      changeTcpMss: p.changeTcpMss || 'default',
      parentQueue: p.parentQueue || 'none',
      comment: p.comment || '',
    });
    setProfileModal(true);
  };

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const payload: Partial<PppoeProfile> = {
      name: profileForm.name.trim(),
      localAddress: profileForm.localAddress.trim(),
      remoteAddress: profileForm.remoteAddress.trim(),
      dnsServer: profileForm.dnsServer.trim(),
      rateLimit: profileForm.rateLimit.trim(),
      onlyOne: profileForm.onlyOne,
      useEncryption: profileForm.useEncryption,
      changeTcpMss: profileForm.changeTcpMss,
      parentQueue: profileForm.parentQueue.trim() || 'none',
      comment: profileForm.comment.trim(),
    };
    try {
      if (editingProfile) {
        await mikrotikApi.updatePppoeProfile(sessionId, editingProfile.id, payload);
        showToast(`Updated PPP profile "${payload.name}"`);
      } else {
        await mikrotikApi.createPppoeProfile(sessionId, payload);
        showToast(`Created PPP profile "${payload.name}"`);
      }
      setProfileModal(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save PPP profile');
    } finally {
      setSaving(false);
    }
  };

  const deleteProfile = async (p: PppoeProfile) => {
    setError(null);
    try {
      await mikrotikApi.deletePppoeProfile(sessionId, p.id);
      showToast(`Deleted PPP profile "${p.name}"`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete PPP profile');
    }
  };

  // Server handlers
  const openAddServer = () => {
    setEditingServer(null);
    setServerForm({
      serviceName: `pppoe-${servers.length + 1}`,
      interfaceName: interfaces[0]?.name || 'ether1',
      maxMtu: 1480,
      maxMru: 1480,
      keepaliveTimeout: '10',
      defaultProfile: profiles[0]?.name || 'default',
      oneSessionPerHost: true,
      authMethods: ['pap', 'chap', 'mschap1', 'mschap2'],
      disabled: false,
    });
    setServerModal(true);
  };

  const openEditServer = (srv: PppoeServer) => {
    setEditingServer(srv);
    const parsedAuth = srv.authentication
      ? srv.authentication.split(',').map((s) => s.trim()).filter(Boolean)
      : ['pap', 'chap', 'mschap1', 'mschap2'];
    setServerForm({
      serviceName: srv.serviceName,
      interfaceName: srv.interfaceName,
      maxMtu: srv.maxMtu || 1480,
      maxMru: srv.maxMru || 1480,
      keepaliveTimeout: srv.keepaliveTimeout || '10',
      defaultProfile: srv.defaultProfile || 'default',
      oneSessionPerHost: srv.oneSessionPerHost,
      authMethods: parsedAuth,
      disabled: srv.disabled,
    });
    setServerModal(true);
  };

  const saveServer = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const payload: Partial<PppoeServer> = {
      serviceName: serverForm.serviceName.trim(),
      interfaceName: serverForm.interfaceName.trim(),
      maxMtu: Number(serverForm.maxMtu) || 1480,
      maxMru: Number(serverForm.maxMru) || 1480,
      keepaliveTimeout: serverForm.keepaliveTimeout.trim() || '10',
      defaultProfile: serverForm.defaultProfile.trim() || 'default',
      oneSessionPerHost: serverForm.oneSessionPerHost,
      authentication:
        serverForm.authMethods.length > 0
          ? serverForm.authMethods.join(',')
          : 'pap,chap,mschap1,mschap2',
      disabled: serverForm.disabled,
    };
    try {
      if (editingServer) {
        await mikrotikApi.updatePppoeServer(sessionId, editingServer.id, payload);
        showToast(`Updated PPPoE server "${payload.serviceName}"`);
      } else {
        await mikrotikApi.createPppoeServer(sessionId, payload);
        showToast(`Added PPPoE server "${payload.serviceName}"`);
      }
      setServerModal(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save PPPoE server');
    } finally {
      setSaving(false);
    }
  };

  const toggleServerDisabled = async (srv: PppoeServer) => {
    setError(null);
    try {
      await mikrotikApi.updatePppoeServer(sessionId, srv.id, { disabled: !srv.disabled });
      showToast(`${srv.serviceName} ${srv.disabled ? 'enabled' : 'disabled'}`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle PPPoE server');
    }
  };

  const deleteServer = async (srv: PppoeServer) => {
    setError(null);
    try {
      await mikrotikApi.deletePppoeServer(sessionId, srv.id);
      showToast(`Removed PPPoE server "${srv.serviceName}"`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove PPPoE server');
    }
  };

  const enabledSecretsCount = secrets.filter((s) => !s.disabled).length;
  const activeServersCount = servers.filter((srv) => !srv.disabled).length;

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-semibold text-slate-900 dark:text-white tracking-tight">
            PPPoE Management
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Manage PPPoE Secrets, Active Tunnels, Bandwidth Profiles, and PPPoE Server listeners across RouterOS v5/v6/v7
          </p>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={loadAll}
            disabled={loading}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          {tab === 'secrets' && (
            <button
              type="button"
              onClick={() => openAddSecret()}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 whitespace-nowrap flex-1 sm:flex-initial"
            >
              <Plus className="w-4 h-4" />
              Add PPPoE Secret
            </button>
          )}
          {tab === 'profiles' && (
            <button
              type="button"
              onClick={openAddProfile}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 whitespace-nowrap flex-1 sm:flex-initial"
            >
              <Plus className="w-4 h-4" />
              Create PPP Profile
            </button>
          )}
          {tab === 'servers' && (
            <button
              type="button"
              onClick={openAddServer}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 whitespace-nowrap flex-1 sm:flex-initial"
            >
              <Plus className="w-4 h-4" />
              Add PPPoE Server
            </button>
          )}
        </div>
      </div>

      {/* 4-Cell KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-slate-200 dark:bg-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <button
          type="button"
          onClick={() => setTab('secrets')}
          className="text-left p-4 bg-white dark:bg-slate-900 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
        >
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            PPPoE Secrets
          </div>
          <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            {secrets.length}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums">
            {enabledSecretsCount} enabled
          </div>
        </button>

        <button
          type="button"
          onClick={() => setTab('active')}
          className="text-left p-4 bg-white dark:bg-slate-900 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
        >
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Active PPPoE Clients
          </div>
          <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            {activeSessions.length}
          </div>
          <div className="text-[11px] text-emerald-700 dark:text-emerald-400 mt-1">
            Connected tunnels
          </div>
        </button>

        <button
          type="button"
          onClick={() => setTab('profiles')}
          className="text-left p-4 bg-white dark:bg-slate-900 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
        >
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            PPP Profiles
          </div>
          <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            {profiles.length}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums">
            {pools.length} IP pools
          </div>
        </button>

        <button
          type="button"
          onClick={() => setTab('servers')}
          className="text-left p-4 bg-white dark:bg-slate-900 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
        >
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            PPPoE Servers
          </div>
          <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            {servers.length}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums">
            {activeServersCount} listening
          </div>
        </button>
      </div>

      {error && (
        <div className="p-3 text-xs rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {notice && (
        <div className="p-3 text-xs rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300">
          {notice}
        </div>
      )}

      {/* Segmented Tabs + Search Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="grid grid-cols-2 sm:inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white/92 dark:bg-slate-900/92 backdrop-blur-xs p-1 gap-1">
          {(
            [
              { key: 'secrets', label: `Secrets (${secrets.length})`, icon: Users },
              { key: 'active', label: `Active (${activeSessions.length})`, icon: UserCheck },
              { key: 'profiles', label: `Profiles (${profiles.length})`, icon: Lock },
              { key: 'servers', label: `Servers (${servers.length})`, icon: Server },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setTab(item.key)}
                className={`relative inline-flex items-center justify-center gap-1.5 min-h-[38px] sm:min-h-[32px] px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  active
                    ? 'text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="pppoe-tab"
                    transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                    className="absolute inset-0 rounded-md bg-blue-600"
                  />
                )}
                <Icon className="w-3.5 h-3.5 relative z-10" />
                <span className="relative z-10">{item.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
          {tab === 'secrets' && (
            <select
              value={profileFilter}
              onChange={(e) => setProfileFilter(e.target.value)}
              className="h-10 sm:h-9 px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
            >
              <option value="all">All Profiles</option>
              {profiles.map((p) => (
                <option key={p.id} value={p.name}>
                  {p.name}
                </option>
              ))}
            </select>
          )}

          {tab === 'active' && (
            <label className="inline-flex items-center gap-2 min-h-[36px] px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={autoRefreshActive}
                onChange={(e) => setAutoRefreshActive(e.target.checked)}
                className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600"
              />
              Live 3s Poll
            </label>
          )}

          <div className="relative flex-1 md:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search username, IP, MAC, profile..."
              className="w-full h-10 sm:h-9 pl-8 pr-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>
      </div>

      {/* TAB 1: PPPoE SECRETS */}
      {tab === 'secrets' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {loading && secrets.length === 0 ? (
            <div className="p-6 space-y-3">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-10 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
              ))}
            </div>
          ) : filteredSecrets.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                No PPPoE Secrets Found
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Add subscriber PPPoE accounts with bandwidth profiles, static IPs, or MAC Caller-ID bindings.
              </p>
              <button
                type="button"
                onClick={() => openAddSecret()}
                className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700"
              >
                <Plus className="w-3.5 h-3.5" />
                Add First PPPoE Secret
              </button>
            </div>
          ) : (
            <>
              {/* Mobile Stacked Cards */}
              <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                {filteredSecrets.map((s) => {
                  const isOnline = activeNames.has(s.name);
                  const revealed = Boolean(revealedIds[s.id]);
                  return (
                    <div key={s.id} className="p-4 space-y-2.5 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-mono text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {s.name}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            {s.profile} · {s.service}
                          </div>
                        </div>
                        <span
                          className={`text-xs font-medium shrink-0 ${
                            s.disabled
                              ? 'text-slate-400'
                              : isOnline
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {s.disabled ? 'Disabled' : isOnline ? 'Online' : 'Offline'}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-[11px] font-mono">
                        <div>
                          <div className="text-slate-400 font-sans">Password</div>
                          <div className="flex items-center gap-1.5 text-slate-800 dark:text-slate-200">
                            <span>{revealed ? s.password || '—' : '••••••••'}</span>
                            <button
                              type="button"
                              onClick={() =>
                                setRevealedIds((p) => ({ ...p, [s.id]: !p[s.id] }))
                              }
                              className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white"
                            >
                              {revealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                            </button>
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-400 font-sans">Remote IP</div>
                          <div className="text-slate-800 dark:text-slate-200 truncate">
                            {s.remoteAddress || 'Pool Dynamic'}
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-400 font-sans">Caller-ID (MAC)</div>
                          <div className="text-slate-700 dark:text-slate-300 truncate">
                            {s.callerId || s.lastCallerId || 'Any'}
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-400 font-sans">Last Logout</div>
                          <div className="text-slate-700 dark:text-slate-300 truncate">
                            {s.lastLoggedOut || '—'}
                          </div>
                        </div>
                      </div>

                      {s.comment && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {s.comment}
                        </div>
                      )}

                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => toggleSecretDisabled(s)}
                          className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-medium"
                        >
                          <Power className="w-3.5 h-3.5" />
                          {s.disabled ? 'Enable' : 'Disable'}
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditSecret(s)}
                          className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-medium"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteSecret(s)}
                          aria-label={`Delete ${s.name}`}
                          className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950/60 text-[11px] text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800">
                    <tr>
                      <th className="py-2.5 px-4 font-medium">Username</th>
                      <th className="py-2.5 px-4 font-medium">Password</th>
                      <th className="py-2.5 px-4 font-medium">Profile / Service</th>
                      <th className="py-2.5 px-4 font-medium">Caller-ID (MAC)</th>
                      <th className="py-2.5 px-4 font-medium">Remote IP</th>
                      <th className="py-2.5 px-4 font-medium">State</th>
                      <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredSecrets.map((s) => {
                      const isOnline = activeNames.has(s.name);
                      const revealed = Boolean(revealedIds[s.id]);
                      return (
                        <tr
                          key={s.id}
                          className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          <td className="py-2.5 px-4">
                            <div className="font-mono font-medium text-slate-900 dark:text-white">
                              {s.name}
                            </div>
                            {s.comment && (
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[200px]">
                                {s.comment}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-4 font-mono">
                            <div className="inline-flex items-center gap-1.5">
                              <span className="text-slate-700 dark:text-slate-200">
                                {revealed ? s.password || '—' : '••••••'}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setRevealedIds((p) => ({ ...p, [s.id]: !p[s.id] }))
                                }
                                title="Toggle password"
                                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white"
                              >
                                {revealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                              </button>
                              <button
                                type="button"
                                onClick={() => copyText(s.id, `${s.name} / ${s.password}`)}
                                title="Copy credentials"
                                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white"
                              >
                                {copiedId === s.id ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                          </td>
                          <td className="py-2.5 px-4">
                            <div className="font-medium text-slate-800 dark:text-slate-200">
                              {s.profile}
                            </div>
                            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                              {s.service}
                            </div>
                          </td>
                          <td className="py-2.5 px-4 font-mono text-slate-600 dark:text-slate-300">
                            {s.callerId || (s.lastCallerId ? `Last: ${s.lastCallerId}` : 'Any')}
                          </td>
                          <td className="py-2.5 px-4 font-mono text-slate-700 dark:text-slate-300">
                            {s.remoteAddress || 'Dynamic'}
                          </td>
                          <td className="py-2.5 px-4">
                            <span
                              className={`font-medium ${
                                s.disabled
                                  ? 'text-slate-400'
                                  : isOnline
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              {s.disabled ? 'Disabled' : isOnline ? 'Online' : 'Offline'}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => toggleSecretDisabled(s)}
                                title={s.disabled ? 'Enable secret' : 'Disable secret'}
                                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                <Power className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditSecret(s)}
                                title="Edit secret"
                                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => deleteSecret(s)}
                                title="Delete secret"
                                className="p-1.5 rounded-md border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 2: ACTIVE PPPoE SESSIONS */}
      {tab === 'active' && (
        <div className="bg-white/92 dark:bg-slate-900/92 backdrop-blur-xs border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {filteredActive.length > 0 && (
            <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                {autoRefreshActive && (
                  <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400 font-medium">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" aria-hidden="true" />
                    Live 3s
                  </span>
                )}
                <span>{filteredActive.length} active PPPoE sessions</span>
              </div>
              <div className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                Total Live RX{' '}
                <span className="text-blue-600 dark:text-blue-400 font-semibold">
                  {formatBps(filteredActive.reduce((sum, a) => sum + (a.rxBitsPerSecond || 0), 0))}
                </span>{' '}
                · TX{' '}
                <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                  {formatBps(filteredActive.reduce((sum, a) => sum + (a.txBitsPerSecond || 0), 0))}
                </span>
              </div>
            </div>
          )}
          {filteredActive.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                No Active PPPoE Sessions
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Connected PPPoE client tunnels, assigned IPs, caller MAC addresses, and live RX/TX traffic will appear here in real time.
              </p>
            </div>
          ) : (
            <>
              <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                {filteredActive.map((a) => (
                  <div key={a.id} className="p-4 space-y-2.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-mono text-sm font-semibold text-slate-900 dark:text-white">
                          {a.name}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {a.address} · {a.callerId || 'No Caller-ID'}
                        </div>
                      </div>
                      <span className="font-mono text-xs text-emerald-700 dark:text-emerald-400 tabular-nums">
                        {a.uptime}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-[11px] font-mono">
                      <div className="rounded-lg bg-blue-50/70 dark:bg-blue-950/30 border border-blue-100 dark:border-blue-900/50 px-2.5 py-1.5">
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 font-sans uppercase tracking-wide">
                          Live RX
                        </div>
                        <div className="text-blue-600 dark:text-blue-400 font-semibold text-xs tabular-nums">
                          {formatBps(a.rxBitsPerSecond)}
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                          {formatBytes(a.rxByte)}
                        </div>
                      </div>
                      <div className="rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-100 dark:border-emerald-900/50 px-2.5 py-1.5 text-right">
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 font-sans uppercase tracking-wide">
                          Live TX
                        </div>
                        <div className="text-emerald-700 dark:text-emerald-400 font-semibold text-xs tabular-nums">
                          {formatBps(a.txBitsPerSecond)}
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                          {formatBytes(a.txByte)}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      {a.callerId && (
                        <button
                          type="button"
                          onClick={() => bindActiveMacToSecret(a)}
                          className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-medium"
                        >
                          Bind MAC
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => disconnectActive(a)}
                        className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 font-medium"
                      >
                        <WifiOff className="w-3.5 h-3.5" />
                        Disconnect
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950/60 text-[11px] text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800">
                    <tr>
                      <th className="py-2.5 px-4 font-medium">User</th>
                      <th className="py-2.5 px-4 font-medium">Assigned IP</th>
                      <th className="py-2.5 px-4 font-medium">Caller-ID (MAC)</th>
                      <th className="py-2.5 px-4 font-medium">Uptime</th>
                      <th className="py-2.5 px-4 font-medium">Service / Encoding</th>
                      <th className="py-2.5 px-3 font-medium text-right">Live RX</th>
                      <th className="py-2.5 px-3 font-medium text-right">Live TX</th>
                      <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredActive.map((a) => (
                      <tr
                        key={a.id}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-2.5 px-4 font-mono font-medium text-slate-900 dark:text-white">
                          {a.name}
                        </td>
                        <td className="py-2.5 px-4 font-mono tabular-nums text-slate-800 dark:text-slate-200">
                          {a.address}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-600 dark:text-slate-300">
                          {a.callerId || '—'}
                        </td>
                        <td className="py-2.5 px-4 font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                          {a.uptime}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-500 dark:text-slate-400">
                          {a.service}
                          {a.encoding ? ` · ${a.encoding}` : ''}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="text-blue-600 dark:text-blue-400 font-semibold">
                            {formatBps(a.rxBitsPerSecond)}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {formatBytes(a.rxByte)}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="text-emerald-700 dark:text-emerald-400 font-semibold">
                            {formatBps(a.txBitsPerSecond)}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {formatBytes(a.txByte)}
                          </div>
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {a.callerId && (
                              <button
                                type="button"
                                onClick={() => bindActiveMacToSecret(a)}
                                className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                              >
                                Bind MAC
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => disconnectActive(a)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 whitespace-nowrap"
                            >
                              <WifiOff className="w-3.5 h-3.5" />
                              Kick
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 3: PPP PROFILES */}
      {tab === 'profiles' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {filteredProfiles.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                No PPP Profiles Found
              </div>
              <button
                type="button"
                onClick={openAddProfile}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-4 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700"
              >
                <Plus className="w-3.5 h-3.5" />
                Create PPP Profile
              </button>
            </div>
          ) : (
            <>
              <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                {filteredProfiles.map((p) => (
                  <div key={p.id} className="p-4 space-y-2.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-semibold text-sm text-slate-900 dark:text-white">
                          {p.name}
                        </div>
                        <div className="font-mono text-[11px] text-blue-600 dark:text-blue-400">
                          Rate: {p.rateLimit || 'Unlimited'}
                        </div>
                      </div>
                      <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        Only-One: {p.onlyOne}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                      <div>
                        <div className="text-slate-400 font-sans">Local Address</div>
                        <div className="text-slate-800 dark:text-slate-200">{p.localAddress || '—'}</div>
                      </div>
                      <div>
                        <div className="text-slate-400 font-sans">Remote Pool / IP</div>
                        <div className="text-slate-800 dark:text-slate-200">{p.remoteAddress || '—'}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => openEditProfile(p)}
                        className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-medium"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteProfile(p)}
                        className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950/60 text-[11px] text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800">
                    <tr>
                      <th className="py-2.5 px-4 font-medium">Profile Name</th>
                      <th className="py-2.5 px-4 font-medium">Rate Limit (Rx/Tx)</th>
                      <th className="py-2.5 px-4 font-medium">Local Address</th>
                      <th className="py-2.5 px-4 font-medium">Remote Address / Pool</th>
                      <th className="py-2.5 px-4 font-medium">DNS</th>
                      <th className="py-2.5 px-4 font-medium">Only One / MSS</th>
                      <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredProfiles.map((p) => (
                      <tr
                        key={p.id}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-white">
                          {p.name}
                          {p.comment && (
                            <div className="text-[11px] font-normal text-slate-500">{p.comment}</div>
                          )}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-blue-600 dark:text-blue-400">
                          {p.rateLimit || 'Unlimited'}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-700 dark:text-slate-300">
                          {p.localAddress || '—'}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-700 dark:text-slate-300">
                          {p.remoteAddress || '—'}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-600 dark:text-slate-300">
                          {p.dnsServer || '—'}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-600 dark:text-slate-300">
                          {p.onlyOne} · MSS:{p.changeTcpMss}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditProfile(p)}
                              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteProfile(p)}
                              className="p-1.5 rounded-md border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 4: PPPoE SERVERS */}
      {tab === 'servers' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {filteredServers.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                No PPPoE Servers Configured
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Bind a PPPoE Server listener to a LAN/VLAN interface so client CPE routers can authenticate.
              </p>
              <button
                type="button"
                onClick={openAddServer}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-4 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700"
              >
                <Plus className="w-3.5 h-3.5" />
                Add PPPoE Server
              </button>
            </div>
          ) : (
            <>
              <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                {filteredServers.map((srv) => (
                  <div key={srv.id} className="p-4 space-y-2.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-semibold text-sm text-slate-900 dark:text-white">
                          {srv.serviceName}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {srv.interfaceName} · Profile: {srv.defaultProfile}
                        </div>
                      </div>
                      <span
                        className={`font-medium ${
                          srv.disabled ? 'text-slate-400' : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {srv.disabled ? 'Disabled' : 'Listening'}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-slate-600 dark:text-slate-300">
                      MTU/MRU {srv.maxMtu}/{srv.maxMru} · Keepalive {srv.keepaliveTimeout}s · Auth: {srv.authentication}
                    </div>
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => toggleServerDisabled(srv)}
                        className="flex-1 min-h-[44px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-medium"
                      >
                        {srv.disabled ? 'Enable' : 'Disable'}
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditServer(srv)}
                        className="flex-1 min-h-[44px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-medium"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteServer(srv)}
                        className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950/60 text-[11px] text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800">
                    <tr>
                      <th className="py-2.5 px-4 font-medium">Service Name</th>
                      <th className="py-2.5 px-4 font-medium">Interface</th>
                      <th className="py-2.5 px-4 font-medium">Default Profile</th>
                      <th className="py-2.5 px-4 font-medium">MTU / MRU</th>
                      <th className="py-2.5 px-4 font-medium">Authentication</th>
                      <th className="py-2.5 px-4 font-medium">State</th>
                      <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredServers.map((srv) => (
                      <tr
                        key={srv.id}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-white">
                          {srv.serviceName}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-800 dark:text-slate-200">
                          {srv.interfaceName}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-700 dark:text-slate-300">
                          {srv.defaultProfile}
                        </td>
                        <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                          {srv.maxMtu}/{srv.maxMru} · KA:{srv.keepaliveTimeout}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                          {srv.authentication}
                        </td>
                        <td className="py-2.5 px-4">
                          <span
                            className={`font-medium ${
                              srv.disabled ? 'text-slate-400' : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {srv.disabled ? 'Disabled' : 'Listening'}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => toggleServerDisabled(srv)}
                              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <Power className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditServer(srv)}
                              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteServer(srv)}
                              className="p-1.5 rounded-md border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* ADD / EDIT PPPoE SECRET MODAL */}
      {secretModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="w-full sm:max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                {editingSecret ? `Edit PPPoE Secret: ${editingSecret.name}` : 'Add PPPoE Secret'}
              </h2>
              <button
                type="button"
                onClick={() => setSecretModal(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={saveSecret} className="p-5 overflow-y-auto space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Username
                  </label>
                  <input
                    required
                    type="text"
                    value={secretForm.name}
                    onChange={(e) => setSecretForm({ ...secretForm, name: e.target.value })}
                    placeholder="client-home-01"
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Password
                  </label>
                  <input
                    type="text"
                    value={secretForm.password}
                    onChange={(e) => setSecretForm({ ...secretForm, password: e.target.value })}
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Service
                  </label>
                  <select
                    value={secretForm.service}
                    onChange={(e) => setSecretForm({ ...secretForm, service: e.target.value })}
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  >
                    <option value="pppoe">pppoe</option>
                    <option value="any">any</option>
                    <option value="l2tp">l2tp</option>
                    <option value="pptp">pptp</option>
                    <option value="sstp">sstp</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    PPP Profile
                  </label>
                  <select
                    value={secretForm.profile}
                    onChange={(e) => setSecretForm({ ...secretForm, profile: e.target.value })}
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  >
                    {profiles.length === 0 && <option value="default">default</option>}
                    {profiles.map((p) => (
                      <option key={p.id} value={p.name}>
                        {p.name} {p.rateLimit ? `(${p.rateLimit})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Caller-ID (Bind MAC)
                  </label>
                  <input
                    type="text"
                    value={secretForm.callerId}
                    onChange={(e) => setSecretForm({ ...secretForm, callerId: e.target.value })}
                    placeholder="AA:BB:CC:DD:EE:FF"
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Remote Static IP (optional)
                  </label>
                  <input
                    type="text"
                    value={secretForm.remoteAddress}
                    onChange={(e) => setSecretForm({ ...secretForm, remoteAddress: e.target.value })}
                    placeholder="10.20.0.50"
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Local Address (optional)
                  </label>
                  <input
                    type="text"
                    value={secretForm.localAddress}
                    onChange={(e) => setSecretForm({ ...secretForm, localAddress: e.target.value })}
                    placeholder="10.20.0.1"
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Static Routes (optional)
                  </label>
                  <input
                    type="text"
                    value={secretForm.routes}
                    onChange={(e) => setSecretForm({ ...secretForm, routes: e.target.value })}
                    placeholder="192.168.50.0/24"
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Download Quota (GB, 0 = ∞)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={secretForm.limitGbOut}
                    onChange={(e) =>
                      setSecretForm({ ...secretForm, limitGbOut: Number(e.target.value) })
                    }
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Upload Quota (GB, 0 = ∞)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={secretForm.limitGbIn}
                    onChange={(e) =>
                      setSecretForm({ ...secretForm, limitGbIn: Number(e.target.value) })
                    }
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Subscriber Comment / Address
                  </label>
                  <input
                    type="text"
                    value={secretForm.comment}
                    onChange={(e) => setSecretForm({ ...secretForm, comment: e.target.value })}
                    placeholder="House 14 · 20Mbps Fiber Plan"
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <label className="inline-flex items-center gap-2 min-h-[36px] cursor-pointer text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={secretForm.disabled}
                  onChange={(e) => setSecretForm({ ...secretForm, disabled: e.target.checked })}
                  className="w-4 h-4 rounded border-slate-300 text-blue-600"
                />
                Disable Account (Suspend PPPoE)
              </label>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setSecretModal(false)}
                  className="min-h-[44px] sm:min-h-[36px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[44px] sm:min-h-[36px] px-5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-medium disabled:opacity-60"
                >
                  {saving ? 'Saving...' : editingSecret ? 'Save Secret' : 'Create Secret'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ADD / EDIT PPP PROFILE MODAL */}
      {profileModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="w-full sm:max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                {editingProfile ? `Edit PPP Profile: ${editingProfile.name}` : 'Create PPP Profile'}
              </h2>
              <button
                type="button"
                onClick={() => setProfileModal(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={saveProfile} className="p-5 overflow-y-auto space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Profile Name
                  </label>
                  <input
                    required
                    type="text"
                    value={profileForm.name}
                    onChange={(e) => setProfileForm({ ...profileForm, name: e.target.value })}
                    placeholder="PPPoE-20Mbps"
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Rate Limit (Rx/Tx)
                  </label>
                  <input
                    type="text"
                    value={profileForm.rateLimit}
                    onChange={(e) => setProfileForm({ ...profileForm, rateLimit: e.target.value })}
                    placeholder="20M/20M"
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Local Gateway IP
                  </label>
                  <input
                    type="text"
                    value={profileForm.localAddress}
                    onChange={(e) =>
                      setProfileForm({ ...profileForm, localAddress: e.target.value })
                    }
                    placeholder="10.20.0.1"
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Remote Address / IP Pool
                  </label>
                  <input
                    list="pppoe-pool-suggestions"
                    type="text"
                    value={profileForm.remoteAddress}
                    onChange={(e) =>
                      setProfileForm({ ...profileForm, remoteAddress: e.target.value })
                    }
                    placeholder="pppoe-pool or IP"
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                  <datalist id="pppoe-pool-suggestions">
                    {pools.map((pool) => (
                      <option key={pool.id} value={pool.name}>
                        {pool.name} ({pool.ranges})
                      </option>
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    DNS Servers
                  </label>
                  <input
                    type="text"
                    value={profileForm.dnsServer}
                    onChange={(e) => setProfileForm({ ...profileForm, dnsServer: e.target.value })}
                    placeholder="8.8.8.8,1.1.1.1"
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Only One Session
                  </label>
                  <select
                    value={profileForm.onlyOne}
                    onChange={(e) => setProfileForm({ ...profileForm, onlyOne: e.target.value })}
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  >
                    <option value="yes">Yes (Single Login)</option>
                    <option value="no">No</option>
                    <option value="default">Default</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Change TCP MSS
                  </label>
                  <select
                    value={profileForm.changeTcpMss}
                    onChange={(e) =>
                      setProfileForm({ ...profileForm, changeTcpMss: e.target.value })
                    }
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  >
                    <option value="yes">Yes (Recommended)</option>
                    <option value="no">No</option>
                    <option value="default">Default</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Use Encryption
                  </label>
                  <select
                    value={profileForm.useEncryption}
                    onChange={(e) =>
                      setProfileForm({ ...profileForm, useEncryption: e.target.value })
                    }
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  >
                    <option value="default">Default</option>
                    <option value="no">No</option>
                    <option value="yes">Yes</option>
                    <option value="required">Required</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Comment
                  </label>
                  <input
                    type="text"
                    value={profileForm.comment}
                    onChange={(e) => setProfileForm({ ...profileForm, comment: e.target.value })}
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setProfileModal(false)}
                  className="min-h-[44px] sm:min-h-[36px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[44px] sm:min-h-[36px] px-5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-medium disabled:opacity-60"
                >
                  {saving ? 'Saving...' : editingProfile ? 'Save Profile' : 'Create Profile'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ADD / EDIT PPPoE SERVER MODAL */}
      {serverModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="w-full sm:max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                {editingServer ? `Edit PPPoE Server: ${editingServer.serviceName}` : 'Add PPPoE Server'}
              </h2>
              <button
                type="button"
                onClick={() => setServerModal(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={saveServer} className="p-5 overflow-y-auto space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Service Name
                  </label>
                  <input
                    required
                    type="text"
                    value={serverForm.serviceName}
                    onChange={(e) =>
                      setServerForm({ ...serverForm, serviceName: e.target.value })
                    }
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Listen Interface
                  </label>
                  <select
                    value={serverForm.interfaceName}
                    onChange={(e) =>
                      setServerForm({ ...serverForm, interfaceName: e.target.value })
                    }
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  >
                    {interfaces.length === 0 && <option value="ether1">ether1</option>}
                    {interfaces.map((iface) => (
                      <option key={iface.id} value={iface.name}>
                        {iface.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Default Profile
                  </label>
                  <select
                    value={serverForm.defaultProfile}
                    onChange={(e) =>
                      setServerForm({ ...serverForm, defaultProfile: e.target.value })
                    }
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  >
                    {profiles.length === 0 && <option value="default">default</option>}
                    {profiles.map((p) => (
                      <option key={p.id} value={p.name}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Keepalive Timeout (sec)
                  </label>
                  <input
                    type="text"
                    value={serverForm.keepaliveTimeout}
                    onChange={(e) =>
                      setServerForm({ ...serverForm, keepaliveTimeout: e.target.value })
                    }
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Max MTU
                  </label>
                  <input
                    type="number"
                    min="576"
                    max="1500"
                    value={serverForm.maxMtu}
                    onChange={(e) =>
                      setServerForm({ ...serverForm, maxMtu: Number(e.target.value) })
                    }
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Max MRU
                  </label>
                  <input
                    type="number"
                    min="576"
                    max="1500"
                    value={serverForm.maxMru}
                    onChange={(e) =>
                      setServerForm({ ...serverForm, maxMru: Number(e.target.value) })
                    }
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
              </div>

              <div>
                <div className="font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Authentication Protocols
                </div>
                <div className="flex flex-wrap gap-3">
                  {AUTH_OPTIONS.map((auth) => {
                    const checked = serverForm.authMethods.includes(auth);
                    return (
                      <label
                        key={auth}
                        className="inline-flex items-center gap-1.5 min-h-[34px] cursor-pointer font-mono uppercase text-slate-700 dark:text-slate-300"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const next = e.target.checked
                              ? [...serverForm.authMethods, auth]
                              : serverForm.authMethods.filter((a) => a !== auth);
                            setServerForm({ ...serverForm, authMethods: next });
                          }}
                          className="w-4 h-4 rounded border-slate-300 text-blue-600"
                        />
                        {auth}
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap gap-5 pt-1">
                <label className="inline-flex items-center gap-2 min-h-[36px] cursor-pointer text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={serverForm.oneSessionPerHost}
                    onChange={(e) =>
                      setServerForm({ ...serverForm, oneSessionPerHost: e.target.checked })
                    }
                    className="w-4 h-4 rounded border-slate-300 text-blue-600"
                  />
                  One Session Per Host
                </label>

                <label className="inline-flex items-center gap-2 min-h-[36px] cursor-pointer text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={serverForm.disabled}
                    onChange={(e) => setServerForm({ ...serverForm, disabled: e.target.checked })}
                    className="w-4 h-4 rounded border-slate-300 text-blue-600"
                  />
                  Disabled
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setServerModal(false)}
                  className="min-h-[44px] sm:min-h-[36px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[44px] sm:min-h-[36px] px-5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-medium disabled:opacity-60"
                >
                  {saving ? 'Saving...' : editingServer ? 'Save Server' : 'Add Server'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
