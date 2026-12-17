import { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowDown,
  ArrowUp,
  Edit3,
  Gauge,
  Layers,
  Pause,
  Play,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { mikrotikApi } from '../lib/api';
import { formatBps } from '../lib/format';
import type {
  QueueTreeEntry,
  QueueTypeEntry,
  RouterInterface,
  SimpleQueue,
} from '../types/mikrotik';
import { MotionModal } from './MotionPrimitives';

interface QueueManagerViewProps {
  sessionId: string;
  interfaces: RouterInterface[];
}

type QueueTab = 'simple' | 'tree' | 'types';
type SimpleFilter = 'all' | 'enabled' | 'disabled' | 'static' | 'dynamic';

function parseRatePairBps(raw: string): { up: number; down: number } {
  const parsePart = (tok: string) => {
    const clean = tok.trim().toLowerCase().replace(/bps$/, '');
    const m = clean.match(/^(-?\d+(?:\.\d+)?)\s*([kmg])?$/i);
    if (!m) return 0;
    const v = Number(m[1]);
    if (!Number.isFinite(v) || v <= 0) return 0;
    const u = (m[2] || '').toLowerCase();
    if (u === 'g') return v * 1_000_000_000;
    if (u === 'm') return v * 1_000_000;
    if (u === 'k') return v * 1_000;
    return v;
  };
  const [u = '0', d = '0'] = (raw || '').split('/');
  return { up: parsePart(u), down: parsePart(d) };
}

export function QueueManagerView({ sessionId, interfaces }: QueueManagerViewProps) {
  const [tab, setTab] = useState<QueueTab>('simple');
  const [simpleQueues, setSimpleQueues] = useState<SimpleQueue[]>([]);
  const [queueTrees, setQueueTrees] = useState<QueueTreeEntry[]>([]);
  const [queueTypes, setQueueTypes] = useState<QueueTypeEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [search, setSearch] = useState('');
  const [simpleFilter, setSimpleFilter] = useState<SimpleFilter>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Simple Queue Modal
  const [simpleModalOpen, setSimpleModalOpen] = useState(false);
  const [editingSimple, setEditingSimple] = useState<SimpleQueue | null>(null);
  const [savingSimple, setSavingSimple] = useState(false);
  const [simpleForm, setSimpleForm] = useState({
    name: '',
    target: '10.50.10.0/24',
    dst: '',
    parent: 'none',
    maxLimit: '10M/20M',
    limitAt: '',
    burstLimit: '',
    burstThreshold: '',
    burstTime: '',
    priority: '8/8',
    queueType: 'default-small/default-small',
    packetMarks: '',
    comment: '',
    disabled: false,
  });

  // Queue Tree Modal
  const [treeModalOpen, setTreeModalOpen] = useState(false);
  const [editingTree, setEditingTree] = useState<QueueTreeEntry | null>(null);
  const [savingTree, setSavingTree] = useState(false);
  const [treeForm, setTreeForm] = useState({
    name: '',
    parent: 'global',
    packetMark: '',
    queueType: 'default-small',
    priority: 8,
    limitAt: '',
    maxLimit: '50M',
    burstLimit: '',
    burstThreshold: '',
    burstTime: '',
    comment: '',
    disabled: false,
  });

  // Queue Type Modal
  const [typeModalOpen, setTypeModalOpen] = useState(false);
  const [editingType, setEditingType] = useState<QueueTypeEntry | null>(null);
  const [savingType, setSavingType] = useState(false);
  const [typeForm, setTypeForm] = useState({
    name: '',
    kind: 'pcq',
    pcqRate: '10M',
    pcqLimit: '50',
    pcqTotalLimit: '2000',
    pcqClassifier: 'dst-address',
    pfifoLimit: '50',
    bfifoLimit: '15000',
    sfqPerturb: '5',
    sfqAllot: '1514',
  });

  const loadAll = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      else setRefreshing(true);
      try {
        const res = await mikrotikApi.getFullQueues(sessionId);
        setSimpleQueues(res.simpleQueues || []);
        setQueueTrees(res.queueTrees || []);
        setQueueTypes(res.queueTypes || []);
        setError(null);
      } catch (err) {
        if (!silent) {
          setError(err instanceof Error ? err.message : 'Failed to load queue configuration');
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [sessionId]
  );

  useEffect(() => {
    loadAll(false);
  }, [loadAll]);

  useEffect(() => {
    if (!autoRefresh) return;
    let inFlight = false;
    let cancelled = false;
    const id = setInterval(async () => {
      if (inFlight || cancelled || document.visibilityState === 'hidden') return;
      inFlight = true;
      try {
        await loadAll(true);
      } finally {
        inFlight = false;
      }
    }, 2000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [autoRefresh, loadAll]);

  const queueTypeNames = useMemo(() => {
    const base = new Set(['default', 'default-small', 'synchronous-default', 'ethernet-default']);
    for (const qt of queueTypes) {
      if (qt.name) base.add(qt.name);
    }
    return Array.from(base);
  }, [queueTypes]);

  const treeParentChoices = useMemo(() => {
    const set = new Set<string>(['global']);
    for (const iface of interfaces) {
      if (iface.name) set.add(iface.name);
    }
    for (const t of queueTrees) {
      if (t.name && (!editingTree || t.id !== editingTree.id)) set.add(t.name);
    }
    return Array.from(set);
  }, [interfaces, queueTrees, editingTree]);

  const q = search.trim().toLowerCase();

  const filteredSimple = useMemo(
    () =>
      simpleQueues.filter((item) => {
        if (simpleFilter === 'enabled' && item.disabled) return false;
        if (simpleFilter === 'disabled' && !item.disabled) return false;
        if (simpleFilter === 'dynamic' && !item.dynamic) return false;
        if (simpleFilter === 'static' && item.dynamic) return false;
        if (!q) return true;
        return (
          item.name.toLowerCase().includes(q) ||
          item.target.toLowerCase().includes(q) ||
          (item.parent || '').toLowerCase().includes(q) ||
          (item.comment || '').toLowerCase().includes(q)
        );
      }),
    [simpleQueues, simpleFilter, q]
  );

  const filteredTrees = useMemo(
    () =>
      queueTrees.filter((item) => {
        if (!q) return true;
        return (
          item.name.toLowerCase().includes(q) ||
          item.parent.toLowerCase().includes(q) ||
          item.packetMark.toLowerCase().includes(q) ||
          (item.comment || '').toLowerCase().includes(q)
        );
      }),
    [queueTrees, q]
  );

  const filteredTypes = useMemo(
    () =>
      queueTypes.filter((item) => {
        if (!q) return true;
        return (
          item.name.toLowerCase().includes(q) ||
          item.kind.toLowerCase().includes(q) ||
          (item.pcqClassifier || '').toLowerCase().includes(q)
        );
      }),
    [queueTypes, q]
  );

  const summary = useMemo(() => {
    let totalRxBps = 0;
    let totalTxBps = 0;
    let activeSimple = 0;
    for (const s of simpleQueues) {
      if (!s.disabled) activeSimple += 1;
      totalRxBps += s.rxRateBps || 0;
      totalTxBps += s.txRateBps || 0;
    }
    return {
      totalSimple: simpleQueues.length,
      activeSimple,
      totalRxBps,
      totalTxBps,
      totalTrees: queueTrees.length,
      totalTypes: queueTypes.length,
    };
  }, [simpleQueues, queueTrees, queueTypes]);

  // Simple Queue Handlers
  const openCreateSimple = () => {
    setEditingSimple(null);
    setSimpleForm({
      name: '',
      target: '10.50.10.0/24',
      dst: '',
      parent: 'none',
      maxLimit: '10M/20M',
      limitAt: '',
      burstLimit: '',
      burstThreshold: '',
      burstTime: '',
      priority: '8/8',
      queueType: 'default-small/default-small',
      packetMarks: '',
      comment: '',
      disabled: false,
    });
    setSimpleModalOpen(true);
  };

  const openEditSimple = (item: SimpleQueue) => {
    setEditingSimple(item);
    setSimpleForm({
      name: item.name,
      target: item.target,
      dst: item.dst || '',
      parent: item.parent || 'none',
      maxLimit: item.maxLimit || '0/0',
      limitAt: item.limitAt && item.limitAt !== '0/0' ? item.limitAt : '',
      burstLimit: item.burstLimit && item.burstLimit !== '0/0' ? item.burstLimit : '',
      burstThreshold:
        item.burstThreshold && item.burstThreshold !== '0/0' ? item.burstThreshold : '',
      burstTime: item.burstTime && item.burstTime !== '0s/0s' ? item.burstTime : '',
      priority: item.priority || '8/8',
      queueType: item.queueType || 'default-small/default-small',
      packetMarks: item.packetMarks || '',
      comment: item.comment || '',
      disabled: item.disabled,
    });
    setSimpleModalOpen(true);
  };

  const handleSaveSimple = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSimple(true);
    setError(null);
    setNotice(null);
    try {
      if (editingSimple) {
        await mikrotikApi.updateQueue(sessionId, editingSimple.id, simpleForm);
        setNotice(`Updated queue "${simpleForm.name}".`);
      } else {
        await mikrotikApi.createQueue(sessionId, simpleForm);
        setNotice(`Created queue "${simpleForm.name}".`);
      }
      setSimpleModalOpen(false);
      await loadAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save simple queue');
    } finally {
      setSavingSimple(false);
    }
  };

  const handleToggleSimple = async (item: SimpleQueue) => {
    setBusyId(item.id);
    try {
      await mikrotikApi.updateQueue(sessionId, item.id, { disabled: !item.disabled });
      await loadAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle queue');
    } finally {
      setBusyId(null);
    }
  };

  const handleMoveSimple = async (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= filteredSimple.length) return;
    const moving = filteredSimple[index];
    const dest = filteredSimple[targetIdx];
    setBusyId(moving.id);
    try {
      await mikrotikApi.moveSimpleQueue(sessionId, moving.id, dest.id);
      await loadAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reorder queue');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteSimple = async (item: SimpleQueue) => {
    setBusyId(item.id);
    try {
      await mikrotikApi.deleteQueue(sessionId, item.id);
      setNotice(`Deleted queue "${item.name}".`);
      await loadAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete queue');
    } finally {
      setBusyId(null);
    }
  };

  const handleResetSimpleCounters = async (id?: string) => {
    setBusyId(id || 'reset-all-simple');
    try {
      await mikrotikApi.resetSimpleQueueCounters(sessionId, id);
      setNotice(id ? 'Queue counters reset.' : 'Reset counters on all Simple Queues.');
      await loadAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset counters');
    } finally {
      setBusyId(null);
    }
  };

  // Queue Tree Handlers
  const openCreateTree = () => {
    setEditingTree(null);
    setTreeForm({
      name: '',
      parent: 'global',
      packetMark: '',
      queueType: queueTypeNames[0] || 'default-small',
      priority: 8,
      limitAt: '',
      maxLimit: '50M',
      burstLimit: '',
      burstThreshold: '',
      burstTime: '',
      comment: '',
      disabled: false,
    });
    setTreeModalOpen(true);
  };

  const openEditTree = (item: QueueTreeEntry) => {
    setEditingTree(item);
    setTreeForm({
      name: item.name,
      parent: item.parent,
      packetMark: item.packetMark,
      queueType: item.queueType,
      priority: item.priority,
      limitAt: item.limitAt === '0' ? '' : item.limitAt,
      maxLimit: item.maxLimit === '0' ? '' : item.maxLimit,
      burstLimit: item.burstLimit === '0' ? '' : item.burstLimit,
      burstThreshold: item.burstThreshold === '0' ? '' : item.burstThreshold,
      burstTime: item.burstTime === '0s' ? '' : item.burstTime,
      comment: item.comment || '',
      disabled: item.disabled,
    });
    setTreeModalOpen(true);
  };

  const handleSaveTree = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingTree(true);
    setError(null);
    setNotice(null);
    try {
      if (editingTree) {
        await mikrotikApi.updateQueueTree(sessionId, editingTree.id, treeForm);
        setNotice(`Updated queue tree "${treeForm.name}".`);
      } else {
        await mikrotikApi.createQueueTree(sessionId, treeForm);
        setNotice(`Created queue tree "${treeForm.name}".`);
      }
      setTreeModalOpen(false);
      await loadAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save queue tree');
    } finally {
      setSavingTree(false);
    }
  };

  const handleToggleTree = async (item: QueueTreeEntry) => {
    setBusyId(item.id);
    try {
      await mikrotikApi.updateQueueTree(sessionId, item.id, { disabled: !item.disabled });
      await loadAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle queue tree');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteTree = async (item: QueueTreeEntry) => {
    setBusyId(item.id);
    try {
      await mikrotikApi.deleteQueueTree(sessionId, item.id);
      setNotice(`Deleted queue tree "${item.name}".`);
      await loadAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete queue tree');
    } finally {
      setBusyId(null);
    }
  };

  const handleResetTreeCounters = async (id?: string) => {
    setBusyId(id || 'reset-all-tree');
    try {
      await mikrotikApi.resetQueueTreeCounters(sessionId, id);
      setNotice(id ? 'Queue tree counters reset.' : 'Reset counters on all Queue Tree rules.');
      await loadAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset queue tree counters');
    } finally {
      setBusyId(null);
    }
  };

  // Queue Type Handlers
  const openCreateType = () => {
    setEditingType(null);
    setTypeForm({
      name: '',
      kind: 'pcq',
      pcqRate: '10M',
      pcqLimit: '50',
      pcqTotalLimit: '2000',
      pcqClassifier: 'dst-address',
      pfifoLimit: '50',
      bfifoLimit: '15000',
      sfqPerturb: '5',
      sfqAllot: '1514',
    });
    setTypeModalOpen(true);
  };

  const openEditType = (item: QueueTypeEntry) => {
    setEditingType(item);
    setTypeForm({
      name: item.name,
      kind: item.kind,
      pcqRate: item.pcqRate || '0',
      pcqLimit: item.pcqLimit || '50',
      pcqTotalLimit: item.pcqTotalLimit || '2000',
      pcqClassifier: item.pcqClassifier || 'dst-address',
      pfifoLimit: item.pfifoLimit || '50',
      bfifoLimit: item.bfifoLimit || '15000',
      sfqPerturb: item.sfqPerturb || '5',
      sfqAllot: item.sfqAllot || '1514',
    });
    setTypeModalOpen(true);
  };

  const handleSaveType = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingType(true);
    setError(null);
    setNotice(null);
    try {
      if (editingType) {
        await mikrotikApi.updateQueueType(sessionId, editingType.id, typeForm);
        setNotice(`Updated queue type "${typeForm.name}".`);
      } else {
        await mikrotikApi.createQueueType(sessionId, typeForm);
        setNotice(`Created queue type "${typeForm.name}".`);
      }
      setTypeModalOpen(false);
      await loadAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save queue type');
    } finally {
      setSavingType(false);
    }
  };

  const handleDeleteType = async (item: QueueTypeEntry) => {
    setBusyId(item.id);
    try {
      await mikrotikApi.deleteQueueType(sessionId, item.id);
      setNotice(`Deleted queue type "${item.name}".`);
      await loadAll(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete queue type');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-white tracking-tight">
            Full Queue &amp; QoS Manager
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Live bandwidth shaping, rule priority ordering, HTB Queue Trees, and PCQ/SFQ Queue Types
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setAutoRefresh((v) => !v)}
            className={`inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[36px] px-3 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
              autoRefresh
                ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200'
            }`}
          >
            {autoRefresh ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {autoRefresh ? 'Live 2s' : 'Paused'}
          </button>

          <button
            type="button"
            onClick={() => loadAll(true)}
            disabled={refreshing || loading}
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[36px] px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing || loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          {tab !== 'types' && (
            <button
              type="button"
              onClick={() =>
                tab === 'simple' ? handleResetSimpleCounters() : handleResetTreeCounters()
              }
              disabled={busyId === 'reset-all-simple' || busyId === 'reset-all-tree'}
              className="inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[36px] px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap disabled:opacity-60"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Counters
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              if (tab === 'simple') openCreateSimple();
              else if (tab === 'tree') openCreateTree();
              else openCreateType();
            }}
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[36px] px-4 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            {tab === 'simple'
              ? 'Add Simple Queue'
              : tab === 'tree'
                ? 'Add Queue Tree'
                : 'Add Queue Type'}
          </button>
        </div>
      </div>

      {/* 4-Column KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-slate-200/80 dark:bg-slate-800/80 border border-slate-200/90 dark:border-slate-800/90 rounded-xl overflow-hidden backdrop-blur-xs">
        <div className="p-4 bg-white/92 dark:bg-slate-900/92">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Simple Queues</div>
          <div className="text-xl sm:text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            {summary.totalSimple}
          </div>
          <div className="text-[11px] text-emerald-700 dark:text-emerald-400 mt-1">
            {summary.activeSimple} active · {summary.totalSimple - summary.activeSimple} disabled
          </div>
        </div>

        <div className="p-4 bg-white/92 dark:bg-slate-900/92">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Queued Throughput (Up / Down)
          </div>
          <div className="text-base sm:text-lg font-semibold font-mono tabular-nums text-blue-600 dark:text-blue-400 mt-1 truncate">
            {formatBps(summary.totalRxBps)}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mt-1 truncate">
            Down: {formatBps(summary.totalTxBps)}
          </div>
        </div>

        <div className="p-4 bg-white/92 dark:bg-slate-900/92">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Queue Tree (HTB)</div>
          <div className="text-xl sm:text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            {summary.totalTrees}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            Hierarchical packet-mark rules
          </div>
        </div>

        <div className="p-4 bg-white/92 dark:bg-slate-900/92">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Queue Types</div>
          <div className="text-xl sm:text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            {summary.totalTypes}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            PCQ, SFQ, FIFO &amp; CoDel disciplines
          </div>
        </div>
      </div>

      {notice && (
        <div className="p-3 text-xs rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-2">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="p-0.5 hover:opacity-70">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {error && (
        <div className="p-3 text-xs rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="p-0.5 hover:opacity-70">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Navigation Tabs + Search + Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          {[
            { id: 'simple' as const, label: `Simple Queues (${simpleQueues.length})`, icon: Gauge },
            { id: 'tree' as const, label: `Queue Tree (${queueTrees.length})`, icon: Layers },
            { id: 'types' as const, label: `Queue Types (${queueTypes.length})`, icon: SlidersHorizontal },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          {tab === 'simple' && (
            <select
              aria-label="Filter simple queues"
              value={simpleFilter}
              onChange={(e) => setSimpleFilter(e.target.value as SimpleFilter)}
              className="h-9 px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100"
            >
              <option value="all">All Queues</option>
              <option value="enabled">Enabled Only</option>
              <option value="disabled">Disabled Only</option>
              <option value="static">Static Only</option>
              <option value="dynamic">Dynamic (Hotspot/PPPoE)</option>
            </select>
          )}
          <div className="relative flex-1 sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter queues, targets, marks..."
              className="w-full h-9 pl-8 pr-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
            />
          </div>
        </div>
      </div>

      {/* Tab Content */}
      {loading && simpleQueues.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-xs text-slate-500 dark:text-slate-400">
          Loading RouterOS queues and rate shaping tables...
        </div>
      ) : tab === 'simple' ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-950/40">
                  <th className="py-2.5 px-4"># / Order</th>
                  <th className="py-2.5 px-3">Name &amp; Target</th>
                  <th className="py-2.5 px-3">Max / Limit-At / Burst</th>
                  <th className="py-2.5 px-3">Type · Prio · Parent</th>
                  <th className="py-2.5 px-3">Live Rate &amp; Utilization</th>
                  <th className="py-2.5 px-3 text-right">Transferred / Dropped</th>
                  <th className="py-2.5 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {filteredSimple.map((item, idx) => {
                  const maxPair = parseRatePairBps(item.maxLimit);
                  const upPct =
                    maxPair.up > 0 ? Math.min(100, ((item.rxRateBps || 0) / maxPair.up) * 100) : 0;
                  const downPct =
                    maxPair.down > 0
                      ? Math.min(100, ((item.txRateBps || 0) / maxPair.down) * 100)
                      : 0;
                  const utilPct = Math.max(upPct, downPct);
                  const canMove = simpleFilter === 'all' && !q;
                  return (
                    <tr
                      key={item.id}
                      className={`transition-colors ${
                        item.disabled
                          ? 'opacity-60 bg-slate-50/40 dark:bg-slate-950/30'
                          : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="py-3 px-4 font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <span className="w-5 text-slate-700 dark:text-slate-300 font-semibold">
                            {idx + 1}
                          </span>
                          {canMove && (
                            <>
                              <button
                                type="button"
                                disabled={idx === 0 || busyId === item.id}
                                onClick={() => handleMoveSimple(idx, -1)}
                                title="Move higher priority"
                                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                              >
                                <ArrowUp className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === filteredSimple.length - 1 || busyId === item.id}
                                onClick={() => handleMoveSimple(idx, 1)}
                                title="Move lower priority"
                                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                              >
                                <ArrowDown className="w-3 h-3" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-medium text-slate-900 dark:text-white flex items-center gap-1.5">
                          <span>{item.name}</span>
                          {item.dynamic && (
                            <span className="text-[10px] font-mono text-blue-600 dark:text-blue-400">
                              Dynamic
                            </span>
                          )}
                          {item.disabled && (
                            <span className="text-[10px] font-medium text-slate-400">Disabled</span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          {item.target}
                          {item.dst ? ` → ${item.dst}` : ''}
                          {item.comment ? ` · ${item.comment}` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums">
                        <div className="text-slate-900 dark:text-slate-100 font-medium">
                          Max: {item.maxLimit}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {item.limitAt && item.limitAt !== '0/0' ? `CIR ${item.limitAt}` : 'No CIR'}
                          {item.burstLimit && item.burstLimit !== '0/0'
                            ? ` · Burst ${item.burstLimit}`
                            : ''}
                        </div>
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                        <div>{item.queueType || 'default-small'}</div>
                        <div className="text-slate-400 dark:text-slate-500">
                          Prio {item.priority || '8/8'} · Parent {item.parent || 'none'}
                        </div>
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums min-w-[175px]">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-blue-600 dark:text-blue-400 font-semibold">
                            ↑ {formatBps(item.rxRateBps || 0)}
                          </span>
                          <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                            ↓ {formatBps(item.txRateBps || 0)}
                          </span>
                        </div>
                        <div className="w-full h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden mt-1.5">
                          <motion.div
                            className={`h-full w-full origin-left rounded-full ${
                              utilPct >= 90
                                ? 'bg-gradient-to-r from-red-500 to-rose-400'
                                : utilPct >= 70
                                  ? 'bg-gradient-to-r from-amber-500 to-yellow-400'
                                  : 'bg-gradient-to-r from-blue-600 to-sky-400'
                            }`}
                            initial={false}
                            animate={{ scaleX: Math.max(0.02, Math.min(1, utilPct / 100)) }}
                            transition={{ type: 'spring', stiffness: 180, damping: 24 }}
                          />
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-[11px]">
                        <div className="text-slate-700 dark:text-slate-200">{item.bytes}</div>
                        <div className="text-slate-400 dark:text-slate-500">
                          Drop: {item.dropped || '0/0'}
                        </div>
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={busyId === item.id}
                            onClick={() => handleToggleSimple(item)}
                            title={item.disabled ? 'Enable queue' : 'Disable queue'}
                            className={`p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 ${
                              item.disabled
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-slate-500 hover:text-amber-600 dark:hover:text-amber-400'
                            }`}
                          >
                            <Power className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busyId === item.id}
                            onClick={() => handleResetSimpleCounters(item.id)}
                            title="Reset queue counters"
                            className="p-1.5 rounded-md text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditSimple(item)}
                            title="Edit queue"
                            className="p-1.5 rounded-md text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busyId === item.id}
                            onClick={() => handleDeleteSimple(item)}
                            title="Delete queue"
                            className="p-1.5 rounded-md text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filteredSimple.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-slate-400">
                      No Simple Queues match the current filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Mobile Simple Queue Cards */}
          <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
            {filteredSimple.map((item, idx) => (
              <div key={item.id} className="p-4 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-sm text-slate-900 dark:text-white truncate">
                      #{idx + 1} · {item.name}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      {item.target} · Max {item.maxLimit}
                    </div>
                  </div>
                  <div className="text-right font-mono tabular-nums text-[11px]">
                    <div className="text-blue-600 dark:text-blue-400 font-semibold">
                      ↑ {formatBps(item.rxRateBps || 0)}
                    </div>
                    <div className="text-emerald-700 dark:text-emerald-400 font-semibold">
                      ↓ {formatBps(item.txRateBps || 0)}
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => handleToggleSimple(item)}
                    className="min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-medium"
                  >
                    {item.disabled ? 'Enable' : 'Disable'}
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditSimple(item)}
                    className="min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-medium"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteSimple(item)}
                    className="min-h-[40px] rounded-lg border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 font-medium"
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}
            {filteredSimple.length === 0 && (
              <div className="py-8 text-center text-xs text-slate-400">
                No Simple Queues found.
              </div>
            )}
          </div>
        </div>
      ) : tab === 'tree' ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-950/40">
                  <th className="py-2.5 px-5">Name &amp; Packet Mark</th>
                  <th className="py-2.5 px-3">Parent / Type</th>
                  <th className="py-2.5 px-3">Priority / Limits</th>
                  <th className="py-2.5 px-3 text-right">Live Rate</th>
                  <th className="py-2.5 px-3 text-right">Bytes / Dropped</th>
                  <th className="py-2.5 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {filteredTrees.map((t) => (
                  <tr
                    key={t.id}
                    className={
                      t.disabled
                        ? 'opacity-60 bg-slate-50/40 dark:bg-slate-950/30'
                        : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                    }
                  >
                    <td className="py-3 px-5">
                      <div className="font-medium text-slate-900 dark:text-white">
                        {t.name}
                        {t.disabled && (
                          <span className="ml-2 text-[10px] text-slate-400">Disabled</span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        Mark: {t.packetMark || 'none'}
                        {t.comment ? ` · ${t.comment}` : ''}
                      </div>
                    </td>
                    <td className="py-3 px-3 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                      <div>Parent: {t.parent}</div>
                      <div className="text-slate-400 dark:text-slate-500">Type: {t.queueType}</div>
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-[11px] text-slate-700 dark:text-slate-200">
                      <div>
                        Max: {t.maxLimit} · CIR: {t.limitAt}
                      </div>
                      <div className="text-slate-400 dark:text-slate-500">
                        Prio {t.priority}
                        {t.burstLimit !== '0' ? ` · Burst ${t.burstLimit}` : ''}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-blue-600 dark:text-blue-400 font-semibold">
                      {formatBps(t.rateBps || 0)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-300">
                      <div>{t.bytes}</div>
                      <div className="text-slate-400 dark:text-slate-500">Drop: {t.dropped}</div>
                    </td>
                    <td className="py-3 px-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleToggleTree(t)}
                          title={t.disabled ? 'Enable' : 'Disable'}
                          className="p-1.5 rounded-md text-slate-500 hover:text-amber-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Power className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleResetTreeCounters(t.id)}
                          title="Reset counters"
                          className="p-1.5 rounded-md text-slate-500 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditTree(t)}
                          title="Edit queue tree"
                          className="p-1.5 rounded-md text-slate-500 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteTree(t)}
                          title="Delete queue tree"
                          className="p-1.5 rounded-md text-slate-500 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {filteredTrees.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-400">
                      No Queue Tree entries configured on this router.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-950/40">
                  <th className="py-2.5 px-5">Queue Type Name</th>
                  <th className="py-2.5 px-3">Kind</th>
                  <th className="py-2.5 px-3">Parameters (PCQ / FIFO / SFQ)</th>
                  <th className="py-2.5 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {filteredTypes.map((qt) => (
                  <tr key={qt.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-5 font-medium text-slate-900 dark:text-white">
                      {qt.name}
                      {qt.isDefault && (
                        <span className="ml-2 text-[10px] font-mono text-slate-400">Built-in</span>
                      )}
                    </td>
                    <td className="py-3 px-3 font-mono uppercase text-blue-600 dark:text-blue-400">
                      {qt.kind}
                    </td>
                    <td className="py-3 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                      {qt.kind === 'pcq'
                        ? [
                            qt.pcqRate ? `Rate ${qt.pcqRate}` : 'Rate Auto',
                            qt.pcqClassifier ? `Classifier: ${qt.pcqClassifier}` : '',
                            qt.pcqLimit ? `Limit ${qt.pcqLimit}p` : '',
                            qt.pcqTotalLimit ? `Total ${qt.pcqTotalLimit}p` : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')
                        : qt.kind === 'pfifo'
                          ? `Packet limit: ${qt.pfifoLimit || '50'}`
                          : qt.kind === 'bfifo'
                            ? `Byte limit: ${qt.bfifoLimit || '15000'}`
                            : qt.kind === 'sfq'
                              ? `Perturb ${qt.sfqPerturb || '5'}s · Allot ${qt.sfqAllot || '1514'}B`
                              : 'Standard RouterOS discipline'}
                    </td>
                    <td className="py-3 px-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditType(qt)}
                          title="Edit queue type"
                          className="p-1.5 rounded-md text-slate-500 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        {!qt.isDefault && (
                          <button
                            type="button"
                            onClick={() => handleDeleteType(qt)}
                            title="Delete queue type"
                            className="p-1.5 rounded-md text-slate-500 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {filteredTypes.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-10 text-center text-slate-400">
                      No queue types found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Simple Queue Create/Edit Modal */}
      <MotionModal
        open={simpleModalOpen}
        onBackdropClick={() => setSimpleModalOpen(false)}
        panelClassName="w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl overflow-hidden max-h-[92vh] flex flex-col"
      >
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            {editingSimple ? `Edit Simple Queue: ${editingSimple.name}` : 'Create Simple Queue'}
          </h2>
          <button
            type="button"
            onClick={() => setSimpleModalOpen(false)}
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSaveSimple} className="p-5 overflow-y-auto space-y-3.5 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Queue Name
              </label>
              <input
                required
                type="text"
                value={simpleForm.name}
                onChange={(e) => setSimpleForm({ ...simpleForm, name: e.target.value })}
                placeholder="VIP-Subnet-Shape"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Target IP / Subnet / Interface
              </label>
              <input
                required
                type="text"
                value={simpleForm.target}
                onChange={(e) => setSimpleForm({ ...simpleForm, target: e.target.value })}
                placeholder="10.50.10.0/24"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
              />
            </div>
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
              <label className="font-medium text-slate-700 dark:text-slate-300">
                Max Limit (Upload/Download)
              </label>
              <div className="flex flex-wrap items-center gap-1">
                {['2M/5M', '5M/10M', '10M/25M', '25M/50M', '50M/100M', '0/0'].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setSimpleForm({ ...simpleForm, maxLimit: preset })}
                    className="px-2 py-0.5 text-[10px] font-mono rounded border border-slate-200 dark:border-slate-700 hover:border-blue-500 text-slate-600 dark:text-slate-300"
                  >
                    {preset === '0/0' ? 'Unlimited' : preset}
                  </button>
                ))}
              </div>
            </div>
            <input
              required
              type="text"
              value={simpleForm.maxLimit}
              onChange={(e) => setSimpleForm({ ...simpleForm, maxLimit: e.target.value })}
              placeholder="10M/25M"
              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Burst Limit (Up/Down)
              </label>
              <input
                type="text"
                value={simpleForm.burstLimit}
                onChange={(e) => setSimpleForm({ ...simpleForm, burstLimit: e.target.value })}
                placeholder="20M/40M"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Burst Threshold
              </label>
              <input
                type="text"
                value={simpleForm.burstThreshold}
                onChange={(e) => setSimpleForm({ ...simpleForm, burstThreshold: e.target.value })}
                placeholder="8M/16M"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Burst Time
              </label>
              <input
                type="text"
                value={simpleForm.burstTime}
                onChange={(e) => setSimpleForm({ ...simpleForm, burstTime: e.target.value })}
                placeholder="8s/8s"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Limit-At (Guaranteed CIR)
              </label>
              <input
                type="text"
                value={simpleForm.limitAt}
                onChange={(e) => setSimpleForm({ ...simpleForm, limitAt: e.target.value })}
                placeholder="5M/10M"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Priority (Up/Down, 1=High)
              </label>
              <input
                type="text"
                value={simpleForm.priority}
                onChange={(e) => setSimpleForm({ ...simpleForm, priority: e.target.value })}
                placeholder="8/8"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Parent Queue
              </label>
              <select
                value={simpleForm.parent}
                onChange={(e) => setSimpleForm({ ...simpleForm, parent: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
              >
                <option value="none">none</option>
                {simpleQueues
                  .filter((sq) => !editingSimple || sq.id !== editingSimple.id)
                  .map((sq) => (
                    <option key={sq.id} value={sq.name}>
                      {sq.name}
                    </option>
                  ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Queue Type (Up/Down)
              </label>
              <input
                type="text"
                list="mikromon-queue-types"
                value={simpleForm.queueType}
                onChange={(e) => setSimpleForm({ ...simpleForm, queueType: e.target.value })}
                placeholder="default-small/default-small"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
              />
              <datalist id="mikromon-queue-types">
                {queueTypeNames.map((n) => (
                  <option key={n} value={`${n}/${n}`} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Destination Subnet (Dst, Optional)
              </label>
              <input
                type="text"
                value={simpleForm.dst}
                onChange={(e) => setSimpleForm({ ...simpleForm, dst: e.target.value })}
                placeholder="0.0.0.0/0"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Packet Marks (Optional)
              </label>
              <input
                type="text"
                value={simpleForm.packetMarks}
                onChange={(e) => setSimpleForm({ ...simpleForm, packetMarks: e.target.value })}
                placeholder="voip_mark,gaming_mark"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Comment
              </label>
              <input
                type="text"
                value={simpleForm.comment}
                onChange={(e) => setSimpleForm({ ...simpleForm, comment: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={simpleForm.disabled}
              onChange={(e) => setSimpleForm({ ...simpleForm, disabled: e.target.checked })}
              className="w-4 h-4 rounded border-slate-300 text-blue-600"
            />
            Disable Queue Rule
          </label>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setSimpleModalOpen(false)}
              className="min-h-[36px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingSimple}
              className="min-h-[36px] px-4 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-medium disabled:opacity-60"
            >
              {savingSimple ? 'Saving...' : editingSimple ? 'Save Queue' : 'Create Queue'}
            </button>
          </div>
        </form>
      </MotionModal>

      {/* Queue Tree Modal */}
      <MotionModal
        open={treeModalOpen}
        onBackdropClick={() => setTreeModalOpen(false)}
        panelClassName="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl overflow-hidden max-h-[92vh] flex flex-col"
      >
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            {editingTree ? `Edit Queue Tree: ${editingTree.name}` : 'Create Queue Tree Node'}
          </h2>
          <button
            type="button"
            onClick={() => setTreeModalOpen(false)}
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSaveTree} className="p-5 overflow-y-auto space-y-3.5 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Node Name
              </label>
              <input
                required
                type="text"
                value={treeForm.name}
                onChange={(e) => setTreeForm({ ...treeForm, name: e.target.value })}
                placeholder="WAN-Download-Root"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Parent Interface / Queue
              </label>
              <select
                value={treeForm.parent}
                onChange={(e) => setTreeForm({ ...treeForm, parent: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
              >
                {treeParentChoices.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Packet Mark
              </label>
              <input
                type="text"
                value={treeForm.packetMark}
                onChange={(e) => setTreeForm({ ...treeForm, packetMark: e.target.value })}
                placeholder="http_down"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Queue Type
              </label>
              <select
                value={treeForm.queueType}
                onChange={(e) => setTreeForm({ ...treeForm, queueType: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
              >
                {queueTypeNames.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Priority (1–8)
              </label>
              <input
                type="number"
                min={1}
                max={8}
                value={treeForm.priority}
                onChange={(e) => setTreeForm({ ...treeForm, priority: Number(e.target.value) })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Max Limit
              </label>
              <input
                type="text"
                value={treeForm.maxLimit}
                onChange={(e) => setTreeForm({ ...treeForm, maxLimit: e.target.value })}
                placeholder="100M"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Limit-At (Guaranteed CIR)
              </label>
              <input
                type="text"
                value={treeForm.limitAt}
                onChange={(e) => setTreeForm({ ...treeForm, limitAt: e.target.value })}
                placeholder="25M"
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
              value={treeForm.comment}
              onChange={(e) => setTreeForm({ ...treeForm, comment: e.target.value })}
              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setTreeModalOpen(false)}
              className="min-h-[36px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingTree}
              className="min-h-[36px] px-4 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-medium disabled:opacity-60"
            >
              {savingTree ? 'Saving...' : editingTree ? 'Save Node' : 'Create Node'}
            </button>
          </div>
        </form>
      </MotionModal>

      {/* Queue Type Modal */}
      <MotionModal
        open={typeModalOpen}
        onBackdropClick={() => setTypeModalOpen(false)}
        panelClassName="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl sm:rounded-xl overflow-hidden max-h-[92vh] flex flex-col"
      >
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            {editingType ? `Edit Queue Type: ${editingType.name}` : 'Create Queue Type'}
          </h2>
          <button
            type="button"
            onClick={() => setTypeModalOpen(false)}
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSaveType} className="p-5 overflow-y-auto space-y-3.5 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Queue Type Name
              </label>
              <input
                required
                type="text"
                value={typeForm.name}
                onChange={(e) => setTypeForm({ ...typeForm, name: e.target.value })}
                placeholder="pcq-10m-down"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Kind (Discipline)
              </label>
              <select
                value={typeForm.kind}
                onChange={(e) => setTypeForm({ ...typeForm, kind: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
              >
                <option value="pcq">PCQ (Per-Connection Queue)</option>
                <option value="pfifo">PFIFO (Packets FIFO)</option>
                <option value="bfifo">BFIFO (Bytes FIFO)</option>
                <option value="sfq">SFQ (Stochastic Fairness)</option>
                <option value="red">RED (Random Early Drop)</option>
                <option value="fq-codel">FQ-CoDel (RouterOS v7)</option>
                <option value="cake">CAKE (RouterOS v7)</option>
              </select>
            </div>
          </div>

          {typeForm.kind === 'pcq' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  PCQ Sub-stream Rate (e.g. 10M, 0=Auto)
                </label>
                <input
                  type="text"
                  value={typeForm.pcqRate}
                  onChange={(e) => setTypeForm({ ...typeForm, pcqRate: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  PCQ Classifier
                </label>
                <select
                  value={typeForm.pcqClassifier}
                  onChange={(e) => setTypeForm({ ...typeForm, pcqClassifier: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                >
                  <option value="dst-address">dst-address (Download per client)</option>
                  <option value="src-address">src-address (Upload per client)</option>
                  <option value="src-address,dst-address">src-address,dst-address</option>
                  <option value="dst-address,dst-port">dst-address,dst-port</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  PCQ Limit (Packets per stream)
                </label>
                <input
                  type="text"
                  value={typeForm.pcqLimit}
                  onChange={(e) => setTypeForm({ ...typeForm, pcqLimit: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  PCQ Total Limit (Max Packets)
                </label>
                <input
                  type="text"
                  value={typeForm.pcqTotalLimit}
                  onChange={(e) => setTypeForm({ ...typeForm, pcqTotalLimit: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                />
              </div>
            </div>
          )}

          {typeForm.kind === 'pfifo' && (
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                PFIFO Limit (Packets)
              </label>
              <input
                type="text"
                value={typeForm.pfifoLimit}
                onChange={(e) => setTypeForm({ ...typeForm, pfifoLimit: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
              />
            </div>
          )}

          {typeForm.kind === 'bfifo' && (
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                BFIFO Limit (Bytes)
              </label>
              <input
                type="text"
                value={typeForm.bfifoLimit}
                onChange={(e) => setTypeForm({ ...typeForm, bfifoLimit: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
              />
            </div>
          )}

          {typeForm.kind === 'sfq' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  SFQ Perturb (s)
                </label>
                <input
                  type="text"
                  value={typeForm.sfqPerturb}
                  onChange={(e) => setTypeForm({ ...typeForm, sfqPerturb: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  SFQ Allot (Bytes)
                </label>
                <input
                  type="text"
                  value={typeForm.sfqAllot}
                  onChange={(e) => setTypeForm({ ...typeForm, sfqAllot: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
                />
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setTypeModalOpen(false)}
              className="min-h-[36px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingType}
              className="min-h-[36px] px-4 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-medium disabled:opacity-60"
            >
              {savingType ? 'Saving...' : editingType ? 'Save Type' : 'Create Type'}
            </button>
          </div>
        </form>
      </MotionModal>
    </div>
  );
}
