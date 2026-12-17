import { motion } from 'motion/react';
import { ArrowRight, Cpu, HardDrive, MemoryStick, Pause, Play, RefreshCw } from 'lucide-react';
import { formatBps, formatBytes, formatCurrency } from '../lib/format';
import type {
  RouterInterface,
  RouterOverview,
  RouterSession,
  TrafficSample,
} from '../types/mikrotik';
import { LiveTrafficChart } from './LiveTrafficChart';
import { MOTION_EASE, StaggerBlock } from './MotionPrimitives';

interface DashboardViewProps {
  session: RouterSession;
  overview: RouterOverview | null;
  loading: boolean;
  samples: TrafficSample[];
  interfaces: RouterInterface[];
  selectedInterface: string;
  onSelectInterface: (iface: string) => void;
  isPolling: boolean;
  onTogglePolling: () => void;
  pollIntervalMs: number;
  onChangeInterval: (ms: number) => void;
  resourcesAutoRefresh?: boolean;
  onToggleResourcesAutoRefresh?: () => void;
  resourceLastUpdated?: string | null;
  onNavigate: (
    tab:
      | 'users'
      | 'active'
      | 'profiles'
      | 'pppoe'
      | 'ovpn'
      | 'vouchers'
      | 'reports'
      | 'bandwidth'
      | 'network'
      | 'pools'
  ) => void;
  onOpenCookies?: () => void;
  detectingWan?: boolean;
  savingWan?: boolean;
  onAutoDetectWan?: () => void;
  onSaveManualWan?: (iface: string) => void;
  onCreateProfile: () => void;
  onRefresh: () => void;
}

