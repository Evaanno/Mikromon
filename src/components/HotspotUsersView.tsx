import { useEffect, useMemo, useState } from 'react';
import {
  Edit3,
  Printer,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { mikrotikApi } from '../lib/api';
import { formatBytes } from '../lib/format';
import type {
  GenerateUsersPayload,
  HotspotProfile,
  HotspotUser,
  RouterSession,
  VoucherCharset,
  VoucherUserMode,
} from '../types/mikrotik';

interface HotspotUsersViewProps {
  session: RouterSession;
  refreshKey?: number;
  onCreateProfile: () => void;
  onSendToPrint: (users: HotspotUser[]) => void;
  onUsersChanged: () => void;
}

type StatusFilter = 'all' | 'unused' | 'used' | 'disabled';

export function HotspotUsersView({
  session,
  refreshKey = 0,
  onCreateProfile,
  onSendToPrint,
  onUsersChanged,
}: HotspotUsersViewProps) {
  const [users, setUsers] = useState<HotspotUser[]>([]);
  const [profiles, setProfiles] = useState<HotspotProfile[]>([]);
  const [hotspotServers, setHotspotServers] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [profileFilter, setProfileFilter] = useState('all');
  const [commentFilter, setCommentFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const [showAddModal, setShowAddModal] = useState(false);
  const [showGenModal, setShowGenModal] = useState(false);
  const [editingUser, setEditingUser] = useState<HotspotUser | null>(null);
  const [editForm, setEditForm] = useState({
    server: 'all',
    name: '',
    password: '',
    profile: '',
    limitUptime: '',
    limitBytesMb: 0,
    macAddress: '',
    comment: '',
    disabled: false,
    activatedAt: '',
    expiresAt: '',
  });
  const [submitting, setSubmitting] = useState(false);

  const [singleForm, setSingleForm] = useState({
    server: 'all',
    name: '',
    password: '',
    profile: '',
    limitUptime: '1d',
    limitBytesMb: 0,
    macAddress: '',
    comment: '',
  });

  const [genForm, setGenForm] = useState<GenerateUsersPayload>(() => {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return {
      qty: 20,
      server: 'all',
      userMode: 'vc',
      nameLength: 6,
      prefix: 'vc-',
      charset: 'a1b2',
      profile: '',
      timeLimit: '',
      dataLimitMb: 0,
      comment: `batch-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    };
  });

  const loadData = async () => {
    setLoading(true);
    try {
      const [uRes, pRes, spRes] = await Promise.all([
        mikrotikApi.getUsers(session.id),
        mikrotikApi.getProfiles(session.id),
        mikrotikApi.getHotspotServerProfiles(session.id).catch(() => ({
          profiles: [],
          detectedDnsName: '',
          hotspotServers: [] as string[],
        })),
      ]);
      setUsers(uRes.users);
      setProfiles(pRes.profiles);
      const discovered = Array.from(
        new Set([
          ...(spRes.hotspotServers || []),
          ...(spRes.profiles || []).flatMap((p) => p.serverNames || []),
        ].filter(Boolean))
      );
      setHotspotServers(discovered);
      if (pRes.profiles.length > 0) {
        setSingleForm((prev) => ({
          ...prev,
          profile: prev.profile || pRes.profiles[0].name,
        }));
        setGenForm((prev) => ({
          ...prev,
          profile: prev.profile || pRes.profiles[0].name,
        }));
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load hotspot users');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    setSelectedIds(new Set());
  }, [session.id, refreshKey]);

  const comments = useMemo(() => {
    const set = new Set(users.map((u) => u.comment).filter(Boolean));
    return Array.from(set);
  }, [users]);

  const serverOptions = useMemo(() => {
    const set = new Set<string>(['all', ...hotspotServers]);
    for (const u of users) {
      if (u.server && u.server.trim()) set.add(u.server.trim());
    }
    return Array.from(set);
  }, [hotspotServers, users]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      const isUsed = u.uptime !== '00:00:00' && u.uptime !== '0s' && u.uptime !== '';
      if (statusFilter === 'unused' && (isUsed || u.disabled)) return false;
      if (statusFilter === 'used' && !isUsed) return false;
      if (statusFilter === 'disabled' && !u.disabled) return false;
      if (profileFilter !== 'all' && u.profile !== profileFilter) return false;
      if (commentFilter !== 'all' && u.comment !== commentFilter) return false;
      if (!q) return true;
      return (
        u.name.toLowerCase().includes(q) ||
        u.comment.toLowerCase().includes(q) ||
        u.profile.toLowerCase().includes(q) ||
        u.macAddress.toLowerCase().includes(q)
      );
    });
  }, [users, statusFilter, profileFilter, commentFilter, search]);

  const allVisibleSelected =
    filtered.length > 0 && filtered.every((u) => selectedIds.has(u.id));

  const toggleAll = () => {
    if (allVisibleSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filtered.map((u) => u.id)));
    }
  };

  const toggleOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleAddSingle = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await mikrotikApi.addUser(session.id, {
        server: singleForm.server,
        name: singleForm.name.trim(),
        password: singleForm.password.trim() || singleForm.name.trim(),
        profile: singleForm.profile,
        limitUptime: singleForm.limitUptime,
        limitBytesTotal: singleForm.limitBytesMb > 0 ? singleForm.limitBytesMb * 1024 * 1024 : 0,
        macAddress: singleForm.macAddress.trim(),
        comment: singleForm.comment.trim(),
      });
      setShowAddModal(false);
      setSingleForm((prev) => ({ ...prev, name: '', password: '', macAddress: '' }));
      setNotice('Hotspot user added. Priced profiles count in Generated Revenue; income counts on first use.');
      await loadData();
      onUsersChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add user');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGenerateBatch = async (e: React.FormEvent, openPrintAfter: boolean) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await mikrotikApi.generateUsers(session.id, genForm);
      setShowGenModal(false);
      setNotice(
        `Generated ${res.count} vouchers in profile "${genForm.profile}". Included in Generated Revenue; income counts upon first use.`
      );
      await loadData();
      onUsersChanged();
      if (openPrintAfter && res.users.length > 0) {
        onSendToPrint(res.users);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate vouchers');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleDisable = async (u: HotspotUser) => {
    try {
      await mikrotikApi.updateUser(session.id, u.id, { disabled: !u.disabled });
      await loadData();
      onUsersChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update user');
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await mikrotikApi.deleteUser(session.id, id);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      await loadData();
      onUsersChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete user');
    }
  };

  const handleBulkDelete = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    try {
      await mikrotikApi.bulkDeleteUsers(session.id, ids);
      setSelectedIds(new Set());
      setNotice(`Removed ${ids.length} selected users.`);
      await loadData();
      onUsersChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk delete failed');
    }
  };

  const openEditModal = (u: HotspotUser) => {
    setEditingUser(u);
    setEditForm({
      server: u.server || 'all',
      name: u.name,
      password: u.password,
      profile: u.profile,
      limitUptime: u.limitUptime || '',
      limitBytesMb: u.limitBytesTotal > 0 ? Math.round(u.limitBytesTotal / (1024 * 1024)) : 0,
      macAddress: u.macAddress || '',
      comment: u.comment || '',
      disabled: u.disabled,
      activatedAt: u.activatedAt || '',
      expiresAt: u.expiresAt || '',
    });
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setSubmitting(true);
    setError(null);
    try {
      await mikrotikApi.updateUser(session.id, editingUser.id, {
        server: editForm.server.trim() || 'all',
        name: editForm.name.trim(),
        password: editForm.password.trim(),
        profile: editForm.profile,
        limitUptime: editForm.limitUptime.trim(),
        limitBytesTotal: editForm.limitBytesMb > 0 ? editForm.limitBytesMb * 1024 * 1024 : 0,
        macAddress: editForm.macAddress.trim(),
        comment: editForm.comment.trim(),
        disabled: editForm.disabled,
        activatedAt: editForm.activatedAt.trim(),
        expiresAt: editForm.expiresAt.trim(),
      });
      setEditingUser(null);
      setNotice(`Updated hotspot user "${editForm.name.trim()}".`);
      await loadData();
      onUsersChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update user');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetCounters = async () => {
    if (!editingUser) return;
    setSubmitting(true);
    setError(null);
    try {
      await mikrotikApi.updateUser(session.id, editingUser.id, { resetCounters: true });
      setEditingUser(null);
      setNotice(`Reset counters and activation for "${editingUser.name}".`);
      await loadData();
      onUsersChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset user counters');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-white tracking-tight">
            Hotspot Users &amp; Vouchers
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Manage individual accounts, generate batch hotspot vouchers, and send batches to print
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={onCreateProfile}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            Create Hotspot Profile
          </button>
          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <UserPlus className="w-3.5 h-3.5" />
            Add User
          </button>
          <button
            type="button"
            onClick={() => setShowGenModal(true)}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-4 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 flex-1 sm:flex-initial"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Generate Vouchers
          </button>
        </div>
      </div>

      {/* Filters & Bulk Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Segmented status tabs */}
          <div className="w-full sm:w-auto overflow-x-auto">
            <div className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 min-w-max">
              {(
                [
                  { key: 'all', label: 'All' },
                  { key: 'unused', label: 'Unused' },
                  { key: 'used', label: 'Used' },
                  { key: 'disabled', label: 'Disabled' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setStatusFilter(tab.key)}
                  className={`min-h-[36px] sm:min-h-0 px-3 py-1.5 sm:py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    statusFilter === tab.key
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="relative w-full sm:w-auto sm:min-w-[210px] flex-1 sm:flex-initial">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search code or comment..."
              className="w-full h-11 sm:h-9 pl-8 pr-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto">
            <select
              aria-label="Filter by profile"
              value={profileFilter}
              onChange={(e) => setProfileFilter(e.target.value)}
              className="h-11 sm:h-9 px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="all">All Profiles</option>
              {profiles.map((p) => (
                <option key={p.id} value={p.name}>
                  {p.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by batch comment"
              value={commentFilter}
              onChange={(e) => setCommentFilter(e.target.value)}
              className="h-11 sm:h-9 px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="all">All Batches / Comments</option>
              {comments.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>

        {selectedIds.size > 0 && (
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => {
                const chosen = users.filter((u) => selectedIds.has(u.id));
                onSendToPrint(chosen);
              }}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3.5 text-xs font-medium rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50 transition-colors whitespace-nowrap shrink-0 flex-1 sm:flex-initial"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Selected ({selectedIds.size})
            </button>
            <button
              type="button"
              onClick={handleBulkDelete}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3.5 text-xs font-medium rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-900/50 transition-colors whitespace-nowrap shrink-0 flex-1 sm:flex-initial"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete ({selectedIds.size})
            </button>
          </div>
        )}
      </div>

      {notice && (
        <div className="p-3 text-xs rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 flex items-center justify-between">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-xs underline">
            Dismiss
          </button>
        </div>
      )}

      {error && (
        <div className="p-3 text-xs rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Users List (Mobile Cards + Desktop Table) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {/* Mobile Card Stack */}
        <div className="md:hidden">
          {filtered.length > 0 && (
            <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex items-center justify-between text-xs">
              <label className="inline-flex items-center gap-2.5 font-medium text-slate-700 dark:text-slate-300 min-h-[32px]">
                <input
                  type="checkbox"
                  aria-label="Select all visible users"
                  checked={allVisibleSelected}
                  onChange={toggleAll}
                  className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                Select all ({filtered.length})
              </label>
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                {selectedIds.size} selected
              </span>
            </div>
          )}

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {filtered.map((u) => (
              <div key={u.id} className="p-4 space-y-3 text-xs">
                <div className="flex items-start justify-between gap-3">
                  <label className="flex items-start gap-2.5 min-w-0 cursor-pointer">
                    <input
                      type="checkbox"
                      aria-label={`Select ${u.name}`}
                      checked={selectedIds.has(u.id)}
                      onChange={() => toggleOne(u.id)}
                      className="mt-0.5 w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="font-mono font-semibold text-sm text-slate-900 dark:text-white truncate">
                        {u.name}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        {u.password === u.name ? 'Pin = Username' : `Pass: ${u.password}`}
                      </div>
                    </div>
                  </label>

                  <button
                    type="button"
                    onClick={() => handleToggleDisable(u)}
                    className={`min-h-[36px] px-2.5 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 ${
                      u.disabled
                        ? 'border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 bg-red-50/50 dark:bg-red-950/30'
                        : 'border-emerald-200 dark:border-emerald-900/60 text-emerald-700 dark:text-emerald-400 bg-emerald-50/50 dark:bg-emerald-950/30'
                    }`}
                  >
                    {u.disabled ? 'Disabled' : 'Enabled'}
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px] pt-1 border-t border-slate-100 dark:border-slate-800/80">
                  <div>
                    <span className="text-slate-400">Profile: </span>
                    <span className="font-medium text-slate-800 dark:text-slate-200">{u.profile}</span>
                  </div>
                  <div className="text-right font-mono tabular-nums">
                    <span className="text-slate-400">Data: </span>
                    <span className="text-slate-800 dark:text-slate-200">
                      {formatBytes(u.bytesIn + u.bytesOut)}
                    </span>
                  </div>
                  <div className="font-mono tabular-nums">
                    <span className="text-slate-400">Uptime: </span>
                    <span className="text-slate-800 dark:text-slate-200">{u.uptime}</span>
                  </div>
                  <div className="text-right font-mono tabular-nums">
                    <span className="text-slate-400">Limit: </span>
                    <span className="text-slate-700 dark:text-slate-300">{u.limitUptime || 'None'}</span>
                  </div>
                  <div className="col-span-2 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    {u.activatedAt ? `On: ${u.activatedAt}` : 'Not activated'}
                    {' · '}
                    {u.expiresAt ? `Exp: ${u.expiresAt}` : 'Exp: --'}
                  </div>
                  {u.comment && (
                    <div className="col-span-2 text-slate-500 dark:text-slate-400 truncate">
                      Batch: {u.comment}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => openEditModal(u)}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[44px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => onSendToPrint([u])}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[44px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    Print
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(u.id)}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[44px] rounded-lg border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 font-medium"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete
                  </button>
                </div>
              </div>
            ))}
            {!loading && filtered.length === 0 && (
              <div className="py-10 px-4 text-center text-xs text-slate-500 dark:text-slate-400">
                No hotspot users match the selected filters.
              </div>
            )}
          </div>
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-950/40">
                <th className="py-2.5 pl-5 pr-2 w-8">
                  <input
                    type="checkbox"
                    aria-label="Select all visible users"
                    checked={allVisibleSelected}
                    onChange={toggleAll}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                </th>
                <th className="py-2.5 px-3">Username / Password</th>
                <th className="py-2.5 px-3">Profile</th>
                <th className="py-2.5 px-3">Uptime / Limit</th>
                <th className="py-2.5 px-3">Active / Expiry Date &amp; Time</th>
                <th className="py-2.5 px-3 text-right">Traffic Used</th>
                <th className="py-2.5 px-3">Batch / Comment</th>
                <th className="py-2.5 px-3">State</th>
                <th className="py-2.5 px-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {filtered.map((u) => (
                <tr key={u.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="py-3 pl-5 pr-2">
                    <input
                      type="checkbox"
                      aria-label={`Select ${u.name}`}
                      checked={selectedIds.has(u.id)}
                      onChange={() => toggleOne(u.id)}
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                  </td>
                  <td className="py-3 px-3">
                    <div className="font-mono font-semibold text-slate-900 dark:text-white">
                      {u.name}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      {u.password === u.name ? 'Pin = Username' : `Pass: ${u.password}`}
                    </div>
                  </td>
                  <td className="py-3 px-3 text-slate-700 dark:text-slate-200">
                    {u.profile}
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums">
                    <div className="text-slate-900 dark:text-slate-100">{u.uptime}</div>
                    <div className="text-[11px] text-slate-400">
                      Limit {u.limitUptime || 'None'}
                    </div>
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums text-[11px] whitespace-nowrap">
                    <div className="text-slate-800 dark:text-slate-200">
                      {u.activatedAt ? `On: ${u.activatedAt}` : 'Not activated'}
                    </div>
                    <div className="text-slate-500 dark:text-slate-400">
                      {u.expiresAt ? `Exp: ${u.expiresAt}` : 'Exp: --'}
                    </div>
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {formatBytes(u.bytesIn + u.bytesOut)}
                  </td>
                  <td className="py-3 px-3 text-slate-600 dark:text-slate-300">
                    {u.comment || '--'}
                  </td>
                  <td className="py-3 px-3 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleToggleDisable(u)}
                      className={`text-xs font-medium hover:underline ${
                        u.disabled
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {u.disabled ? 'Disabled' : 'Enabled'}
                    </button>
                  </td>
                  <td className="py-3 px-5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        title="Edit user"
                        onClick={() => openEditModal(u)}
                        className="p-1.5 rounded-md text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Print voucher"
                        onClick={() => onSendToPrint([u])}
                        className="p-1.5 rounded-md text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      >
                        <Printer className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Delete user"
                        onClick={() => handleDelete(u.id)}
                        className="p-1.5 rounded-md text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {!loading && filtered.length === 0 && (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-500 dark:text-slate-400">
                    No hotspot users match the selected filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add Single User Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-5 sm:px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Add Single Hotspot User
              </h2>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleAddSingle} className="p-5 sm:p-6 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Server
                  </label>
                  <select
                    value={singleForm.server}
                    onChange={(e) => setSingleForm({ ...singleForm, server: e.target.value })}
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  >
                    {serverOptions.map((srv) => (
                      <option key={srv} value={srv}>
                        {srv === 'all' ? 'all (All Hotspot Servers)' : srv}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Profile
                  </label>
                  <select
                    value={singleForm.profile}
                    onChange={(e) => setSingleForm({ ...singleForm, profile: e.target.value })}
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  >
                    {profiles.map((p) => (
                      <option key={p.id} value={p.name}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Username
                  </label>
                  <input
                    required
                    type="text"
                    value={singleForm.name}
                    onChange={(e) => setSingleForm({ ...singleForm, name: e.target.value })}
                    placeholder="guest-101"
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Password (blank = same)
                  </label>
                  <input
                    type="text"
                    value={singleForm.password}
                    onChange={(e) => setSingleForm({ ...singleForm, password: e.target.value })}
                    placeholder="Optional"
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Time Limit
                  </label>
                  <input
                    type="text"
                    value={singleForm.limitUptime}
                    onChange={(e) => setSingleForm({ ...singleForm, limitUptime: e.target.value })}
                    placeholder="1d"
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Data Limit (MB, 0 = unlimited)
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={singleForm.limitBytesMb}
                    onChange={(e) => setSingleForm({ ...singleForm, limitBytesMb: Number(e.target.value) })}
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Comment
                </label>
                <input
                  type="text"
                  value={singleForm.comment}
                  onChange={(e) => setSingleForm({ ...singleForm, comment: e.target.value })}
                  placeholder="Room 204 / Front desk"
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="min-h-[44px] sm:min-h-[36px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[44px] sm:min-h-[36px] px-5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-medium disabled:opacity-60"
                >
                  {submitting ? 'Adding...' : 'Add User'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Batch Voucher Generator Modal */}
      {showGenModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-5 sm:px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Batch Voucher Generator
              </h2>
              <button
                type="button"
                onClick={() => setShowGenModal(false)}
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => handleGenerateBatch(e, false)} className="p-5 sm:p-6 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Quantity (1–500)
                  </label>
                  <input
                    required
                    type="number"
                    min="1"
                    max="500"
                    value={genForm.qty}
                    onChange={(e) => setGenForm({ ...genForm, qty: Number(e.target.value) })}
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block font-medium text-slate-700 dark:text-slate-300">
                      Hotspot Profile
                    </label>
                    <button
                      type="button"
                      onClick={onCreateProfile}
                      className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      + Create Profile
                    </button>
                  </div>
                  <select
                    value={genForm.profile}
                    onChange={(e) => setGenForm({ ...genForm, profile: e.target.value })}
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  >
                    {profiles.map((p) => (
                      <option key={p.id} value={p.name}>
                        {p.name} ({p.rateLimit} · {p.validity})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    User Mode
                  </label>
                  <select
                    value={genForm.userMode}
                    onChange={(e) =>
                      setGenForm({ ...genForm, userMode: e.target.value as VoucherUserMode })
                    }
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  >
                    <option value="vc">Username = Password (Single Voucher PIN)</option>
                    <option value="up">Username &amp; Password (Separate)</option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Character Set
                  </label>
                  <select
                    value={genForm.charset}
                    onChange={(e) =>
                      setGenForm({ ...genForm, charset: e.target.value as VoucherCharset })
                    }
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  >
                    <option value="a1b2">a1b2 (Lowercase + Digits)</option>
                    <option value="A1B2">A1B2 (Uppercase + Digits)</option>
                    <option value="1234">1234 (Numeric PIN)</option>
                    <option value="abcd">abcd (Lowercase Letters)</option>
                    <option value="ABCD">ABCD (Uppercase Letters)</option>
                    <option value="aBcD">aBcD (Mixed Case)</option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Prefix &amp; Random Length
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={genForm.prefix}
                      onChange={(e) => setGenForm({ ...genForm, prefix: e.target.value })}
                      placeholder="vc-"
                      className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                    />
                    <input
                      type="number"
                      min="3"
                      max="12"
                      value={genForm.nameLength}
                      onChange={(e) =>
                        setGenForm({ ...genForm, nameLength: Number(e.target.value) })
                      }
                      className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Time Limit / Data Cap (MB)
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={genForm.timeLimit}
                      onChange={(e) => setGenForm({ ...genForm, timeLimit: e.target.value })}
                      placeholder="Profile default"
                      className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                    />
                    <input
                      type="number"
                      min="0"
                      value={genForm.dataLimitMb}
                      onChange={(e) =>
                        setGenForm({ ...genForm, dataLimitMb: Number(e.target.value) })
                      }
                      placeholder="0 MB"
                      className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Hotspot Server
                </label>
                <select
                  value={genForm.server}
                  onChange={(e) => setGenForm({ ...genForm, server: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                >
                  {serverOptions.map((srv) => (
                    <option key={srv} value={srv}>
                      {srv === 'all' ? 'all (All Hotspot Servers)' : srv}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Batch Comment (for grouping &amp; quick print)
                </label>
                <input
                  type="text"
                  value={genForm.comment}
                  onChange={(e) => setGenForm({ ...genForm, comment: e.target.value })}
                  placeholder="vc-batch-1214"
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                />
              </div>

              <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowGenModal(false)}
                  className="min-h-[44px] sm:min-h-[36px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[44px] sm:min-h-[36px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white hover:bg-slate-200 dark:hover:bg-slate-700 font-medium disabled:opacity-60"
                >
                  {submitting ? 'Generating...' : 'Generate Only'}
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={(e) => handleGenerateBatch(e, true)}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-medium disabled:opacity-60"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Generate &amp; Print
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Edit Hotspot User Modal */}
      {editingUser && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-5 sm:px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white truncate pr-2">
                Edit Hotspot User · <span className="font-mono">{editingUser.name}</span>
              </h2>
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="p-5 sm:p-6 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Username
                  </label>
                  <input
                    required
                    type="text"
                    value={editForm.name}
                    onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Password
                  </label>
                  <input
                    type="text"
                    value={editForm.password}
                    onChange={(e) => setEditForm({ ...editForm, password: e.target.value })}
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Profile
                  </label>
                  <select
                    value={editForm.profile}
                    onChange={(e) => setEditForm({ ...editForm, profile: e.target.value })}
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  >
                    {profiles.map((p) => (
                      <option key={p.id} value={p.name}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Hotspot Server
                  </label>
                  <select
                    value={editForm.server}
                    onChange={(e) => setEditForm({ ...editForm, server: e.target.value })}
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  >
                    {serverOptions.map((srv) => (
                      <option key={srv} value={srv}>
                        {srv === 'all' ? 'all (All Hotspot Servers)' : srv}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Time Limit (e.g. 1d, 3h)
                  </label>
                  <input
                    type="text"
                    value={editForm.limitUptime}
                    onChange={(e) => setEditForm({ ...editForm, limitUptime: e.target.value })}
                    placeholder="Profile default"
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Data Limit (MB, 0 = unlimited)
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={editForm.limitBytesMb}
                    onChange={(e) =>
                      setEditForm({ ...editForm, limitBytesMb: Number(e.target.value) })
                    }
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Bound MAC Address
                  </label>
                  <input
                    type="text"
                    value={editForm.macAddress}
                    onChange={(e) => setEditForm({ ...editForm, macAddress: e.target.value })}
                    placeholder="Optional AA:BB:CC:DD:EE:FF"
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Comment
                  </label>
                  <input
                    type="text"
                    value={editForm.comment}
                    onChange={(e) => setEditForm({ ...editForm, comment: e.target.value })}
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Active Date &amp; Time
                  </label>
                  <input
                    type="text"
                    value={editForm.activatedAt}
                    onChange={(e) => setEditForm({ ...editForm, activatedAt: e.target.value })}
                    placeholder="YYYY-MM-DD HH:mm:ss"
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Expiry Date &amp; Time
                  </label>
                  <input
                    type="text"
                    value={editForm.expiresAt}
                    onChange={(e) => setEditForm({ ...editForm, expiresAt: e.target.value })}
                    placeholder="YYYY-MM-DD HH:mm:ss"
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
              </div>

              <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={editForm.disabled}
                  onChange={(e) => setEditForm({ ...editForm, disabled: e.target.checked })}
                  className="rounded border-slate-300 text-blue-600"
                />
                Disable this hotspot user account
              </label>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleResetCounters}
                  className="inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset Counters
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingUser(null)}
                    className="min-h-[44px] sm:min-h-[36px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-medium"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="min-h-[44px] sm:min-h-[36px] px-5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-medium disabled:opacity-60"
                  >
                    {submitting ? 'Saving...' : 'Save Changes'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
