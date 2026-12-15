import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, X } from 'lucide-react';
import { mikrotikApi } from '../lib/api';
import { formatExpiredMode } from '../lib/format';
import type { ExpiredMode, HotspotProfile, RouterSession } from '../types/mikrotik';

export interface ProfileFormState {
  id?: string;
  name: string;
  addressPool: string;
  sharedUsers: number;
  rxLimit: string;
  txLimit: string;
  burstRx: string;
  burstTx: string;
  parentQueue: string;
  expiredMode: ExpiredMode;
  validity: string;
  price: number;
  sellingPrice: number;
  lockUser: boolean;
  lockServer: boolean;
}

const DEFAULT_FORM: ProfileFormState = {
  name: '',
  addressPool: 'hs-pool-1',
  sharedUsers: 1,
  rxLimit: '10M',
  txLimit: '10M',
  burstRx: '',
  burstTx: '',
  parentQueue: 'Hotspot-Master',
  expiredMode: 'remc',
  validity: '1d',
  price: 2.5,
  sellingPrice: 3.5,
  lockUser: true,
  lockServer: false,
};

function parseRateLimit(rateLimit: string) {
  const parts = rateLimit.trim().split(/\s+/);
  const [rx = '5M', tx = rx] = (parts[0] || '').split('/');
  const [burstRx = '', burstTx = burstRx] = (parts[1] || '').split('/');
  return { rx, tx, burstRx, burstTx };
}

function buildRateLimitString(f: ProfileFormState): string {
  const base = `${f.rxLimit.trim() || '5M'}/${f.txLimit.trim() || '5M'}`;
  if (f.burstRx.trim() && f.burstTx.trim()) {
    return `${base} ${f.burstRx.trim()}/${f.burstTx.trim()} ${base} 15/15`;
  }
  return base;
}

export function previewOnLoginScript(f: ProfileFormState): string {
  const modeLabel = formatExpiredMode(f.expiredMode);
  const lockCmd = f.lockUser
    ? ':local mac $"mac-address"; /ip hotspot user set mac-address=$mac [find where name=$user]; '
    : '';
  const serverCmd = f.lockServer
    ? '/ip hotspot user set server=$interface [find where name=$user]; '
    : '';
  const recordCmd =
    f.expiredMode === 'remc' || f.expiredMode === 'ntfc'
      ? `:local price "${f.sellingPrice}"; /system script add name=("mikhmon-" . $user . "-" . $date) source=$price comment="mikhmon"; `
      : '';
  const expireAction =
    f.expiredMode === 'rem' || f.expiredMode === 'remc'
      ? '/ip hotspot user remove [find where name=$user];'
      : '/ip hotspot user set comment="EXPIRED" [find where name=$user];';

  return (
    `:put (",${modeLabel},${f.price},${f.validity || '1d'},${f.sellingPrice},"); ` +
    `:local date [/system clock get date]; :local time [/system clock get time]; ` +
    `${lockCmd}${serverCmd}${recordCmd}` +
    `:if ([/system scheduler find name=$user]="") do={ ` +
    `/system scheduler add name=$user interval=${f.validity || '1d'} on-event="${expireAction} /system scheduler remove [find name=$user]" ` +
    `comment=("Mikhmon-${f.name || 'Profile'}") }`
  );
}

interface CreateProfileModalProps {
  open: boolean;
  session: RouterSession;
  editingProfile: HotspotProfile | null;
  onClose: () => void;
  onSaved: (createdOrUpdatedName: string) => void;
}