export function DashboardView({
  session,
  overview,
  loading,
  samples,
  interfaces,
  selectedInterface,
  onSelectInterface,
  isPolling,
  onTogglePolling,
  pollIntervalMs,
  onChangeInterval,
  resourcesAutoRefresh = true,
  onToggleResourcesAutoRefresh,
  resourceLastUpdated,
  onNavigate,
  onOpenCookies,
  detectingWan,
  savingWan,
  onAutoDetectWan,
  onSaveManualWan,
  onCreateProfile,
  onRefresh,
}: DashboardViewProps) {
  const safeSamples = Array.isArray(samples) ? samples.filter(Boolean) : [];
  const safeInterfaces = Array.isArray(interfaces) ? interfaces : [];
  const logs = Array.isArray(overview?.logs) ? overview.logs : [];
  const latestSample = safeSamples[safeSamples.length - 1];
  const resource = overview?.resource;

  const memUsed = resource ? Math.max(0, resource.totalMemory - resource.freeMemory) : 0;
  const memPct = resource && resource.totalMemory > 0 ? Math.round((memUsed / resource.totalMemory) * 100) : 0;

  const hddUsed = resource ? Math.max(0, resource.totalHddSpace - resource.freeHddSpace) : 0;
  const hddPct = resource && resource.totalHddSpace > 0 ? Math.round((hddUsed / resource.totalHddSpace) * 100) : 0;

  return (
    <div className="space-y-6">
      {/* Router Identity & Quick Actions Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-white tracking-tight">
            {resource?.identity || session.sessionName}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 flex flex-wrap items-center gap-2">
            <span>{resource?.boardName || 'MikroTik RouterOS'}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{resource?.version || '7.16.2'}</span>
            <span aria-hidden="true">·</span>
            <span>Hotspot: {session.hotspotName}</span>
            <span aria-hidden="true">·</span>
            <span>Mode: {session.mode.toUpperCase()}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] sm:min-h-[36px] px-3.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 hover:border-slate-300 dark:hover:border-slate-600 transition-all duration-150 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={onCreateProfile}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 hover:border-slate-300 dark:hover:border-slate-600 transition-all duration-150 whitespace-nowrap shrink-0"
          >
            Create Hotspot Profile
          </button>
          <button
            type="button"
            onClick={() => onNavigate('vouchers')}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-4 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 hover:shadow-md hover:shadow-blue-600/20 transition-all duration-150 whitespace-nowrap shrink-0 flex-1 sm:flex-initial"
          >
            Voucher Studio
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* 4-Column KPI Strip (2x2 on mobile, 4-across on desktop) */}
      <StaggerBlock delay={0.03}>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-slate-200/80 dark:bg-slate-800/80 border border-slate-200/90 dark:border-slate-800/90 rounded-xl overflow-hidden backdrop-blur-xs">
          <motion.button
            whileTap={{ scale: 0.985 }}
            type="button"
            onClick={() => onNavigate('active')}
            className="group text-left p-4 sm:p-5 bg-white/92 dark:bg-slate-900/92 hover:bg-blue-50/70 dark:hover:bg-slate-800/80 transition-colors duration-150"
          >
            <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
              Active Sessions
            </div>
            <div className="text-xl sm:text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white mt-1.5">
              {overview?.activeCount ?? 0}
            </div>
            <div className="text-[11px] sm:text-xs text-emerald-700 dark:text-emerald-400 mt-1.5">
              Online now · {overview?.pppoeActiveCount ?? 0} PPPoE
            </div>
          </motion.button>

          <motion.button
            whileTap={{ scale: 0.985 }}
            type="button"
            onClick={() => onNavigate('users')}
            className="group text-left p-4 sm:p-5 bg-white/92 dark:bg-slate-900/92 hover:bg-blue-50/70 dark:hover:bg-slate-800/80 transition-colors duration-150"
          >
            <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
              Hotspot Users
            </div>
            <div className="text-xl sm:text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white mt-1.5">
              {overview?.userCount ?? 0}
            </div>
            <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-1.5">
              {overview?.profileCount ?? 0} profiles
            </div>
          </motion.button>

          <motion.button
            whileTap={{ scale: 0.985 }}
            type="button"
            onClick={() => onNavigate('bandwidth')}
            className="group text-left p-4 sm:p-5 bg-white/92 dark:bg-slate-900/92 hover:bg-blue-50/70 dark:hover:bg-slate-800/80 transition-colors duration-150"
          >
            <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors truncate">
              Live {selectedInterface}
            </div>
            <div className="text-lg sm:text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white mt-1.5 truncate">
              {formatBps(latestSample?.rxBps ?? 0)}
            </div>
            <div className="text-[11px] sm:text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-1.5 truncate">
              Tx {formatBps(latestSample?.txBps ?? 0)}
            </div>
          </motion.button>

          <motion.button
            whileTap={{ scale: 0.985 }}
            type="button"
            onClick={() => onNavigate('reports')}
            className="group text-left p-4 sm:p-5 bg-white/92 dark:bg-slate-900/92 hover:bg-blue-50/70 dark:hover:bg-slate-800/80 transition-colors duration-150"
          >
            <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
              Today&apos;s Income (Activated)
            </div>
            <div className="text-lg sm:text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white mt-1.5 truncate">
              {formatCurrency(overview?.todayRevenue ?? 0, session.currency)}
            </div>
            <div className="text-[11px] sm:text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-1.5 truncate">
              Mo: {formatCurrency(overview?.monthRevenue ?? 0, session.currency)} · Gen:{' '}
              {formatCurrency(overview?.generatedRevenue ?? 0, session.currency)}
            </div>
          </motion.button>
        </div>
      </StaggerBlock>

      {/* Dominant Visual Anchor: Live Bandwidth Chart */}
      <StaggerBlock delay={0.07}>
        <LiveTrafficChart
          samples={safeSamples}
          interfaces={safeInterfaces}
          selectedInterface={selectedInterface}
          onSelectInterface={onSelectInterface}
          detectedWanInterface={overview?.detectedWanInterface}
          savedWanInterface={session.trafficInterface}
          detectingWan={detectingWan}
          savingWan={savingWan}
          onAutoDetectWan={onAutoDetectWan}
          onSaveManualWan={onSaveManualWan}
          isPolling={isPolling}
          onTogglePolling={onTogglePolling}
          pollIntervalMs={pollIntervalMs}
          onChangeInterval={onChangeInterval}
          height={265}
        />
      </StaggerBlock>

      {/* Live All-Interface Traffic Strip */}
      <StaggerBlock delay={0.11}>
        <div className="bg-white/92 dark:bg-slate-900/92 backdrop-blur-xs border border-slate-200/90 dark:border-slate-800/90 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              All Interfaces Live Traffic ({safeInterfaces.length})
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Click any interface row to focus its live chart · Live Rx/Tx across every port
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('pppoe')}
              className="min-h-[36px] text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700"
            >
              PPPoE Manager ({overview?.pppoeSecretCount ?? 0})
            </button>
            <button
              type="button"
              onClick={() => (onOpenCookies ? onOpenCookies() : onNavigate('network'))}
              className="min-h-[36px] text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700"
            >
              MAC Cookies ({overview?.macCookieCount ?? 0})
            </button>
            <button
              type="button"
              onClick={() => onNavigate('network')}
              className="min-h-[36px] text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700"
            >
              IP Bindings / ARP / DHCP
            </button>
            <button
              type="button"
              onClick={() => onNavigate('pools')}
              className="min-h-[36px] text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700"
            >
              IP Pools &amp; Leases
            </button>
            <button
              type="button"
              onClick={() => onNavigate('bandwidth')}
              className="inline-flex items-center gap-1 min-h-[36px] text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline px-1"
            >
              Full Bandwidth &amp; Queues
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Mobile Interface Cards */}
        <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
          {safeInterfaces.map((iface) => {
            const isSelected = iface.name === selectedInterface;
            return (
              <button
                key={iface.id}
                type="button"
                onClick={() => onSelectInterface(iface.name)}
                className={`w-full text-left p-4 space-y-2 transition-colors ${
                  isSelected
                    ? 'bg-blue-50/60 dark:bg-blue-950/30'
                    : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono text-xs font-semibold text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                      <span>{iface.name}</span>
                      {overview?.detectedWanInterface === iface.name && (
                        <span className="text-[10px] font-medium text-blue-600 dark:text-blue-400">
                          WAN
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      {iface.type}
                      {iface.comment ? ` · ${iface.comment}` : ''}
                    </div>
                  </div>
                  <span
                    className={`text-xs font-medium shrink-0 ${
                      iface.disabled
                        ? 'text-slate-400'
                        : iface.running
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    {iface.disabled ? 'Disabled' : iface.running ? 'Up' : 'Down'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs font-mono tabular-nums">
                  <div>
                    <span className="text-[11px] text-slate-400 block">Live Rx</span>
                    <span className="text-blue-600 dark:text-blue-400 font-semibold">
                      {formatBps(iface.rxBitsPerSecond)}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-[11px] text-slate-400 block">Live Tx</span>
                    <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                      {formatBps(iface.txBitsPerSecond)}
                    </span>
                  </div>
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  Total: {formatBytes(iface.rxByte)} / {formatBytes(iface.txByte)}
                </div>
              </button>
            );
          })}
          {safeInterfaces.length === 0 && (
            <div className="py-6 text-center text-xs text-slate-400">
              No router interfaces reported yet.
            </div>
          )}
        </div>

        {/* Desktop Interface Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-950/40">
                <th className="py-2 px-5">Interface</th>
                <th className="py-2 px-3">Type</th>
                <th className="py-2 px-3">State</th>
                <th className="py-2 px-3 text-right">Live Rx</th>
                <th className="py-2 px-3 text-right">Live Tx</th>
                <th className="py-2 px-5 text-right">Total Rx / Tx</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {safeInterfaces.map((iface) => {
                const isSelected = iface.name === selectedInterface;
                return (
                  <tr
                    key={iface.id}
                    onClick={() => onSelectInterface(iface.name)}
                    className={`cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-blue-50/60 dark:bg-blue-950/30'
                        : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <td className="py-2.5 px-5">
                      <div className="font-mono font-medium text-slate-900 dark:text-white flex items-center gap-1.5">
                        <span>{iface.name}</span>
                        {overview?.detectedWanInterface === iface.name && (
                          <span className="text-[10px] font-semibold text-blue-600 dark:text-blue-400">
                            WAN
                          </span>
                        )}
                      </div>
                      {iface.comment && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {iface.comment}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-500 dark:text-slate-400">
                      {iface.type}
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={
                          iface.disabled
                            ? 'text-slate-400'
                            : iface.running
                            ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                            : 'text-red-600 dark:text-red-400'
                        }
                      >
                        {iface.disabled ? 'Disabled' : iface.running ? 'Up' : 'Down'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-blue-600 dark:text-blue-400 font-medium">
                      {formatBps(iface.rxBitsPerSecond)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-medium">
                      {formatBps(iface.txBitsPerSecond)}
                    </td>
                    <td className="py-2.5 px-5 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {formatBytes(iface.rxByte)} / {formatBytes(iface.txByte)}
                    </td>
                  </tr>
                );
              })}
              {safeInterfaces.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-slate-400">
                    No router interfaces reported yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        </div>
      </StaggerBlock>

      {/* Secondary Grid: System Resource Health + Recent Hotspot Log */}
      <StaggerBlock delay={0.15} className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Router Health Panel */}
        <div className="lg:col-span-5 bg-white/92 dark:bg-slate-900/92 backdrop-blur-xs border border-slate-200/90 dark:border-slate-800/90 rounded-xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3.5 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Router System Resources
              </h2>
              <span
                className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${
                  resourcesAutoRefresh
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-slate-400 dark:text-slate-500'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    resourcesAutoRefresh ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
                  }`}
                  aria-hidden="true"
                />
                {resourcesAutoRefresh ? 'Live · 1s' : 'Paused'}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                Uptime {resource?.uptime || '--'}
              </span>
              {onToggleResourcesAutoRefresh && (
                <button
                  type="button"
                  onClick={onToggleResourcesAutoRefresh}
                  title={
                    resourcesAutoRefresh
                      ? 'Pause 1-second live resource refresh'
                      : 'Resume 1-second live resource refresh'
                  }
                  className="inline-flex items-center gap-1 min-h-[28px] px-2 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
                >
                  {resourcesAutoRefresh ? (
                    <>
                      <Pause className="w-3 h-3" />
                      <span>1s</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3 h-3" />
                      <span>1s</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>

          <div className="space-y-4 mt-4">
            {/* CPU */}
            <div>
              <div className="flex items-center justify-between text-xs mb-1.5">
                <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 font-medium">
                  <Cpu className="w-3.5 h-3.5 text-slate-400" />
                  CPU Load ({resource?.cpuCount ?? 4} cores · {resource?.cpuFrequency ?? 1400} MHz)
                </span>
                <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                  {resource?.cpuLoad ?? 0}%
                </span>
              </div>
              <div className="w-full h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                <motion.div
                  initial={false}
                  animate={{ scaleX: Math.min(1, Math.max(0, (resource?.cpuLoad ?? 0) / 100)) }}
                  transition={{ duration: 0.45, ease: MOTION_EASE }}
                  style={{ originX: 0 }}
                  className={`h-full w-full ${
                    (resource?.cpuLoad ?? 0) >= 90
                      ? 'bg-red-500'
                      : (resource?.cpuLoad ?? 0) >= 75
                        ? 'bg-amber-500'
                        : 'bg-blue-600'
                  }`}
                />
              </div>
            </div>

            {/* Memory */}
            <div>
              <div className="flex items-center justify-between text-xs mb-1.5">
                <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 font-medium">
                  <MemoryStick className="w-3.5 h-3.5 text-slate-400" />
                  Memory ({formatBytes(memUsed)} / {formatBytes(resource?.totalMemory ?? 0)})
                </span>
                <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                  {memPct}%
                </span>
              </div>
              <div className="w-full h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                <motion.div
                  initial={false}
                  animate={{ scaleX: Math.min(1, Math.max(0, memPct / 100)) }}
                  transition={{ duration: 0.45, ease: MOTION_EASE }}
                  style={{ originX: 0 }}
                  className={`h-full w-full ${
                    memPct >= 85 ? 'bg-amber-500' : 'bg-emerald-600'
                  }`}
                />
              </div>
              {resource && (
                <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500 text-right">
                  Free {formatBytes(resource.freeMemory)}
                </div>
              )}
            </div>

            {/* Flash HDD */}
            <div>
              <div className="flex items-center justify-between text-xs mb-1.5">
                <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 font-medium">
                  <HardDrive className="w-3.5 h-3.5 text-slate-400" />
                  Flash Storage ({formatBytes(hddUsed)} / {formatBytes(resource?.totalHddSpace ?? 0)})
                </span>
                <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                  {hddPct}%
                </span>
              </div>
              <div className="w-full h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                <motion.div
                  initial={false}
                  animate={{ scaleX: Math.min(1, Math.max(0, hddPct / 100)) }}
                  transition={{ duration: 0.45, ease: MOTION_EASE }}
                  style={{ originX: 0 }}
                  className="h-full w-full bg-slate-500 dark:bg-slate-400"
                />
              </div>
            </div>

            {/* Hardware specs rows */}
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-y-2 text-xs">
              <div className="text-slate-500 dark:text-slate-400">Architecture</div>
              <div className="text-right font-mono text-slate-900 dark:text-slate-100">
                {resource?.architecture || 'arm'}
              </div>
              <div className="text-slate-500 dark:text-slate-400">DNS Login Host</div>
              <div className="text-right font-mono text-slate-900 dark:text-slate-100 truncate">
                {overview?.detectedDnsName || session.dnsName}
              </div>
              <div className="text-slate-500 dark:text-slate-400">MAC Cookies</div>
              <div className="text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {overview?.macCookieCount ?? 0} saved
              </div>
              <div className="text-slate-500 dark:text-slate-400">WAN Interface</div>
              <div className="text-right font-mono text-slate-900 dark:text-slate-100 truncate">
                {overview?.detectedWanInterface || session.trafficInterface}
                {overview?.wanMethod ? ` (${overview.wanMethod.split(' ')[0]})` : ''}
              </div>
              {(resource?.voltage || resource?.temperature) && (
                <>
                  <div className="text-slate-500 dark:text-slate-400">Board Voltage / Temp</div>
                  <div className="text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {[resource.voltage, resource.temperature].filter(Boolean).join(' · ')}
                  </div>
                </>
              )}
              {resourceLastUpdated && (
                <>
                  <div className="text-slate-500 dark:text-slate-400">Last Sample</div>
                  <div className="text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {resourceLastUpdated}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Hotspot System Log Table */}
        <div className="lg:col-span-7 bg-white/92 dark:bg-slate-900/92 backdrop-blur-xs border border-slate-200/90 dark:border-slate-800/90 rounded-xl p-5 flex flex-col">
          <div className="flex items-center justify-between pb-3.5 border-b border-slate-100 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Recent Hotspot &amp; System Logs
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {logs.length} entries
            </span>
          </div>

          {/* Mobile Log Stack */}
          <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800/80 mt-2">
            {logs.slice(0, 8).map((log) => (
              <div key={log.id} className="py-2.5 space-y-1 text-xs">
                <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                  <span className="text-slate-500 dark:text-slate-400 tabular-nums">{log.time}</span>
                  <span className="text-slate-600 dark:text-slate-300 truncate">{log.topics}</span>
                </div>
                <div className="text-slate-800 dark:text-slate-200 break-words">{log.message}</div>
              </div>
            ))}
            {logs.length === 0 && (
              <div className="py-8 text-center text-xs text-slate-400">
                No router log entries available.
              </div>
            )}
          </div>

          {/* Desktop Log Table */}
          <div className="hidden md:block overflow-x-auto mt-2 flex-1">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-3 whitespace-nowrap">Time</th>
                  <th className="py-2 pr-3 whitespace-nowrap">Topics</th>
                  <th className="py-2">Message</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                {logs.slice(0, 8).map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {log.time}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {log.topics}
                    </td>
                    <td className="py-2.5 text-slate-800 dark:text-slate-200">
                      {log.message}
                    </td>
                  </tr>
                ))}
                {logs.length === 0 && (
                  <tr>
                    <td colSpan={3} className="py-8 text-center text-slate-400">
                      No router log entries available.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </StaggerBlock>
    </div>
  );
}
