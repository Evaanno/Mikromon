import { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  Anchor,
  Cookie,
  Edit3,
  Globe,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { mikrotikApi } from '../lib/api';
import type {
  ArpEntry,
  DhcpLease,
  HotspotCookie,
  HotspotServerProfile,
  IpBinding,
  IpBindingType,
  RouterInterface,
} from '../types/mikrotik';

export type NetworkClientTab = 'bindings' | 'arp' | 'dhcp' | 'cookies';

interface NetworkClientsViewProps {
  sessionId: string;
  interfaces: RouterInterface[];
  initialTab?: NetworkClientTab;
  onDnsSynced?: () => void;
}

export function NetworkClientsView({
  sessionId,
  interfaces,
  initialTab,
  onDnsSynced,
}: NetworkClientsViewProps) {
  const [tab, setTab] = useState<NetworkClientTab>(initialTab || 'bindings');

  useEffect(() => {
    if (initialTab) {
      setTab(initialTab);
    }
  }, [initialTab]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [bindings, setBindings] = useState<IpBinding[]>([]);
  const [arpEntries, setArpEntries] = useState<ArpEntry[]>([]);
  const [leases, setLeases] = useState<DhcpLease[]>([]);
  const [cookies, setCookies] = useState<HotspotCookie[]>([]);
  const [serverProfiles, setServerProfiles] = useState<HotspotServerProfile[]>([]);
  const [hotspotServers, setHotspotServers] = useState<string[]>([]);
  const [dhcpServers, setDhcpServers] = useState<string[]>([]);
  const [detectedDnsName, setDetectedDnsName] = useState<string>('');
  const [selectedCookieIds, setSelectedCookieIds] = useState<string[]>([]);

  // Binding Modal
  const [bindingModal, setBindingModal] = useState(false);
  const [editingBinding, setEditingBinding] = useState<IpBinding | null>(null);
  const [bindingForm, setBindingForm] = useState({
    macAddress: '',
    address: '',
    toAddress: '',
    server: 'all',
    type: 'bypassed' as IpBindingType,
    comment: '',
    disabled: false,
  });

  // ARP Modal
  const [arpModal, setArpModal] = useState(false);
  const [editingArp, setEditingArp] = useState<ArpEntry | null>(null);
  const [arpForm, setArpForm] = useState({
    address: '',
    macAddress: '',
    interfaceName: interfaces[0]?.name || 'ether2-Hotspot-Bridge',
    comment: '',
    disabled: false,
  });

  // DHCP Lease Modal
  const [dhcpModal, setDhcpModal] = useState(false);
  const [editingLease, setEditingLease] = useState<DhcpLease | null>(null);
  const [dhcpForm, setDhcpForm] = useState({
    address: '',
    macAddress: '',
    hostName: '',
    server: 'all',
    comment: '',
    disabled: false,
  });

  // MAC Cookie Modal
  const [cookieModal, setCookieModal] = useState(false);
  const [cookieForm, setCookieForm] = useState({
    user: '',
    macAddress: '',
    domain: '',
    expiresIn: '3d',
  });

  // Hotspot Server Profile Modal
  const [editingServerProfile, setEditingServerProfile] =
    useState<HotspotServerProfile | null>(null);
  const [serverProfileForm, setServerProfileForm] = useState({
    dnsName: '',
    httpCookieLifetime: '3d',
    macCookieEnabled: true,
    cookieEnabled: true,
  });

  const [saving, setSaving] = useState(false);

  const loadAll = async () => {
    setLoading(true);
    setError(null);
    try {
      const [bRes, aRes, dRes, cRes, spRes] = await Promise.all([
        mikrotikApi.getIpBindings(sessionId),
        mikrotikApi.getArpEntries(sessionId),
        mikrotikApi.getDhcpLeases(sessionId),
        mikrotikApi.getMacCookies(sessionId),
        mikrotikApi.getHotspotServerProfiles(sessionId),
      ]);
      setBindings(bRes.bindings || []);
      setArpEntries(aRes.arp || []);
      setLeases(dRes.leases || []);
      setCookies(cRes.cookies || []);
      setServerProfiles(spRes.profiles || []);
      setHotspotServers(
        Array.from(
          new Set([
            ...(spRes.hotspotServers || []),
            ...(spRes.profiles || []).flatMap((p) => p.serverNames || []),
          ].filter(Boolean))
        )
      );
      setDhcpServers(
        Array.from(
          new Set([
            ...(dRes.dhcpServers || []),
            ...(dRes.leases || []).map((l) => l.server).filter(Boolean),
          ].filter(Boolean))
        )
      );
      setDetectedDnsName(spRes.detectedDnsName || '');
      setSelectedCookieIds([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load network tables');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, [sessionId]);

  const hotspotServerOptions = useMemo(() => {
    const set = new Set<string>(['all', ...hotspotServers]);
    for (const b of bindings) {
      if (b.server && b.server.trim()) set.add(b.server.trim());
    }
    return Array.from(set);
  }, [hotspotServers, bindings]);

  const dhcpServerOptions = useMemo(() => {
    const set = new Set<string>(['all', ...dhcpServers]);
    for (const l of leases) {
      if (l.server && l.server.trim()) set.add(l.server.trim());
    }
    return Array.from(set);
  }, [dhcpServers, leases]);

  const q = search.trim().toLowerCase();

  const filteredBindings = useMemo(
    () =>
      bindings.filter(
        (b) =>
          !q ||
          b.macAddress.toLowerCase().includes(q) ||
          b.address.toLowerCase().includes(q) ||
          b.toAddress.toLowerCase().includes(q) ||
          b.comment.toLowerCase().includes(q) ||
          b.type.toLowerCase().includes(q)
      ),
    [bindings, q]
  );

  const filteredArp = useMemo(
    () =>
      arpEntries.filter(
        (a) =>
          !q ||
          a.address.toLowerCase().includes(q) ||
          a.macAddress.toLowerCase().includes(q) ||
          a.interfaceName.toLowerCase().includes(q) ||
          a.comment.toLowerCase().includes(q)
      ),
    [arpEntries, q]
  );

  const filteredLeases = useMemo(
    () =>
      leases.filter(
        (l) =>
          !q ||
          l.address.toLowerCase().includes(q) ||
          l.macAddress.toLowerCase().includes(q) ||
          l.hostName.toLowerCase().includes(q) ||
          l.server.toLowerCase().includes(q) ||
          l.comment.toLowerCase().includes(q)
      ),
    [leases, q]
  );

  const filteredCookies = useMemo(
    () =>
      cookies.filter(
        (c) =>
          !q ||
          c.user.toLowerCase().includes(q) ||
          c.macAddress.toLowerCase().includes(q) ||
          c.domain.toLowerCase().includes(q) ||
          c.expiresIn.toLowerCase().includes(q)
      ),
    [cookies, q]
  );

  // Binding Handlers
  const openAddBinding = (prefill?: Partial<typeof bindingForm>) => {
    setEditingBinding(null);
    setBindingForm({
      macAddress: prefill?.macAddress || '',
      address: prefill?.address || '',
      toAddress: prefill?.toAddress || prefill?.address || '',
      server: prefill?.server || 'all',
      type: prefill?.type || 'bypassed',
      comment: prefill?.comment || '',
      disabled: false,
    });
    setBindingModal(true);
  };

  const openEditBinding = (b: IpBinding) => {
    setEditingBinding(b);
    setBindingForm({
      macAddress: b.macAddress,
      address: b.address,
      toAddress: b.toAddress,
      server: b.server || 'all',
      type: b.type,
      comment: b.comment,
      disabled: b.disabled,
    });
    setBindingModal(true);
  };

  const handleSaveBinding = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (editingBinding) {
        await mikrotikApi.updateIpBinding(sessionId, editingBinding.id, bindingForm);
        setNotice('IP Binding updated.');
      } else {
        await mikrotikApi.createIpBinding(sessionId, bindingForm);
        setNotice('IP Binding added.');
      }
      setBindingModal(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save IP Binding');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleBinding = async (b: IpBinding) => {
    try {
      await mikrotikApi.updateIpBinding(sessionId, b.id, { disabled: !b.disabled });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update binding');
    }
  };

  const handleDeleteBinding = async (id: string) => {
    try {
      await mikrotikApi.deleteIpBinding(sessionId, id);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete binding');
    }
  };

  // ARP Handlers
  const openAddArp = () => {
    setEditingArp(null);
    setArpForm({
      address: '',
      macAddress: '',
      interfaceName: interfaces[0]?.name || 'ether2-Hotspot-Bridge',
      comment: '',
      disabled: false,
    });
    setArpModal(true);
  };

  const openEditArp = (a: ArpEntry) => {
    setEditingArp(a);
    setArpForm({
      address: a.address,
      macAddress: a.macAddress,
      interfaceName: a.interfaceName,
      comment: a.comment,
      disabled: a.disabled,
    });
    setArpModal(true);
  };

  const handleSaveArp = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (editingArp) {
        await mikrotikApi.updateArpEntry(sessionId, editingArp.id, arpForm);
        setNotice('ARP entry updated.');
      } else {
        await mikrotikApi.createArpEntry(sessionId, arpForm);
        setNotice('Static ARP entry created.');
      }
      setArpModal(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save ARP entry');
    } finally {
      setSaving(false);
    }
  };

  const handleMakeStaticArp = async (a: ArpEntry) => {
    try {
      await mikrotikApi.updateArpEntry(sessionId, a.id, { makeStatic: true });
      setNotice(`ARP entry ${a.address} converted to static.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to make ARP static');
    }
  };

  const handleDeleteArp = async (id: string) => {
    try {
      await mikrotikApi.deleteArpEntry(sessionId, id);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete ARP entry');
    }
  };

  // DHCP Lease Handlers
  const openAddDhcp = () => {
    setEditingLease(null);
    setDhcpForm({
      address: '',
      macAddress: '',
      hostName: '',
      server: dhcpServers[0] || 'all',
      comment: '',
      disabled: false,
    });
    setDhcpModal(true);
  };

  const openEditDhcp = (l: DhcpLease) => {
    setEditingLease(l);
    setDhcpForm({
      address: l.address,
      macAddress: l.macAddress,
      hostName: l.hostName,
      server: l.server || 'all',
      comment: l.comment,
      disabled: l.disabled,
    });
    setDhcpModal(true);
  };

  const handleSaveDhcp = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (editingLease) {
        await mikrotikApi.updateDhcpLease(sessionId, editingLease.id, dhcpForm);
        setNotice('DHCP lease updated.');
      } else {
        await mikrotikApi.createDhcpLease(sessionId, dhcpForm);
        setNotice('Static DHCP lease added.');
      }
      setDhcpModal(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save DHCP lease');
    } finally {
      setSaving(false);
    }
  };

  const handleMakeStaticLease = async (l: DhcpLease) => {
    try {
      await mikrotikApi.updateDhcpLease(sessionId, l.id, { makeStatic: true });
      setNotice(`DHCP lease ${l.address} (${l.macAddress}) converted to static.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to make lease static');
    }
  };

  const handleDeleteDhcp = async (id: string) => {
    try {
      await mikrotikApi.deleteDhcpLease(sessionId, id);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete DHCP lease');
    }
  };

  // MAC Cookie & Server Profile Handlers
  const openAddCookie = () => {
    setCookieForm({
      user: '',
      macAddress: '',
      domain: detectedDnsName || '',
      expiresIn: '3d',
    });
    setCookieModal(true);
  };

  const handleSaveCookie = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await mikrotikApi.createMacCookie(sessionId, {
        user: cookieForm.user.trim(),
        macAddress: cookieForm.macAddress.trim(),
        domain: cookieForm.domain.trim() || undefined,
        expiresIn: cookieForm.expiresIn.trim() || undefined,
      });
      setNotice(`MAC cookie saved for ${cookieForm.user.trim()} (${cookieForm.macAddress.trim()}).`);
      setCookieModal(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save MAC cookie');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCookie = async (id: string) => {
    try {
      await mikrotikApi.deleteMacCookie(sessionId, id);
      setNotice('MAC cookie removed.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove MAC cookie');
    }
  };

  const handleBulkDeleteCookies = async () => {
    if (selectedCookieIds.length === 0) return;
    setSaving(true);
    setError(null);
    try {
      const res = await mikrotikApi.bulkDeleteMacCookies(sessionId, selectedCookieIds);
      setNotice(`Removed ${res.deleted} MAC cookie${res.deleted === 1 ? '' : 's'}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove selected MAC cookies');
    } finally {
      setSaving(false);
    }
  };

  const toggleCookieSelection = (id: string) => {
    setSelectedCookieIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleToggleMacCookieLogin = async (sp: HotspotServerProfile) => {
    setError(null);
    try {
      await mikrotikApi.updateHotspotServerProfile(sessionId, sp.id, {
        macCookieEnabled: !sp.macCookieEnabled,
      });
      setNotice(
        `MAC Cookie login ${!sp.macCookieEnabled ? 'enabled' : 'disabled'} on server profile "${sp.name}".`
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update Hotspot Server Profile');
    }
  };

  const openEditServerProfile = (sp: HotspotServerProfile) => {
    setEditingServerProfile(sp);
    setServerProfileForm({
      dnsName: sp.dnsName || '',
      httpCookieLifetime: sp.httpCookieLifetime || '3d',
      macCookieEnabled: sp.macCookieEnabled,
      cookieEnabled: sp.cookieEnabled,
    });
  };

  const handleSaveServerProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingServerProfile) return;
    setSaving(true);
    setError(null);
    try {
      await mikrotikApi.updateHotspotServerProfile(sessionId, editingServerProfile.id, {
        dnsName: serverProfileForm.dnsName.trim(),
        httpCookieLifetime: serverProfileForm.httpCookieLifetime.trim() || '3d',
        macCookieEnabled: serverProfileForm.macCookieEnabled,
        cookieEnabled: serverProfileForm.cookieEnabled,
      });
      setNotice(`Hotspot server profile "${editingServerProfile.name}" updated.`);
      setEditingServerProfile(null);
      await loadAll();
      onDnsSynced?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update server profile');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-white tracking-tight">
            IP Bindings, ARP, DHCP &amp; MAC Cookies
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Manage hotspot bypass/block rules, ARP table entries, DHCP leases, and persistent MAC cookies
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={loadAll}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 flex-1 sm:flex-initial"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          {tab === 'bindings' && (
            <button
              type="button"
              onClick={() => openAddBinding()}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-4 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 whitespace-nowrap shrink-0 flex-1 sm:flex-initial"
            >
              <Plus className="w-3.5 h-3.5" />
              Add IP Binding
            </button>
          )}
          {tab === 'arp' && (
            <button
              type="button"
              onClick={openAddArp}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-4 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 whitespace-nowrap shrink-0 flex-1 sm:flex-initial"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Static ARP
            </button>
          )}
          {tab === 'dhcp' && (
            <button
              type="button"
              onClick={openAddDhcp}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-4 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 whitespace-nowrap shrink-0 flex-1 sm:flex-initial"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Static Lease
            </button>
          )}
          {tab === 'cookies' && (
            <>
              {selectedCookieIds.length > 0 && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleBulkDeleteCookies}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3.5 text-xs font-medium rounded-lg border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 whitespace-nowrap shrink-0 flex-1 sm:flex-initial"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete Selected ({selectedCookieIds.length})
                </button>
              )}
              <button
                type="button"
                onClick={openAddCookie}
                className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-4 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 whitespace-nowrap shrink-0 flex-1 sm:flex-initial"
              >
                <Plus className="w-3.5 h-3.5" />
                Add MAC Cookie
              </button>
            </>
          )}
        </div>
      </div>

      {/* Segmented Tabs + Search */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="w-full sm:w-auto overflow-x-auto">
          <div className="inline-flex items-center p-1 rounded-lg bg-slate-100/90 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 min-w-max">
            {(
              [
                { key: 'bindings', label: `IP Bindings (${bindings.length})` },
                { key: 'arp', label: `ARP Table (${arpEntries.length})` },
                { key: 'dhcp', label: `DHCP Leases (${leases.length})` },
                { key: 'cookies', label: `MAC Cookies (${cookies.length})` },
              ] as const
            ).map((t) => {
              const active = tab === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setTab(t.key)}
                  className={`relative min-h-[36px] sm:min-h-0 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="network-clients-tab"
                      transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                      className="absolute inset-0 rounded-md bg-white dark:bg-slate-700 shadow-xs"
                    />
                  )}
                  <span className="relative z-10">{t.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="relative w-full sm:min-w-[240px] sm:max-w-sm flex-1">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search IP, MAC, hostname, or comment..."
            className="w-full h-11 sm:h-9 pl-8 pr-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
          />
        </div>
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
        <div className="p-3 text-xs rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* IP Bindings (Mobile Cards + Desktop Table) */}
      {tab === 'bindings' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
            {filteredBindings.map((b) => (
              <div key={b.id} className="p-4 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono font-semibold text-sm text-slate-900 dark:text-white truncate">
                      {b.macAddress || '--'}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      {b.server} ·{' '}
                      <span
                        className={
                          b.type === 'bypassed'
                            ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                            : b.type === 'blocked'
                              ? 'text-red-600 dark:text-red-400 font-medium'
                              : 'text-slate-700 dark:text-slate-300 font-medium'
                        }
                      >
                        {b.type}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleToggleBinding(b)}
                    className={`min-h-[36px] px-2.5 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 ${
                      b.disabled
                        ? 'border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400'
                        : 'border-emerald-200 dark:border-emerald-900/60 text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {b.disabled ? 'Disabled' : 'Enabled'}
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2 text-[11px] font-mono tabular-nums pt-1 border-t border-slate-100 dark:border-slate-800/80">
                  <div>
                    <span className="text-slate-400">IP: </span>
                    <span className="text-slate-800 dark:text-slate-200">{b.address || '--'}</span>
                  </div>
                  <div className="text-right">
                    <span className="text-slate-400">To: </span>
                    <span className="text-slate-800 dark:text-slate-200">{b.toAddress || '--'}</span>
                  </div>
                  {b.comment && (
                    <div className="col-span-2 font-sans text-slate-500 dark:text-slate-400">
                      {b.comment}
                    </div>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => openEditBinding(b)}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[44px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteBinding(b.id)}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[44px] rounded-lg border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 font-medium"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete
                  </button>
                </div>
              </div>
            ))}
            {!loading && filteredBindings.length === 0 && (
              <div className="py-10 text-center text-xs text-slate-400">No IP Bindings found.</div>
            )}
          </div>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-950/40">
                  <th className="py-2.5 px-5">MAC Address</th>
                  <th className="py-2.5 px-3">IP Address</th>
                  <th className="py-2.5 px-3">To Address</th>
                  <th className="py-2.5 px-3">Server</th>
                  <th className="py-2.5 px-3">Type</th>
                  <th className="py-2.5 px-3">Comment</th>
                  <th className="py-2.5 px-3">State</th>
                  <th className="py-2.5 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {filteredBindings.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-5 font-mono tabular-nums text-slate-900 dark:text-white">
                      {b.macAddress || '--'}
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-200">
                      {b.address || '--'}
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-200">
                      {b.toAddress || '--'}
                    </td>
                    <td className="py-3 px-3 font-mono text-slate-500 dark:text-slate-400">
                      {b.server}
                    </td>
                    <td className="py-3 px-3 font-medium">
                      <span
                        className={
                          b.type === 'bypassed'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : b.type === 'blocked'
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-slate-700 dark:text-slate-300'
                        }
                      >
                        {b.type}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-slate-600 dark:text-slate-300">
                      {b.comment || '--'}
                    </td>
                    <td className="py-3 px-3">
                      <button
                        type="button"
                        onClick={() => handleToggleBinding(b)}
                        className={`font-medium hover:underline ${
                          b.disabled
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {b.disabled ? 'Disabled' : 'Enabled'}
                      </button>
                    </td>
                    <td className="py-3 px-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditBinding(b)}
                          className="p-1.5 rounded-md text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                          title="Edit binding"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteBinding(b.id)}
                          className="p-1.5 rounded-md text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                          title="Delete binding"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {!loading && filteredBindings.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-slate-400">
                      No IP Bindings found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ARP (Mobile Cards + Desktop Table) */}
      {tab === 'arp' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
            {filteredArp.map((a) => (
              <div key={a.id} className="p-4 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono font-semibold text-sm text-slate-900 dark:text-white">
                      {a.address}
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {a.macAddress}
                    </div>
                  </div>
                  <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300 shrink-0">
                    {a.interfaceName}
                  </span>
                </div>
                <div className="text-[11px] text-slate-600 dark:text-slate-300 pt-1 border-t border-slate-100 dark:border-slate-800/80">
                  {a.dynamic ? 'Dynamic' : 'Static'} · {a.complete ? 'Complete' : 'Incomplete'}
                  {a.comment ? ` · ${a.comment}` : ''}
                </div>
                <div className="flex items-center gap-2 pt-1">
                  {a.dynamic && (
                    <button
                      type="button"
                      onClick={() => handleMakeStaticArp(a)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 min-h-[44px] rounded-lg border border-emerald-200 dark:border-emerald-900/60 text-emerald-700 dark:text-emerald-400 font-medium"
                    >
                      <Anchor className="w-3.5 h-3.5" />
                      Static
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openEditArp(a)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 min-h-[44px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-medium"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteArp(a.id)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 min-h-[44px] rounded-lg border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 font-medium"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete
                  </button>
                </div>
              </div>
            ))}
            {!loading && filteredArp.length === 0 && (
              <div className="py-10 text-center text-xs text-slate-400">No ARP entries found.</div>
            )}
          </div>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-950/40">
                  <th className="py-2.5 px-5">IP Address</th>
                  <th className="py-2.5 px-3">MAC Address</th>
                  <th className="py-2.5 px-3">Interface</th>
                  <th className="py-2.5 px-3">Flags</th>
                  <th className="py-2.5 px-3">Comment</th>
                  <th className="py-2.5 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {filteredArp.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-5 font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                      {a.address}
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-200">
                      {a.macAddress}
                    </td>
                    <td className="py-3 px-3 font-mono text-slate-600 dark:text-slate-300">
                      {a.interfaceName}
                    </td>
                    <td className="py-3 px-3 text-slate-600 dark:text-slate-300">
                      {a.dynamic ? 'Dynamic' : 'Static'} · {a.complete ? 'Complete' : 'Incomplete'}
                    </td>
                    <td className="py-3 px-3 text-slate-600 dark:text-slate-300">
                      {a.comment || '--'}
                    </td>
                    <td className="py-3 px-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {a.dynamic && (
                          <button
                            type="button"
                            onClick={() => handleMakeStaticArp(a)}
                            className="p-1.5 rounded-md text-slate-500 hover:text-emerald-600 dark:hover:text-emerald-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                            title="Make static"
                          >
                            <Anchor className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditArp(a)}
                          className="p-1.5 rounded-md text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                          title="Edit ARP entry"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteArp(a.id)}
                          className="p-1.5 rounded-md text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                          title="Delete ARP entry"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {!loading && filteredArp.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-400">
                      No ARP entries found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* DHCP Leases (Mobile Cards + Desktop Table) */}
      {tab === 'dhcp' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
            {filteredLeases.map((l) => (
              <div key={l.id} className="p-4 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono font-semibold text-sm text-slate-900 dark:text-white">
                      {l.address}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {l.hostName || 'Unknown Host'}
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {l.macAddress}
                    </div>
                  </div>
                  <div className="text-right text-[11px] shrink-0">
                    <span className="text-emerald-700 dark:text-emerald-400 font-medium block">
                      {l.status} · {l.dynamic ? 'Dynamic' : 'Static'}
                    </span>
                    <span className="font-mono text-slate-500 dark:text-slate-400">
                      {l.server}
                    </span>
                  </div>
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300 pt-1 border-t border-slate-100 dark:border-slate-800/80">
                  Expires: {l.expiresAfter}
                  {l.comment ? ` · ${l.comment}` : ''}
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  {l.dynamic && (
                    <button
                      type="button"
                      onClick={() => handleMakeStaticLease(l)}
                      className="flex-1 inline-flex items-center justify-center gap-1 min-h-[44px] px-2 rounded-lg border border-emerald-200 dark:border-emerald-900/60 text-emerald-700 dark:text-emerald-400 font-medium"
                    >
                      <Anchor className="w-3.5 h-3.5" />
                      Static
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setTab('bindings');
                      openAddBinding({
                        macAddress: l.macAddress,
                        address: l.address,
                        toAddress: l.address,
                        comment: l.hostName || l.comment,
                      });
                    }}
                    className="flex-1 inline-flex items-center justify-center gap-1 min-h-[44px] px-2 rounded-lg border border-blue-200 dark:border-blue-900/60 text-blue-700 dark:text-blue-400 font-medium"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Bind
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditDhcp(l)}
                    className="flex-1 inline-flex items-center justify-center gap-1 min-h-[44px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-medium"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteDhcp(l.id)}
                    className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-lg border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400"
                    title="Delete DHCP lease"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
            {!loading && filteredLeases.length === 0 && (
              <div className="py-10 text-center text-xs text-slate-400">No DHCP leases found.</div>
            )}
          </div>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-950/40">
                  <th className="py-2.5 px-5">IP Address / Host</th>
                  <th className="py-2.5 px-3">MAC Address</th>
                  <th className="py-2.5 px-3">DHCP Server</th>
                  <th className="py-2.5 px-3">Status / Lease</th>
                  <th className="py-2.5 px-3">Expires After</th>
                  <th className="py-2.5 px-3">Comment</th>
                  <th className="py-2.5 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {filteredLeases.map((l) => (
                  <tr key={l.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-5">
                      <div className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                        {l.address}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {l.hostName || 'Unknown Host'}
                      </div>
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-200">
                      {l.macAddress}
                    </td>
                    <td className="py-3 px-3 font-mono text-slate-600 dark:text-slate-300">
                      {l.server}
                    </td>
                    <td className="py-3 px-3">
                      <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                        {l.status}
                      </span>
                      <span className="text-slate-400"> · {l.dynamic ? 'Dynamic' : 'Static'}</span>
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-200">
                      {l.expiresAfter}
                    </td>
                    <td className="py-3 px-3 text-slate-600 dark:text-slate-300">
                      {l.comment || '--'}
                    </td>
                    <td className="py-3 px-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {l.dynamic && (
                          <button
                            type="button"
                            onClick={() => handleMakeStaticLease(l)}
                            className="p-1.5 rounded-md text-slate-500 hover:text-emerald-600 dark:hover:text-emerald-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                            title="Make lease static"
                          >
                            <Anchor className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setTab('bindings');
                            openAddBinding({
                              macAddress: l.macAddress,
                              address: l.address,
                              toAddress: l.address,
                              comment: l.hostName || l.comment,
                            });
                          }}
                          className="p-1.5 rounded-md text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                          title="Create Hotspot IP Binding"
                        >
                          <ShieldCheck className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditDhcp(l)}
                          className="p-1.5 rounded-md text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                          title="Edit DHCP lease"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteDhcp(l.id)}
                          className="p-1.5 rounded-md text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                          title="Delete DHCP lease"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {!loading && filteredLeases.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-slate-400">
                      No DHCP leases found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MAC Cookies & Hotspot Server Profile Configuration */}
      {tab === 'cookies' && (
        <div className="space-y-5">
          {/* Hotspot Server Profiles Panel */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Globe className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Hotspot Server Profiles ({serverProfiles.length})
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Controls portal DNS name, HTTP cookie lifetime, and automatic MAC Cookie auto-login
                  </p>
                </div>
              </div>
              {detectedDnsName && (
                <div className="text-[11px] font-mono text-slate-600 dark:text-slate-300">
                  Active DNS:{' '}
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {detectedDnsName}
                  </span>
                </div>
              )}
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {serverProfiles.map((sp) => (
                <div
                  key={sp.id}
                  className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-sm text-slate-900 dark:text-white">
                        {sp.name}
                      </span>
                      {sp.serverNames.length > 0 && (
                        <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          Servers: {sp.serverNames.join(', ')}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono text-slate-600 dark:text-slate-300">
                      <span>
                        DNS:{' '}
                        <strong className="text-slate-900 dark:text-white">
                          {sp.dnsName || '(none)'}
                        </strong>
                      </span>
                      <span>Address: {sp.hotspotAddress || '--'}</span>
                      <span>Cookie Lifetime: {sp.httpCookieLifetime || '3d'}</span>
                      <span>Login-By: {sp.loginBy.join(', ') || 'http-chap'}</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleToggleMacCookieLogin(sp)}
                      className={`inline-flex items-center gap-1.5 min-h-[40px] sm:min-h-[32px] px-3 rounded-lg border text-xs font-medium whitespace-nowrap transition-colors ${
                        sp.macCookieEnabled
                          ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Cookie className="w-3.5 h-3.5" />
                      MAC Cookie: {sp.macCookieEnabled ? 'Enabled' : 'Disabled'}
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditServerProfile(sp)}
                      className="inline-flex items-center gap-1.5 min-h-[40px] sm:min-h-[32px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium whitespace-nowrap"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      Edit DNS &amp; Cookies
                    </button>
                  </div>
                </div>
              ))}
              {!loading && serverProfiles.length === 0 && (
                <div className="py-6 text-center text-xs text-slate-400">
                  No Hotspot Server Profiles reported by router.
                </div>
              )}
            </div>
          </div>

          {/* Stored MAC Cookies List */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
              {filteredCookies.map((c) => (
                <div key={c.id} className="p-4 space-y-2.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <label className="flex items-start gap-2.5 min-w-0 flex-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedCookieIds.includes(c.id)}
                        onChange={() => toggleCookieSelection(c.id)}
                        className="mt-1 w-4 h-4 rounded border-slate-300 text-blue-600 shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="font-mono font-semibold text-sm text-slate-900 dark:text-white truncate">
                          {c.user}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {c.macAddress}
                        </div>
                      </div>
                    </label>
                    <span
                      className={`text-[11px] font-medium shrink-0 ${
                        c.macCookie
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {c.macCookie ? 'MAC Cookie' : 'HTTP Cookie'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-[11px] font-mono tabular-nums pt-1 border-t border-slate-100 dark:border-slate-800/80">
                    <div className="truncate">
                      <span className="text-slate-400">Domain: </span>
                      <span className="text-slate-800 dark:text-slate-200">{c.domain || '--'}</span>
                    </div>
                    <div className="text-right">
                      <span className="text-slate-400">Expires: </span>
                      <span className="text-slate-800 dark:text-slate-200">{c.expiresIn || '--'}</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleDeleteCookie(c.id)}
                    className="w-full inline-flex items-center justify-center gap-1.5 min-h-[44px] rounded-lg border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 font-medium"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Remove Cookie
                  </button>
                </div>
              ))}
              {!loading && filteredCookies.length === 0 && (
                <div className="py-10 text-center text-xs text-slate-400">
                  No active hotspot MAC cookies found.
                </div>
              )}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-950/40">
                    <th className="py-2.5 pl-5 pr-2 w-9">
                      <input
                        type="checkbox"
                        aria-label="Select all MAC cookies"
                        checked={
                          filteredCookies.length > 0 &&
                          filteredCookies.every((c) => selectedCookieIds.includes(c.id))
                        }
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedCookieIds(filteredCookies.map((c) => c.id));
                          } else {
                            setSelectedCookieIds([]);
                          }
                        }}
                        className="rounded border-slate-300 text-blue-600"
                      />
                    </th>
                    <th className="py-2.5 px-3">Username</th>
                    <th className="py-2.5 px-3">MAC Address</th>
                    <th className="py-2.5 px-3">Domain</th>
                    <th className="py-2.5 px-3">Expires In</th>
                    <th className="py-2.5 px-3">Type</th>
                    <th className="py-2.5 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {filteredCookies.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3 pl-5 pr-2">
                        <input
                          type="checkbox"
                          checked={selectedCookieIds.includes(c.id)}
                          onChange={() => toggleCookieSelection(c.id)}
                          className="rounded border-slate-300 text-blue-600"
                        />
                      </td>
                      <td className="py-3 px-3 font-mono font-semibold text-slate-900 dark:text-white">
                        {c.user}
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-200">
                        {c.macAddress}
                      </td>
                      <td className="py-3 px-3 font-mono text-slate-600 dark:text-slate-300">
                        {c.domain || '--'}
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-200">
                        {c.expiresIn || '--'}
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={
                            c.macCookie
                              ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                              : 'text-slate-600 dark:text-slate-300'
                          }
                        >
                          {c.macCookie ? 'MAC Cookie' : 'HTTP Cookie'}
                        </span>
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleDeleteCookie(c.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 font-medium"
                          title="Remove MAC cookie"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                  {!loading && filteredCookies.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-400">
                        No active hotspot MAC cookies found.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* IP Binding Modal */}
      {bindingModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                {editingBinding ? 'Edit Hotspot IP Binding' : 'Add Hotspot IP Binding'}
              </h2>
              <button
                type="button"
                onClick={() => setBindingModal(false)}
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-1 text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveBinding} className="p-5 overflow-y-auto space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    MAC Address
                  </label>
                  <input
                    type="text"
                    value={bindingForm.macAddress}
                    onChange={(e) => setBindingForm({ ...bindingForm, macAddress: e.target.value })}
                    placeholder="00:1B:44:11:3A:B7"
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Binding Type
                  </label>
                  <select
                    value={bindingForm.type}
                    onChange={(e) =>
                      setBindingForm({ ...bindingForm, type: e.target.value as IpBindingType })
                    }
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="bypassed">Bypassed (No Login)</option>
                    <option value="regular">Regular</option>
                    <option value="blocked">Blocked</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    IP Address
                  </label>
                  <input
                    type="text"
                    value={bindingForm.address}
                    onChange={(e) => setBindingForm({ ...bindingForm, address: e.target.value })}
                    placeholder="10.50.10.5"
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    To Address
                  </label>
                  <input
                    type="text"
                    value={bindingForm.toAddress}
                    onChange={(e) => setBindingForm({ ...bindingForm, toAddress: e.target.value })}
                    placeholder="10.50.10.5"
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Server
                </label>
                <select
                  value={bindingForm.server}
                  onChange={(e) => setBindingForm({ ...bindingForm, server: e.target.value })}
                  className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                >
                  {hotspotServerOptions.map((srv) => (
                    <option key={srv} value={srv}>
                      {srv === 'all' ? 'all (All Hotspot Servers)' : srv}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Comment
                </label>
                <input
                  type="text"
                  value={bindingForm.comment}
                  onChange={(e) => setBindingForm({ ...bindingForm, comment: e.target.value })}
                  placeholder="Receipt Printer / Access Point"
                  className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setBindingModal(false)}
                  className="min-h-[44px] sm:min-h-[36px] px-4 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[44px] sm:min-h-[36px] px-4 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-medium"
                >
                  {saving ? 'Saving...' : 'Save Binding'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ARP Modal */}
      {arpModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                {editingArp ? 'Edit ARP Entry' : 'Add Static ARP Entry'}
              </h2>
              <button
                type="button"
                onClick={() => setArpModal(false)}
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-1 text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveArp} className="p-5 overflow-y-auto space-y-3.5 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  IP Address
                </label>
                <input
                  required
                  type="text"
                  value={arpForm.address}
                  onChange={(e) => setArpForm({ ...arpForm, address: e.target.value })}
                  placeholder="10.50.10.20"
                  className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  MAC Address
                </label>
                <input
                  required
                  type="text"
                  value={arpForm.macAddress}
                  onChange={(e) => setArpForm({ ...arpForm, macAddress: e.target.value })}
                  placeholder="48:A9:8A:31:4C:12"
                  className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Interface
                </label>
                <input
                  required
                  type="text"
                  value={arpForm.interfaceName}
                  onChange={(e) => setArpForm({ ...arpForm, interfaceName: e.target.value })}
                  className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Comment
                </label>
                <input
                  type="text"
                  value={arpForm.comment}
                  onChange={(e) => setArpForm({ ...arpForm, comment: e.target.value })}
                  className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setArpModal(false)}
                  className="min-h-[44px] sm:min-h-[36px] px-4 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[44px] sm:min-h-[36px] px-4 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-medium"
                >
                  {saving ? 'Saving...' : 'Save ARP'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* DHCP Lease Modal */}
      {dhcpModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                {editingLease ? 'Edit DHCP Lease' : 'Add Static DHCP Lease'}
              </h2>
              <button
                type="button"
                onClick={() => setDhcpModal(false)}
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-1 text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveDhcp} className="p-5 overflow-y-auto space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    IP Address
                  </label>
                  <input
                    required
                    type="text"
                    value={dhcpForm.address}
                    onChange={(e) => setDhcpForm({ ...dhcpForm, address: e.target.value })}
                    placeholder="10.50.10.90"
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    MAC Address
                  </label>
                  <input
                    required
                    type="text"
                    value={dhcpForm.macAddress}
                    onChange={(e) => setDhcpForm({ ...dhcpForm, macAddress: e.target.value })}
                    placeholder="48:A9:8A:31:4C:12"
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Host Name
                  </label>
                  <input
                    type="text"
                    value={dhcpForm.hostName}
                    onChange={(e) => setDhcpForm({ ...dhcpForm, hostName: e.target.value })}
                    placeholder="Office-Printer"
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    DHCP Server
                  </label>
                  <select
                    value={dhcpForm.server}
                    onChange={(e) => setDhcpForm({ ...dhcpForm, server: e.target.value })}
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                  >
                    {dhcpServerOptions.map((srv) => (
                      <option key={srv} value={srv}>
                        {srv === 'all' ? 'all (All DHCP Servers)' : srv}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Comment
                </label>
                <input
                  type="text"
                  value={dhcpForm.comment}
                  onChange={(e) => setDhcpForm({ ...dhcpForm, comment: e.target.value })}
                  className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setDhcpModal(false)}
                  className="min-h-[44px] sm:min-h-[36px] px-4 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[44px] sm:min-h-[36px] px-4 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-medium"
                >
                  {saving ? 'Saving...' : 'Save Lease'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* MAC Cookie Modal */}
      {cookieModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Add Hotspot MAC Cookie
              </h2>
              <button
                type="button"
                onClick={() => setCookieModal(false)}
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-1 text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveCookie} className="p-5 overflow-y-auto space-y-3.5 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Hotspot Username
                </label>
                <input
                  required
                  type="text"
                  value={cookieForm.user}
                  onChange={(e) => setCookieForm({ ...cookieForm, user: e.target.value })}
                  placeholder="VOUCHER-7492"
                  className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Client MAC Address
                </label>
                <input
                  required
                  type="text"
                  value={cookieForm.macAddress}
                  onChange={(e) => setCookieForm({ ...cookieForm, macAddress: e.target.value })}
                  placeholder="48:A9:8A:31:4C:12"
                  className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Domain (optional)
                  </label>
                  <input
                    type="text"
                    value={cookieForm.domain}
                    onChange={(e) => setCookieForm({ ...cookieForm, domain: e.target.value })}
                    placeholder={detectedDnsName || 'wifi.hotspot.local'}
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Expires In
                  </label>
                  <input
                    type="text"
                    value={cookieForm.expiresIn}
                    onChange={(e) => setCookieForm({ ...cookieForm, expiresIn: e.target.value })}
                    placeholder="3d"
                    className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setCookieModal(false)}
                  className="min-h-[44px] sm:min-h-[36px] px-4 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[44px] sm:min-h-[36px] px-4 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-medium"
                >
                  {saving ? 'Saving...' : 'Save MAC Cookie'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Hotspot Server Profile Edit Modal */}
      {editingServerProfile && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Edit Hotspot Server Profile ({editingServerProfile.name})
              </h2>
              <button
                type="button"
                onClick={() => setEditingServerProfile(null)}
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-1 text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveServerProfile} className="p-5 overflow-y-auto space-y-3.5 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Hotspot Portal DNS Name
                </label>
                <input
                  type="text"
                  value={serverProfileForm.dnsName}
                  onChange={(e) =>
                    setServerProfileForm({ ...serverProfileForm, dnsName: e.target.value })
                  }
                  placeholder="wifi.isp.net"
                  className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  HTTP / MAC Cookie Lifetime
                </label>
                <input
                  type="text"
                  value={serverProfileForm.httpCookieLifetime}
                  onChange={(e) =>
                    setServerProfileForm({
                      ...serverProfileForm,
                      httpCookieLifetime: e.target.value,
                    })
                  }
                  placeholder="3d"
                  className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                />
              </div>
              <div className="space-y-2 pt-1">
                <label className="flex items-center gap-2.5 cursor-pointer min-h-[36px]">
                  <input
                    type="checkbox"
                    checked={serverProfileForm.macCookieEnabled}
                    onChange={(e) =>
                      setServerProfileForm({
                        ...serverProfileForm,
                        macCookieEnabled: e.target.checked,
                      })
                    }
                    className="w-4 h-4 rounded border-slate-300 text-blue-600"
                  />
                  <span className="text-slate-800 dark:text-slate-200 font-medium">
                    Enable MAC Cookie Login (mac-cookie)
                  </span>
                </label>
                <label className="flex items-center gap-2.5 cursor-pointer min-h-[36px]">
                  <input
                    type="checkbox"
                    checked={serverProfileForm.cookieEnabled}
                    onChange={(e) =>
                      setServerProfileForm({
                        ...serverProfileForm,
                        cookieEnabled: e.target.checked,
                      })
                    }
                    className="w-4 h-4 rounded border-slate-300 text-blue-600"
                  />
                  <span className="text-slate-800 dark:text-slate-200 font-medium">
                    Enable HTTP Cookie Login (cookie)
                  </span>
                </label>
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setEditingServerProfile(null)}
                  className="min-h-[44px] sm:min-h-[36px] px-4 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[44px] sm:min-h-[36px] px-4 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-medium"
                >
                  {saving ? 'Saving...' : 'Save Profile'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