export function CreateProfileModal({
  open,
  session,
  editingProfile,
  onClose,
  onSaved,
}: CreateProfileModalProps) {
  const [form, setForm] = useState<ProfileFormState>(DEFAULT_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (editingProfile) {
      const parsed = parseRateLimit(editingProfile.rateLimit);
      setForm({
        id: editingProfile.id,
        name: editingProfile.name,
        addressPool: editingProfile.addressPool,
        sharedUsers: editingProfile.sharedUsers,
        rxLimit: parsed.rx,
        txLimit: parsed.tx,
        burstRx: parsed.burstRx,
        burstTx: parsed.burstTx,
        parentQueue: editingProfile.parentQueue,
        expiredMode: editingProfile.expiredMode,
        validity: editingProfile.validity,
        price: editingProfile.price,
        sellingPrice: editingProfile.sellingPrice,
        lockUser: editingProfile.lockUser,
        lockServer: editingProfile.lockServer,
      });
    } else {
      setForm(DEFAULT_FORM);
    }
  }, [open, editingProfile]);

  const generatedPreview = useMemo(() => previewOnLoginScript(form), [form]);

  if (!open) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const name = form.name.trim();
      const payload = {
        name,
        addressPool: form.addressPool.trim() || 'none',
        sharedUsers: form.sharedUsers,
        rateLimit: buildRateLimitString(form),
        parentQueue: form.parentQueue.trim() || 'none',
        expiredMode: form.expiredMode,
        validity: form.validity.trim() || '1d',
        price: Number(form.price) || 0,
        sellingPrice: Number(form.sellingPrice) || 0,
        lockUser: form.lockUser,
        lockServer: form.lockServer,
        onLoginScript: previewOnLoginScript(form),
      };
      if (form.id) {
        await mikrotikApi.updateProfile(session.id, form.id, payload);
      } else {
        await mikrotikApi.createProfile(session.id, payload);
      }
      onSaved(name);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save hotspot profile');
    } finally {
      setSaving(false);
    }
  };

  const copyScript = async () => {
    await navigator.clipboard.writeText(generatedPreview);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 backdrop-blur-xs">
      <div className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="px-5 sm:px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white truncate pr-2">
            {form.id ? `Edit Hotspot Profile: ${form.name}` : 'Create Hotspot User Profile'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-5 sm:p-6 overflow-y-auto space-y-4 text-xs">
          {error && (
            <div className="p-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Profile Name
              </label>
              <input
                required
                type="text"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="e.g. 1-Day-10M"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Address Pool
              </label>
              <input
                type="text"
                value={form.addressPool}
                onChange={(e) => setForm({ ...form, addressPool: e.target.value })}
                placeholder="hs-pool-1"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Rate Limit Rx / Tx (Upload / Download)
              </label>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={form.rxLimit}
                  onChange={(e) => setForm({ ...form, rxLimit: e.target.value })}
                  placeholder="10M"
                  className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <input
                  type="text"
                  value={form.txLimit}
                  onChange={(e) => setForm({ ...form, txLimit: e.target.value })}
                  placeholder="10M"
                  className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Optional Burst Rx / Tx
              </label>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={form.burstRx}
                  onChange={(e) => setForm({ ...form, burstRx: e.target.value })}
                  placeholder="e.g. 20M"
                  className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <input
                  type="text"
                  value={form.burstTx}
                  onChange={(e) => setForm({ ...form, burstTx: e.target.value })}
                  placeholder="e.g. 20M"
                  className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Expired Mode (Mikhmon Scheduler)
              </label>
              <select
                value={form.expiredMode}
                onChange={(e) => setForm({ ...form, expiredMode: e.target.value as ExpiredMode })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="remc">Remove &amp; Record</option>
                <option value="rem">Remove Only</option>
                <option value="ntfc">Notice &amp; Record</option>
                <option value="ntf">Notice Only</option>
              </select>
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Validity Duration (e.g. 1h, 6h, 1d, 7d, 30d)
              </label>
              <input
                required
                type="text"
                value={form.validity}
                onChange={(e) => setForm({ ...form, validity: e.target.value })}
                placeholder="1d"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Base Price / Selling Price ({session.currency})
              </label>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={form.price}
                  onChange={(e) => setForm({ ...form, price: Number(e.target.value) })}
                  className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={form.sellingPrice}
                  onChange={(e) => setForm({ ...form, sellingPrice: Number(e.target.value) })}
                  className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Shared Users &amp; Parent Queue
              </label>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  min="1"
                  max="100"
                  value={form.sharedUsers}
                  onChange={(e) => setForm({ ...form, sharedUsers: Number(e.target.value) })}
                  className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <input
                  type="text"
                  value={form.parentQueue}
                  onChange={(e) => setForm({ ...form, parentQueue: e.target.value })}
                  placeholder="none"
                  className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6 pt-1">
            <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={form.lockUser}
                onChange={(e) => setForm({ ...form, lockUser: e.target.checked })}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              Lock User to First MAC Address
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={form.lockServer}
                onChange={(e) => setForm({ ...form, lockServer: e.target.checked })}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              Lock to Hotspot Server Interface
            </label>
          </div>

          <div className="pt-2">
            <div className="flex items-center justify-between mb-1.5">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Auto-Generated RouterOS on-login Script
              </span>
              <button
                type="button"
                onClick={copyScript}
                className="inline-flex items-center gap-1 text-[11px] text-blue-600 dark:text-blue-400 hover:underline"
              >
                {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {copied ? 'Copied' : 'Copy Script'}
              </button>
            </div>
            <pre className="p-3 rounded-lg bg-slate-950 text-slate-200 text-[11px] font-mono whitespace-pre-wrap break-all border border-slate-800">
              {generatedPreview}
            </pre>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] sm:min-h-[36px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] sm:min-h-[36px] px-5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-medium disabled:opacity-60"
            >
              {saving ? 'Saving...' : form.id ? 'Save Profile' : 'Create Hotspot Profile'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
