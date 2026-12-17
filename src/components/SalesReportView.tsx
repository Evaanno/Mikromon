import { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { Calendar, Download, RefreshCw, Search, TrendingUp } from 'lucide-react';
import { mikrotikApi } from '../lib/api';
import { downloadCsv, formatCurrency } from '../lib/format';
import type {
  GeneratedVoucherEntry,
  RouterSession,
  SalesReportEntry,
} from '../types/mikrotik';
import { MOTION_EASE, StaggerBlock } from './MotionPrimitives';

interface SalesReportViewProps {
  session: RouterSession;
}

type PeriodScope = 'all' | 'day' | 'month';
type LedgerMode = 'used' | 'generated';
type GeneratedStatusFilter = 'all' | 'never-activated' | 'activated';

function getLocalToday(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function SalesReportView({ session }: SalesReportViewProps) {
  const [reports, setReports] = useState<SalesReportEntry[]>([]);
  const [generatedVouchers, setGeneratedVouchers] = useState<GeneratedVoucherEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [ledgerMode, setLedgerMode] = useState<LedgerMode>('used');
  const [generatedStatusFilter, setGeneratedStatusFilter] = useState<GeneratedStatusFilter>('all');
  const [periodScope, setPeriodScope] = useState<PeriodScope>('all');
  const [selectedDay, setSelectedDay] = useState<string>(() => getLocalToday());
  const [selectedMonth, setSelectedMonth] = useState<string>(() => getLocalToday().slice(0, 7));
  const [profileFilter, setProfileFilter] = useState('all');
  const [search, setSearch] = useState('');

  const loadReports = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await mikrotikApi.getReports(session.id);
      setReports(res.reports || []);
      setGeneratedVouchers(res.generatedVouchers || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load voucher revenue report');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadReports();
  }, [session.id]);

  const profiles = useMemo(() => {
    return Array.from(
      new Set([
        ...reports.map((r) => r.profile),
        ...generatedVouchers.map((g) => g.profile),
      ].filter(Boolean))
    );
  }, [reports, generatedVouchers]);

  const availableMonths = useMemo(() => {
    const set = new Set<string>([getLocalToday().slice(0, 7)]);
    for (const r of reports) {
      if (r.date && r.date.length >= 7) {
        set.add(r.date.slice(0, 7));
      }
    }
    for (const g of generatedVouchers) {
      if (g.generatedDate && g.generatedDate.length >= 7) {
        set.add(g.generatedDate.slice(0, 7));
      }
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [reports, generatedVouchers]);

  const filteredUsed = useMemo(() => {
    const q = search.trim().toLowerCase();
    return reports.filter((r) => {
      if (profileFilter !== 'all' && r.profile !== profileFilter) return false;
      if (periodScope === 'day' && selectedDay && r.date !== selectedDay) return false;
      if (periodScope === 'month' && selectedMonth && !r.date.startsWith(selectedMonth)) {
        return false;
      }
      if (!q) return true;
      return (
        r.username.toLowerCase().includes(q) ||
        r.comment.toLowerCase().includes(q) ||
        r.profile.toLowerCase().includes(q) ||
        r.date.includes(q)
      );
    });
  }, [reports, profileFilter, periodScope, selectedDay, selectedMonth, search]);

  const filteredGeneratedAllStatuses = useMemo(() => {
    const q = search.trim().toLowerCase();
    return generatedVouchers.filter((g) => {
      if (profileFilter !== 'all' && g.profile !== profileFilter) return false;
      if (periodScope === 'day' && selectedDay && g.generatedDate !== selectedDay) return false;
      if (
        periodScope === 'month' &&
        selectedMonth &&
        !g.generatedDate.startsWith(selectedMonth)
      ) {
        return false;
      }
      if (!q) return true;
      return (
        g.username.toLowerCase().includes(q) ||
        g.comment.toLowerCase().includes(q) ||
        g.profile.toLowerCase().includes(q) ||
        g.generatedDate.includes(q)
      );
    });
  }, [generatedVouchers, profileFilter, periodScope, selectedDay, selectedMonth, search]);

  const filteredGenerated = useMemo(() => {
    if (generatedStatusFilter === 'never-activated') {
      return filteredGeneratedAllStatuses.filter((g) => !g.used);
    }
    if (generatedStatusFilter === 'activated') {
      return filteredGeneratedAllStatuses.filter((g) => g.used);
    }
    return filteredGeneratedAllStatuses;
  }, [filteredGeneratedAllStatuses, generatedStatusFilter]);

  const summary = useMemo(() => {
    const today = getLocalToday();
    const activeMonth = periodScope === 'month' ? selectedMonth : today.slice(0, 7);
    const activeDay = periodScope === 'day' ? selectedDay : today;

    const q = search.trim().toLowerCase();
    const usedMatched = reports.filter((r) => {
      if (profileFilter !== 'all' && r.profile !== profileFilter) return false;
      if (!q) return true;
      return (
        r.username.toLowerCase().includes(q) ||
        r.comment.toLowerCase().includes(q) ||
        r.profile.toLowerCase().includes(q) ||
        r.date.includes(q)
      );
    });

    const generatedMatched = generatedVouchers.filter((g) => {
      if (profileFilter !== 'all' && g.profile !== profileFilter) return false;
      if (!q) return true;
      return (
        g.username.toLowerCase().includes(q) ||
        g.comment.toLowerCase().includes(q) ||
        g.profile.toLowerCase().includes(q) ||
        g.generatedDate.includes(q)
      );
    });

    const dayEntries = usedMatched.filter((r) => r.date === activeDay);
    const dayIncome = dayEntries.reduce((acc, r) => acc + r.sellingPrice, 0);

    const monthEntries = usedMatched.filter((r) => r.date.startsWith(activeMonth));
    const monthIncome = monthEntries.reduce((acc, r) => acc + r.sellingPrice, 0);
    const monthCost = monthEntries.reduce((acc, r) => acc + r.price, 0);

    const totalSelling = filteredUsed.reduce((acc, r) => acc + r.sellingPrice, 0);
    const totalCost = filteredUsed.reduce((acc, r) => acc + r.price, 0);

    const generatedRevenue = filteredGeneratedAllStatuses.reduce(
      (acc, g) => acc + g.sellingPrice,
      0
    );
    const unusedEntries = filteredGeneratedAllStatuses.filter((g) => !g.used);
    const unusedRevenue = unusedEntries.reduce((acc, g) => acc + g.sellingPrice, 0);

    // Group both Generated Revenue (by generatedDate) and First-Activation Income (by used date) per Day & Month
    const byDate = new Map<
      string,
      { revenue: number; count: number; generatedRevenue: number; generatedCount: number }
    >();
    const byMonth = new Map<
      string,
      { revenue: number; count: number; generatedRevenue: number; generatedCount: number }
    >();

    for (const r of usedMatched) {
      if (periodScope !== 'month' || r.date.startsWith(activeMonth)) {
        const dCur = byDate.get(r.date) || {
          revenue: 0,
          count: 0,
          generatedRevenue: 0,
          generatedCount: 0,
        };
        dCur.revenue += r.sellingPrice;
        dCur.count += 1;
        byDate.set(r.date, dCur);
      }

      const mKey = r.date.slice(0, 7);
      const mCur = byMonth.get(mKey) || {
        revenue: 0,
        count: 0,
        generatedRevenue: 0,
        generatedCount: 0,
      };
      mCur.revenue += r.sellingPrice;
      mCur.count += 1;
      byMonth.set(mKey, mCur);
    }

    for (const g of generatedMatched) {
      if (g.generatedDate && (periodScope !== 'month' || g.generatedDate.startsWith(activeMonth))) {
        const dCur = byDate.get(g.generatedDate) || {
          revenue: 0,
          count: 0,
          generatedRevenue: 0,
          generatedCount: 0,
        };
        dCur.generatedRevenue += g.sellingPrice;
        dCur.generatedCount += 1;
        byDate.set(g.generatedDate, dCur);
      }

      const mKey = g.generatedDate ? g.generatedDate.slice(0, 7) : '';
      if (mKey) {
        const mCur = byMonth.get(mKey) || {
          revenue: 0,
          count: 0,
          generatedRevenue: 0,
          generatedCount: 0,
        };
        mCur.generatedRevenue += g.sellingPrice;
        mCur.generatedCount += 1;
        byMonth.set(mKey, mCur);
      }
    }

    const dailyBars = Array.from(byDate.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .slice(-10);
    const maxDay = Math.max(
      1,
      ...dailyBars.map(([, d]) => Math.max(d.revenue, d.generatedRevenue))
    );

    const monthlyBars = Array.from(byMonth.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .slice(-12);
    const maxMonth = Math.max(
      1,
      ...monthlyBars.map(([, m]) => Math.max(m.revenue, m.generatedRevenue))
    );

    return {
      activeDay,
      activeMonth,
      dayIncome,
      dayCount: dayEntries.length,
      monthIncome,
      monthMargin: monthIncome - monthCost,
      monthCount: monthEntries.length,
      totalSelling,
      totalCost,
      netMargin: totalSelling - totalCost,
      generatedRevenue,
      generatedCount: filteredGeneratedAllStatuses.length,
      unusedRevenue,
      unusedCount: unusedEntries.length,
      dailyBars,
      maxDay,
      monthlyBars,
      maxMonth,
    };
  }, [
    reports,
    generatedVouchers,
    filteredUsed,
    filteredGeneratedAllStatuses,
    profileFilter,
    periodScope,
    selectedDay,
    selectedMonth,
    search,
  ]);

  const handleExport = () => {
    if (ledgerMode === 'generated') {
      downloadCsv(
        `mikromon-generated-vouchers-${session.sessionName}-${getLocalToday()}.csv`,
        [
          'Generated Date',
          'Generated Time',
          'Voucher Code',
          'Profile',
          'Base Price',
          'Selling Price',
          'Status',
          'Used Date',
          'Comment',
        ],
        filteredGenerated.map((g) => [
          g.generatedDate,
          g.generatedTime,
          g.username,
          g.profile,
          g.price,
          g.sellingPrice,
          g.used ? 'Used (Income)' : 'Unused (Pending)',
          g.usedDate ? `${g.usedDate} ${g.usedTime || ''}`.trim() : '-',
          g.comment,
        ])
      );
      return;
    }

    downloadCsv(
      `mikromon-income-${session.sessionName}-${getLocalToday()}.csv`,
      ['Used Date', 'Time', 'Username', 'Profile', 'Base Price', 'Income', 'Comment', 'Server'],
      filteredUsed.map((r) => [
        r.date,
        r.time,
        r.username,
        r.profile,
        r.price,
        r.sellingPrice,
        r.comment,
        r.serverName,
      ])
    );
  };

  const exportCount = ledgerMode === 'used' ? filteredUsed.length : filteredGenerated.length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-white tracking-tight">
            Voucher Revenue &amp; First-Activation Income Report
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Generated vouchers are included in Generated Revenue. Only vouchers activated for the
            first time count as Day &amp; Month Income; never-activated vouchers are excluded.
          </p>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={loadReports}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 flex-1 sm:flex-initial transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Sync Vouchers
          </button>
          <button
            type="button"
            onClick={handleExport}
            disabled={exportCount === 0}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-4 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 whitespace-nowrap shrink-0 disabled:opacity-50 flex-1 sm:flex-initial transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 text-xs rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* 5-Column KPI Strip: Generated Pool + Used Day Income + Used Month Income + Realized Income + Net Margin */}
      <StaggerBlock delay={0.03}>
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-px bg-slate-200/80 dark:bg-slate-800/80 border border-slate-200/90 dark:border-slate-800/90 rounded-xl overflow-hidden backdrop-blur-xs">
          <div className="p-4 sm:p-5 bg-white/92 dark:bg-slate-900/92 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors">
            <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">
              Generated Voucher Revenue
            </div>
            <div className="text-lg sm:text-2xl font-semibold font-mono tabular-nums text-amber-600 dark:text-amber-400 mt-1.5 truncate">
              {formatCurrency(summary.generatedRevenue, session.currency)}
            </div>
            <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-1 truncate">
              {summary.generatedCount} generated · {summary.unusedCount} never activated (
              {formatCurrency(summary.unusedRevenue, session.currency)})
            </div>
          </div>

          <div className="p-4 sm:p-5 bg-white/92 dark:bg-slate-900/92 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors">
            <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">
              Day Income ({summary.activeDay})
            </div>
            <div className="text-lg sm:text-2xl font-semibold font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mt-1.5 truncate">
              {formatCurrency(summary.dayIncome, session.currency)}
            </div>
            <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-1">
              {summary.dayCount} newly activated {summary.dayCount === 1 ? 'voucher' : 'vouchers'}
            </div>
          </div>

          <div className="p-4 sm:p-5 bg-white/92 dark:bg-slate-900/92 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors">
            <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">
              Month Income ({summary.activeMonth})
            </div>
            <div className="text-lg sm:text-2xl font-semibold font-mono tabular-nums text-blue-600 dark:text-blue-400 mt-1.5 truncate">
              {formatCurrency(summary.monthIncome, session.currency)}
            </div>
            <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-1">
              {summary.monthCount} activated · Net {formatCurrency(summary.monthMargin, session.currency)}
            </div>
          </div>

          <div className="p-4 sm:p-5 bg-white/92 dark:bg-slate-900/92 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors">
            <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">
              {periodScope === 'all'
                ? 'Total Activated Income'
                : periodScope === 'day'
                  ? 'Selected Day Income'
                  : 'Selected Month Income'}
            </div>
            <div className="text-lg sm:text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white mt-1.5 truncate">
              {formatCurrency(summary.totalSelling, session.currency)}
            </div>
            <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-1">
              {filteredUsed.length} activated {filteredUsed.length === 1 ? 'voucher' : 'vouchers'}
            </div>
          </div>

          <div className="p-4 sm:p-5 bg-white/92 dark:bg-slate-900/92 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors col-span-2 md:col-span-1">
            <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">
              Net Margin (Realized)
            </div>
            <div className="text-lg sm:text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white mt-1.5 truncate">
              {formatCurrency(summary.netMargin, session.currency)}
            </div>
            <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-1">
              Base cost: {formatCurrency(summary.totalCost, session.currency)}
            </div>
          </div>
        </div>
      </StaggerBlock>

      {/* Day & Month Breakdown Charts */}
      {(summary.dailyBars.length > 0 || summary.monthlyBars.length > 0) && (
        <StaggerBlock delay={0.07} className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Daily Generated vs First-Activation Income */}
          <div className="bg-white/92 dark:bg-slate-900/92 backdrop-blur-xs border border-slate-200/90 dark:border-slate-800/90 rounded-xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <span className="text-sm font-semibold text-slate-900 dark:text-white">
                  Daily Revenue &amp; First-Use Income
                </span>
              </div>
              <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-amber-400/75" aria-hidden="true" />
                  Generated
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-emerald-500" aria-hidden="true" />
                  Income
                </span>
              </div>
            </div>

            {summary.dailyBars.length > 0 ? (
              <div className="grid grid-cols-5 sm:grid-cols-10 gap-2 items-end h-40 pt-4">
                {summary.dailyBars.map(([date, info]) => {
                  const incPct =
                    info.revenue > 0
                      ? Math.max(10, Math.round((info.revenue / summary.maxDay) * 100))
                      : 0;
                  const genPct =
                    info.generatedRevenue > 0
                      ? Math.max(10, Math.round((info.generatedRevenue / summary.maxDay) * 100))
                      : 0;
                  const isActive = periodScope === 'day' && selectedDay === date;
                  return (
                    <button
                      key={date}
                      type="button"
                      onClick={() => {
                        setSelectedDay(date);
                        setPeriodScope('day');
                      }}
                      title={`${date} — Income: ${formatCurrency(info.revenue, session.currency)} (${info.count} newly activated) · Generated: ${formatCurrency(info.generatedRevenue, session.currency)} (${info.generatedCount} created)`}
                      className="group flex flex-col items-center gap-1 h-full justify-end text-center"
                    >
                      <div className="text-[10px] font-mono tabular-nums text-slate-600 dark:text-slate-300 group-hover:text-emerald-600 dark:group-hover:text-emerald-400 truncate max-w-full">
                        {info.count > 0 ? `${info.count}u` : `${info.generatedCount}g`}
                      </div>
                      <div
                        className={`w-full max-w-[36px] rounded-t-md flex-1 flex items-end gap-0.5 p-0.5 overflow-hidden transition-colors ${
                          isActive
                            ? 'bg-emerald-100/70 dark:bg-emerald-950/60 ring-2 ring-emerald-500'
                            : 'bg-slate-100 dark:bg-slate-800 group-hover:bg-slate-200/80 dark:group-hover:bg-slate-700/80'
                        }`}
                      >
                        <motion.div
                          initial={{ scaleY: 0 }}
                          animate={{ scaleY: 1 }}
                          transition={{ duration: 0.35, ease: MOTION_EASE }}
                          className="w-1/2 rounded-t-xs bg-amber-400/80 dark:bg-amber-400/70 origin-bottom"
                          style={{ height: `${genPct}%` }}
                        />
                        <motion.div
                          initial={{ scaleY: 0 }}
                          animate={{ scaleY: 1 }}
                          transition={{ duration: 0.38, ease: MOTION_EASE }}
                          className={`w-1/2 rounded-t-xs origin-bottom ${
                            isActive
                              ? 'bg-emerald-600'
                              : 'bg-emerald-500/90 group-hover:bg-emerald-500'
                          }`}
                          style={{ height: `${incPct}%` }}
                        />
                      </div>
                      <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                        {date.slice(5)}
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="h-36 flex items-center justify-center text-xs text-slate-400">
                No voucher revenue or income recorded for this day range yet.
              </div>
            )}
          </div>

          {/* Monthly Generated vs First-Activation Income */}
          <div className="bg-white/92 dark:bg-slate-900/92 backdrop-blur-xs border border-slate-200/90 dark:border-slate-800/90 rounded-xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div className="flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <span className="text-sm font-semibold text-slate-900 dark:text-white">
                  Monthly Revenue &amp; First-Use Income
                </span>
              </div>
              <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-amber-400/75" aria-hidden="true" />
                  Generated
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-blue-600" aria-hidden="true" />
                  Income
                </span>
              </div>
            </div>

            {summary.monthlyBars.length > 0 ? (
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5 items-end h-40 pt-4">
                {summary.monthlyBars.map(([month, info]) => {
                  const incPct =
                    info.revenue > 0
                      ? Math.max(10, Math.round((info.revenue / summary.maxMonth) * 100))
                      : 0;
                  const genPct =
                    info.generatedRevenue > 0
                      ? Math.max(10, Math.round((info.generatedRevenue / summary.maxMonth) * 100))
                      : 0;
                  const isActive = periodScope === 'month' && selectedMonth === month;
                  return (
                    <button
                      key={month}
                      type="button"
                      onClick={() => {
                        setSelectedMonth(month);
                        setPeriodScope('month');
                      }}
                      title={`${month} — Income: ${formatCurrency(info.revenue, session.currency)} (${info.count} newly activated) · Generated: ${formatCurrency(info.generatedRevenue, session.currency)} (${info.generatedCount} created)`}
                      className="group flex flex-col items-center gap-1 h-full justify-end text-center"
                    >
                      <div className="text-[10px] font-mono tabular-nums text-slate-600 dark:text-slate-300 group-hover:text-blue-600 dark:group-hover:text-blue-400 truncate max-w-full">
                        {formatCurrency(info.revenue, session.currency)}
                      </div>
                      <div
                        className={`w-full max-w-[46px] rounded-t-md flex-1 flex items-end gap-0.5 p-0.5 overflow-hidden transition-colors ${
                          isActive
                            ? 'bg-blue-100/70 dark:bg-blue-950/60 ring-2 ring-blue-500'
                            : 'bg-slate-100 dark:bg-slate-800 group-hover:bg-slate-200/80 dark:group-hover:bg-slate-700/80'
                        }`}
                      >
                        <motion.div
                          initial={{ scaleY: 0 }}
                          animate={{ scaleY: 1 }}
                          transition={{ duration: 0.35, ease: MOTION_EASE }}
                          className="w-1/2 rounded-t-xs bg-amber-400/80 dark:bg-amber-400/70 origin-bottom"
                          style={{ height: `${genPct}%` }}
                        />
                        <motion.div
                          initial={{ scaleY: 0 }}
                          animate={{ scaleY: 1 }}
                          transition={{ duration: 0.38, ease: MOTION_EASE }}
                          className={`w-1/2 rounded-t-xs origin-bottom ${
                            isActive ? 'bg-blue-600' : 'bg-blue-600/85 group-hover:bg-blue-500'
                          }`}
                          style={{ height: `${incPct}%` }}
                        />
                      </div>
                      <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                        {month} ({info.count})
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="h-36 flex items-center justify-center text-xs text-slate-400">
                No monthly revenue or income recorded yet.
              </div>
            )}
          </div>
        </StaggerBlock>
      )}

      {/* Ledger Mode, Search, Period Scope & Profile Filter */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100/90 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700">
          <button
            type="button"
            onClick={() => setLedgerMode('used')}
            className={`relative min-h-[34px] px-3 text-xs font-medium rounded-md transition-colors ${
              ledgerMode === 'used'
                ? 'text-slate-900 dark:text-white'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {ledgerMode === 'used' && (
              <motion.span
                layoutId="sales-ledger-mode"
                transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                className="absolute inset-0 rounded-md bg-white dark:bg-slate-700 shadow-xs"
                aria-hidden="true"
              />
            )}
            <span className="relative z-10">Activated Income ({filteredUsed.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setLedgerMode('generated')}
            className={`relative min-h-[34px] px-3 text-xs font-medium rounded-md transition-colors ${
              ledgerMode === 'generated'
                ? 'text-slate-900 dark:text-white'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {ledgerMode === 'generated' && (
              <motion.span
                layoutId="sales-ledger-mode"
                transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                className="absolute inset-0 rounded-md bg-white dark:bg-slate-700 shadow-xs"
                aria-hidden="true"
              />
            )}
            <span className="relative z-10">
              Generated Vouchers ({filteredGeneratedAllStatuses.length})
            </span>
          </button>
        </div>

        {ledgerMode === 'generated' && (
          <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100/90 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700">
            {([
              { id: 'all', label: 'All' },
              { id: 'never-activated', label: 'Never Activated' },
              { id: 'activated', label: 'Activated' },
            ] as Array<{ id: GeneratedStatusFilter; label: string }>).map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => setGeneratedStatusFilter(st.id)}
                className={`relative min-h-[34px] px-2.5 text-xs font-medium rounded-md transition-colors ${
                  generatedStatusFilter === st.id
                    ? 'text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {generatedStatusFilter === st.id && (
                  <motion.span
                    layoutId="sales-gen-status"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="absolute inset-0 rounded-md bg-white dark:bg-slate-700 shadow-xs"
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10">{st.label}</span>
              </button>
            ))}
          </div>
        )}

        <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100/90 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700">
          {([
            { id: 'all', label: 'All Time' },
            { id: 'day', label: 'By Day' },
            { id: 'month', label: 'By Month' },
          ] as Array<{ id: PeriodScope; label: string }>).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setPeriodScope(tab.id)}
              className={`relative min-h-[34px] px-3 text-xs font-medium rounded-md transition-colors ${
                periodScope === tab.id
                  ? 'text-slate-900 dark:text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {periodScope === tab.id && (
                <motion.span
                  layoutId="sales-period-scope"
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  className="absolute inset-0 rounded-md bg-white dark:bg-slate-700 shadow-xs"
                  aria-hidden="true"
                />
              )}
              <span className="relative z-10">{tab.label}</span>
            </button>
          ))}
        </div>

        {periodScope === 'day' && (
          <input
            type="date"
            aria-label="Filter by day"
            value={selectedDay}
            onChange={(e) => setSelectedDay(e.target.value)}
            className="h-10 sm:h-9 px-3 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
          />
        )}

        {periodScope === 'month' && (
          <select
            aria-label="Filter by month"
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            className="h-10 sm:h-9 px-3 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
          >
            {availableMonths.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        )}

        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              ledgerMode === 'used'
                ? 'Search used voucher code, date, or batch...'
                : 'Search generated voucher code or batch...'
            }
            className="w-full h-10 sm:h-9 pl-8 pr-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
          />
        </div>

        <select
          aria-label="Filter by profile"
          value={profileFilter}
          onChange={(e) => setProfileFilter(e.target.value)}
          className="w-full sm:w-auto h-10 sm:h-9 px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100"
        >
          <option value="all">All Profiles</option>
          {profiles.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
      </div>

      {/* Ledger Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {ledgerMode === 'used' ? (
          <>
            {/* Mobile Used Income Cards */}
            <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
              {filteredUsed.map((r) => (
                <div key={r.id} className="p-4 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono font-semibold text-sm text-slate-900 dark:text-white truncate">
                        {r.username}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {r.profile} {r.comment ? `· ${r.comment}` : ''}
                      </div>
                    </div>
                    <div className="text-right font-mono tabular-nums shrink-0">
                      <div className="font-semibold text-emerald-700 dark:text-emerald-400">
                        {formatCurrency(r.sellingPrice, session.currency)}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Base {formatCurrency(r.price, session.currency)}
                      </div>
                    </div>
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    Used: {r.date} {r.time}
                  </div>
                </div>
              ))}
              {!loading && filteredUsed.length === 0 && (
                <div className="py-10 px-4 text-center text-xs text-slate-400">
                  No activated voucher income found for this filter. Only vouchers activated for the
                  first time are counted as income; never-activated vouchers are excluded.
                </div>
              )}
            </div>

            {/* Desktop Used Income Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-950/40">
                    <th className="py-2.5 px-5">First Activated</th>
                    <th className="py-2.5 px-3">Voucher Code</th>
                    <th className="py-2.5 px-3">Profile</th>
                    <th className="py-2.5 px-3">Batch / Comment</th>
                    <th className="py-2.5 px-3 text-right">Base Price</th>
                    <th className="py-2.5 px-5 text-right">Realized Income</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {filteredUsed.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-5 font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {r.date} {r.time}
                      </td>
                      <td className="py-3 px-3 font-mono font-semibold text-slate-900 dark:text-white">
                        {r.username}
                      </td>
                      <td className="py-3 px-3 text-slate-700 dark:text-slate-200">{r.profile}</td>
                      <td className="py-3 px-3 text-slate-500 dark:text-slate-400">{r.comment}</td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {formatCurrency(r.price, session.currency)}
                      </td>
                      <td className="py-3 px-5 text-right font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                        {formatCurrency(r.sellingPrice, session.currency)}
                      </td>
                    </tr>
                  ))}
                  {!loading && filteredUsed.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-400">
                        No activated voucher income found for this filter. Only vouchers activated
                        for the first time are counted as income; never-activated vouchers are
                        excluded.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <>
            {/* Mobile Generated Vouchers Cards */}
            <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
              {filteredGenerated.map((g) => (
                <div key={g.id} className="p-4 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono font-semibold text-sm text-slate-900 dark:text-white truncate">
                        {g.username}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {g.profile} {g.comment ? `· ${g.comment}` : ''}
                      </div>
                    </div>
                    <div className="text-right font-mono tabular-nums shrink-0">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {formatCurrency(g.sellingPrice, session.currency)}
                      </div>
                      <div
                        className={`text-[11px] font-sans font-medium ${
                          g.used
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {g.used
                          ? `Activated · Income (${g.usedDate})`
                          : 'Never Activated (Not Income)'}
                      </div>
                    </div>
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    Generated: {g.generatedDate} {g.generatedTime}
                  </div>
                </div>
              ))}
              {!loading && filteredGenerated.length === 0 && (
                <div className="py-10 px-4 text-center text-xs text-slate-400">
                  No generated priced vouchers found. Generate vouchers from Hotspot Users with a
                  priced profile to factor them into revenue.
                </div>
              )}
            </div>

            {/* Desktop Generated Vouchers Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-950/40">
                    <th className="py-2.5 px-5">Generated Date</th>
                    <th className="py-2.5 px-3">Voucher Code</th>
                    <th className="py-2.5 px-3">Profile</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right">Base Price</th>
                    <th className="py-2.5 px-5 text-right">Generated Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {filteredGenerated.map((g) => (
                    <tr key={g.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-5 font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {g.generatedDate} {g.generatedTime}
                      </td>
                      <td className="py-3 px-3 font-mono font-semibold text-slate-900 dark:text-white">
                        {g.username}
                      </td>
                      <td className="py-3 px-3 text-slate-700 dark:text-slate-200">{g.profile}</td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        {g.used ? (
                          <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                            Activated · Income on {g.usedDate}
                          </span>
                        ) : (
                          <span className="text-amber-600 dark:text-amber-400 font-medium">
                            Never Activated (Excluded from Income)
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {formatCurrency(g.price, session.currency)}
                      </td>
                      <td className="py-3 px-5 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                        {formatCurrency(g.sellingPrice, session.currency)}
                      </td>
                    </tr>
                  ))}
                  {!loading && filteredGenerated.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-400">
                        No generated priced vouchers found. Generate vouchers from Hotspot Users
                        with a priced profile to factor them into revenue.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
