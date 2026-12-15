import { useEffect, useState } from 'react';
import { Check, Code2, Copy, Edit3, Plus, Trash2, X } from 'lucide-react';
import { mikrotikApi } from '../lib/api';
import { formatCurrency, formatExpiredMode } from '../lib/format';
import type { HotspotProfile, RouterSession } from '../types/mikrotik';
import { CreateProfileModal } from './CreateProfileModal';

interface UserProfilesViewProps {
  session: RouterSession;
  refreshKey?: number;
  onProfilesChanged: () => void;
}

export function UserProfilesView({
  session,
  refreshKey = 0,
  onProfilesChanged,
}: UserProfilesViewProps) {
  const [profiles, setProfiles] = useState<HotspotProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingProfile, setEditingProfile] = useState<HotspotProfile | null>(null);
  const [scriptProfile, setScriptProfile] = useState<HotspotProfile | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadProfiles = async () => {
    setLoading(true);
    try {
      const res = await mikrotikApi.getProfiles(session.id);
      setProfiles(res.profiles);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load profiles');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadProfiles();
  }, [session.id, refreshKey]);

  const openCreate = () => {
    setEditingProfile(null);
    setModalOpen(true);
  };

  const openEdit = (p: HotspotProfile) => {
    setEditingProfile(p);
    setModalOpen(true);
  };

  const handleDelete = async (p: HotspotProfile) => {
    try {
      await mikrotikApi.deleteProfile(session.id, p.id);
      await loadProfiles();
      onProfilesChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete profile');
    }
  };

  const copyScript = async (text: string, id: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-white tracking-tight">
            Hotspot User Profiles
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Create and manage bandwidth rate limits, validity schedulers, pricing, and RouterOS on-login scripts
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-4 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 w-full sm:w-auto"
        >
          <Plus className="w-4 h-4" />
          Create Hotspot Profile
        </button>
      </div>

      {error && (
        <div className="p-3.5 text-xs rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Profiles List (Mobile Cards + Desktop Table) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {/* Mobile Card Stack */}
        <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
          {profiles.map((p) => (
            <div key={p.id} className="p-4 space-y-3 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    {p.name}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Pool: {p.addressPool}
                    {p.lockUser ? ' · Lock MAC' : ''}
                    {p.lockServer ? ' · Lock Server' : ''}
                  </div>
                </div>
                <div className="text-right font-mono tabular-nums shrink-0">
                  <div className="font-semibold text-slate-900 dark:text-white">
                    {formatCurrency(p.sellingPrice, session.currency)}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Base {formatCurrency(p.price, session.currency)}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px] pt-1 border-t border-slate-100 dark:border-slate-800/80">
                <div className="font-mono tabular-nums">
                  <span className="text-slate-400">Rate: </span>
                  <span className="text-slate-800 dark:text-slate-200">{p.rateLimit || 'Unlimited'}</span>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <span className="text-slate-400">Validity: </span>
                  <span className="text-slate-800 dark:text-slate-200">{p.validity || '--'}</span>
                </div>
                <div>
                  <span className="text-slate-400">Expire: </span>
                  <span className="text-slate-700 dark:text-slate-300">{formatExpiredMode(p.expiredMode)}</span>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <span className="text-slate-400">Users: </span>
                  <span className="text-slate-800 dark:text-slate-200">{p.userCount}</span>
                  {' / '}
                  <span className="text-emerald-600 dark:text-emerald-400">{p.activeCount}</span>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setScriptProfile(p)}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium"
                >
                  <Code2 className="w-3.5 h-3.5" />
                  Script
                </button>
                <button
                  type="button"
                  onClick={() => openEdit(p)}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(p)}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] rounded-lg border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 font-medium"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete
                </button>
              </div>
            </div>
          ))}
          {!loading && profiles.length === 0 && (
            <div className="py-10 px-4 text-center text-xs text-slate-500 dark:text-slate-400">
              <div className="mb-3">No hotspot user profiles configured yet.</div>
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-4 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700"
              >
                <Plus className="w-3.5 h-3.5" />
                Create First Hotspot Profile
              </button>
            </div>
          )}
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-950/40">
                <th className="py-2.5 px-5">Profile Name</th>
                <th className="py-2.5 px-3">Rate Limit (Rx/Tx)</th>
                <th className="py-2.5 px-3">Validity</th>
                <th className="py-2.5 px-3">Expired Mode</th>
                <th className="py-2.5 px-3 text-right">Shared</th>
                <th className="py-2.5 px-3 text-right">Selling Price</th>
                <th className="py-2.5 px-3 text-right">Users / Online</th>
                <th className="py-2.5 px-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {profiles.map((p) => (
                <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="py-3 px-5">
                    <div className="font-semibold text-slate-900 dark:text-white">{p.name}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Pool: {p.addressPool}
                      {p.lockUser ? ' · Lock MAC' : ''}
                      {p.lockServer ? ' · Lock Server' : ''}
                    </div>
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-200">
                    {p.rateLimit || 'Unlimited'}
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-200">
                    {p.validity || '--'}
                  </td>
                  <td className="py-3 px-3 text-slate-600 dark:text-slate-300">
                    {formatExpiredMode(p.expiredMode)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {p.sharedUsers}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums">
                    <div className="font-medium text-slate-900 dark:text-white">
                      {formatCurrency(p.sellingPrice, session.currency)}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Base {formatCurrency(p.price, session.currency)}
                    </div>
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200">
                    {p.userCount} /{' '}
                    <span className="text-emerald-600 dark:text-emerald-400">{p.activeCount}</span>
                  </td>
                  <td className="py-3 px-5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        title="View RouterOS on-login script"
                        onClick={() => setScriptProfile(p)}
                        className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      >
                        <Code2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Edit profile"
                        onClick={() => openEdit(p)}
                        className="p-1.5 rounded-md text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Delete profile"
                        onClick={() => handleDelete(p)}
                        className="p-1.5 rounded-md text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {!loading && profiles.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-500 dark:text-slate-400">
                    <div className="mb-3">No hotspot user profiles configured yet.</div>
                    <button
                      type="button"
                      onClick={openCreate}
                      className="inline-flex items-center gap-1.5 h-8 px-3.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Create First Hotspot Profile
                    </button>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <CreateProfileModal
        open={modalOpen}
        session={session}
        editingProfile={editingProfile}
        onClose={() => setModalOpen(false)}
        onSaved={() => {
          loadProfiles();
          onProfilesChanged();
        }}
      />

      {/* Script Inspector Modal */}
      {scriptProfile && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white truncate pr-2">
                RouterOS Script — {scriptProfile.name}
              </h2>
              <button
                type="button"
                onClick={() => setScriptProfile(null)}
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="font-medium text-slate-700 dark:text-slate-300">on-login</span>
                  <button
                    type="button"
                    onClick={() => copyScript(scriptProfile.onLoginScript, 'login')}
                    className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    {copiedId === 'login' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copiedId === 'login' ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <pre className="p-3 rounded-lg bg-slate-950 text-slate-200 text-[11px] font-mono whitespace-pre-wrap break-all border border-slate-800">
                  {scriptProfile.onLoginScript}
                </pre>
              </div>
              <div>
                <div className="font-medium text-slate-700 dark:text-slate-300 mb-1.5">on-logout</div>
                <pre className="p-3 rounded-lg bg-slate-950 text-slate-200 text-[11px] font-mono whitespace-pre-wrap break-all border border-slate-800">
                  {scriptProfile.onLogoutScript}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
