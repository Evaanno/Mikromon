import type { RouterInterface } from '../types/mikrotik';

export type BandwidthUnit = 'Kbps' | 'Mbps' | 'Gbps';

export interface BandwidthThresholdRule {
  rxLimitBps: number;
  txLimitBps: number;
}

export interface BandwidthThresholdSettings {
  enabled: boolean;
  warningPct: number;
  defaultRule: BandwidthThresholdRule;
  overrides: Record<string, BandwidthThresholdRule>;
}

export type ThresholdAlertLevel = 'normal' | 'warning' | 'exceeded';

export interface InterfaceThresholdEvaluation {
  level: ThresholdAlertLevel;
  rxStatus: ThresholdAlertLevel;
  txStatus: ThresholdAlertLevel;
  rxPct: number;
  txPct: number;
  rule: BandwidthThresholdRule;
  isOverride: boolean;
}

export const DEFAULT_BANDWIDTH_THRESHOLDS: BandwidthThresholdSettings = {
  enabled: true,
  warningPct: 80,
  defaultRule: {
    rxLimitBps: 100_000_000, // 100 Mbps
    txLimitBps: 50_000_000, // 50 Mbps
  },
  overrides: {},
};

const STORAGE_PREFIX = 'mikromon_bandwidth_thresholds_v1_';

function sanitizeBps(val: unknown, fallback = 0): number {
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.round(num);
}

export function loadBandwidthThresholds(sessionId: string): BandwidthThresholdSettings {
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${sessionId}`);
    if (!raw) {
      return {
        ...DEFAULT_BANDWIDTH_THRESHOLDS,
        defaultRule: { ...DEFAULT_BANDWIDTH_THRESHOLDS.defaultRule },
        overrides: {},
      };
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return {
        ...DEFAULT_BANDWIDTH_THRESHOLDS,
        defaultRule: { ...DEFAULT_BANDWIDTH_THRESHOLDS.defaultRule },
        overrides: {},
      };
    }

    const warningPctRaw = Number(parsed.warningPct);
    const warningPct =
      Number.isFinite(warningPctRaw) && warningPctRaw >= 50 && warningPctRaw <= 99
        ? Math.round(warningPctRaw)
        : 80;

    const overrides: Record<string, BandwidthThresholdRule> = {};
    if (parsed.overrides && typeof parsed.overrides === 'object') {
      for (const [ifaceName, rule] of Object.entries(parsed.overrides)) {
        if (rule && typeof rule === 'object') {
          const r = rule as Partial<BandwidthThresholdRule>;
          overrides[ifaceName] = {
            rxLimitBps: sanitizeBps(r.rxLimitBps, 0),
            txLimitBps: sanitizeBps(r.txLimitBps, 0),
          };
        }
      }
    }

    return {
      enabled: parsed.enabled !== false,
      warningPct,
      defaultRule: {
        rxLimitBps: sanitizeBps(
          parsed.defaultRule?.rxLimitBps,
          DEFAULT_BANDWIDTH_THRESHOLDS.defaultRule.rxLimitBps
        ),
        txLimitBps: sanitizeBps(
          parsed.defaultRule?.txLimitBps,
          DEFAULT_BANDWIDTH_THRESHOLDS.defaultRule.txLimitBps
        ),
      },
      overrides,
    };
  } catch {
    return {
      ...DEFAULT_BANDWIDTH_THRESHOLDS,
      defaultRule: { ...DEFAULT_BANDWIDTH_THRESHOLDS.defaultRule },
      overrides: {},
    };
  }
}

export function saveBandwidthThresholds(
  sessionId: string,
  settings: BandwidthThresholdSettings
): void {
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${sessionId}`, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}

export function bpsToUnitValue(bps: number): { value: number; unit: BandwidthUnit } {
  if (!Number.isFinite(bps) || bps <= 0) {
    return { value: 0, unit: 'Mbps' };
  }
  if (bps >= 1_000_000_000 && bps % 100_000_000 === 0) {
    return { value: Number((bps / 1_000_000_000).toFixed(2)), unit: 'Gbps' };
  }
  if (bps >= 1_000_000) {
    return { value: Number((bps / 1_000_000).toFixed(2)), unit: 'Mbps' };
  }
  return { value: Number((bps / 1_000).toFixed(1)), unit: 'Kbps' };
}

export function unitValueToBps(value: number, unit: BandwidthUnit): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  const multiplier =
    unit === 'Gbps' ? 1_000_000_000 : unit === 'Mbps' ? 1_000_000 : 1_000;
  return Math.round(num * multiplier);
}

export function evaluateDirectionThreshold(
  currentBps: number,
  limitBps: number,
  warningPct: number
): { status: ThresholdAlertLevel; pct: number } {
  if (!Number.isFinite(limitBps) || limitBps <= 0) {
    return { status: 'normal', pct: 0 };
  }
  const safeCurrent = Math.max(0, Number(currentBps) || 0);
  const pct = (safeCurrent / limitBps) * 100;
  if (safeCurrent >= limitBps) {
    return { status: 'exceeded', pct };
  }
  if (pct >= warningPct) {
    return { status: 'warning', pct };
  }
  return { status: 'normal', pct };
}

export function evaluateInterfaceThreshold(
  iface: RouterInterface,
  settings: BandwidthThresholdSettings
): InterfaceThresholdEvaluation {
  const override = settings.overrides[iface.name];
  const rule = override || settings.defaultRule;
  const isOverride = Boolean(override);

  if (!settings.enabled || iface.disabled) {
    return {
      level: 'normal',
      rxStatus: 'normal',
      txStatus: 'normal',
      rxPct: 0,
      txPct: 0,
      rule,
      isOverride,
    };
  }

  const rxEval = evaluateDirectionThreshold(
    iface.rxBitsPerSecond,
    rule.rxLimitBps,
    settings.warningPct
  );
  const txEval = evaluateDirectionThreshold(
    iface.txBitsPerSecond,
    rule.txLimitBps,
    settings.warningPct
  );

  const level: ThresholdAlertLevel =
    rxEval.status === 'exceeded' || txEval.status === 'exceeded'
      ? 'exceeded'
      : rxEval.status === 'warning' || txEval.status === 'warning'
        ? 'warning'
        : 'normal';

  return {
    level,
    rxStatus: rxEval.status,
    txStatus: txEval.status,
    rxPct: rxEval.pct,
    txPct: txEval.pct,
    rule,
    isOverride,
  };
}
