import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  ShieldCheck,
  User,
  UserCog,
  X,
} from 'lucide-react';
import { authApi, setAuthToken } from '../lib/api';
import type { AuthUser } from '../types/mikrotik';
import { MotionModal } from './MotionPrimitives';

interface AdminProfileModalProps {
  open: boolean;
  initialTab?: 'profile' | 'password';
  user: AuthUser;
  onClose: () => void;
  onUserUpdated: (user: AuthUser) => void;
}

export function AdminProfileModal({
  open,
  initialTab = 'profile',
  user,
  onClose,
  onUserUpdated,
}: AdminProfileModalProps) {
  const [activeTab, setActiveTab] = useState<'profile' | 'password'>(initialTab);
  const [profile, setProfile] = useState<AuthUser>(user);
  const [username, setUsername] = useState(user.username);
  const [displayName, setDisplayName] = useState(user.displayName || user.username);
  const [email, setEmail] = useState(user.email || '');
  const [roleTitle, setRoleTitle] = useState(user.roleTitle || 'Administrator');

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setActiveTab(initialTab);
    setError(null);
    setNotice(null);
    setCurrentPassword('');
    setNewPassword('');
    setConfirmNewPassword('');

    let cancelled = false;
    setLoading(true);
    authApi
      .me()
      .then((res) => {
        if (cancelled) return;
        const fresh = res.user;
        setProfile(fresh);
        setUsername(fresh.username);
        setDisplayName(fresh.displayName || fresh.username);
        setEmail(fresh.email || '');
        setRoleTitle(fresh.roleTitle || 'Administrator');
      })
      .catch(() => {
        if (cancelled) return;
        setProfile(user);
        setUsername(user.username);
        setDisplayName(user.displayName || user.username);
        setEmail(user.email || '');
        setRoleTitle(user.roleTitle || 'Administrator');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, initialTab, user]);

  const initials =
    (displayName || username || 'A')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || '')
      .join('') || 'A';

  const usernameChanged = username.trim() !== profile.username;
  const passwordChanged = newPassword.length > 0;
  const credentialsChanged = usernameChanged || passwordChanged;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (activeTab === 'password') {
      if (!currentPassword) {
        setError('Please enter your current password.');
        return;
      }
      if (newPassword.length < 6) {
        setError('New password must be at least 6 characters.');
        return;
      }
      if (newPassword !== confirmNewPassword) {
        setError('New password and confirmation do not match.');
        return;
      }
    } else if (newPassword && newPassword !== confirmNewPassword) {
      setError('New password and confirmation do not match.');
      return;
    }

    setSaving(true);
    try {
      const res = await authApi.updateProfile({
        username: username.trim(),
        displayName: displayName.trim(),
        email: email.trim(),
        roleTitle: roleTitle.trim(),
        ...(credentialsChanged || activeTab === 'password' ? { currentPassword } : {}),
        ...(newPassword ? { newPassword, confirmNewPassword } : {}),
      });
      if (res.token) {
        setAuthToken(res.token);
      }
      setProfile(res.user);
      onUserUpdated(res.user);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setNotice(
        activeTab === 'password' || passwordChanged
          ? 'Admin password updated successfully.'
          : 'Admin profile settings updated.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update admin settings');
    } finally {
      setSaving(false);
    }
  };

  return (
    <MotionModal
      open={open}
      onBackdropClick={onClose}
      backdropClassName="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 backdrop-blur-xs"
      panelClassName="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl overflow-hidden max-h-[92vh] flex flex-col shadow-2xl"
    >
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              {activeTab === 'password' ? (
                <KeyRound className="w-4 h-4" />
              ) : (
                <UserCog className="w-4 h-4" />
              )}
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                {activeTab === 'password' ? 'Admin Password Change' : 'Admin Profile Settings'}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Manage administrator identity, contact info, and password change settings
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close admin settings"
            className="min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-5 text-xs">
          {/* Tab Switcher: Profile Details vs Password Settings */}
          <div className="grid grid-cols-2 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
            <button
              type="button"
              onClick={() => {
                setActiveTab('profile');
                setError(null);
                setNotice(null);
              }}
              className={`relative min-h-[36px] rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors duration-150 ${
                activeTab === 'profile'
                  ? 'text-slate-900 dark:text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {activeTab === 'profile' && (
                <motion.span
                  layoutId="admin-modal-tab"
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  className="absolute inset-0 rounded-lg bg-white dark:bg-slate-900 shadow-xs"
                  aria-hidden="true"
                />
              )}
              <UserCog className="relative z-10 w-3.5 h-3.5" />
              <span className="relative z-10">Profile Details</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('password');
                setError(null);
                setNotice(null);
              }}
              className={`relative min-h-[36px] rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors duration-150 ${
                activeTab === 'password'
                  ? 'text-slate-900 dark:text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {activeTab === 'password' && (
                <motion.span
                  layoutId="admin-modal-tab"
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  className="absolute inset-0 rounded-lg bg-white dark:bg-slate-900 shadow-xs"
                  aria-hidden="true"
                />
              )}
              <KeyRound className="relative z-10 w-3.5 h-3.5" />
              <span className="relative z-10">Password Change</span>
            </button>
          </div>

          {/* Summary Card */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-full bg-blue-600 text-white font-semibold text-sm flex items-center justify-center shrink-0">
              {initials}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                {displayName || username}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate flex flex-wrap items-center gap-1.5 mt-0.5">
                <span className="font-mono">@{username}</span>
                <span>·</span>
                <span>{roleTitle || 'Administrator'}</span>
              </div>
            </div>
            {loading && <span className="text-[11px] text-slate-400 shrink-0">Syncing...</span>}
          </div>

          {error && (
            <div className="p-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {notice && (
            <div className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          {/* Profile Info Tab */}
          {activeTab === 'profile' && (
            <div className="space-y-3">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                Profile Identity
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Display Name
                  </label>
                  <div className="relative">
                    <User className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="ISP Admin"
                      className="w-full h-10 sm:h-9 pl-8 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Role / Title
                  </label>
                  <input
                    type="text"
                    value={roleTitle}
                    onChange={(e) => setRoleTitle(e.target.value)}
                    placeholder="Network Administrator"
                    className="w-full h-10 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Sign-In Username
                  </label>
                  <input
                    required
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="w-full h-10 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Contact Email
                  </label>
                  <div className="relative">
                    <Mail className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="admin@isp.local"
                      className="w-full h-10 sm:h-9 pl-8 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                    />
                  </div>
                </div>
              </div>

              {usernameChanged && (
                <div className="pt-2">
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Current Password{' '}
                    <span className="text-slate-400 font-normal">
                      (required to confirm username change)
                    </span>
                  </label>
                  <input
                    type={showPasswords ? 'text' : 'password'}
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="Enter current password"
                    autoComplete="current-password"
                    className="w-full h-10 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                </div>
              )}
            </div>
          )}

          {/* Security & Password Tab */}
          {activeTab === 'password' && (
            <div className="space-y-3.5">
              <div className="flex items-center justify-between">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5" />
                  Update Admin Sign-In Password
                </div>
                <button
                  type="button"
                  onClick={() => setShowPasswords((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  {showPasswords ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  {showPasswords ? 'Hide' : 'Show'}
                </button>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Current Password
                </label>
                <input
                  type={showPasswords ? 'text' : 'password'}
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Enter your current password"
                  autoComplete="current-password"
                  className="w-full h-10 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    New Password
                  </label>
                  <input
                    type={showPasswords ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    autoComplete="new-password"
                    className="w-full h-10 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Confirm New Password
                  </label>
                  <input
                    type={showPasswords ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    placeholder="Re-enter new password"
                    autoComplete="new-password"
                    className="w-full h-10 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                  />
                </div>
              </div>

              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Changing your admin password immediately revokes all older sessions and issues a new token.
              </p>
            </div>
          )}

          {(profile.createdAt || profile.updatedAt) && (
            <div className="text-[11px] text-slate-400 dark:text-slate-500 flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
              {profile.createdAt && (
                <span>Created: {new Date(profile.createdAt).toLocaleDateString()}</span>
              )}
              {profile.updatedAt && (
                <span>Updated: {new Date(profile.updatedAt).toLocaleString()}</span>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] sm:min-h-[36px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[40px] sm:min-h-[36px] px-5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-medium disabled:opacity-60 transition-colors"
            >
              {saving
                ? 'Saving...'
                : activeTab === 'password'
                  ? 'Update Password'
                  : 'Save Profile'}
            </button>
          </div>
        </form>
    </MotionModal>
  );
}
