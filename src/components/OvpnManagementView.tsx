import { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  Activity,
  Check,
  Copy,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileCode2,
  KeyRound,
  Lock,
  Pause,
  Play,
  Plus,
  Power,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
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
  OvpnActiveSession,
  OvpnClientInterface,
  OvpnMode,
  OvpnProtocol,
  OvpnServerBinding,
  OvpnServerConfig,
  PppoeProfile,
  PppoeSecret,
  RouterCertificate,
  RouterSession,
} from '../types/mikrotik';
import { MotionModal } from './MotionPrimitives';

interface OvpnManagementViewProps {
  session: RouterSession;
  onDataChanged?: () => void;
}

type OvpnTab = 'active' | 'users' | 'bindings' | 'clients' | 'server';

const AUTH_OPTIONS = ['sha256', 'sha512', 'sha1', 'md5', 'null'] as const;
const CIPHER_OPTIONS = [
  'aes256-gcm',
  'aes128-gcm',
  'aes256-cbc',
  'aes192-cbc',
  'aes128-cbc',
  'blowfish128',
  'null',
] as const;

const DEFAULT_SERVER: OvpnServerConfig = {
  enabled: false,
  port: 1194,
  mode: 'ip',
  protocol: 'tcp',
  defaultProfile: 'default',
  certificate: 'none',
  requireClientCertificate: false,
  auth: 'sha256,sha1',
  cipher: 'aes256-gcm,aes256-cbc,aes128-cbc',
  netmask: 24,
  macAddress: '',
  keepaliveTimeout: '60',
  maxMtu: 1500,
  tlsVersion: 'any',
  redirectGateway: 'disabled',
  pushRoutes: '',
  dnsServer: '',
};

