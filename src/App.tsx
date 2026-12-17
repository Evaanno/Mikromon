import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  BarChart3,
  Cable,
  Database,
  Gauge,
  KeyRound,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  MoreHorizontal,
  Network,
  Plus,
  Printer,
  Radio,
  Router,
  ShieldCheck,
  Sliders,
  Sun,
  UserCog,
  Users,
  X,
} from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { ActiveSessionsView } from './components/ActiveSessionsView';
import { AdminProfileModal } from './components/AdminProfileModal';
import { BandwidthMonitorView } from './components/BandwidthMonitorView';
import { CreateProfileModal } from './components/CreateProfileModal';
import { DashboardView } from './components/DashboardView';
import { HotspotUsersView } from './components/HotspotUsersView';
import { IpPoolMonitorView } from './components/IpPoolMonitorView';
import { MOTION_EASE, PageTransition } from './components/MotionPrimitives';
import { NetworkClientsView, type NetworkClientTab } from './components/NetworkClientsView';
import { OvpnManagementView } from './components/OvpnManagementView';
import { PppoeManagementView } from './components/PppoeManagementView';
import { QueueManagerView } from './components/QueueManagerView';
import { RouterGateView } from './components/RouterGateView';
import { RouterSessionsView } from './components/RouterSessionsView';
import { SalesReportView } from './components/SalesReportView';
import { SignInView } from './components/SignInView';
import { UserProfilesView } from './components/UserProfilesView';
import { VoucherStudioView } from './components/VoucherStudioView';
import { WaveBackground } from './components/WaveBackground';
import { authApi, mikrotikApi, onUnauthorized, setAuthToken } from './lib/api';
import type {
  AuthUser,
  HotspotUser,
  RouterInterface,
  RouterOverview,
  RouterSession,
  SystemResource,
  TrafficSample,
} from './types/mikrotik';

type NavTab =
  | 'dashboard'
  | 'profiles'
  | 'users'
  | 'active'
  | 'pppoe'
  | 'ovpn'
  | 'vouchers'
  | 'bandwidth'
  | 'queues'
  | 'network'
  | 'pools'
  | 'reports'
  | 'sessions';

const NAV_ITEMS: Array<{ id: NavTab; label: string; shortLabel: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Dashboard', shortLabel: 'Home', icon: LayoutDashboard },
  { id: 'profiles', label: 'Hotspot Profiles', shortLabel: 'Profiles', icon: Layers },
  { id: 'users', label: 'Hotspot Users', shortLabel: 'Users', icon: Users },
  { id: 'active', label: 'Active Sessions', shortLabel: 'Online', icon: Radio },
  { id: 'pppoe', label: 'PPPoE Manager', shortLabel: 'PPPoE', icon: Cable },
  { id: 'ovpn', label: 'OpenVPN Manager', shortLabel: 'OVPN', icon: ShieldCheck },
  { id: 'vouchers', label: 'Voucher Studio', shortLabel: 'Vouchers', icon: Printer },
  { id: 'bandwidth', label: 'Bandwidth Monitor', shortLabel: 'Traffic', icon: Activity },
  { id: 'queues', label: 'Queue Manager', shortLabel: 'Queues', icon: Gauge },
  { id: 'network', label: 'Network & MAC Cookies', shortLabel: 'Network', icon: Network },
  { id: 'pools', label: 'IP Pool Tracker', shortLabel: 'IP Pools', icon: Database },
  { id: 'reports', label: 'Sales Report', shortLabel: 'Sales', icon: BarChart3 },
  { id: 'sessions', label: 'Router Settings', shortLabel: 'Routers', icon: Sliders },
];

const MOBILE_PRIMARY_TABS: NavTab[] = ['dashboard', 'profiles', 'users', 'vouchers'];

