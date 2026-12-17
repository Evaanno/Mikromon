import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  ArrowRight,
  Cable,
  Eye,
  EyeOff,
  Lock,
  Mail,
  Moon,
  Printer,
  RefreshCw,
  Router,
  ShieldCheck,
  Sun,
  User,
  UserPlus,
} from 'lucide-react';
import { authApi } from '../lib/api';
import type { AuthStatus, AuthUser } from '../types/mikrotik';
import { MOTION_EASE } from './MotionPrimitives';

interface SignInViewProps {
  dark: boolean;
  onToggleDark: () => void;
  sessionNotice?: string | null;
  onAuthenticated: (payload: { token: string; user: AuthUser }) => void;
}

type AuthMode = 'signin' | 'signup';

export function SignInView({
  dark,
  onToggleDark,
  sessionNotice,
  onAuthenticated,
}: SignInViewProps) {
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(true);
  const [authMode, setAuthMode] = useState<AuthMode>('signin');

  const [username, setUsername] = useState('admin');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = async () => {
    setCheckingStatus(true);
    setError(null);
    try {
      const s = await authApi.status();
      setStatus(s);
      if (!s.configured && s.allowSignUp !== false) {
        setAuthMode('signup');
        setUsername('admin');
      } else if (s.usernameHint) {
        setUsername(s.usernameHint);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach authentication service.');
    } finally {
      setCheckingStatus(false);
    }
  };

  useEffect(() => {
    loadStatus();
  }, []);

  const isSetupMode = status ? !status.configured : false;
  const allowSignUp = Boolean(status?.allowSignUp !== false);
  const isSignUpMode = allowSignUp && (isSetupMode || authMode === 'signup');
  const showPasswordConfirmation = isSetupMode || isSignUpMode;

  const switchMode = (nextMode: AuthMode) => {
    setAuthMode(nextMode);
    setError(null);
    setPassword('');
    setConfirmPassword('');
    if (nextMode === 'signup') {
      setUsername(isSetupMode ? 'admin' : '');
    } else if (status?.usernameHint) {
      setUsername(status.usernameHint);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      if (isSetupMode) {
        if (password !== confirmPassword) {
          setError('Passwords do not match.');
          setSubmitting(false);
          return;
        }
        const res = await authApi.setup({
          username: username.trim(),
          displayName: displayName.trim() || undefined,
          email: email.trim() || undefined,
          password,
          confirmPassword,
        });
        onAuthenticated(res);
      } else if (isSignUpMode) {
        if (password !== confirmPassword) {
          setError('Passwords do not match.');
          setSubmitting(false);
          return;
        }
        const res = await authApi.signup({
          username: username.trim(),
          displayName: displayName.trim() || undefined,
          email: email.trim() || undefined,
          password,
          confirmPassword,
        });
        onAuthenticated(res);
      } else {
        const res = await authApi.login({
          username: username.trim(),
          password,
        });
        onAuthenticated(res);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isSignUpMode
            ? 'Admin sign up failed.'
            : 'Sign in failed.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-transparent text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Header */}
      <header className="h-14 px-4 sm:px-6 bg-white/85 dark:bg-slate-900/85 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between gap-4 sticky top-0 z-30">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center shadow-xs transition-transform duration-200 hover:scale-105">
            <Router className="w-4 h-4" />
          </div>
          <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
            MikroMon
          </span>
        </div>

        <button
          type="button"
          onClick={onToggleDark}
          className="inline-flex items-center justify-center gap-2 min-h-[40px] sm:min-h-[34px] px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/80 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 hover:border-slate-300 dark:hover:border-slate-600 transition-all duration-150 whitespace-nowrap shrink-0"
        >
          {dark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          {dark ? 'Light' : 'Dark'}
        </button>
      </header>

      {/* Main Content */}
      <main className="flex-1 flex items-center justify-center px-4 sm:px-6 py-8 sm:py-12">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          {/* Left Column: Workflow & Platform Highlights */}
          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.28, ease: MOTION_EASE }}
            className="lg:col-span-6 space-y-6"
          >
            <div className="space-y-3">
              <div className="inline-flex items-center gap-2 text-xs font-medium text-blue-600 dark:text-blue-400">
                <ShieldCheck className="w-4 h-4" />
                <span>ISP Hotspot &amp; PPPoE Control Console</span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white leading-tight [text-wrap:balance]">
                {isSignUpMode
                  ? 'Admin Sign Up — Create Your Account'
                  : 'Sign In to Manage Your MikroTik Routers'}
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed max-w-lg">
                {isSignUpMode
                  ? 'Register an administrator account to go straight to the Add Router workspace, generate vouchers into revenue, and track first-activation day & month income.'
                  : 'Sign in to access the Add Router workspace, connect MikroTik RouterOS (v5, v6, or v7) devices, print custom hotspot vouchers, and monitor live bandwidth.'}
              </p>
            </div>

            {/* Step Progression Strip */}
            <div className="grid grid-cols-3 gap-2.5">
              <motion.div
                whileHover={{ y: -2 }}
                transition={{ duration: 0.16, ease: MOTION_EASE }}
                className="p-3 rounded-xl border border-blue-200 dark:border-blue-900/70 bg-blue-50/80 dark:bg-blue-950/40 backdrop-blur-xs transition-colors hover:border-blue-400 dark:hover:border-blue-700 hover:shadow-xs"
              >
                <div className="text-[11px] font-mono font-semibold text-blue-600 dark:text-blue-400">
                  STEP 01
                </div>
                <div className="text-xs font-semibold text-slate-900 dark:text-white mt-0.5">
                  {isSignUpMode ? 'Admin Sign Up' : 'Admin Sign In'}
                </div>
              </motion.div>
              <motion.div
                whileHover={{ y: -2 }}
                transition={{ duration: 0.16, ease: MOTION_EASE }}
                className="p-3 rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white/85 dark:bg-slate-900/85 backdrop-blur-xs transition-colors hover:border-slate-300 dark:hover:border-slate-700 hover:shadow-xs"
              >
                <div className="text-[11px] font-mono font-semibold text-slate-400">STEP 02</div>
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                  Add Router
                </div>
              </motion.div>
              <motion.div
                whileHover={{ y: -2 }}
                transition={{ duration: 0.16, ease: MOTION_EASE }}
                className="p-3 rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white/85 dark:bg-slate-900/85 backdrop-blur-xs transition-colors hover:border-slate-300 dark:hover:border-slate-700 hover:shadow-xs"
              >
                <div className="text-[11px] font-mono font-semibold text-slate-400">STEP 03</div>
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                  Manage Network
                </div>
              </motion.div>
            </div>

            {/* Capability Highlights */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <motion.div
                whileHover={{ y: -3 }}
                transition={{ duration: 0.18, ease: MOTION_EASE }}
                className="p-3.5 rounded-xl bg-white/88 dark:bg-slate-900/88 backdrop-blur-xs border border-slate-200/90 dark:border-slate-800/90 transition-colors hover:border-slate-300 dark:hover:border-slate-700 hover:shadow-sm"
              >
                <Printer className="w-4 h-4 text-blue-600 dark:text-blue-400 mb-2" />
                <div className="text-xs font-semibold text-slate-900 dark:text-white">
                  Voucher Studio
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Custom templates, ISP logo stamps, PNG &amp; PDF exports
                </p>
              </motion.div>
              <motion.div
                whileHover={{ y: -3 }}
                transition={{ duration: 0.18, ease: MOTION_EASE }}
                className="p-3.5 rounded-xl bg-white/88 dark:bg-slate-900/88 backdrop-blur-xs border border-slate-200/90 dark:border-slate-800/90 transition-colors hover:border-slate-300 dark:hover:border-slate-700 hover:shadow-sm"
              >
                <Cable className="w-4 h-4 text-emerald-600 dark:text-emerald-400 mb-2" />
                <div className="text-xs font-semibold text-slate-900 dark:text-white">
                  Full PPPoE &amp; Hotspot
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Secrets, profiles, MAC cookies, and DNS detection
                </p>
              </motion.div>
              <motion.div
                whileHover={{ y: -3 }}
                transition={{ duration: 0.18, ease: MOTION_EASE }}
                className="p-3.5 rounded-xl bg-white/88 dark:bg-slate-900/88 backdrop-blur-xs border border-slate-200/90 dark:border-slate-800/90 transition-colors hover:border-slate-300 dark:hover:border-slate-700 hover:shadow-sm"
              >
                <Activity className="w-4 h-4 text-amber-600 dark:text-amber-400 mb-2" />
                <div className="text-xs font-semibold text-slate-900 dark:text-white">
                  Auto WAN &amp; Revenue
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Generated voucher revenue &amp; first-activation income
                </p>
              </motion.div>
            </div>
          </motion.div>

          {/* Right Column: Sign In / Admin Sign Up Form */}
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, delay: 0.06, ease: MOTION_EASE }}
            className="lg:col-span-6"
          >
            <div className="bg-white/92 dark:bg-slate-900/92 backdrop-blur-md border border-slate-200/90 dark:border-slate-800/90 rounded-2xl p-5 sm:p-7 shadow-sm transition-colors duration-200 hover:border-slate-300 dark:hover:border-slate-700 hover:shadow-md">
              {/* Sign In / Sign Up Mode Switcher */}
              {allowSignUp && !checkingStatus && (
                <div className="grid grid-cols-2 p-1 mb-5 rounded-xl bg-slate-100/90 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
                  <button
                    type="button"
                    onClick={() => switchMode('signin')}
                    className={`relative min-h-[38px] rounded-lg text-xs font-semibold transition-colors duration-150 ${
                      !isSignUpMode
                        ? 'text-slate-900 dark:text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {!isSignUpMode && (
                      <motion.span
                        layoutId="auth-mode-pill"
                        transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                        className="absolute inset-0 rounded-lg bg-white dark:bg-slate-900 shadow-xs"
                        aria-hidden="true"
                      />
                    )}
                    <span className="relative z-10">Admin Sign In</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => switchMode('signup')}
                    className={`relative min-h-[38px] rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors duration-150 ${
                      isSignUpMode
                        ? 'text-slate-900 dark:text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {isSignUpMode && (
                      <motion.span
                        layoutId="auth-mode-pill"
                        transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                        className="absolute inset-0 rounded-lg bg-white dark:bg-slate-900 shadow-xs"
                        aria-hidden="true"
                      />
                    )}
                    <UserPlus className="relative z-10 w-3.5 h-3.5" />
                    <span className="relative z-10">Admin Sign Up</span>
                  </button>
                </div>
              )}

              <div className="pb-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                <div>
                  <h2 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-white">
                    {checkingStatus
                      ? 'Checking Server Status...'
                      : isSetupMode
                        ? 'Admin Sign Up (First-Run Setup)'
                        : isSignUpMode
                          ? 'Admin Sign Up'
                          : 'Admin Sign In'}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {isSetupMode
                      ? 'Create your primary administrator account to unlock router management.'
                      : isSignUpMode
                        ? 'Register a new administrator account and go straight to Add Router.'
                        : 'After signing in, you will go directly to the Add Router page.'}
                  </p>
                </div>
                <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                  {isSignUpMode ? <UserPlus className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
                </div>
              </div>

              <AnimatePresence>
                {sessionNotice && (
                  <motion.div
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.16 }}
                    className="mt-4 p-3 rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-800 dark:text-amber-300"
                  >
                    {sessionNotice}
                  </motion.div>
                )}
              </AnimatePresence>

              <AnimatePresence>
                {error && (
                  <motion.div
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.16 }}
                    className="mt-4 p-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300"
                  >
                    {error}
                  </motion.div>
                )}
              </AnimatePresence>

              {checkingStatus ? (
                <div className="py-12 flex flex-col items-center justify-center gap-2.5 text-xs text-slate-500 dark:text-slate-400">
                  <RefreshCw className="w-5 h-5 animate-spin text-blue-600" />
                  <span>Verifying authentication status...</span>
                </div>
              ) : (
                <form onSubmit={handleSubmit} className="mt-5 space-y-4 text-xs">
                  <AnimatePresence initial={false}>
                    {isSignUpMode && (
                      <motion.div
                        key="signup-identity-fields"
                        initial={{ opacity: 0, y: -8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -6 }}
                        transition={{ duration: 0.2, ease: MOTION_EASE }}
                        className="grid grid-cols-1 sm:grid-cols-2 gap-3"
                      >
                        <div>
                          <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                            Full Name / Display Name
                          </label>
                          <div className="relative">
                            <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              type="text"
                              autoComplete="name"
                              value={displayName}
                              onChange={(e) => setDisplayName(e.target.value)}
                              placeholder="Optional display name"
                              className="w-full h-11 sm:h-10 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white hover:border-slate-300 dark:hover:border-slate-600 focus:outline-none focus:ring-2 focus:ring-blue-500 transition-colors"
                            />
                          </div>
                        </div>

                        <div>
                          <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                            Email Address
                          </label>
                          <div className="relative">
                            <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              type="email"
                              autoComplete="email"
                              value={email}
                              onChange={(e) => setEmail(e.target.value)}
                              placeholder="operator@isp.local"
                              className="w-full h-11 sm:h-10 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white hover:border-slate-300 dark:hover:border-slate-600 focus:outline-none focus:ring-2 focus:ring-blue-500 transition-colors"
                            />
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Username
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        required
                        type="text"
                        autoComplete="username"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder={isSignUpMode ? 'Choose a username (e.g. operator1)' : 'admin'}
                        className="w-full h-11 sm:h-10 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono hover:border-slate-300 dark:hover:border-slate-600 focus:outline-none focus:ring-2 focus:ring-blue-500 transition-colors"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      {showPasswordConfirmation ? 'Create Password' : 'Password'}
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        required
                        type={showPassword ? 'text' : 'password'}
                        autoComplete={showPasswordConfirmation ? 'new-password' : 'current-password'}
                        minLength={showPasswordConfirmation ? 6 : 1}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={
                          showPasswordConfirmation ? 'Minimum 6 characters' : 'Enter your password'
                        }
                        className="w-full h-11 sm:h-10 pl-9 pr-10 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono hover:border-slate-300 dark:hover:border-slate-600 focus:outline-none focus:ring-2 focus:ring-blue-500 transition-colors"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      >
                        {showPassword ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  <AnimatePresence initial={false}>
                    {showPasswordConfirmation && (
                      <motion.div
                        key="confirm-password-field"
                        initial={{ opacity: 0, y: -8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -6 }}
                        transition={{ duration: 0.2, ease: MOTION_EASE }}
                      >
                        <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                          Confirm Password
                        </label>
                        <div className="relative">
                          <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            required
                            type={showPassword ? 'text' : 'password'}
                            autoComplete="new-password"
                            minLength={6}
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            placeholder="Re-enter password"
                            className="w-full h-11 sm:h-10 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono hover:border-slate-300 dark:hover:border-slate-600 focus:outline-none focus:ring-2 focus:ring-blue-500 transition-colors"
                          />
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <motion.button
                    whileTap={{ scale: 0.985 }}
                    type="submit"
                    disabled={submitting}
                    className="w-full min-h-[44px] px-4 rounded-lg bg-blue-600 text-white hover:bg-blue-700 hover:shadow-md hover:shadow-blue-600/20 font-medium inline-flex items-center justify-center gap-2 transition-all duration-150 disabled:opacity-60"
                  >
                    {submitting
                      ? isSignUpMode
                        ? 'Creating Admin Account...'
                        : 'Signing In...'
                      : isSignUpMode
                        ? 'Sign Up & Go to Add Router'
                        : 'Sign In & Go to Add Router'}
                    <ArrowRight className="w-4 h-4" />
                  </motion.button>

                  {allowSignUp && !isSetupMode && (
                    <div className="text-center pt-1">
                      {authMode === 'signin' ? (
                        <button
                          type="button"
                          onClick={() => switchMode('signup')}
                          className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          Need a new admin account? Admin Sign Up here
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => switchMode('signin')}
                          className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          Already have an admin account? Back to Sign In
                        </button>
                      )}
                    </div>
                  )}

                  <p className="text-[11px] text-slate-500 dark:text-slate-400 text-center">
                    {showPasswordConfirmation
                      ? 'Passwords are salted and scrypt-hashed on the server before saving.'
                      : 'Protected server session · RouterOS credentials stay server-side.'}
                  </p>
                </form>
              )}
            </div>
          </motion.div>
        </div>
      </main>
    </div>
  );
}
