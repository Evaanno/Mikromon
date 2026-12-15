import { useMemo, useState } from 'react';
import { WORLD_CURRENCIES } from '../lib/currencies';

interface CurrencySelectProps {
  value: string;
  onChange: (code: string) => void;
  className?: string;
}

export function CurrencySelect({ value, onChange, className = '' }: CurrencySelectProps) {
  const [filter, setFilter] = useState('');

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return WORLD_CURRENCIES;
    return WORLD_CURRENCIES.filter(
      (c) =>
        c.code.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        c.country.toLowerCase().includes(q) ||
        c.symbol.toLowerCase().includes(q)
    );
  }, [filter]);

  const normalizedVal = (value || 'USD').toUpperCase();
  const options = useMemo(() => {
    if (filtered.some((c) => c.code === normalizedVal)) return filtered;
    const current = WORLD_CURRENCIES.find((c) => c.code === normalizedVal);
    return current ? [current, ...filtered] : filtered;
  }, [filtered, normalizedVal]);

  return (
    <div className={`space-y-1.5 ${className}`}>
      <input
        type="text"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        placeholder="Filter currency or country (e.g. BDT, India, IDR)..."
        aria-label="Filter country currencies"
        className="w-full h-9 sm:h-8 px-2.5 text-[11px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
      />
      <select
        value={normalizedVal}
        onChange={(e) => onChange(e.target.value)}
        className="w-full h-11 sm:h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
      >
        {options.map((c) => (
          <option key={c.code} value={c.code}>
            {c.code} ({c.symbol}) — {c.country} ({c.name})
          </option>
        ))}
      </select>
    </div>
  );
}
