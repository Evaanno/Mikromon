import { useEffect, useRef, useState } from 'react';
import { animate, useReducedMotion } from 'motion/react';
import type { TrafficSample } from '../types/mikrotik';

export interface ChartPoint2D {
  x: number;
  y: number;
}

/**
 * Fritsch-Carlson monotone cubic Bezier spline interpolation.
 * Produces smooth curves without overshooting flat baselines or creating loops on sharp traffic spikes.
 */
export function buildMonotoneSplinePath(
  points: ChartPoint2D[],
  minY?: number,
  maxY?: number
): string {
  if (points.length === 0) return '';
  if (points.length === 1) {
    return `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  }
  if (points.length === 2) {
    const [p0, p1] = points;
    const dx = (p1.x - p0.x) * 0.35;
    return `M ${p0.x.toFixed(2)} ${p0.y.toFixed(2)} C ${(p0.x + dx).toFixed(2)} ${p0.y.toFixed(2)}, ${(p1.x - dx).toFixed(2)} ${p1.y.toFixed(2)}, ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`;
  }

  const n = points.length;
  const dxs: number[] = new Array(n - 1);
  const slopes: number[] = new Array(n - 1);

  for (let i = 0; i < n - 1; i += 1) {
    const dx = Math.max(points[i + 1].x - points[i].x, 0.0001);
    const dy = points[i + 1].y - points[i].y;
    dxs[i] = dx;
    slopes[i] = dy / dx;
  }

  const tangents: number[] = new Array(n);
  tangents[0] = slopes[0];
  tangents[n - 1] = slopes[n - 2];

  for (let i = 1; i < n - 1; i += 1) {
    const m0 = slopes[i - 1];
    const m1 = slopes[i];
    if (m0 * m1 <= 0) {
      tangents[i] = 0;
    } else {
      const common = dxs[i - 1] + dxs[i];
      const w1 = (dxs[i - 1] + common) / (3 * common);
      const w2 = (common + dxs[i]) / (3 * common);
      tangents[i] = 1 / (w1 / m0 + w2 / m1);
    }
  }

  // Clamp tangents to preserve strict monotonicity (Fritsch-Carlson)
  for (let i = 0; i < n - 1; i += 1) {
    const slope = slopes[i];
    if (Math.abs(slope) < 1e-6) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
    } else {
      const a = tangents[i] / slope;
      const b = tangents[i + 1] / slope;
      const sq = a * a + b * b;
      if (sq > 9) {
        const scale = 3 / Math.sqrt(sq);
        tangents[i] = scale * a * slope;
        tangents[i + 1] = scale * b * slope;
      }
    }
  }

  const clampY = (y: number) => {
    let val = y;
    if (minY !== undefined && val < minY) val = minY;
    if (maxY !== undefined && val > maxY) val = maxY;
    return val;
  };

  let d = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let i = 0; i < n - 1; i += 1) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const seg = dxs[i] / 3;
    const cp1x = p0.x + seg;
    const cp1y = clampY(p0.y + tangents[i] * seg);
    const cp2x = p1.x - seg;
    const cp2y = clampY(p1.y - tangents[i + 1] * seg);
    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`;
  }

  return d;
}

export function buildMonotoneAreaPath(
  points: ChartPoint2D[],
  baselineY: number,
  minY?: number
): { line: string; area: string } {
  if (points.length === 0) return { line: '', area: '' };
  const line = buildMonotoneSplinePath(points, minY, baselineY);
  const firstX = points[0].x.toFixed(2);
  const lastX = points[points.length - 1].x.toFixed(2);
  const base = baselineY.toFixed(2);
  return {
    line,
    area: `${line} L ${lastX} ${base} L ${firstX} ${base} Z`,
  };
}

/**
 * Smoothly animates incoming TrafficSample entries and Y-axis ceiling using Framer Motion spring physics.
 * Existing samples stay anchored to their true historical values (matching by timestamp + index fallback),
 * while newly arriving samples spring in from the previous level rather than snapping abruptly.
 */
export function useSpringTrafficSeries(
  samples: TrafficSample[],
  targetMaxBps: number,
  resetKey: string
): {
  animatedSamples: TrafficSample[];
  animatedMaxBps: number;
} {
  const prefersReducedMotion = useReducedMotion();
  const [state, setState] = useState<{
    samples: TrafficSample[];
    maxBps: number;
  }>(() => ({
    samples,
    maxBps: targetMaxBps,
  }));

  const currentRef = useRef(state);
  currentRef.current = state;
  const lastResetKeyRef = useRef(resetKey);

  useEffect(() => {
    const isReset = lastResetKeyRef.current !== resetKey;
    lastResetKeyRef.current = resetKey;

    if (prefersReducedMotion || samples.length === 0) {
      setState({ samples, maxBps: targetMaxBps });
      return;
    }

    const prevSamples = isReset ? [] : currentRef.current.samples;
    const prevByTimestamp = new Map<number, TrafficSample>();
    for (const s of prevSamples) {
      if (typeof s.timestamp === 'number') prevByTimestamp.set(s.timestamp, s);
    }

    const prevMax = isReset ? targetMaxBps : currentRef.current.maxBps || targetMaxBps;
    const lastPrevSample = prevSamples[prevSamples.length - 1];

    const startSamples = samples.map((target, idx) => {
      const matched =
        typeof target.timestamp === 'number' ? prevByTimestamp.get(target.timestamp) : undefined;
      if (matched) {
        return { rxBps: matched.rxBps, txBps: matched.txBps };
      }
      if (isReset) {
        return { rxBps: target.rxBps * 0.25, txBps: target.txBps * 0.25 };
      }
      // Newly pushed sample springs smoothly from the previous sample (or prior slot)
      const prevTarget = idx > 0 ? samples[idx - 1] : undefined;
      const fallback =
        prevTarget && typeof prevTarget.timestamp === 'number' && prevByTimestamp.get(prevTarget.timestamp)
          ? prevByTimestamp.get(prevTarget.timestamp)!
          : lastPrevSample || target;
      return { rxBps: fallback.rxBps, txBps: fallback.txBps };
    });

    const controls = animate(0, 1, {
      type: 'spring',
      stiffness: 185,
      damping: 24,
      mass: 0.88,
      onUpdate: (progress) => {
        const clamped = Math.max(0, Math.min(1.15, progress));
        const interpolated = samples.map((target, idx) => {
          const from = startSamples[idx];
          const rxBps = Math.max(0, from.rxBps + (target.rxBps - from.rxBps) * clamped);
          const txBps = Math.max(0, from.txBps + (target.txBps - from.txBps) * clamped);
          return {
            ...target,
            rxBps,
            txBps,
          };
        });
        const nextMax = Math.max(
          2_000_000,
          prevMax + (targetMaxBps - prevMax) * progress
        );
        setState({
          samples: interpolated,
          maxBps: nextMax,
        });
      },
      onComplete: () => {
        setState({
          samples,
          maxBps: targetMaxBps,
        });
      },
    });

    return () => controls.stop();
  }, [samples, targetMaxBps, resetKey, prefersReducedMotion]);

  return {
    animatedSamples: prefersReducedMotion ? samples : state.samples,
    animatedMaxBps: prefersReducedMotion ? targetMaxBps : state.maxBps,
  };
}