export default function App() {
  const [dark, setDark] = useState<boolean>(() => {
    try {
      return localStorage.getItem('mikromon_theme') === 'dark';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    try {
      localStorage.setItem('mikromon_theme', dark ? 'dark' : 'light');
    } catch {
      // ignore storage failure
    }
  }, [dark]);

  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [networkTab, setNetworkTab] = useState<NetworkClientTab>('bindings');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [sessions, setSessions] = useState<RouterSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [overview, setOverview] = useState<RouterOverview | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  const [interfaces, setInterfaces] = useState<RouterInterface[]>([]);
  const [interfaceHistory, setInterfaceHistory] = useState<
    Record<string, Array<{ rx: number; tx: number }>>
  >({});
  const [selectedInterface, setSelectedInterface] = useState<string>('ether1');
  const [detectingWan, setDetectingWan] = useState(false);
  const [savingWan, setSavingWan] = useState(false);
  const [samples, setSamples] = useState<TrafficSample[]>([]);
  const [isPolling, setIsPolling] = useState(true);
  const [pollIntervalMs, setPollIntervalMs] = useState(1000);
  const [resourcesAutoRefresh, setResourcesAutoRefresh] = useState(true);
  const [resourceLastUpdated, setResourceLastUpdated] = useState<string | null>(null);
  const trafficPollInFlightRef = useRef(false);
  const resourcePollInFlightRef = useRef(false);

  const [printSelection, setPrintSelection] = useState<HotspotUser[] | null>(null);
  const [createProfileOpen, setCreateProfileOpen] = useState(false);
  const [adminProfileOpen, setAdminProfileOpen] = useState(false);
  const [adminModalTab, setAdminModalTab] = useState<'profile' | 'password'>('profile');
  const [profileRefreshKey, setProfileRefreshKey] = useState(0);

  const selectRouterSession = useCallback((id: string | null) => {
    setActiveSessionId(id);
    try {
      if (id) {
        localStorage.setItem('mikromon_active_session', id);
      } else {
        localStorage.removeItem('mikromon_active_session');
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const currentSession = activeSessionId
    ? sessions.find((s) => s.id === activeSessionId) || null
    : null;

  const loadSessions = useCallback(async () => {
    if (!authUser) return;
    try {
      const res = await mikrotikApi.listSessions();
      setSessions(res.sessions);
      setActiveSessionId((prev) => {
        if (!prev) return null;
        if (res.sessions.some((s) => s.id === prev)) return prev;
        try {
          localStorage.removeItem('mikromon_active_session');
        } catch {
          // ignore storage failure
        }
        return null;
      });
    } catch {
      // ignore
    }
  }, [authUser]);

  const loadOverview = useCallback(async (sessionId: string, silent = false) => {
    if (!silent) setOverviewLoading(true);
    try {
      const data = await mikrotikApi.getOverview(sessionId);
      setOverview(data);
      const ifaces = Array.isArray(data?.interfaces) ? data.interfaces : [];
      setInterfaces(ifaces);
      if (ifaces.length > 0) {
        setSelectedInterface((prev) => {
          if (prev && prev !== 'auto' && ifaces.some((i) => i.name === prev)) {
            return prev;
          }
          if (data?.detectedWanInterface && ifaces.some((i) => i.name === data.detectedWanInterface)) {
            return data.detectedWanInterface;
          }
          return ifaces[0].name;
        });
      }
      if (data?.detectedDnsName || data?.detectedWanInterface) {
        setSessions((prev) =>
          prev.map((s) => {
            if (s.id !== sessionId) return s;
            let nextDns = s.dnsName;
            if (data.detectedDnsName && (!s.dnsName || s.dnsName === 'hotspot.local')) {
              nextDns = data.detectedDnsName;
            }
            let nextIface = s.trafficInterface;
            if (
              data.detectedWanInterface &&
              (!s.trafficInterface ||
                s.trafficInterface === 'auto' ||
                (ifaces.length > 0 && !ifaces.some((i) => i.name === s.trafficInterface)))
            ) {
              nextIface = data.detectedWanInterface;
            }
            if (nextDns === s.dnsName && nextIface === s.trafficInterface) return s;
            return { ...s, dnsName: nextDns, trafficInterface: nextIface };
          })
        );
      }
      setOverviewError(null);
      setResourceLastUpdated(new Date().toTimeString().slice(0, 8));
    } catch (err) {
      setOverviewError(err instanceof Error ? err.message : 'Unable to reach router session');
    } finally {
      if (!silent) setOverviewLoading(false);
    }
  }, []);

  const applyLiveResource = useCallback((nextResource: SystemResource) => {
    setOverview((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        resource: {
          ...nextResource,
          identity: prev.resource?.identity || nextResource.identity,
        },
      };
    });
    setResourceLastUpdated(new Date().toTimeString().slice(0, 8));
  }, []);

  useEffect(() => {
    onUnauthorized(() => {
      setAuthUser(null);
      setSessions([]);
      selectRouterSession(null);
      setOverview(null);
      setAuthNotice('Your session expired. Please sign in again.');
    });
    return () => onUnauthorized(null);
  }, [selectRouterSession]);

  useEffect(() => {
    if (authUser) {
      loadSessions();
    }
  }, [authUser, loadSessions]);

  useEffect(() => {
    if (!authUser || !activeSessionId) {
      setOverview(null);
      setSamples([]);
      setInterfaceHistory({});
      setOverviewError(null);
      return;
    }
    const sess = sessions.find((s) => s.id === activeSessionId);
    if (sess?.trafficInterface && sess.trafficInterface !== 'auto') {
      setSelectedInterface(sess.trafficInterface);
    }
    setSamples([]);
    setInterfaceHistory({});
    loadOverview(activeSessionId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authUser, activeSessionId, loadOverview]);

  const appendInterfaceHistory = useCallback((ifaces: RouterInterface[]) => {
    if (!Array.isArray(ifaces) || ifaces.length === 0) return;
    setInterfaceHistory((prev) => {
      const next: Record<string, Array<{ rx: number; tx: number }>> = { ...prev };
      for (const iface of ifaces) {
        const list = next[iface.name] ? [...next[iface.name]] : [];
        list.push({
          rx: Number(iface.rxBitsPerSecond) || 0,
          tx: Number(iface.txBitsPerSecond) || 0,
        });
        next[iface.name] = list.slice(-24);
      }
      return next;
    });
  }, []);

  const trafficTabVisible = activeTab === 'dashboard' || activeTab === 'bandwidth';

  useEffect(() => {
    if (!authUser || !activeSessionId || !trafficTabVisible) return;
    let cancelled = false;
    const seedSamples = async () => {
      try {
        const res = await mikrotikApi.getTrafficSample(activeSessionId, selectedInterface);
        if (!cancelled && res?.sample) {
          setSamples((prev) => [...prev.slice(-35), res.sample]);
          if (Array.isArray(res.interfaces)) {
            setInterfaces(res.interfaces);
            appendInterfaceHistory(res.interfaces);
          }
        }
      } catch {
        // handled by overview error
      }
    };
    seedSamples();
    return () => {
      cancelled = true;
    };
  }, [authUser, activeSessionId, selectedInterface, trafficTabVisible, appendInterfaceHistory]);

  useEffect(() => {
    if (!authUser || !activeSessionId || !isPolling || !trafficTabVisible) return;
    let cancelled = false;
    const tickTraffic = async () => {
      if (document.visibilityState === 'hidden' || trafficPollInFlightRef.current) return;
      trafficPollInFlightRef.current = true;
      try {
        const includeResource =
          resourcesAutoRefresh && pollIntervalMs === 1000 && activeTab === 'dashboard';
        const res = await mikrotikApi.getTrafficSample(
          activeSessionId,
          selectedInterface,
          includeResource
        );
        if (cancelled) return;
        if (res?.sample) {
          setSamples((prev) => [...prev.slice(-35), res.sample]);
        }
        if (Array.isArray(res?.interfaces)) {
          setInterfaces(res.interfaces);
          appendInterfaceHistory(res.interfaces);
        }
        if (res?.resource) {
          applyLiveResource(res.resource);
        }
      } catch {
        // skip transient poll error
      } finally {
        trafficPollInFlightRef.current = false;
      }
    };
    const timer = setInterval(tickTraffic, pollIntervalMs);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [
    authUser,
    activeSessionId,
    isPolling,
    trafficTabVisible,
    pollIntervalMs,
    selectedInterface,
    resourcesAutoRefresh,
    activeTab,
    appendInterfaceHistory,
    applyLiveResource,
  ]);

  // Dedicated 1-second live auto-refresh for Router System Resources when traffic polling is paused or on a slower interval
  useEffect(() => {
    if (!authUser || !activeSessionId || activeTab !== 'dashboard' || !resourcesAutoRefresh) {
      return;
    }
    if (isPolling && pollIntervalMs === 1000) {
      return;
    }
    let cancelled = false;
    const tickResources = async () => {
      if (document.visibilityState === 'hidden' || resourcePollInFlightRef.current) return;
      resourcePollInFlightRef.current = true;
      try {
        const res = await mikrotikApi.getSystemResources(activeSessionId);
        if (!cancelled && res?.resource) {
          applyLiveResource(res.resource);
        }
      } catch {
        // skip transient poll error
      } finally {
        resourcePollInFlightRef.current = false;
      }
    };
    tickResources();
    const timer = setInterval(tickResources, 1000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [
    authUser,
    activeSessionId,
    activeTab,
    resourcesAutoRefresh,
    isPolling,
    pollIntervalMs,
    applyLiveResource,
  ]);

  const handleAuthenticated = ({ token, user }: { token: string; user: AuthUser }) => {
    setAuthToken(token);
    setAuthNotice(null);
    setAuthUser(user);
    selectRouterSession(null);
  };

  const handleSignOut = async () => {
    try {
      await authApi.logout();
    } catch {
      // ignore logout error
    } finally {
      setAuthToken(null);
      setAuthUser(null);
      setSessions([]);
      selectRouterSession(null);
      setOverview(null);
      setMobileMenuOpen(false);
      setAuthNotice(null);
    }
  };

  const waveVariant = !authUser
    ? 'auth'
    : !activeSessionId || !currentSession
      ? 'gate'
      : 'app';

  const handleSelectInterface = (iface: string) => {
    setSelectedInterface(iface);
    setSamples([]);
  };

  const handleAutoDetectWan = async () => {
    if (!activeSessionId) return;
    setDetectingWan(true);
    try {
      const res = await mikrotikApi.detectWanInterface({ sessionId: activeSessionId });
      if (res.interfaces?.length) {
        setInterfaces(res.interfaces);
      }
      if (res.detectedWanInterface) {
        setSelectedInterface(res.detectedWanInterface);
        setSamples([]);
        await mikrotikApi.updateSession(activeSessionId, {
          trafficInterface: res.detectedWanInterface,
        });
        setSessions((prev) =>
          prev.map((s) =>
            s.id === activeSessionId ? { ...s, trafficInterface: res.detectedWanInterface } : s
          )
        );
        setOverview((prev) =>
          prev
            ? {
                ...prev,
                detectedWanInterface: res.detectedWanInterface,
                wanMethod: res.wanMethod,
                wanCandidates: res.wanCandidates,
              }
            : prev
        );
      }
    } catch (err) {
      setOverviewError(
        err instanceof Error ? err.message : 'Failed to auto-detect WAN interface'
      );
    } finally {
      setDetectingWan(false);
    }
  };

  const handleSaveManualWan = async (iface: string) => {
    if (!activeSessionId) return;
    const clean = iface.trim();
    if (!clean) return;
    setSavingWan(true);
    try {
      await mikrotikApi.updateSession(activeSessionId, {
        trafficInterface: clean,
      });
      setSelectedInterface(clean);
      setSessions((prev) =>
        prev.map((s) =>
          s.id === activeSessionId ? { ...s, trafficInterface: clean } : s
        )
      );
      setOverview((prev) =>
        prev
          ? {
              ...prev,
              detectedWanInterface: clean,
              wanMethod: 'Manual router session setting',
            }
          : prev
      );
    } catch (err) {
      setOverviewError(
        err instanceof Error ? err.message : 'Failed to save manual WAN interface'
      );
    } finally {
      setSavingWan(false);
    }
  };

  const handleSendToPrint = (users: HotspotUser[]) => {
    setPrintSelection(users);
    setActiveTab('vouchers');
  };

  const activeNavItem = NAV_ITEMS.find((n) => n.id === activeTab) || NAV_ITEMS[0];
  const isSecondaryActive = !MOBILE_PRIMARY_TABS.includes(activeTab);

  const SidebarContent = (
    <div className="flex flex-col h-full bg-white/92 dark:bg-slate-900/92 backdrop-blur-md border-r border-slate-200/90 dark:border-slate-800/90">
      <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200/80 dark:border-slate-800/80 shrink-0">
        <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
          MikroMon
        </span>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-white"
          aria-label="Close navigation"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="p-4 border-b border-slate-100/90 dark:border-slate-800/90 space-y-2.5">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-300 shrink-0">
            <Router className="w-4 h-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
              {currentSession?.sessionName}
            </div>
            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
              {currentSession?.host}:{currentSession?.port}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            selectRouterSession(null);
            setMobileMenuOpen(false);
          }}
          className="w-full inline-flex items-center justify-center gap-1.5 min-h-[44px] lg:min-h-[34px] px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 hover:border-slate-300 dark:hover:border-slate-600 transition-all duration-150 active:scale-[0.98]"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Change / Add Router
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto p-3 space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveTab(item.id);
                setMobileMenuOpen(false);
              }}
              className={`relative w-full flex items-center gap-3 px-3 min-h-[44px] lg:min-h-[36px] text-xs font-medium rounded-lg transition-colors duration-150 whitespace-nowrap ${
                active
                  ? 'text-blue-700 dark:text-blue-400'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100/80 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="sidebar-active-nav"
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  className="absolute inset-0 rounded-lg bg-blue-50 dark:bg-blue-950/60 shadow-2xs border border-blue-200/70 dark:border-blue-800/50"
                  aria-hidden="true"
                />
              )}
              <Icon className="relative z-10 w-4 h-4 shrink-0" />
              <span className="relative z-10">{item.label}</span>
            </button>
          );
        })}
      </nav>

      {authUser && (
        <div className="p-3 border-t border-slate-100/90 dark:border-slate-800/90 space-y-1 pb-safe">
          <button
            type="button"
            onClick={() => {
              setAdminModalTab('profile');
              setAdminProfileOpen(true);
              setMobileMenuOpen(false);
            }}
            className="w-full flex items-center justify-between px-3 min-h-[44px] lg:min-h-[36px] text-xs font-medium rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-all duration-150"
          >
            <span className="truncate">
              Admin Profile ({authUser.displayName || authUser.username})
            </span>
            <UserCog className="w-4 h-4 shrink-0" />
          </button>
          <button
            type="button"
            onClick={() => {
              setAdminModalTab('password');
              setAdminProfileOpen(true);
              setMobileMenuOpen(false);
            }}
            className="w-full flex items-center justify-between px-3 min-h-[44px] lg:min-h-[36px] text-xs font-medium rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-all duration-150"
          >
            <span>Password Setting</span>
            <KeyRound className="w-4 h-4 shrink-0" />
          </button>
          <button
            type="button"
            onClick={() => setDark((d) => !d)}
            className="w-full flex items-center justify-between px-3 min-h-[44px] lg:min-h-[36px] text-xs font-medium rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-all duration-150"
          >
            <span>{dark ? 'Dark Theme' : 'Light Theme'}</span>
            {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full flex items-center justify-between px-3 min-h-[44px] lg:min-h-[36px] text-xs font-medium rounded-lg text-slate-600 dark:text-slate-300 hover:bg-red-50 dark:hover:bg-red-950/40 hover:text-red-600 dark:hover:text-red-400 transition-all duration-150"
          >
            <span className="truncate">Sign Out ({authUser.username})</span>
            <LogOut className="w-4 h-4 shrink-0" />
          </button>
        </div>
      )}
    </div>
  );

  return (
    <MotionConfig reducedMotion="user">
      <div className="relative min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
        <WaveBackground variant={waveVariant} />

        <div>
          {!authUser ? (
            <PageTransition transitionKey="stage-auth" className="relative z-10 min-h-screen">
              <SignInView
                dark={dark}
                onToggleDark={() => setDark((d) => !d)}
                sessionNotice={authNotice}
                onAuthenticated={handleAuthenticated}
              />
            </PageTransition>
          ) : !activeSessionId || !currentSession ? (
            <PageTransition transitionKey="stage-gate" className="relative z-10 min-h-screen">
              <RouterGateView
                sessions={sessions}
                dark={dark}
                username={authUser.displayName || authUser.username}
                onToggleDark={() => setDark((d) => !d)}
                onOpenAdminProfile={(tab = 'profile') => {
                  setAdminModalTab(tab);
                  setAdminProfileOpen(true);
                }}
                onSignOut={handleSignOut}
                onOpenRouter={(id) => {
                  selectRouterSession(id);
                  setActiveTab('dashboard');
                }}
                onSessionsChanged={loadSessions}
              />
            </PageTransition>
          ) : (
            <PageTransition transitionKey="stage-workspace" className="relative z-10 min-h-screen flex">
              {/* Desktop Sidebar */}
              <aside className="no-print hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
                {SidebarContent}
              </aside>

              {/* Mobile Navigation Drawer */}
              <AnimatePresence>
                {mobileMenuOpen && (
                  <motion.div
                    data-motion-managed="true"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.18 }}
                    className="no-print fixed inset-0 z-50 lg:hidden flex"
                  >
                    <div
                      className="fixed inset-0 bg-slate-950/50 backdrop-blur-xs"
                      onClick={() => setMobileMenuOpen(false)}
                    />
                    <motion.div
                      initial={{ x: '-100%' }}
                      animate={{ x: 0 }}
                      exit={{ x: '-100%' }}
                      transition={{ duration: 0.24, ease: MOTION_EASE }}
                      className="relative w-72 max-w-[85vw] h-full z-10 shadow-2xl"
                    >
                      {SidebarContent}
                    </motion.div>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Main Content Shell */}
              <div className="flex-1 min-w-0 flex flex-col">
                {/* Compact Sticky Top Bar */}
                <header className="no-print h-14 px-3 sm:px-6 bg-white/85 dark:bg-slate-900/85 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between gap-2 sm:gap-4 sticky top-0 z-30">
                  <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
                    <button
                      type="button"
                      onClick={() => setMobileMenuOpen(true)}
                      className="lg:hidden min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      aria-label="Open navigation"
                    >
                      <Menu className="w-5 h-5" />
                    </button>

                    <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 truncate">
                      <span className="hidden sm:inline font-medium text-slate-700 dark:text-slate-300">
                        {currentSession.sessionName}
                      </span>
                      <span className="hidden sm:inline" aria-hidden="true">
                        /
                      </span>
                      <span className="font-semibold text-sm sm:text-xs text-slate-900 dark:text-white truncate">
                        {activeNavItem.label}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <motion.button
                      whileTap={{ scale: 0.97 }}
                      type="button"
                      onClick={() => setCreateProfileOpen(true)}
                      className="inline-flex items-center justify-center gap-1 min-h-[40px] sm:min-h-[34px] px-2.5 sm:px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/80 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 hover:border-slate-300 dark:hover:border-slate-600 transition-all duration-150 whitespace-nowrap shrink-0"
                      aria-label="Create Hotspot Profile"
                    >
                      <Plus className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                      <span className="hidden sm:inline">Hotspot Profile</span>
                      <span className="sm:hidden">Profile</span>
                    </motion.button>
                    <motion.button
                      whileTap={{ scale: 0.97 }}
                      type="button"
                      onClick={() => setActiveTab('users')}
                      className="inline-flex items-center justify-center min-h-[40px] sm:min-h-[34px] px-3 sm:px-3.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 hover:shadow-md hover:shadow-blue-600/20 transition-all duration-150 whitespace-nowrap shrink-0"
                    >
                      <span className="hidden sm:inline">Generate Vouchers</span>
                      <span className="sm:hidden">Vouchers</span>
                    </motion.button>
                  </div>
                </header>

                {/* Viewport Body (with bottom padding on mobile for fixed thumb tab bar) */}
                <main className="flex-1 p-3.5 sm:p-6 pb-24 lg:pb-6 max-w-[1380px] w-full mx-auto">
                  <AnimatePresence>
                    {overviewError && (
                      <motion.div
                        initial={{ opacity: 0, y: -6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -6 }}
                        transition={{ duration: 0.18, ease: MOTION_EASE }}
                        className="no-print mb-5 p-3.5 text-xs rounded-xl border border-red-200 dark:border-red-900 bg-red-50/95 dark:bg-red-950/60 backdrop-blur-xs text-red-700 dark:text-red-300 flex flex-wrap items-center justify-between gap-3"
                      >
                        <span>{overviewError}</span>
                        <button
                          type="button"
                          onClick={() => selectRouterSession(null)}
                          className="font-medium underline min-h-[36px] px-2"
                        >
                          Switch Router
                        </button>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <PageTransition transitionKey={`tab-${activeTab}-${activeSessionId}`}>
                    {activeTab === 'dashboard' && (
                      <DashboardView
                        session={currentSession}
                        overview={overview}
                        loading={overviewLoading}
                        samples={samples}
                        interfaces={interfaces}
                        selectedInterface={selectedInterface}
                        onSelectInterface={handleSelectInterface}
                        isPolling={isPolling}
                        onTogglePolling={() => setIsPolling((p) => !p)}
                        pollIntervalMs={pollIntervalMs}
                        onChangeInterval={setPollIntervalMs}
                        resourcesAutoRefresh={resourcesAutoRefresh}
                        onToggleResourcesAutoRefresh={() => setResourcesAutoRefresh((v) => !v)}
                        resourceLastUpdated={resourceLastUpdated}
                        onNavigate={(tab) => setActiveTab(tab)}
                        onOpenCookies={() => {
                          setNetworkTab('cookies');
                          setActiveTab('network');
                        }}
                        detectingWan={detectingWan}
                        savingWan={savingWan}
                        onAutoDetectWan={handleAutoDetectWan}
                        onSaveManualWan={handleSaveManualWan}
                        onCreateProfile={() => setCreateProfileOpen(true)}
                        onRefresh={() => loadOverview(activeSessionId, true)}
                      />
                    )}

                    {activeTab === 'profiles' && (
                      <UserProfilesView
                        session={currentSession}
                        refreshKey={profileRefreshKey}
                        onProfilesChanged={() => loadOverview(activeSessionId, true)}
                      />
                    )}

                    {activeTab === 'users' && (
                      <HotspotUsersView
                        session={currentSession}
                        refreshKey={profileRefreshKey}
                        onCreateProfile={() => setCreateProfileOpen(true)}
                        onSendToPrint={handleSendToPrint}
                        onUsersChanged={() => loadOverview(activeSessionId, true)}
                      />
                    )}

                    {activeTab === 'active' && (
                      <ActiveSessionsView
                        sessionId={activeSessionId}
                        onSessionKicked={() => loadOverview(activeSessionId, true)}
                        onOpenCookies={() => {
                          setNetworkTab('cookies');
                          setActiveTab('network');
                        }}
                      />
                    )}

                    {activeTab === 'pppoe' && (
                      <PppoeManagementView
                        sessionId={activeSessionId}
                        interfaces={interfaces}
                        onDataChanged={() => loadOverview(activeSessionId, true)}
                      />
                    )}

                    {activeTab === 'ovpn' && (
                      <OvpnManagementView
                        session={currentSession}
                        onDataChanged={() => loadOverview(activeSessionId, true)}
                      />
                    )}

                    {activeTab === 'vouchers' && (
                      <VoucherStudioView
                        session={currentSession}
                        initialSelection={printSelection}
                        onClearInitialSelection={() => setPrintSelection(null)}
                        onSessionUpdated={loadSessions}
                      />
                    )}

                    {activeTab === 'bandwidth' && (
                      <BandwidthMonitorView
                        sessionId={activeSessionId}
                        samples={samples}
                        interfaces={interfaces}
                        interfaceHistory={interfaceHistory}
                        selectedInterface={selectedInterface}
                        onSelectInterface={handleSelectInterface}
                        detectedWanInterface={overview?.detectedWanInterface}
                        savedWanInterface={currentSession.trafficInterface}
                        wanMethod={overview?.wanMethod}
                        detectingWan={detectingWan}
                        savingWan={savingWan}
                        onAutoDetectWan={handleAutoDetectWan}
                        onSaveManualWan={handleSaveManualWan}
                        isPolling={isPolling}
                        onTogglePolling={() => setIsPolling((p) => !p)}
                        pollIntervalMs={pollIntervalMs}
                        onChangeInterval={setPollIntervalMs}
                        onInterfacesChanged={() => loadOverview(activeSessionId, true)}
                        onOpenQueueManager={() => setActiveTab('queues')}
                      />
                    )}

                    {activeTab === 'queues' && (
                      <QueueManagerView sessionId={activeSessionId} interfaces={interfaces} />
                    )}

                    {activeTab === 'network' && (
                      <NetworkClientsView
                        sessionId={activeSessionId}
                        interfaces={interfaces}
                        initialTab={networkTab}
                        onDnsSynced={async () => {
                          await Promise.all([loadSessions(), loadOverview(activeSessionId, true)]);
                        }}
                      />
                    )}

                    {activeTab === 'pools' && (
                      <IpPoolMonitorView
                        sessionId={activeSessionId}
                        onDataChanged={() => loadOverview(activeSessionId, true)}
                      />
                    )}

                    {activeTab === 'reports' && <SalesReportView session={currentSession} />}

                    {activeTab === 'sessions' && (
                      <RouterSessionsView
                        sessions={sessions}
                        activeSessionId={activeSessionId}
                        interfaces={interfaces}
                        onSelectSession={(id) => selectRouterSession(id || null)}
                        onSessionsChanged={async () => {
                          await loadSessions();
                        }}
                      />
                    )}
                  </PageTransition>
                </main>
              </div>

              {/* Mobile Fixed Thumb-Zone Bottom Navigation Bar */}
              <nav
                aria-label="Mobile quick navigation"
                className="no-print lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/92 dark:bg-slate-900/92 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 pb-safe"
              >
                <div className="grid grid-cols-5 items-center h-16">
                  {MOBILE_PRIMARY_TABS.map((tabId) => {
                    const item = NAV_ITEMS.find((n) => n.id === tabId)!;
                    const Icon = item.icon;
                    const active = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setActiveTab(item.id)}
                        className={`relative h-full min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
                          active
                            ? 'text-blue-600 dark:text-blue-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {active && (
                          <motion.span
                            layoutId="mobile-active-indicator"
                            transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                            className="absolute top-0 inset-x-3 h-0.5 rounded-full bg-blue-600 dark:bg-blue-400"
                            aria-hidden="true"
                          />
                        )}
                        <Icon className="w-5 h-5" />
                        <span className="text-[10px] font-medium tracking-tight">{item.shortLabel}</span>
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => setMobileMenuOpen(true)}
                    className={`relative h-full min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
                      isSecondaryActive
                        ? 'text-blue-600 dark:text-blue-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {isSecondaryActive && (
                      <motion.span
                        layoutId="mobile-active-indicator"
                        transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                        className="absolute top-0 inset-x-3 h-0.5 rounded-full bg-blue-600 dark:bg-blue-400"
                        aria-hidden="true"
                      />
                    )}
                    <MoreHorizontal className="w-5 h-5" />
                    <span className="text-[10px] font-medium tracking-tight">More</span>
                  </button>
                </div>
              </nav>
            </PageTransition>
          )}
        </div>

        {/* Global Create Hotspot Profile Modal */}
        {currentSession && activeSessionId && (
          <CreateProfileModal
            open={createProfileOpen}
            session={currentSession}
            editingProfile={null}
            onClose={() => setCreateProfileOpen(false)}
            onSaved={() => {
              setProfileRefreshKey((k) => k + 1);
              loadOverview(activeSessionId, true);
            }}
          />
        )}

        {authUser && (
          <AdminProfileModal
            open={adminProfileOpen}
            initialTab={adminModalTab}
            user={authUser}
            onClose={() => setAdminProfileOpen(false)}
            onUserUpdated={(updatedUser) => setAuthUser(updatedUser)}
          />
        )}
      </div>
    </MotionConfig>
  );
}