export function OvpnManagementView({ session, onDataChanged }: OvpnManagementViewProps) {
  const sessionId = session.id;
  const [tab, setTab] = useState<OvpnTab>('active');
  const [search, setSearch] = useState('');
  const [profileFilter, setProfileFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [server, setServer] = useState<OvpnServerConfig>(DEFAULT_SERVER);
  const [serverDraft, setServerDraft] = useState<OvpnServerConfig>(DEFAULT_SERVER);
  const [activeSessions, setActiveSessions] = useState<OvpnActiveSession[]>([]);
  const [secrets, setSecrets] = useState<PppoeSecret[]>([]);
  const [bindings, setBindings] = useState<OvpnServerBinding[]>([]);
  const [clients, setClients] = useState<OvpnClientInterface[]>([]);
  const [profiles, setProfiles] = useState<PppoeProfile[]>([]);
  const [pools, setPools] = useState<IpPool[]>([]);
  const [certificates, setCertificates] = useState<RouterCertificate[]>([]);

  const [autoRefresh, setAutoRefresh] = useState(true);
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // User Secret Modal
  const [secretModal, setSecretModal] = useState(false);
  const [editingSecret, setEditingSecret] = useState<PppoeSecret | null>(null);
  const [secretForm, setSecretForm] = useState({
    name: '',
    password: '',
    service: 'ovpn',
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

  // Server Binding Modal
  const [bindingModal, setBindingModal] = useState(false);
  const [editingBinding, setEditingBinding] = useState<OvpnServerBinding | null>(null);
  const [bindingForm, setBindingForm] = useState({
    name: 'ovpn-in1',
    user: '',
    comment: '',
    disabled: false,
  });

  // Site-to-Site Client Modal
  const [clientModal, setClientModal] = useState(false);
  const [editingClient, setEditingClient] = useState<OvpnClientInterface | null>(null);
  const [clientForm, setClientForm] = useState({
    name: 'ovpn-out1',
    connectTo: '',
    port: 1194,
    mode: 'ip' as OvpnMode,
    protocol: 'tcp' as OvpnProtocol,
    user: '',
    password: '',
    profile: 'default',
    certificate: 'none',
    verifyServerCertificate: false,
    auth: 'sha256',
    cipher: 'aes256-cbc',
    addDefaultRoute: false,
    routeNopull: false,
    usePeerDns: false,
    comment: '',
    disabled: false,
  });

  // Certificate Generator Modal
  const [certModal, setCertModal] = useState(false);
  const [certForm, setCertForm] = useState({
    name: 'ovpn-server-cert',
    commonName: session.host || 'mikrotik-ovpn',
    role: 'ca' as 'ca' | 'server' | 'client',
    caName: '',
    keySize: '2048',
    daysValid: 1825,
  });

  // .ovpn Export Modal
  const [exportModal, setExportModal] = useState(false);
  const [exportForm, setExportForm] = useState({
    remoteHost: session.host || '',
    port: 1194,
    protocol: 'tcp' as OvpnProtocol,
    mode: 'ip' as OvpnMode,
    username: '',
    redirectGateway: false,
    customRoutes: '',
    caCertPem: '',
    clientCertPem: '',
    clientKeyPem: '',
  });
  const [exportedOvpn, setExportedOvpn] = useState<{ filename: string; content: string } | null>(null);
  const [copiedOvpn, setCopiedOvpn] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await mikrotikApi.getOvpnOverview(sessionId);
      setServer(data.server);
      setServerDraft(data.server);
      setActiveSessions(data.active || []);
      setSecrets(data.secrets || []);
      setBindings(data.bindings || []);
      setClients(data.clients || []);
      setProfiles(data.profiles || []);
      setPools(data.pools || []);
      setCertificates(data.certificates || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load OpenVPN data from router');
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!autoRefresh) return;
    if (tab !== 'active' && tab !== 'bindings' && tab !== 'clients') return;
    let inFlight = false;
    let cancelled = false;
    const timer = setInterval(async () => {
      if (inFlight || cancelled || document.visibilityState === 'hidden') return;
      inFlight = true;
      try {
        const res = await mikrotikApi.getOvpnLive(sessionId);
        if (!cancelled) {
          setActiveSessions(res.active || []);
          setBindings(res.bindings || []);
          setClients(res.clients || []);
        }
      } catch {
        // Ignore transient poll errors
      } finally {
        inFlight = false;
      }
    }, 3000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [sessionId, tab, autoRefresh]);

  const activeNames = useMemo(
    () => new Set(activeSessions.map((a) => a.name)),
    [activeSessions]
  );

  const q = search.trim().toLowerCase();

  const filteredActive = useMemo(
    () =>
      activeSessions.filter((a) => {
        if (!q) return true;
        return (
          a.name.toLowerCase().includes(q) ||
          a.address.toLowerCase().includes(q) ||
          a.callerId.toLowerCase().includes(q) ||
          a.encoding.toLowerCase().includes(q)
        );
      }),
    [activeSessions, q]
  );

  const filteredSecrets = useMemo(
    () =>
      secrets.filter((s) => {
        if (profileFilter !== 'all' && s.profile !== profileFilter) return false;
        if (!q) return true;
        return (
          s.name.toLowerCase().includes(q) ||
          s.profile.toLowerCase().includes(q) ||
          s.remoteAddress.toLowerCase().includes(q) ||
          s.comment.toLowerCase().includes(q)
        );
      }),
    [secrets, profileFilter, q]
  );

  const filteredBindings = useMemo(
    () =>
      bindings.filter((b) => {
        if (!q) return true;
        return (
          b.name.toLowerCase().includes(q) ||
          b.user.toLowerCase().includes(q) ||
          b.clientAddress.toLowerCase().includes(q) ||
          b.comment.toLowerCase().includes(q)
        );
      }),
    [bindings, q]
  );

  const filteredClients = useMemo(
    () =>
      clients.filter((c) => {
        if (!q) return true;
        return (
          c.name.toLowerCase().includes(q) ||
          c.connectTo.toLowerCase().includes(q) ||
          c.user.toLowerCase().includes(q) ||
          c.comment.toLowerCase().includes(q)
        );
      }),
    [clients, q]
  );

  const totalLiveRx = useMemo(
    () => filteredActive.reduce((acc, s) => acc + (s.rxBitsPerSecond || 0), 0),
    [filteredActive]
  );
  const totalLiveTx = useMemo(
    () => filteredActive.reduce((acc, s) => acc + (s.txBitsPerSecond || 0), 0),
    [filteredActive]
  );

  const copySecretPassword = (id: string, value: string) => {
    navigator.clipboard.writeText(value);
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
  };

  // --- Server Handlers ---
  const handleSaveServer = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await mikrotikApi.updateOvpnServer(sessionId, serverDraft);
      if (res.server) {
        setServer(res.server);
        setServerDraft(res.server);
      } else {
        setServer(serverDraft);
      }
      setNotice(
        `OpenVPN Server settings saved (${serverDraft.enabled ? 'Enabled' : 'Disabled'} · port ${serverDraft.port}/${serverDraft.protocol.toUpperCase()}).`
      );
      onDataChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save OpenVPN server settings');
    } finally {
      setSaving(false);
    }
  };

  const toggleAuthToken = (token: string) => {
    const current = serverDraft.auth
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const exists = current.includes(token);
    const next = exists ? current.filter((t) => t !== token) : [...current, token];
    if (next.length === 0) return;
    setServerDraft({ ...serverDraft, auth: next.join(',') });
  };

  const toggleCipherToken = (token: string) => {
    const current = serverDraft.cipher
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const exists = current.includes(token);
    const next = exists ? current.filter((t) => t !== token) : [...current, token];
    if (next.length === 0) return;
    setServerDraft({ ...serverDraft, cipher: next.join(',') });
  };

  // --- Active Session Handlers ---
  const handleKickActive = async (a: OvpnActiveSession) => {
    setError(null);
    try {
      await mikrotikApi.disconnectOvpnActive(sessionId, a.id);
      setActiveSessions((prev) => prev.filter((item) => item.id !== a.id));
      setNotice(`Disconnected OpenVPN tunnel for "${a.name}".`);
      onDataChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to disconnect OpenVPN tunnel');
    }
  };

  // --- User Secrets CRUD ---
  const openAddSecret = () => {
    setEditingSecret(null);
    setSecretForm({
      name: '',
      password: '',
      service: 'ovpn',
      profile: profiles[0]?.name || 'default',
      callerId: '',
      localAddress: '',
      remoteAddress: '',
      routes: '',
      limitGbIn: 0,
      limitGbOut: 0,
      comment: '',
      disabled: false,
    });
    setSecretModal(true);
  };

  const openEditSecret = (s: PppoeSecret) => {
    setEditingSecret(s);
    setSecretForm({
      name: s.name,
      password: s.password,
      service: s.service || 'ovpn',
      profile: s.profile || 'default',
      callerId: s.callerId || '',
      localAddress: s.localAddress || '',
      remoteAddress: s.remoteAddress || '',
      routes: s.routes || '',
      limitGbIn: s.limitBytesIn > 0 ? Math.round((s.limitBytesIn / 1073741824) * 100) / 100 : 0,
      limitGbOut: s.limitBytesOut > 0 ? Math.round((s.limitBytesOut / 1073741824) * 100) / 100 : 0,
      comment: s.comment || '',
      disabled: s.disabled,
    });
    setSecretModal(true);
  };

  const saveSecret = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload = {
        name: secretForm.name.trim(),
        password: secretForm.password,
        service: secretForm.service,
        profile: secretForm.profile,
        callerId: secretForm.callerId.trim(),
        localAddress: secretForm.localAddress.trim(),
        remoteAddress: secretForm.remoteAddress.trim(),
        routes: secretForm.routes.trim(),
        limitBytesIn: secretForm.limitGbIn > 0 ? Math.round(secretForm.limitGbIn * 1073741824) : 0,
        limitBytesOut: secretForm.limitGbOut > 0 ? Math.round(secretForm.limitGbOut * 1073741824) : 0,
        comment: secretForm.comment.trim(),
        disabled: secretForm.disabled,
      };
      if (editingSecret) {
        await mikrotikApi.updateOvpnSecret(sessionId, editingSecret.id, payload);
        setNotice(`Updated OpenVPN user "${payload.name}".`);
      } else {
        await mikrotikApi.createOvpnSecret(sessionId, payload);
        setNotice(`Created OpenVPN user "${payload.name}".`);
      }
      setSecretModal(false);
      await loadAll();
      onDataChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save OpenVPN user');
    } finally {
      setSaving(false);
    }
  };

  const toggleSecretDisabled = async (s: PppoeSecret) => {
    try {
      await mikrotikApi.updateOvpnSecret(sessionId, s.id, { disabled: !s.disabled });
      setNotice(`${s.disabled ? 'Enabled' : 'Disabled'} OpenVPN user "${s.name}".`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle OpenVPN user');
    }
  };

  const deleteSecret = async (s: PppoeSecret) => {
    try {
      await mikrotikApi.deleteOvpnSecret(sessionId, s.id);
      setNotice(`Removed OpenVPN user "${s.name}".`);
      await loadAll();
      onDataChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete OpenVPN user');
    }
  };

  // --- Server Bindings CRUD ---
  const openAddBinding = () => {
    setEditingBinding(null);
    setBindingForm({
      name: `ovpn-in-${bindings.length + 1}`,
      user: secrets[0]?.name || '',
      comment: '',
      disabled: false,
    });
    setBindingModal(true);
  };

  const openEditBinding = (b: OvpnServerBinding) => {
    setEditingBinding(b);
    setBindingForm({
      name: b.name,
      user: b.user,
      comment: b.comment,
      disabled: b.disabled,
    });
    setBindingModal(true);
  };

  const saveBinding = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (editingBinding) {
        await mikrotikApi.updateOvpnBinding(sessionId, editingBinding.id, bindingForm);
        setNotice(`Updated binding "${bindingForm.name}".`);
      } else {
        await mikrotikApi.createOvpnBinding(sessionId, bindingForm);
        setNotice(`Added static binding "${bindingForm.name}" for user "${bindingForm.user}".`);
      }
      setBindingModal(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save OpenVPN server binding');
    } finally {
      setSaving(false);
    }
  };

  const toggleBindingDisabled = async (b: OvpnServerBinding) => {
    try {
      await mikrotikApi.updateOvpnBinding(sessionId, b.id, { disabled: !b.disabled });
      setNotice(`${b.disabled ? 'Enabled' : 'Disabled'} binding "${b.name}".`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle binding');
    }
  };

  const deleteBinding = async (b: OvpnServerBinding) => {
    try {
      await mikrotikApi.deleteOvpnBinding(sessionId, b.id);
      setNotice(`Removed binding "${b.name}".`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete binding');
    }
  };

  // --- Site-to-Site OVPN Client CRUD ---
  const openAddClient = () => {
    setEditingClient(null);
    setClientForm({
      name: `ovpn-out${clients.length + 1}`,
      connectTo: '',
      port: 1194,
      mode: 'ip',
      protocol: 'tcp',
      user: '',
      password: '',
      profile: profiles[0]?.name || 'default',
      certificate: 'none',
      verifyServerCertificate: false,
      auth: 'sha256',
      cipher: 'aes256-cbc',
      addDefaultRoute: false,
      routeNopull: false,
      usePeerDns: false,
      comment: '',
      disabled: false,
    });
    setClientModal(true);
  };

  const openEditClient = (c: OvpnClientInterface) => {
    setEditingClient(c);
    setClientForm({
      name: c.name,
      connectTo: c.connectTo,
      port: c.port || 1194,
      mode: c.mode || 'ip',
      protocol: c.protocol || 'tcp',
      user: c.user,
      password: c.password || '',
      profile: c.profile || 'default',
      certificate: c.certificate || 'none',
      verifyServerCertificate: c.verifyServerCertificate,
      auth: c.auth || 'sha256',
      cipher: c.cipher || 'aes256-cbc',
      addDefaultRoute: c.addDefaultRoute,
      routeNopull: c.routeNopull,
      usePeerDns: c.usePeerDns,
      comment: c.comment || '',
      disabled: c.disabled,
    });
    setClientModal(true);
  };

  const saveClient = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (editingClient) {
        await mikrotikApi.updateOvpnClient(sessionId, editingClient.id, clientForm);
        setNotice(`Updated OVPN client tunnel "${clientForm.name}".`);
      } else {
        await mikrotikApi.createOvpnClient(sessionId, clientForm);
        setNotice(`Created OVPN client tunnel "${clientForm.name}".`);
      }
      setClientModal(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save OVPN client tunnel');
    } finally {
      setSaving(false);
    }
  };

  const toggleClientDisabled = async (c: OvpnClientInterface) => {
    try {
      await mikrotikApi.updateOvpnClient(sessionId, c.id, { disabled: !c.disabled });
      setNotice(`${c.disabled ? 'Enabled' : 'Disabled'} OVPN client "${c.name}".`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle OVPN client');
    }
  };

  const deleteClient = async (c: OvpnClientInterface) => {
    try {
      await mikrotikApi.deleteOvpnClient(sessionId, c.id);
      setNotice(`Removed OVPN client "${c.name}".`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete OVPN client');
    }
  };

  // --- Certificate Generator ---
  const openCertModal = (role: 'ca' | 'server' | 'client') => {
    const firstCa = certificates.find((c) => c.ca)?.name || '';
    const suffix = role === 'ca' ? 'ovpn-ca' : role === 'server' ? 'ovpn-server' : 'ovpn-client';
    setCertForm({
      name: suffix,
      commonName: role === 'ca' ? `${session.sessionName || 'MikroTik'} CA` : session.host || suffix,
      role,
      caName: firstCa,
      keySize: '2048',
      daysValid: 1825,
    });
    setCertModal(true);
  };

  const handleGenerateCertificate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await mikrotikApi.generateOvpnCertificate(sessionId, certForm);
      setNotice(`Generated & signed certificate "${certForm.name}" on RouterOS.`);
      setCertModal(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Certificate generation failed');
    } finally {
      setSaving(false);
    }
  };

  // --- .ovpn Profile Exporter ---
  const openExportModal = (username = '') => {
    setExportedOvpn(null);
    setCopiedOvpn(false);
    setExportForm({
      remoteHost: session.host || '',
      port: serverDraft.port || 1194,
      protocol: serverDraft.protocol || 'tcp',
      mode: serverDraft.mode || 'ip',
      username,
      redirectGateway: false,
      customRoutes: '',
      caCertPem: '',
      clientCertPem: '',
      clientKeyPem: '',
    });
    setExportModal(true);
  };

  const handleBuildOvpnConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await mikrotikApi.exportOvpnConfig(sessionId, exportForm);
      setExportedOvpn(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to build .ovpn profile');
    } finally {
      setSaving(false);
    }
  };

  const downloadExportedOvpn = () => {
    if (!exportedOvpn) return;
    const blob = new Blob([exportedOvpn.content], { type: 'application/x-openvpn-profile' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = exportedOvpn.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const copyExportedOvpn = () => {
    if (!exportedOvpn) return;
    navigator.clipboard.writeText(exportedOvpn.content);
    setCopiedOvpn(true);
    setTimeout(() => setCopiedOvpn(false), 1500);
  };

  const selectedAuthList = serverDraft.auth.split(',').map((t) => t.trim()).filter(Boolean);
  const selectedCipherList = serverDraft.cipher.split(',').map((t) => t.trim()).filter(Boolean);
  const runningClientsCount = clients.filter((c) => c.running && !c.disabled).length;
  const staticBindingsCount = bindings.filter((b) => !b.dynamic).length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-white tracking-tight">
            OpenVPN (OVPN) Management
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Configure the MikroTik OVPN server, manage remote client secrets &amp; static bindings, monitor live RX/TX tunnels, manage site-to-site clients, and export .ovpn profiles.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          {(tab === 'active' || tab === 'bindings' || tab === 'clients') && (
            <button
              type="button"
              onClick={() => setAutoRefresh((v) => !v)}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white/92 dark:bg-slate-900/92 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 flex-1 sm:flex-initial"
            >
              {autoRefresh ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              {autoRefresh ? 'Live 3s' : 'Paused'}
            </button>
          )}
          <button
            type="button"
            onClick={loadAll}
            disabled={loading}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white/92 dark:bg-slate-900/92 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 flex-1 sm:flex-initial disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => openExportModal(secrets[0]?.name || '')}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white/92 dark:bg-slate-900/92 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 flex-1 sm:flex-initial"
          >
            <FileCode2 className="w-3.5 h-3.5" />
            Export .ovpn
          </button>
          <button
            type="button"
            onClick={
              tab === 'bindings'
                ? openAddBinding
                : tab === 'clients'
                  ? openAddClient
                  : tab === 'server'
                    ? () => openCertModal('server')
                    : openAddSecret
            }
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-4 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 flex-1 sm:flex-initial"
          >
            <Plus className="w-3.5 h-3.5" />
            {tab === 'bindings'
              ? 'Add Binding'
              : tab === 'clients'
                ? 'Add Client Tunnel'
                : tab === 'server'
                  ? 'New Certificate'
                  : 'Add OVPN User'}
          </button>
        </div>
      </div>

      {/* 5-Column Summary KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-5 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-slate-200/80 dark:bg-slate-800/80 gap-px">
        <button
          type="button"
          onClick={() => setTab('server')}
          className="text-left p-4 bg-white/92 dark:bg-slate-900/92 hover:bg-blue-50/70 dark:hover:bg-slate-800/70 transition-colors"
        >
          <div className="text-xs text-slate-500 dark:text-slate-400">OVPN Server</div>
          <div
            className={`text-lg font-semibold mt-1 ${
              server.enabled
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {server.enabled ? 'Enabled' : 'Disabled'}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-1">
            Port {server.port} · {server.protocol.toUpperCase()} · {server.mode}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setTab('active')}
          className="text-left p-4 bg-white/92 dark:bg-slate-900/92 hover:bg-blue-50/70 dark:hover:bg-slate-800/70 transition-colors"
        >
          <div className="text-xs text-slate-500 dark:text-slate-400">Active Tunnels</div>
          <div className="text-xl font-semibold font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mt-1">
            {activeSessions.length}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-1 truncate">
            {formatBps(totalLiveRx)} / {formatBps(totalLiveTx)}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setTab('users')}
          className="text-left p-4 bg-white/92 dark:bg-slate-900/92 hover:bg-blue-50/70 dark:hover:bg-slate-800/70 transition-colors"
        >
          <div className="text-xs text-slate-500 dark:text-slate-400">OVPN Users</div>
          <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            {secrets.length}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-1">
            {secrets.filter((s) => !s.disabled).length} enabled
          </div>
        </button>

        <button
          type="button"
          onClick={() => setTab('bindings')}
          className="text-left p-4 bg-white/92 dark:bg-slate-900/92 hover:bg-blue-50/70 dark:hover:bg-slate-800/70 transition-colors"
        >
          <div className="text-xs text-slate-500 dark:text-slate-400">Server Bindings</div>
          <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            {bindings.length}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-1">
            {staticBindingsCount} static
          </div>
        </button>

        <button
          type="button"
          onClick={() => setTab('clients')}
          className="col-span-2 md:col-span-1 text-left p-4 bg-white/92 dark:bg-slate-900/92 hover:bg-blue-50/70 dark:hover:bg-slate-800/70 transition-colors"
        >
          <div className="text-xs text-slate-500 dark:text-slate-400">Site-to-Site Clients</div>
          <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            {clients.length}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-1">
            {runningClientsCount} connected
          </div>
        </button>
      </div>

      {error && (
        <div className="p-3 text-xs rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="underline shrink-0">
            Dismiss
          </button>
        </div>
      )}

      {notice && (
        <div className="p-3 text-xs rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-2">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="underline shrink-0">
            Dismiss
          </button>
        </div>
      )}

      {/* Segmented Tabs + Search */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="w-full lg:w-auto overflow-x-auto">
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white/92 dark:bg-slate-900/92 backdrop-blur-xs p-1 gap-1 min-w-max">
            {(
              [
                { key: 'active', label: `Active Tunnels (${activeSessions.length})`, icon: UserCheck },
                { key: 'users', label: `OVPN Users (${secrets.length})`, icon: Users },
                { key: 'bindings', label: `Bindings (${bindings.length})`, icon: Activity },
                { key: 'clients', label: `Client Tunnels (${clients.length})`, icon: ShieldCheck },
                { key: 'server', label: 'Server & Certificates', icon: Server },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = tab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setTab(item.key)}
                  className={`relative inline-flex items-center justify-center gap-1.5 min-h-[38px] sm:min-h-[32px] px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="ovpn-tab"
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
        </div>

        {tab !== 'server' && (
          <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
            {tab === 'users' && (
              <select
                value={profileFilter}
                onChange={(e) => setProfileFilter(e.target.value)}
                className="h-10 sm:h-9 px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white/92 dark:bg-slate-900/92 text-slate-900 dark:text-white"
              >
                <option value="all">All Profiles</option>
                {profiles.map((p) => (
                  <option key={p.id} value={p.name}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
            <div className="relative flex-1 sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search user, IP, remote host..."
                className="w-full h-10 sm:h-9 pl-8 pr-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white/92 dark:bg-slate-900/92 text-slate-900 dark:text-white"
              />
            </div>
          </div>
        )}
      </div>

      {/* TAB 1: ACTIVE OVPN TUNNELS */}
      {tab === 'active' && (
        <div className="bg-white/92 dark:bg-slate-900/92 backdrop-blur-xs border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {filteredActive.length > 0 && (
            <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                {autoRefresh && (
                  <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400 font-medium">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" aria-hidden="true" />
                    Live 3s
                  </span>
                )}
                <span>{filteredActive.length} active OpenVPN tunnels</span>
              </div>
              <div className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                Total Live RX{' '}
                <span className="text-blue-600 dark:text-blue-400 font-semibold">
                  {formatBps(totalLiveRx)}
                </span>{' '}
                · TX{' '}
                <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                  {formatBps(totalLiveTx)}
                </span>
              </div>
            </div>
          )}

          {filteredActive.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                No Active OpenVPN Tunnels
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Connected OpenVPN clients, remote peer IPs, assigned tunnel addresses, and real-time RX/TX throughput appear here when clients dial in.
              </p>
            </div>
          ) : (
            <>
              {/* Mobile cards */}
              <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                {filteredActive.map((a) => (
                  <div key={a.id} className="p-4 space-y-2.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-mono text-sm font-semibold text-slate-900 dark:text-white">
                          {a.name}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {a.address} · Peer {a.callerId || 'Unknown'}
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

                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="font-mono">{a.encoding || 'ovpn'}</span>
                      <button
                        type="button"
                        onClick={() => handleKickActive(a)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 font-medium"
                      >
                        <WifiOff className="w-3.5 h-3.5" />
                        Disconnect
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50/80 dark:bg-slate-950/60 text-[11px] text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800">
                    <tr>
                      <th className="py-2.5 px-4 font-medium">User</th>
                      <th className="py-2.5 px-4 font-medium">Tunnel IP</th>
                      <th className="py-2.5 px-4 font-medium">Remote Peer IP</th>
                      <th className="py-2.5 px-4 font-medium">Uptime</th>
                      <th className="py-2.5 px-4 font-medium">Cipher / Encoding</th>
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
                        <td className="py-2.5 px-4 font-mono font-semibold text-slate-900 dark:text-white">
                          {a.name}
                        </td>
                        <td className="py-2.5 px-4 font-mono tabular-nums text-slate-800 dark:text-slate-200">
                          {a.address || '—'}
                        </td>
                        <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                          {a.callerId || '—'}
                        </td>
                        <td className="py-2.5 px-4 font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                          {a.uptime}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-500 dark:text-slate-400">
                          {a.encoding || a.service}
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
                          <button
                            type="button"
                            onClick={() => handleKickActive(a)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 whitespace-nowrap"
                          >
                            <WifiOff className="w-3.5 h-3.5" />
                            Kick
                          </button>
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

      {/* TAB 2: OVPN USER ACCOUNTS */}
      {tab === 'users' && (
        <div className="bg-white/92 dark:bg-slate-900/92 backdrop-blur-xs border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {filteredSecrets.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                No OpenVPN Users Found
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Create VPN user accounts scoped to OpenVPN with dedicated profiles, static remote IPs, and pushed routes.
              </p>
              <button
                type="button"
                onClick={openAddSecret}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-4 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700"
              >
                <Plus className="w-3.5 h-3.5" />
                Add OVPN User
              </button>
            </div>
          ) : (
            <>
              {/* Mobile cards */}
              <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                {filteredSecrets.map((s) => {
                  const revealed = Boolean(revealedIds[s.id]);
                  const isOnline = activeNames.has(s.name);
                  return (
                    <div key={s.id} className="p-4 space-y-3 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-mono font-semibold text-sm text-slate-900 dark:text-white truncate">
                            {s.name}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {s.profile} · {s.service} ·{' '}
                            <span
                              className={
                                s.disabled
                                  ? 'text-slate-400'
                                  : isOnline
                                    ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                                    : ''
                              }
                            >
                              {s.disabled ? 'Disabled' : isOnline ? 'Connected' : 'Offline'}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => openExportModal(s.name)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-medium shrink-0"
                        >
                          <Download className="w-3 h-3" />
                          .ovpn
                        </button>
                      </div>

                      <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                        <div>
                          <div className="text-slate-400 font-sans">Password</div>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            <span className="text-slate-800 dark:text-slate-200">
                              {revealed ? s.password || '(empty)' : '••••••••'}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setRevealedIds((p) => ({ ...p, [s.id]: !p[s.id] }))
                              }
                              className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                            >
                              {revealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                            </button>
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-400 font-sans">Tunnel IP</div>
                          <div className="text-slate-800 dark:text-slate-200 mt-0.5">
                            {s.remoteAddress || 'Dynamic'}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => toggleSecretDisabled(s)}
                          className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                        >
                          <Power className="w-3.5 h-3.5" />
                          {s.disabled ? 'Enable' : 'Disable'}
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditSecret(s)}
                          className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteSecret(s)}
                          className="min-h-[40px] px-3 inline-flex items-center justify-center rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50/80 dark:bg-slate-950/60 text-[11px] text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800">
                    <tr>
                      <th className="py-2.5 px-4 font-medium">Username</th>
                      <th className="py-2.5 px-4 font-medium">Password</th>
                      <th className="py-2.5 px-4 font-medium">Profile / Service</th>
                      <th className="py-2.5 px-4 font-medium">Local / Remote IP</th>
                      <th className="py-2.5 px-4 font-medium">Routes</th>
                      <th className="py-2.5 px-4 font-medium">Status</th>
                      <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredSecrets.map((s) => {
                      const revealed = Boolean(revealedIds[s.id]);
                      const isOnline = activeNames.has(s.name);
                      return (
                        <tr
                          key={s.id}
                          className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          <td className="py-2.5 px-4">
                            <div className="font-mono font-semibold text-slate-900 dark:text-white">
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
                              <span className="text-slate-700 dark:text-slate-300">
                                {revealed ? s.password || '(empty)' : '••••••••'}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setRevealedIds((p) => ({ ...p, [s.id]: !p[s.id] }))
                                }
                                title={revealed ? 'Hide password' : 'Show password'}
                                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                              >
                                {revealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                              </button>
                              <button
                                type="button"
                                onClick={() => copySecretPassword(s.id, s.password)}
                                title="Copy password"
                                className="p-1 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400"
                              >
                                {copiedId === s.id ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-500" />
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
                          <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            <div>{s.remoteAddress || 'Dynamic'}</div>
                            {s.localAddress && (
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                GW: {s.localAddress}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-4 font-mono text-slate-600 dark:text-slate-300">
                            {s.routes || '—'}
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
                                onClick={() => openExportModal(s.name)}
                                title="Build & Download .ovpn client file"
                                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                              >
                                <Download className="w-3.5 h-3.5" />
                                .ovpn
                              </button>
                              <button
                                type="button"
                                onClick={() => toggleSecretDisabled(s)}
                                title={s.disabled ? 'Enable user' : 'Disable user'}
                                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                <Power className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditSecret(s)}
                                title="Edit user"
                                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => deleteSecret(s)}
                                title="Delete user"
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

      {/* TAB 3: STATIC & DYNAMIC SERVER BINDINGS */}
      {tab === 'bindings' && (
        <div className="bg-white/92 dark:bg-slate-900/92 backdrop-blur-xs border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {filteredBindings.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                No OpenVPN Server Bindings
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Static OVPN server bindings lock a virtual interface name to a specific VPN user so firewall rules and queues remain persistent across reconnects.
              </p>
              <button
                type="button"
                onClick={openAddBinding}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-4 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Binding
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50/80 dark:bg-slate-950/60 text-[11px] text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Interface</th>
                    <th className="py-2.5 px-4 font-medium">User</th>
                    <th className="py-2.5 px-4 font-medium">Client Address</th>
                    <th className="py-2.5 px-4 font-medium">State</th>
                    <th className="py-2.5 px-3 font-medium text-right">Live RX</th>
                    <th className="py-2.5 px-3 font-medium text-right">Live TX</th>
                    <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredBindings.map((b) => (
                    <tr
                      key={b.id}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-2.5 px-4">
                        <div className="font-mono font-semibold text-slate-900 dark:text-white">
                          {b.name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {b.dynamic ? 'Dynamic' : 'Static'} · MTU {b.mtu}
                          {b.comment ? ` · ${b.comment}` : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-800 dark:text-slate-200">
                        {b.user || '—'}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        {b.clientAddress || '—'}
                      </td>
                      <td className="py-2.5 px-4">
                        <span
                          className={`font-medium ${
                            b.disabled
                              ? 'text-slate-400'
                              : b.running
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {b.disabled ? 'Disabled' : b.running ? 'Running' : 'Idle'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="text-blue-600 dark:text-blue-400 font-semibold">
                          {formatBps(b.rxBitsPerSecond)}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {formatBytes(b.rxByte)}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="text-emerald-700 dark:text-emerald-400 font-semibold">
                          {formatBps(b.txBitsPerSecond)}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {formatBytes(b.txByte)}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        {b.dynamic ? (
                          <span className="text-[11px] text-slate-400">Auto-managed</span>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => toggleBindingDisabled(b)}
                              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                              title={b.disabled ? 'Enable binding' : 'Disable binding'}
                            >
                              <Power className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditBinding(b)}
                              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                              title="Edit binding"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteBinding(b)}
                              className="p-1.5 rounded-md border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                              title="Delete binding"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: SITE-TO-SITE OVPN CLIENT TUNNELS */}
      {tab === 'clients' && (
        <div className="bg-white/92 dark:bg-slate-900/92 backdrop-blur-xs border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {filteredClients.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                No OpenVPN Client Tunnels
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Connect this MikroTik router directly to a remote OpenVPN server or branch office for site-to-site routing.
              </p>
              <button
                type="button"
                onClick={openAddClient}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-4 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Client Tunnel
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50/80 dark:bg-slate-950/60 text-[11px] text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Tunnel Interface</th>
                    <th className="py-2.5 px-4 font-medium">Remote Server</th>
                    <th className="py-2.5 px-4 font-medium">Credentials &amp; Crypto</th>
                    <th className="py-2.5 px-4 font-medium">Status</th>
                    <th className="py-2.5 px-3 font-medium text-right">Live RX</th>
                    <th className="py-2.5 px-3 font-medium text-right">Live TX</th>
                    <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredClients.map((c) => (
                    <tr
                      key={c.id}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-2.5 px-4">
                        <div className="font-mono font-semibold text-slate-900 dark:text-white">
                          {c.name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {c.mode} · {c.profile}
                          {c.addDefaultRoute ? ' · default-route' : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        <div>
                          {c.connectTo}:{c.port}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 uppercase">
                          {c.protocol}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-700 dark:text-slate-300">
                        <div>{c.user}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {c.cipher} / {c.auth}
                        </div>
                      </td>
                      <td className="py-2.5 px-4">
                        <span
                          className={`font-medium ${
                            c.disabled
                              ? 'text-slate-400'
                              : c.running
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {c.disabled ? 'Disabled' : c.running ? 'Connected' : 'Connecting'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="text-blue-600 dark:text-blue-400 font-semibold">
                          {formatBps(c.rxBitsPerSecond)}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {formatBytes(c.rxByte)}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="text-emerald-700 dark:text-emerald-400 font-semibold">
                          {formatBps(c.txBitsPerSecond)}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {formatBytes(c.txByte)}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => toggleClientDisabled(c)}
                            title={c.disabled ? 'Enable client tunnel' : 'Disable client tunnel'}
                            className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Power className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditClient(c)}
                            title="Edit client tunnel"
                            className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteClient(c)}
                            title="Delete client tunnel"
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
          )}
        </div>
      )}

      {/* TAB 5: OVPN SERVER SETTINGS & CERTIFICATES */}
      {tab === 'server' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Server Configuration Form */}
          <form
            onSubmit={handleSaveServer}
            className="lg:col-span-7 bg-white/92 dark:bg-slate-900/92 backdrop-blur-xs border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  MikroTik OVPN Server Configuration
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Synced directly with /interface/ovpn-server/server
                </p>
              </div>
              <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-slate-800 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={serverDraft.enabled}
                  onChange={(e) => setServerDraft({ ...serverDraft, enabled: e.target.checked })}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                Server Enabled
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Listen Port
                </label>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={serverDraft.port}
                  onChange={(e) => setServerDraft({ ...serverDraft, port: Number(e.target.value) })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Transport Protocol
                </label>
                <select
                  value={serverDraft.protocol}
                  onChange={(e) =>
                    setServerDraft({ ...serverDraft, protocol: e.target.value as OvpnProtocol })
                  }
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  <option value="tcp">TCP (v6 &amp; v7)</option>
                  <option value="udp">UDP (RouterOS v7)</option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Tunnel Mode
                </label>
                <select
                  value={serverDraft.mode}
                  onChange={(e) =>
                    setServerDraft({ ...serverDraft, mode: e.target.value as OvpnMode })
                  }
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  <option value="ip">IP (Layer 3 / TUN)</option>
                  <option value="ethernet">Ethernet (Layer 2 / TAP)</option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Default PPP Profile
                </label>
                <select
                  value={serverDraft.defaultProfile}
                  onChange={(e) =>
                    setServerDraft({ ...serverDraft, defaultProfile: e.target.value })
                  }
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  <option value="default">default</option>
                  {profiles
                    .filter((p) => p.name !== 'default')
                    .map((p) => (
                      <option key={p.id} value={p.name}>
                        {p.name}
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Server Certificate
                </label>
                <select
                  value={serverDraft.certificate}
                  onChange={(e) => setServerDraft({ ...serverDraft, certificate: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
                >
                  <option value="none">none (select a cert)</option>
                  {certificates.map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                      {c.ca ? ' [CA]' : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  TLS Version
                </label>
                <select
                  value={serverDraft.tlsVersion}
                  onChange={(e) => setServerDraft({ ...serverDraft, tlsVersion: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  <option value="any">Any (TLS 1.2 / 1.3)</option>
                  <option value="only-1.2">Only TLS 1.2</option>
                  <option value="only-1.3">Only TLS 1.3</option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Netmask (CIDR)
                </label>
                <input
                  type="number"
                  min={8}
                  max={32}
                  value={serverDraft.netmask}
                  onChange={(e) =>
                    setServerDraft({ ...serverDraft, netmask: Number(e.target.value) })
                  }
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Max MTU
                </label>
                <input
                  type="number"
                  min={576}
                  max={9000}
                  value={serverDraft.maxMtu}
                  onChange={(e) =>
                    setServerDraft({ ...serverDraft, maxMtu: Number(e.target.value) })
                  }
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Keepalive Timeout
                </label>
                <input
                  type="text"
                  value={serverDraft.keepaliveTimeout}
                  onChange={(e) =>
                    setServerDraft({ ...serverDraft, keepaliveTimeout: e.target.value })
                  }
                  placeholder="60"
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div>
              <div className="font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Allowed HMAC Authentication
              </div>
              <div className="flex flex-wrap gap-2">
                {AUTH_OPTIONS.map((alg) => {
                  const active = selectedAuthList.includes(alg);
                  return (
                    <button
                      key={alg}
                      type="button"
                      onClick={() => toggleAuthToken(alg)}
                      className={`px-2.5 py-1 rounded-md border font-mono text-[11px] transition-colors ${
                        active
                          ? 'border-blue-600 bg-blue-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {alg}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Allowed Encryption Ciphers
              </div>
              <div className="flex flex-wrap gap-2">
                {CIPHER_OPTIONS.map((ciph) => {
                  const active = selectedCipherList.includes(ciph);
                  return (
                    <button
                      key={ciph}
                      type="button"
                      onClick={() => toggleCipherToken(ciph)}
                      className={`px-2.5 py-1 rounded-md border font-mono text-[11px] transition-colors ${
                        active
                          ? 'border-blue-600 bg-blue-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {ciph}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={serverDraft.requireClientCertificate}
                  onChange={(e) =>
                    setServerDraft({
                      ...serverDraft,
                      requireClientCertificate: e.target.checked,
                    })
                  }
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                Require Client Certificate (mTLS)
              </label>

              <button
                type="submit"
                disabled={saving}
                className="min-h-[38px] px-5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-medium disabled:opacity-60"
              >
                {saving ? 'Saving...' : 'Apply Server Settings'}
              </button>
            </div>
          </form>

          {/* Certificates & Quick Provisioning */}
          <div className="lg:col-span-5 bg-white/92 dark:bg-slate-900/92 backdrop-blur-xs border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <KeyRound className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  Router Certificates ({certificates.length})
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  OpenVPN server requires a signed TLS certificate on MikroTik.
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => openCertModal('ca')}
                  className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium"
                >
                  + CA
                </button>
                <button
                  type="button"
                  onClick={() => openCertModal('server')}
                  className="px-2.5 py-1.5 rounded-md bg-blue-600 text-white hover:bg-blue-700 font-medium"
                >
                  + Server Cert
                </button>
              </div>
            </div>

            {certificates.length === 0 ? (
              <div className="py-8 text-center text-slate-500 dark:text-slate-400 space-y-2">
                <Lock className="w-6 h-6 mx-auto text-slate-400" />
                <div>No certificates installed on this router yet.</div>
                <div className="text-[11px]">
                  Click <strong>+ CA</strong> first, then <strong>+ Server Cert</strong> signed by your CA.
                </div>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[360px] overflow-y-auto">
                {certificates.map((c) => (
                  <div key={c.id} className="py-2.5 flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono font-semibold text-slate-900 dark:text-white truncate">
                        {c.name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        CN: {c.commonName || '—'} · {c.keySize || '2048'}b ·{' '}
                        {c.ca ? 'Root CA' : c.keyUsage || 'Certificate'}
                      </div>
                      {c.invalidAfter && (
                        <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                          Exp: {c.invalidAfter}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setServerDraft((prev) => ({ ...prev, certificate: c.name }))
                      }
                      className={`px-2 py-1 rounded text-[11px] font-medium shrink-0 ${
                        serverDraft.certificate === c.name
                          ? 'bg-blue-600 text-white'
                          : 'border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {serverDraft.certificate === c.name ? 'Selected' : 'Use'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL 1: OVPN USER SECRET */}
      <MotionModal
        open={secretModal}
        onBackdropClick={() => setSecretModal(false)}
        panelClassName="w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl overflow-hidden max-h-[92vh] flex flex-col shadow-xl"
      >
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            {editingSecret ? `Edit OVPN User · ${editingSecret.name}` : 'Create OpenVPN User'}
          </h2>
          <button
            type="button"
            onClick={() => setSecretModal(false)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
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
                placeholder="vpn-client-01"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Password
              </label>
              <input
                required={!editingSecret}
                type="text"
                value={secretForm.password}
                onChange={(e) => setSecretForm({ ...secretForm, password: e.target.value })}
                placeholder="Strong VPN password"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Service Scope
              </label>
              <select
                value={secretForm.service}
                onChange={(e) => setSecretForm({ ...secretForm, service: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              >
                <option value="ovpn">ovpn (OpenVPN only)</option>
                <option value="any">any (All PPP services)</option>
              </select>
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                PPP Profile
              </label>
              <select
                value={secretForm.profile}
                onChange={(e) => setSecretForm({ ...secretForm, profile: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              >
                <option value="default">default</option>
                {profiles
                  .filter((p) => p.name !== 'default')
                  .map((p) => (
                    <option key={p.id} value={p.name}>
                      {p.name}
                    </option>
                  ))}
              </select>
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Local Tunnel IP (Optional)
              </label>
              <input
                type="text"
                value={secretForm.localAddress}
                onChange={(e) => setSecretForm({ ...secretForm, localAddress: e.target.value })}
                placeholder="10.8.0.1"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Remote Client IP / Pool (Optional)
              </label>
              <input
                type="text"
                list="ovpn-pool-options"
                value={secretForm.remoteAddress}
                onChange={(e) => setSecretForm({ ...secretForm, remoteAddress: e.target.value })}
                placeholder="10.8.0.10 or pool name"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
              />
              <datalist id="ovpn-pool-options">
                {pools.map((pool) => (
                  <option key={pool.id} value={pool.name}>
                    {pool.ranges}
                  </option>
                ))}
              </datalist>
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Static Routes (Optional)
              </label>
              <input
                type="text"
                value={secretForm.routes}
                onChange={(e) => setSecretForm({ ...secretForm, routes: e.target.value })}
                placeholder="192.168.50.0/24"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Comment
              </label>
              <input
                type="text"
                value={secretForm.comment}
                onChange={(e) => setSecretForm({ ...secretForm, comment: e.target.value })}
                placeholder="Branch admin / remote engineer"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={secretForm.disabled}
              onChange={(e) => setSecretForm({ ...secretForm, disabled: e.target.checked })}
              className="rounded border-slate-300 text-blue-600"
            />
            Disable account
          </label>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setSecretModal(false)}
              className="h-9 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-9 px-5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-medium disabled:opacity-60"
            >
              {saving ? 'Saving...' : editingSecret ? 'Save User' : 'Create User'}
            </button>
          </div>
        </form>
      </MotionModal>

      {/* MODAL 2: STATIC SERVER BINDING */}
      <MotionModal
        open={bindingModal}
        onBackdropClick={() => setBindingModal(false)}
        panelClassName="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl overflow-hidden flex flex-col shadow-xl"
      >
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            {editingBinding ? `Edit Binding · ${editingBinding.name}` : 'Add OVPN Server Binding'}
          </h2>
          <button
            type="button"
            onClick={() => setBindingModal(false)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={saveBinding} className="p-5 space-y-3.5 text-xs">
          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Interface Name
            </label>
            <input
              required
              type="text"
              value={bindingForm.name}
              onChange={(e) => setBindingForm({ ...bindingForm, name: e.target.value })}
              placeholder="ovpn-branch-a"
              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Bound OVPN Username
            </label>
            <input
              required
              type="text"
              list="ovpn-secret-users"
              value={bindingForm.user}
              onChange={(e) => setBindingForm({ ...bindingForm, user: e.target.value })}
              placeholder="vpn-client-01"
              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
            />
            <datalist id="ovpn-secret-users">
              {secrets.map((s) => (
                <option key={s.id} value={s.name} />
              ))}
            </datalist>
          </div>
          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Comment
            </label>
            <input
              type="text"
              value={bindingForm.comment}
              onChange={(e) => setBindingForm({ ...bindingForm, comment: e.target.value })}
              placeholder="Optional description"
              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
            />
          </div>
          <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={bindingForm.disabled}
              onChange={(e) => setBindingForm({ ...bindingForm, disabled: e.target.checked })}
              className="rounded border-slate-300 text-blue-600"
            />
            Disable binding
          </label>
          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setBindingModal(false)}
              className="h-9 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-9 px-5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-medium disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save Binding'}
            </button>
          </div>
        </form>
      </MotionModal>

      {/* MODAL 3: SITE-TO-SITE CLIENT TUNNEL */}
      <MotionModal
        open={clientModal}
        onBackdropClick={() => setClientModal(false)}
        panelClassName="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl overflow-hidden max-h-[92vh] flex flex-col shadow-xl"
      >
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            {editingClient
              ? `Edit Client Tunnel · ${editingClient.name}`
              : 'Add Site-to-Site OVPN Client Tunnel'}
          </h2>
          <button
            type="button"
            onClick={() => setClientModal(false)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={saveClient} className="p-5 overflow-y-auto space-y-3.5 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Interface Name
              </label>
              <input
                required
                type="text"
                value={clientForm.name}
                onChange={(e) => setClientForm({ ...clientForm, name: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Connect To (Remote IP/Host)
              </label>
              <input
                required
                type="text"
                value={clientForm.connectTo}
                onChange={(e) => setClientForm({ ...clientForm, connectTo: e.target.value })}
                placeholder="vpn.example.com"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Remote Port
              </label>
              <input
                type="number"
                min={1}
                max={65535}
                value={clientForm.port}
                onChange={(e) => setClientForm({ ...clientForm, port: Number(e.target.value) })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Username
              </label>
              <input
                required
                type="text"
                value={clientForm.user}
                onChange={(e) => setClientForm({ ...clientForm, user: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Password {editingClient ? '(blank keeps current)' : ''}
              </label>
              <input
                required={!editingClient}
                type="password"
                value={clientForm.password}
                onChange={(e) => setClientForm({ ...clientForm, password: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Protocol &amp; Mode
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                <select
                  value={clientForm.protocol}
                  onChange={(e) =>
                    setClientForm({ ...clientForm, protocol: e.target.value as OvpnProtocol })
                  }
                  className="h-9 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  <option value="tcp">TCP</option>
                  <option value="udp">UDP</option>
                </select>
                <select
                  value={clientForm.mode}
                  onChange={(e) =>
                    setClientForm({ ...clientForm, mode: e.target.value as OvpnMode })
                  }
                  className="h-9 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  <option value="ip">IP</option>
                  <option value="ethernet">Eth</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                HMAC Auth
              </label>
              <select
                value={clientForm.auth}
                onChange={(e) => setClientForm({ ...clientForm, auth: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
              >
                {AUTH_OPTIONS.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Cipher
              </label>
              <select
                value={clientForm.cipher}
                onChange={(e) => setClientForm({ ...clientForm, cipher: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
              >
                {CIPHER_OPTIONS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Client Certificate
              </label>
              <select
                value={clientForm.certificate}
                onChange={(e) => setClientForm({ ...clientForm, certificate: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
              >
                <option value="none">none</option>
                {certificates.map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-5 pt-1 text-slate-700 dark:text-slate-300">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={clientForm.addDefaultRoute}
                onChange={(e) =>
                  setClientForm({ ...clientForm, addDefaultRoute: e.target.checked })
                }
                className="rounded border-slate-300 text-blue-600"
              />
              Add Default Route
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={clientForm.verifyServerCertificate}
                onChange={(e) =>
                  setClientForm({ ...clientForm, verifyServerCertificate: e.target.checked })
                }
                className="rounded border-slate-300 text-blue-600"
              />
              Verify Server Certificate
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={clientForm.usePeerDns}
                onChange={(e) => setClientForm({ ...clientForm, usePeerDns: e.target.checked })}
                className="rounded border-slate-300 text-blue-600"
              />
              Use Peer DNS
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={clientForm.disabled}
                onChange={(e) => setClientForm({ ...clientForm, disabled: e.target.checked })}
                className="rounded border-slate-300 text-blue-600"
              />
              Disabled
            </label>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setClientModal(false)}
              className="h-9 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-9 px-5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-medium disabled:opacity-60"
            >
              {saving ? 'Saving...' : editingClient ? 'Save Tunnel' : 'Create Tunnel'}
            </button>
          </div>
        </form>
      </MotionModal>

      {/* MODAL 4: GENERATE CERTIFICATE */}
      <MotionModal
        open={certModal}
        onBackdropClick={() => setCertModal(false)}
        panelClassName="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl overflow-hidden flex flex-col shadow-xl"
      >
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Generate &amp; Sign RouterOS Certificate
          </h2>
          <button
            type="button"
            onClick={() => setCertModal(false)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleGenerateCertificate} className="p-5 space-y-3.5 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Certificate Role
              </label>
              <select
                value={certForm.role}
                onChange={(e) =>
                  setCertForm({
                    ...certForm,
                    role: e.target.value as 'ca' | 'server' | 'client',
                  })
                }
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              >
                <option value="ca">Root CA</option>
                <option value="server">OVPN Server</option>
                <option value="client">OVPN Client</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Key Size
              </label>
              <select
                value={certForm.keySize}
                onChange={(e) => setCertForm({ ...certForm, keySize: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
              >
                <option value="2048">2048 bits</option>
                <option value="4096">4096 bits</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Certificate Name
            </label>
            <input
              required
              type="text"
              value={certForm.name}
              onChange={(e) => setCertForm({ ...certForm, name: e.target.value })}
              placeholder="ovpn-server"
              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Common Name (CN)
            </label>
            <input
              required
              type="text"
              value={certForm.commonName}
              onChange={(e) => setCertForm({ ...certForm, commonName: e.target.value })}
              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
            />
          </div>

          {certForm.role !== 'ca' && (
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Sign With CA
              </label>
              <select
                value={certForm.caName}
                onChange={(e) => setCertForm({ ...certForm, caName: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
              >
                <option value="">Self-signed (no CA)</option>
                {certificates
                  .filter((c) => c.ca)
                  .map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </div>
          )}

          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Validity (Days)
            </label>
            <input
              type="number"
              min={30}
              max={3650}
              value={certForm.daysValid}
              onChange={(e) => setCertForm({ ...certForm, daysValid: Number(e.target.value) })}
              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setCertModal(false)}
              className="h-9 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-9 px-5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-medium disabled:opacity-60"
            >
              {saving ? 'Signing...' : 'Generate & Sign'}
            </button>
          </div>
        </form>
      </MotionModal>

      {/* MODAL 5: EXPORT .OVPN CLIENT PROFILE */}
      <MotionModal
        open={exportModal}
        onBackdropClick={() => setExportModal(false)}
        panelClassName="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl overflow-hidden max-h-[92vh] flex flex-col shadow-xl"
      >
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Generate Client .ovpn Configuration
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Ready for OpenVPN Connect (Windows, macOS, Android, iOS, Linux)
            </p>
          </div>
          <button
            type="button"
            onClick={() => setExportModal(false)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleBuildOvpnConfig} className="p-5 overflow-y-auto space-y-3.5 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Public Server Host / DDNS / IP
              </label>
              <input
                required
                type="text"
                value={exportForm.remoteHost}
                onChange={(e) => setExportForm({ ...exportForm, remoteHost: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                VPN Account Username (Optional)
              </label>
              <input
                type="text"
                list="ovpn-export-users"
                value={exportForm.username}
                onChange={(e) => setExportForm({ ...exportForm, username: e.target.value })}
                placeholder="vpn-client-01"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
              />
              <datalist id="ovpn-export-users">
                {secrets.map((s) => (
                  <option key={s.id} value={s.name} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Port &amp; Protocol
              </label>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={exportForm.port}
                  onChange={(e) => setExportForm({ ...exportForm, port: Number(e.target.value) })}
                  className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
                />
                <select
                  value={exportForm.protocol}
                  onChange={(e) =>
                    setExportForm({ ...exportForm, protocol: e.target.value as OvpnProtocol })
                  }
                  className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  <option value="tcp">TCP</option>
                  <option value="udp">UDP</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Static Routes (optional: network netmask)
              </label>
              <input
                type="text"
                value={exportForm.customRoutes}
                onChange={(e) => setExportForm({ ...exportForm, customRoutes: e.target.value })}
                placeholder="192.168.88.0 255.255.255.0"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={exportForm.redirectGateway}
              onChange={(e) => setExportForm({ ...exportForm, redirectGateway: e.target.checked })}
              className="rounded border-slate-300 text-blue-600"
            />
            Redirect all client internet traffic through VPN (redirect-gateway def1)
          </label>

          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Optional CA Certificate PEM (&lt;ca&gt;...&lt;/ca&gt;)
            </label>
            <textarea
              rows={3}
              value={exportForm.caCertPem}
              onChange={(e) => setExportForm({ ...exportForm, caCertPem: e.target.value })}
              placeholder="-----BEGIN CERTIFICATE-----&#10;...&#10;-----END CERTIFICATE-----"
              className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-[11px] text-slate-900 dark:text-white"
            />
          </div>

          {exportedOvpn && (
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                  {exportedOvpn.filename}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={copyExportedOvpn}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    {copiedOvpn ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                    {copiedOvpn ? 'Copied' : 'Copy'}
                  </button>
                  <button
                    type="button"
                    onClick={downloadExportedOvpn}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 text-white hover:bg-emerald-700 font-medium"
                  >
                    <Download className="w-3 h-3" />
                    Download .ovpn
                  </button>
                </div>
              </div>
              <pre className="p-3 rounded-lg bg-slate-950 text-slate-200 font-mono text-[11px] overflow-x-auto max-h-48 border border-slate-800">
                {exportedOvpn.content}
              </pre>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setExportModal(false)}
              className="h-9 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-medium"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-9 px-5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-medium disabled:opacity-60"
            >
              {saving ? 'Building...' : exportedOvpn ? 'Regenerate Profile' : 'Build .ovpn Profile'}
            </button>
          </div>
        </form>
      </MotionModal>
    </div>
  );
}
