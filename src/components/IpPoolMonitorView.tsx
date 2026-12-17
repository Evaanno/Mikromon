import { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  Anchor,
  ChevronLeft,
  ChevronRight,
  Database,
  Edit3,
  Grid,
  Layers,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Server,
  Trash2,
  Unplug,
  Wifi,
  X,
} from 'lucide-react';
import { mikrotikApi } from '../lib/api';
import { formatBytes } from '../lib/format';
import type {
  IpPoolAllocationEntry,
  IpPoolTrackerData,
  TrackedIpPool,
} from '../types/mikrotik';
import { MotionModal } from './MotionPrimitives';

interface IpPoolMonitorViewProps {
  sessionId: string;
  onDataChanged?: () => void;
}

type TrackerSubTab = 'allocations' | 'map' | 'servers';
type SourceFilter = 'all' | 'dhcp' | 'hotspot' | 'static' | 'conflict';

function intToIpv4(val: number): string {
  const u = val >>> 0;
  return [(u >>> 24) & 255, (u >>> 16) & 255, (u >>> 8) & 255, u & 255].join('.');
}

function getPoolBarColor(status: TrackedIpPool['status']): string {
  if (status === 'critical') return 'bg-red-600 dark:bg-red-500';
  if (status === 'warning') return 'bg-amber-500 dark:bg-amber-400';
  if (status === 'empty') return 'bg-slate-300 dark:bg-slate-700';
  return 'bg-blue-600 dark:bg-blue-500';
}

function getPoolStatusLabel(status: TrackedIpPool['status']): {
  text: string;
  className: string;
} {
  switch (status) {
    case 'critical':
      return { text: 'Critical', className: 'text-red-600 dark:text-red-400 font-semibold' };
    case 'warning':
      return { text: 'High Usage', className: 'text-amber-600 dark:text-amber-400 font-semibold' };
    case 'empty':
      return { text: 'Unconfigured', className: 'text-slate-400 dark:text-slate-500' };
    default:
      return { text: 'Nominal', className: 'text-emerald-700 dark:text-emerald-400 font-medium' };
  }
}

export function IpPoolMonitorView({ sessionId, onDataChanged }: IpPoolMonitorViewProps) {
  const [data, setData] = useState<IpPoolTrackerData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [pollIntervalMs, setPollIntervalMs] = useState(3000);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [subTab, setSubTab] = useState<TrackerSubTab>('allocations');
  const [selectedPoolName, setSelectedPoolName] = useState<string>('all');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [search, setSearch] = useState('');

  // Subnet IP Map State
  const [mapPoolName, setMapPoolName] = useState<string>('');
  const [mapSegmentIdx, setMapSegmentIdx] = useState<number>(0);
  const [mapPage, setMapPage] = useState<number>(0);
  const [inspectedIp, setInspectedIp] = useState<string | null>(null);

  // Add / Edit Pool Modal
  const [poolModalOpen, setPoolModalOpen] = useState(false);
  const [editingPool, setEditingPool] = useState<TrackedIpPool | null>(null);
  const [poolForm, setPoolForm] = useState({
    name: '',
    ranges: '',
    nextPool: '',
  });
  const [savingPool, setSavingPool] = useState(false);

  // Reserve Static DHCP Lease Modal
  const [reserveModalOpen, setReserveModalOpen] = useState(false);
  const [reserveForm, setReserveForm] = useState({
    address: '',
    macAddress: '',
    server: 'all',
    comment: '',
  });
  const [savingReserve, setSavingReserve] = useState(false);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);

  const loadTracker = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      else setRefreshing(true);
      try {
        const res = await mikrotikApi.getIpPoolTracker(sessionId);
        setData(res);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load IP pool allocation data');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [sessionId]
  );

  useEffect(() => {
    loadTracker(false);
  }, [loadTracker]);

  useEffect(() => {
    if (!autoRefresh) return;
    let inFlight = false;
    let cancelled = false;
    const id = setInterval(async () => {
      if (inFlight || cancelled || document.visibilityState === 'hidden') return;
      inFlight = true;
      try {
        await loadTracker(true);
      } finally {
        inFlight = false;
      }
    }, pollIntervalMs);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [autoRefresh, pollIntervalMs, loadTracker]);

  const pools = data?.pools || [];
  const allocations = data?.allocations || [];
  const dhcpServers = data?.dhcpServers || [];
  const hotspotServers = data?.hotspotServers || [];
  const summary = data?.summary;

  useEffect(() => {
    if (pools.length > 0 && (!mapPoolName || !pools.some((p) => p.name === mapPoolName))) {
      setMapPoolName(pools[0].name);
      setMapSegmentIdx(0);
      setMapPage(0);
    }
  }, [pools, mapPoolName]);

  const filteredAllocations = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allocations.filter((a) => {
      if (selectedPoolName !== 'all' && a.poolName !== selectedPoolName) return false;
      if (sourceFilter === 'dhcp' && !a.leaseId && a.source !== 'dhcp' && a.source !== 'dhcp+hotspot') {
        return false;
      }
      if (
        sourceFilter === 'hotspot' &&
        !a.hotspotActiveId &&
        !a.hotspotHostId &&
        a.source !== 'hotspot' &&
        a.source !== 'dhcp+hotspot'
      ) {
        return false;
      }
      if (sourceFilter === 'static' && (!a.leaseId || a.dynamic)) return false;
      if (sourceFilter === 'conflict' && a.dhcpStatus !== 'conflict' && a.dhcpStatus !== 'busy') {
        return false;
      }
      if (!q) return true;
      return (
        a.address.toLowerCase().includes(q) ||
        a.macAddress.toLowerCase().includes(q) ||
        a.hostName.toLowerCase().includes(q) ||
        a.username.toLowerCase().includes(q) ||
        a.poolName.toLowerCase().includes(q) ||
        a.dhcpServer.toLowerCase().includes(q) ||
        a.hotspotServer.toLowerCase().includes(q) ||
        a.ownerInfo.toLowerCase().includes(q) ||
        a.comment.toLowerCase().includes(q)
      );
    });
  }, [allocations, selectedPoolName, sourceFilter, search]);

  const selectedMapPool = useMemo(
    () => pools.find((p) => p.name === mapPoolName) || pools[0] || null,
    [pools, mapPoolName]
  );

  const selectedSegment = useMemo(() => {
    if (!selectedMapPool || selectedMapPool.segments.length === 0) return null;
    return selectedMapPool.segments[mapSegmentIdx] || selectedMapPool.segments[0];
  }, [selectedMapPool, mapSegmentIdx]);

  const PAGE_SIZE = 256;
  const totalMapPages = selectedSegment
    ? Math.max(1, Math.ceil(selectedSegment.size / PAGE_SIZE))
    : 1;

  const mapIpCells = useMemo(() => {
    if (!selectedSegment || !selectedMapPool) return [];
    const safePage = Math.min(mapPage, totalMapPages - 1);
    const startOffset = safePage * PAGE_SIZE;
    const count = Math.min(PAGE_SIZE, selectedSegment.size - startOffset);
    const byIp = new Map<string, IpPoolAllocationEntry>();
    for (const a of allocations) {
      if (a.poolName === selectedMapPool.name || !byIp.has(a.address)) {
        byIp.set(a.address, a);
      }
    }

    const cells: Array<{
      ip: string;
      lastOctet: string;
      entry: IpPoolAllocationEntry | null;
      kind: 'free' | 'dhcp-dynamic' | 'dhcp-static' | 'hotspot' | 'conflict' | 'pool-used';
    }> = [];

    for (let i = 0; i < count; i += 1) {
      const ipInt = (selectedSegment.startInt + startOffset + i) >>> 0;
      const ip = intToIpv4(ipInt);
      const entry = byIp.get(ip) || null;
      let kind: 'free' | 'dhcp-dynamic' | 'dhcp-static' | 'hotspot' | 'conflict' | 'pool-used' =
        'free';
      if (entry && !entry.disabled) {
        if (entry.dhcpStatus === 'conflict' || entry.dhcpStatus === 'busy') {
          kind = 'conflict';
        } else if (entry.hotspotActiveId || entry.hotspotState === 'authorized' || entry.hotspotState === 'bypassed') {
          kind = 'hotspot';
        } else if (entry.leaseId && !entry.dynamic) {
          kind = 'dhcp-static';
        } else if (entry.dhcpStatus === 'bound' || entry.dhcpStatus === 'offered') {
          kind = 'dhcp-dynamic';
        } else if (entry.source === 'pool-used') {
          kind = 'pool-used';
        }
      }
      cells.push({
        ip,
        lastOctet: `.${ipInt & 255}`,
        entry,
        kind,
      });
    }
    return cells;
  }, [selectedSegment, selectedMapPool, mapPage, totalMapPages, allocations]);

  const inspectedEntry = useMemo(() => {
    if (!inspectedIp) return null;
    return allocations.find((a) => a.address === inspectedIp) || null;
  }, [inspectedIp, allocations]);

  const alertPools = useMemo(
    () => pools.filter((p) => p.status === 'critical' || p.status === 'warning' || p.conflictCount > 0),
    [pools]
  );

  // Handlers
  const handleSelectPoolFilter = (poolName: string) => {
    setSelectedPoolName((prev) => (prev === poolName ? 'all' : poolName));
    if (poolName !== 'all') {
      setMapPoolName(poolName);
      setMapSegmentIdx(0);
      setMapPage(0);
    }
  };

  const openCreatePool = () => {
    setEditingPool(null);
    setPoolForm({ name: '', ranges: '', nextPool: '' });
    setPoolModalOpen(true);
  };

  const openEditPool = (pool: TrackedIpPool) => {
    setEditingPool(pool);
    setPoolForm({
      name: pool.name,
      ranges: pool.ranges,
      nextPool: pool.nextPool || '',
    });
    setPoolModalOpen(true);
  };

  const handleSavePool = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPool(true);
    setError(null);
    try {
      if (editingPool) {
        await mikrotikApi.updateIpPool(sessionId, editingPool.id, {
          name: poolForm.name.trim(),
          ranges: poolForm.ranges.trim(),
          nextPool: poolForm.nextPool.trim(),
        });
        setNotice(`Updated IP Pool "${poolForm.name.trim()}".`);
      } else {
        await mikrotikApi.createIpPool(sessionId, {
          name: poolForm.name.trim(),
          ranges: poolForm.ranges.trim(),
          nextPool: poolForm.nextPool.trim() || undefined,
        });
        setNotice(`Created IP Pool "${poolForm.name.trim()}".`);
      }
      setPoolModalOpen(false);
      await loadTracker(true);
      onDataChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save IP pool');
    } finally {
      setSavingPool(false);
    }
  };

  const handleDeletePool = async (pool: TrackedIpPool) => {
    if (pool.consumers.length > 0) {
      setError(
        `Pool "${pool.name}" is still assigned to ${pool.consumers.map((c) => c.name).join(', ')}. Reassign those services before deleting.`
      );
      return;
    }
    setBusyActionId(`del-pool-${pool.id}`);
    setError(null);
    try {
      await mikrotikApi.deleteIpPool(sessionId, pool.id);
      setNotice(`Removed IP Pool "${pool.name}".`);
      if (selectedPoolName === pool.name) setSelectedPoolName('all');
      await loadTracker(true);
      onDataChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete IP pool');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleMakeStaticLease = async (entry: IpPoolAllocationEntry) => {
    if (!entry.leaseId) return;
    setBusyActionId(`static-${entry.id}`);
    setError(null);
    try {
      await mikrotikApi.updateDhcpLease(sessionId, entry.leaseId, { makeStatic: true });
      setNotice(`Converted DHCP lease ${entry.address} (${entry.macAddress}) to static.`);
      await loadTracker(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to make lease static');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleReleaseAllocation = async (entry: IpPoolAllocationEntry) => {
    if (!entry.leaseId && !entry.hotspotActiveId && !entry.hotspotHostId) return;
    setBusyActionId(`release-${entry.id}`);
    setError(null);
    try {
      await mikrotikApi.releaseIpAllocation(sessionId, {
        leaseId: entry.leaseId || undefined,
        hotspotActiveId: entry.hotspotActiveId || undefined,
        hotspotHostId: entry.hotspotHostId || undefined,
      });
      setNotice(`Released IP allocation ${entry.address}.`);
      await loadTracker(true);
      onDataChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to release IP allocation');
    } finally {
      setBusyActionId(null);
    }
  };

  const openReserveForIp = (ip: string, poolName?: string) => {
    const matchingDhcp =
      dhcpServers.find((ds) => ds.addressPool === poolName)?.name ||
      dhcpServers[0]?.name ||
      'all';
    setReserveForm({
      address: ip,
      macAddress: '',
      server: matchingDhcp,
      comment: '',
    });
    setReserveModalOpen(true);
  };

  const handleSaveReserve = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingReserve(true);
    setError(null);
    try {
      await mikrotikApi.createDhcpLease(sessionId, {
        address: reserveForm.address.trim(),
        macAddress: reserveForm.macAddress.trim(),
        server: reserveForm.server,
        comment: reserveForm.comment.trim() || undefined,
      });
      setNotice(`Reserved static DHCP lease ${reserveForm.address.trim()}.`);
      setReserveModalOpen(false);
      await loadTracker(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reserve static DHCP lease');
    } finally {
      setSavingReserve(false);
    }
  };

  const sampledLabel = data?.sampledAt
    ? new Date(data.sampledAt).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : '--';

  return (
    <div className="space-y-6">
      {/* Header & Live Telemetry Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-white tracking-tight">
            IP Pool Allocation &amp; Lease Tracker
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono tabular-nums">
            <span>{pools.length} pools</span>
            <span aria-hidden="true">·</span>
            <span>
              {summary?.totalUsed ?? 0} / {summary?.totalCapacity ?? 0} IPs in use
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {autoRefresh ? `Live ${Math.round(pollIntervalMs / 1000)}s` : 'Polling paused'}
            </span>
            <span aria-hidden="true">·</span>
            <span>Sampled {sampledLabel}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setAutoRefresh((v) => !v)}
            className={`inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3.5 text-xs font-medium rounded-lg border whitespace-nowrap shrink-0 transition-colors ${
              autoRefresh
                ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200'
            }`}
          >
            {autoRefresh ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {autoRefresh ? 'Pause Live' : 'Resume Live'}
          </button>

          <select
            aria-label="Polling interval"
            value={pollIntervalMs}
            onChange={(e) => setPollIntervalMs(Number(e.target.value))}
            className="h-11 sm:h-9 px-2.5 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100"
          >
            <option value={3000}>3s</option>
            <option value={5000}>5s</option>
            <option value={10000}>10s</option>
          </select>

          <button
            type="button"
            onClick={() => loadTracker(false)}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading || refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          <button
            type="button"
            onClick={openCreatePool}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-4 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Add IP Pool
          </button>
        </div>
      </div>

      {/* Notices & Errors */}
      {notice && (
        <div className="p-3 text-xs rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-3">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="underline shrink-0">
            Dismiss
          </button>
        </div>
      )}

      {error && (
        <div className="p-3 text-xs rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="underline shrink-0">
            Dismiss
          </button>
        </div>
      )}

      {/* Exhaustion / Conflict Alert Banner */}
      {alertPools.length > 0 && (
        <div className="p-3.5 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/80 dark:bg-amber-950/30 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5 text-amber-900 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold">Pool capacity or conflict attention required: </span>
              <span className="font-mono tabular-nums">
                {alertPools
                  .map(
                    (p) =>
                      `${p.name} (${p.utilizationPct}% used${
                        p.conflictCount > 0 ? `, ${p.conflictCount} conflict` : ''
                      })`
                  )
                  .join(' · ')}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => openEditPool(alertPools[0])}
            className="px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-800 bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-200 font-medium hover:bg-amber-100/60 dark:hover:bg-amber-900/40 whitespace-nowrap shrink-0"
          >
            Expand / Set Overflow Pool
          </button>
        </div>
      )}

      {/* Top Summary Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white/92 dark:bg-slate-900/92 border border-slate-200/90 dark:border-slate-800/90 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Pool Utilization</span>
            <Database className="w-3.5 h-3.5 text-slate-400" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {summary?.overallUtilizationPct ?? 0}%
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {summary?.totalUsed ?? 0} of {summary?.totalCapacity ?? 0} IPs allocated
          </div>
        </div>

        <div className="bg-white/92 dark:bg-slate-900/92 border border-slate-200/90 dark:border-slate-800/90 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Free IP Headroom</span>
            <Layers className="w-3.5 h-3.5 text-slate-400" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
            {summary?.totalAvailable ?? 0}
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            Across {summary?.totalPools ?? 0} configured pools
          </div>
        </div>

        <div className="bg-white/92 dark:bg-slate-900/92 border border-slate-200/90 dark:border-slate-800/90 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>DHCP Leases</span>
            <Server className="w-3.5 h-3.5 text-slate-400" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {summary?.dhcpBoundCount ?? 0}
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {summary?.dhcpStaticCount ?? 0} static · {summary?.conflictCount ?? 0} conflicts
          </div>
        </div>

        <div className="bg-white/92 dark:bg-slate-900/92 border border-slate-200/90 dark:border-slate-800/90 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Hotspot Leases &amp; Hosts</span>
            <Wifi className="w-3.5 h-3.5 text-slate-400" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-blue-600 dark:text-blue-400">
            {summary?.hotspotActiveCount ?? 0}
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {summary?.hotspotHostCount ?? 0} connected hotspot hosts
          </div>
        </div>
      </div>

      {/* Per-Pool Utilization Cards */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Configured IP Pools
          </h2>
          {selectedPoolName !== 'all' && (
            <button
              type="button"
              onClick={() => setSelectedPoolName('all')}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
            >
              Show all pools ({pools.length})
            </button>
          )}
        </div>

        {loading && !data ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {[1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="h-44 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/70 dark:bg-slate-900/70 animate-pulse"
              />
            ))}
          </div>
        ) : pools.length === 0 ? (
          <div className="bg-white/92 dark:bg-slate-900/92 border border-slate-200/90 dark:border-slate-800/90 rounded-xl p-10 text-center space-y-3">
            <Database className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
            <div className="text-sm font-medium text-slate-800 dark:text-slate-200">
              No RouterOS IP pools configured
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Create your first IP pool for DHCP servers, Hotspot interfaces, or VPN tunnels to start monitoring capacity and live leases.
            </p>
            <button
              type="button"
              onClick={openCreatePool}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700"
            >
              <Plus className="w-3.5 h-3.5" />
              Create First IP Pool
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {pools.map((pool) => {
              const selected = selectedPoolName === pool.name;
              const statusMeta = getPoolStatusLabel(pool.status);
              const barColor = getPoolBarColor(pool.status);
              return (
                <div
                  key={pool.id}
                  onClick={() => handleSelectPoolFilter(pool.name)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleSelectPoolFilter(pool.name);
                    }
                  }}
                  className={`text-left rounded-xl p-4 border transition-colors cursor-pointer bg-white/92 dark:bg-slate-900/92 ${
                    selected
                      ? 'border-blue-500 dark:border-blue-500 ring-1 ring-blue-500/20'
                      : 'border-slate-200/90 dark:border-slate-800/90 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {pool.name}
                        </span>
                        <span className={`text-[11px] shrink-0 ${statusMeta.className}`}>
                          {statusMeta.text}
                        </span>
                      </div>
                      <div className="mt-1 text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                        {pool.ranges || 'No ranges defined'}
                        {pool.nextPool ? ` · overflow: ${pool.nextPool}` : ''}
                      </div>
                    </div>

                    <div
                      className="flex items-center gap-1 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => openEditPool(pool)}
                        className="p-1.5 rounded-md text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                        title="Edit pool ranges"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={busyActionId === `del-pool-${pool.id}`}
                        onClick={() => handleDeletePool(pool)}
                        className="p-1.5 rounded-md text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
                        title="Delete IP pool"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Utilization Bar */}
                  <div className="mt-3.5 space-y-1.5">
                    <div className="flex items-baseline justify-between text-xs font-mono tabular-nums">
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {pool.usedCount} / {pool.totalCapacity} used
                      </span>
                      <span className="text-slate-500 dark:text-slate-400">
                        {pool.utilizationPct}% · {pool.availableCount} free
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                        style={{ width: `${Math.min(100, Math.max(pool.usedCount > 0 ? 2 : 0, pool.utilizationPct))}%` }}
                      />
                    </div>
                  </div>

                  {/* Breakdown + Consumers */}
                  <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800/80 space-y-1 text-[11px]">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      <span>DHCP {pool.dhcpBoundCount}</span>
                      <span aria-hidden="true">·</span>
                      <span>Hotspot {pool.hotspotActiveCount}</span>
                      <span aria-hidden="true">·</span>
                      <span>Static {pool.dhcpStaticCount}</span>
                      {pool.conflictCount > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-red-600 dark:text-red-400 font-semibold">
                            {pool.conflictCount} conflict
                          </span>
                        </>
                      )}
                    </div>
                    <div className="text-slate-500 dark:text-slate-400 truncate">
                      {pool.consumers.length > 0
                        ? `Used by ${pool.consumers
                            .map((c) => `${c.kind.toUpperCase()}: ${c.name}`)
                            .join(', ')}`
                        : 'Not bound to a DHCP/Hotspot server'}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Sub-view Switcher & Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center p-1 rounded-lg bg-slate-100/90 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700">
            {(
              [
                { id: 'allocations', label: `Live Leases (${filteredAllocations.length})` },
                { id: 'map', label: 'Subnet IP Map' },
                {
                  id: 'servers',
                  label: `Servers (${dhcpServers.length + hotspotServers.length})`,
                },
              ] as const
            ).map((t) => {
              const active = subTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSubTab(t.id)}
                  className={`relative px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="ip-pool-subtab"
                      transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                      className="absolute inset-0 rounded-md bg-white dark:bg-slate-700 shadow-xs"
                    />
                  )}
                  <span className="relative z-10">{t.label}</span>
                </button>
              );
            })}
          </div>

          {subTab === 'allocations' && (
            <div className="inline-flex items-center p-1 rounded-lg bg-slate-100/90 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 overflow-x-auto max-w-full">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'dhcp', label: 'DHCP' },
                  { id: 'hotspot', label: 'Hotspot' },
                  { id: 'static', label: 'Static' },
                  { id: 'conflict', label: 'Conflicts' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setSourceFilter(f.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    sourceFilter === f.id
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {subTab === 'allocations' && (
            <>
              <select
                aria-label="Filter by IP pool"
                value={selectedPoolName}
                onChange={(e) => setSelectedPoolName(e.target.value)}
                className="h-11 sm:h-9 px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100"
              >
                <option value="all">All Pools</option>
                {pools.map((p) => (
                  <option key={p.id} value={p.name}>
                    {p.name} ({p.usedCount}/{p.totalCapacity})
                  </option>
                ))}
                <option value="unassigned">Unassigned / Outside Pool</option>
              </select>

              <div className="relative flex-1 sm:w-64">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search IP, MAC, host, user..."
                  className="w-full h-11 sm:h-9 pl-8 pr-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                />
              </div>
            </>
          )}
        </div>
      </div>

      {/* Sub-tab 1: Live Allocations & Leases Table */}
      {subTab === 'allocations' && (
        <div className="bg-white/92 dark:bg-slate-900/92 border border-slate-200/90 dark:border-slate-800/90 rounded-xl overflow-hidden">
          {/* Mobile Stack */}
          <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
            {filteredAllocations.map((a) => {
              const hasConflict = a.dhcpStatus === 'conflict' || a.dhcpStatus === 'busy';
              const canMakeStatic = Boolean(a.leaseId && a.dynamic);
              const canRelease = Boolean(a.leaseId || a.hotspotActiveId || a.hotspotHostId);
              return (
                <div key={a.id} className="p-4 space-y-2.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono tabular-nums font-semibold text-sm text-slate-900 dark:text-white">
                        {a.address}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                        {a.poolName} · {a.macAddress || '--'}
                      </div>
                    </div>
                    <div className="text-right shrink-0 text-[11px]">
                      <div
                        className={
                          hasConflict
                            ? 'text-red-600 dark:text-red-400 font-semibold'
                            : a.hotspotState === 'authorized' || a.dhcpStatus === 'bound'
                              ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                              : 'text-slate-600 dark:text-slate-300'
                        }
                      >
                        {a.hotspotState
                          ? `HS: ${a.hotspotState}`
                          : a.dhcpStatus
                            ? `DHCP: ${a.dhcpStatus}`
                            : 'Allocated'}
                      </div>
                      <div className="text-slate-400">
                        {a.leaseId ? (a.dynamic ? 'Dynamic' : 'Static') : 'Pool Active'}
                      </div>
                    </div>
                  </div>

                  <div className="text-[11px] text-slate-600 dark:text-slate-300 pt-1 border-t border-slate-100 dark:border-slate-800/80 space-y-0.5">
                    <div>
                      {a.username ? `User: ${a.username}` : a.hostName || a.ownerInfo || 'Unnamed client'}
                    </div>
                    <div className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {a.expiresAfter ? `Expires ${a.expiresAfter}` : ''}
                      {a.uptime ? ` · Uptime ${a.uptime}` : ''}
                    </div>
                  </div>

                  {(canMakeStatic || canRelease) && (
                    <div className="flex items-center gap-2 pt-1">
                      {canMakeStatic && (
                        <button
                          type="button"
                          disabled={busyActionId === `static-${a.id}`}
                          onClick={() => handleMakeStaticLease(a)}
                          className="flex-1 inline-flex items-center justify-center gap-1 min-h-[44px] rounded-lg border border-emerald-200 dark:border-emerald-900/60 text-emerald-700 dark:text-emerald-400 font-medium"
                        >
                          <Anchor className="w-3.5 h-3.5" />
                          Make Static
                        </button>
                      )}
                      {canRelease && (
                        <button
                          type="button"
                          disabled={busyActionId === `release-${a.id}`}
                          onClick={() => handleReleaseAllocation(a)}
                          className="flex-1 inline-flex items-center justify-center gap-1 min-h-[44px] rounded-lg border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 font-medium"
                        >
                          <Unplug className="w-3.5 h-3.5" />
                          Release
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            {!loading && filteredAllocations.length === 0 && (
              <div className="py-10 text-center text-xs text-slate-400">
                No IP allocations match the current filter.
              </div>
            )}
          </div>

          {/* Desktop High-Density Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-950/40">
                  <th className="py-2.5 px-5">IP Address / Pool</th>
                  <th className="py-2.5 px-3">MAC / Hostname</th>
                  <th className="py-2.5 px-3">Service / Hotspot User</th>
                  <th className="py-2.5 px-3">Status / Mode</th>
                  <th className="py-2.5 px-3">Expiry / Uptime</th>
                  <th className="py-2.5 px-3 text-right">Traffic</th>
                  <th className="py-2.5 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {filteredAllocations.map((a) => {
                  const hasConflict = a.dhcpStatus === 'conflict' || a.dhcpStatus === 'busy';
                  const canMakeStatic = Boolean(a.leaseId && a.dynamic);
                  const canRelease = Boolean(a.leaseId || a.hotspotActiveId || a.hotspotHostId);
                  return (
                    <tr key={a.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-5">
                        <div className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                          {a.address}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          {a.poolName}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
                          {a.macAddress || '--'}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[200px]">
                          {a.hostName || a.ownerInfo || '--'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="text-slate-800 dark:text-slate-200 font-medium">
                          {a.username ? a.username : a.dhcpServer || a.hotspotServer || 'Pool'}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          {[a.dhcpServer && `DHCP:${a.dhcpServer}`, a.hotspotServer && `HS:${a.hotspotServer}`]
                            .filter(Boolean)
                            .join(' · ') || 'Router pool'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div
                          className={
                            hasConflict
                              ? 'text-red-600 dark:text-red-400 font-semibold'
                              : a.hotspotState === 'authorized' || a.dhcpStatus === 'bound'
                                ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                                : a.hotspotState === 'bypassed'
                                  ? 'text-blue-600 dark:text-blue-400 font-medium'
                                  : 'text-slate-600 dark:text-slate-300'
                          }
                        >
                          {hasConflict
                            ? `Conflict (${a.dhcpStatus})`
                            : [
                                a.dhcpStatus && `DHCP ${a.dhcpStatus}`,
                                a.hotspotState && `Hotspot ${a.hotspotState}`,
                              ]
                                .filter(Boolean)
                                .join(' · ') || 'Active'}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {a.leaseId ? (a.dynamic ? 'Dynamic' : 'Static Reservation') : 'Dynamic Pool'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        <div>{a.expiresAfter || '--'}</div>
                        <div className="text-[11px] text-slate-400">
                          {a.uptime ? `up ${a.uptime}` : a.lastSeen ? `seen ${a.lastSeen}` : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {a.bytesIn > 0 || a.bytesOut > 0 ? (
                          <div>
                            <span className="text-emerald-700 dark:text-emerald-400">
                              ↓{formatBytes(a.bytesIn)}
                            </span>{' '}
                            <span className="text-blue-600 dark:text-blue-400">
                              ↑{formatBytes(a.bytesOut)}
                            </span>
                          </div>
                        ) : (
                          '--'
                        )}
                      </td>
                      <td className="py-2.5 px-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {canMakeStatic && (
                            <button
                              type="button"
                              disabled={busyActionId === `static-${a.id}`}
                              onClick={() => handleMakeStaticLease(a)}
                              className="p-1.5 rounded-md text-slate-500 hover:text-emerald-600 dark:hover:text-emerald-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                              title="Make DHCP lease static"
                            >
                              <Anchor className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canRelease && (
                            <button
                              type="button"
                              disabled={busyActionId === `release-${a.id}`}
                              onClick={() => handleReleaseAllocation(a)}
                              className="p-1.5 rounded-md text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                              title="Release lease / disconnect hotspot host"
                            >
                              <Unplug className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {!canMakeStatic && !canRelease && (
                            <span className="text-[11px] text-slate-400">--</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {!loading && filteredAllocations.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-slate-400">
                      No IP pool leases or hotspot allocations match the current filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Sub-tab 2: Interactive Subnet Occupancy Map */}
      {subTab === 'map' && (
        <div className="bg-white/92 dark:bg-slate-900/92 border border-slate-200/90 dark:border-slate-800/90 rounded-xl p-5 space-y-4">
          {!selectedMapPool || !selectedSegment ? (
            <div className="py-10 text-center text-xs text-slate-400">
              <Grid className="w-6 h-6 mx-auto mb-2 opacity-60" />
              Select or create a pool with valid IPv4 ranges to inspect its address occupancy grid.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Pool for subnet map"
                    value={selectedMapPool.name}
                    onChange={(e) => {
                      setMapPoolName(e.target.value);
                      setMapSegmentIdx(0);
                      setMapPage(0);
                      setInspectedIp(null);
                    }}
                    className="h-9 px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100"
                  >
                    {pools.map((p) => (
                      <option key={p.id} value={p.name}>
                        {p.name} ({p.usedCount}/{p.totalCapacity})
                      </option>
                    ))}
                  </select>

                  {selectedMapPool.segments.length > 1 && (
                    <select
                      aria-label="Pool range segment"
                      value={mapSegmentIdx}
                      onChange={(e) => {
                        setMapSegmentIdx(Number(e.target.value));
                        setMapPage(0);
                        setInspectedIp(null);
                      }}
                      className="h-9 px-3 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100"
                    >
                      {selectedMapPool.segments.map((seg, idx) => (
                        <option key={seg.raw} value={idx}>
                          {seg.startIp} – {seg.endIp} ({seg.size} IPs)
                        </option>
                      ))}
                    </select>
                  )}

                  <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {selectedSegment.startIp} – {selectedSegment.endIp} ({selectedSegment.size} IPs)
                  </span>
                </div>

                {totalMapPages > 1 && (
                  <div className="flex items-center gap-1.5 text-xs font-mono tabular-nums">
                    <button
                      type="button"
                      disabled={mapPage === 0}
                      onClick={() => setMapPage((p) => Math.max(0, p - 1))}
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <span className="px-2 text-slate-600 dark:text-slate-300">
                      Block {mapPage + 1} / {totalMapPages}
                    </span>
                    <button
                      type="button"
                      disabled={mapPage >= totalMapPages - 1}
                      onClick={() => setMapPage((p) => Math.min(totalMapPages - 1, p + 1))}
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>

              {/* Legend */}
              <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-600 dark:text-slate-300">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-xs bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700" />
                  Available (click to reserve)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-xs bg-emerald-500/20 border border-emerald-500/50" />
                  DHCP Dynamic
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-xs bg-indigo-500/20 border border-indigo-500/50" />
                  DHCP Static
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-xs bg-blue-500/20 border border-blue-500/50" />
                  Hotspot Active
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-xs bg-red-500/20 border border-red-500/60" />
                  Conflict / Busy
                </span>
              </div>

              {/* IP Grid */}
              <div className="grid grid-cols-8 sm:grid-cols-12 md:grid-cols-16 gap-1.5">
                {mapIpCells.map((cell) => {
                  const selectedCell = inspectedIp === cell.ip;
                  const cellClasses =
                    cell.kind === 'conflict'
                      ? 'bg-red-500/20 border-red-500/60 text-red-700 dark:text-red-300 font-semibold'
                      : cell.kind === 'hotspot'
                        ? 'bg-blue-500/20 border-blue-500/50 text-blue-700 dark:text-blue-300 font-medium'
                        : cell.kind === 'dhcp-static'
                          ? 'bg-indigo-500/20 border-indigo-500/50 text-indigo-700 dark:text-indigo-300 font-medium'
                          : cell.kind === 'dhcp-dynamic' || cell.kind === 'pool-used'
                            ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-700 dark:text-emerald-300 font-medium'
                            : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700/80 text-slate-500 dark:text-slate-400 hover:border-blue-400';

                  return (
                    <button
                      key={cell.ip}
                      type="button"
                      onClick={() => {
                        if (cell.entry) {
                          setInspectedIp(cell.ip);
                        } else {
                          setInspectedIp(cell.ip);
                        }
                      }}
                      title={
                        cell.entry
                          ? `${cell.ip} · ${cell.entry.username || cell.entry.hostName || cell.entry.macAddress || 'In use'}`
                          : `${cell.ip} · Available`
                      }
                      className={`h-8 rounded-md border text-[11px] font-mono tabular-nums transition-transform hover:scale-105 ${cellClasses} ${
                        selectedCell ? 'ring-2 ring-blue-500' : ''
                      }`}
                    >
                      {cell.lastOctet}
                    </button>
                  );
                })}
              </div>

              {/* Selected IP Inspector */}
              {inspectedIp && (
                <div className="mt-3 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 flex flex-wrap items-center justify-between gap-3 text-xs">
                  {inspectedEntry ? (
                    <>
                      <div className="space-y-1">
                        <div className="font-mono font-semibold text-slate-900 dark:text-white">
                          {inspectedEntry.address} ·{' '}
                          <span className="font-normal text-slate-600 dark:text-slate-300">
                            {inspectedEntry.macAddress || 'No MAC'}
                          </span>
                        </div>
                        <div className="text-slate-600 dark:text-slate-300">
                          {inspectedEntry.username
                            ? `Hotspot user: ${inspectedEntry.username}`
                            : inspectedEntry.hostName || inspectedEntry.ownerInfo || 'Allocated client'}
                          {inspectedEntry.expiresAfter ? ` · Expires ${inspectedEntry.expiresAfter}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {inspectedEntry.leaseId && inspectedEntry.dynamic && (
                          <button
                            type="button"
                            onClick={() => handleMakeStaticLease(inspectedEntry)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 font-medium"
                          >
                            <Anchor className="w-3.5 h-3.5" />
                            Make Static
                          </button>
                        )}
                        {(inspectedEntry.leaseId ||
                          inspectedEntry.hotspotActiveId ||
                          inspectedEntry.hotspotHostId) && (
                          <button
                            type="button"
                            onClick={() => handleReleaseAllocation(inspectedEntry)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 text-red-600 dark:text-red-400 font-medium"
                          >
                            <Unplug className="w-3.5 h-3.5" />
                            Release
                          </button>
                        )}
                      </div>
                    </>
                  ) : (
                    <>
                      <div>
                        <span className="font-mono font-semibold text-slate-900 dark:text-white">
                          {inspectedIp}
                        </span>
                        <span className="text-slate-500 dark:text-slate-400">
                          {' '}
                          · Available in pool "{selectedMapPool.name}"
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => openReserveForIp(inspectedIp, selectedMapPool.name)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 text-white font-medium hover:bg-blue-700"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Reserve Static Lease
                      </button>
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Sub-tab 3: DHCP & Hotspot Pool Consumers */}
      {subTab === 'servers' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white/92 dark:bg-slate-900/92 border border-slate-200/90 dark:border-slate-800/90 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                DHCP Servers ({dhcpServers.length})
              </h3>
              <span className="text-[11px] font-mono text-slate-400">/ip/dhcp-server</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-950/40">
                    <th className="py-2.5 px-5">Server</th>
                    <th className="py-2.5 px-3">Interface</th>
                    <th className="py-2.5 px-3">Address Pool</th>
                    <th className="py-2.5 px-5 text-right">Lease Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {dhcpServers.map((ds) => (
                    <tr key={ds.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-5 font-medium text-slate-900 dark:text-white">
                        {ds.name}
                        {ds.disabled && (
                          <span className="ml-1.5 text-[11px] text-red-500">Disabled</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-600 dark:text-slate-300">
                        {ds.interfaceName}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-blue-600 dark:text-blue-400">
                        {ds.addressPool || 'static-only'}
                      </td>
                      <td className="py-2.5 px-5 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        {ds.leaseTime || '10m'}
                      </td>
                    </tr>
                  ))}
                  {dhcpServers.length === 0 && (
                    <tr>
                      <td colSpan={4} className="py-8 text-center text-slate-400">
                        No DHCP servers configured on router.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white/92 dark:bg-slate-900/92 border border-slate-200/90 dark:border-slate-800/90 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Hotspot Servers ({hotspotServers.length})
              </h3>
              <span className="text-[11px] font-mono text-slate-400">/ip/hotspot</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-950/40">
                    <th className="py-2.5 px-5">Server</th>
                    <th className="py-2.5 px-3">Interface</th>
                    <th className="py-2.5 px-3">Address Pool</th>
                    <th className="py-2.5 px-5 text-right">Profile</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {hotspotServers.map((hs) => (
                    <tr key={hs.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-5 font-medium text-slate-900 dark:text-white">
                        {hs.name}
                        {hs.disabled && (
                          <span className="ml-1.5 text-[11px] text-red-500">Disabled</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-600 dark:text-slate-300">
                        {hs.interfaceName}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-blue-600 dark:text-blue-400">
                        {hs.addressPool || 'none'}
                      </td>
                      <td className="py-2.5 px-5 text-right font-mono text-slate-600 dark:text-slate-300">
                        {hs.profile || 'default'}
                      </td>
                    </tr>
                  ))}
                  {hotspotServers.length === 0 && (
                    <tr>
                      <td colSpan={4} className="py-8 text-center text-slate-400">
                        No Hotspot servers configured on router.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit IP Pool Modal */}
      <MotionModal
        open={poolModalOpen}
        onBackdropClick={() => setPoolModalOpen(false)}
        panelClassName="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            {editingPool ? `Edit IP Pool: ${editingPool.name}` : 'Create IP Pool'}
          </h3>
          <button
            type="button"
            onClick={() => setPoolModalOpen(false)}
            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <form onSubmit={handleSavePool} className="p-5 space-y-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Pool Name
            </label>
            <input
              type="text"
              required
              value={poolForm.name}
              onChange={(e) => setPoolForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="e.g. hs-pool-1"
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Address Ranges
            </label>
            <input
              type="text"
              required
              value={poolForm.ranges}
              onChange={(e) => setPoolForm((f) => ({ ...f, ranges: e.target.value }))}
              placeholder="e.g. 10.5.50.10-10.5.50.254 or 192.168.88.0/24"
              className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
            />
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Separate multiple IPv4 ranges, CIDRs, or single IPs with commas.
            </p>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Overflow Next Pool (Optional)
            </label>
            <select
              value={poolForm.nextPool}
              onChange={(e) => setPoolForm((f) => ({ ...f, nextPool: e.target.value }))}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
            >
              <option value="">None</option>
              {pools
                .filter((p) => !editingPool || p.id !== editingPool.id)
                .map((p) => (
                  <option key={p.id} value={p.name}>
                    {p.name} ({p.ranges})
                  </option>
                ))}
            </select>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setPoolModalOpen(false)}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingPool}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {savingPool ? 'Saving...' : editingPool ? 'Save Changes' : 'Create Pool'}
            </button>
          </div>
        </form>
      </MotionModal>

      {/* Reserve Static DHCP Lease Modal */}
      <MotionModal
        open={reserveModalOpen}
        onBackdropClick={() => setReserveModalOpen(false)}
        panelClassName="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Reserve Static DHCP Lease
          </h3>
          <button
            type="button"
            onClick={() => setReserveModalOpen(false)}
            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <form onSubmit={handleSaveReserve} className="p-5 space-y-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              IP Address
            </label>
            <input
              type="text"
              required
              value={reserveForm.address}
              onChange={(e) => setReserveForm((f) => ({ ...f, address: e.target.value }))}
              className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              MAC Address
            </label>
            <input
              type="text"
              required
              placeholder="AA:BB:CC:DD:EE:FF"
              value={reserveForm.macAddress}
              onChange={(e) => setReserveForm((f) => ({ ...f, macAddress: e.target.value }))}
              className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              DHCP Server
            </label>
            <select
              value={reserveForm.server}
              onChange={(e) => setReserveForm((f) => ({ ...f, server: e.target.value }))}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
            >
              <option value="all">all</option>
              {dhcpServers.map((ds) => (
                <option key={ds.id} value={ds.name}>
                  {ds.name} ({ds.addressPool || 'static-only'})
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Comment (Optional)
            </label>
            <input
              type="text"
              value={reserveForm.comment}
              onChange={(e) => setReserveForm((f) => ({ ...f, comment: e.target.value }))}
              placeholder="Device or customer label"
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setReserveModalOpen(false)}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingReserve}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {savingReserve ? 'Reserving...' : 'Save Static Lease'}
            </button>
          </div>
        </form>
      </MotionModal>
    </div>
  );
}
