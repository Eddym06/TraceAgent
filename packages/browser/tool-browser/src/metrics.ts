/**
 * Page timing and stability metrics, collected by one small init script so a
 * later read does not have to re-run the page.
 *
 * `layout-shift` and `largest-contentful-paint` entries are observer-only in
 * Chromium, which is why the counters are installed at document start instead
 * of read on demand.
 * @module @eddym06/traceagent-tool-browser/src/metrics
 */

/** Counters installed into every document before its own scripts run. */
export const METRICS_SCRIPT = `(() => {
  const facts = { lcp: 0, cls: 0, tbt: 0, longTasks: 0 };
  window.__taMetrics = facts;
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) facts.lcp = Math.max(facts.lcp, entry.startTime);
    }).observe({ type: 'largest-contentful-paint', buffered: true });
  } catch {}
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) if (!entry.hadRecentInput) facts.cls += entry.value;
    }).observe({ type: 'layout-shift', buffered: true });
  } catch {}
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        facts.longTasks += 1;
        facts.tbt += Math.max(0, entry.duration - 50);
      }
    }).observe({ type: 'longtask', buffered: true });
  } catch {}
})()`

/**
 * Expression evaluated in the page to read one metrics snapshot. It runs in the
 * page, so it must stay self-contained.
 */
export const READ_METRICS = `(() => {
  const nav = performance.getEntriesByType('navigation')[0] || {};
  const paint = {};
  for (const entry of performance.getEntriesByType('paint')) paint[entry.name] = entry.startTime;
  const facts = window.__taMetrics || {};
  return {
    ttfb: nav.responseStart,
    domContentLoaded: nav.domContentLoadedEventEnd,
    load: nav.loadEventEnd,
    transferBytes: nav.transferSize,
    fcp: paint['first-contentful-paint'],
    lcp: facts.lcp,
    cls: facts.cls,
    tbt: facts.tbt,
    longTasks: facts.longTasks,
  };
})()`

/** One page's timing and stability numbers; absent fields were not reported. */
export interface PageMetrics {
  /** Time to first byte, in milliseconds. */
  readonly ttfb?: number
  /** DOMContentLoaded, in milliseconds. */
  readonly domContentLoaded?: number
  /** Load event, in milliseconds. */
  readonly load?: number
  /** Bytes transferred for the document, including headers. */
  readonly transferBytes?: number
  /** First contentful paint, in milliseconds. */
  readonly fcp?: number
  /** Largest contentful paint, in milliseconds; 0 when nothing qualified. */
  readonly lcp?: number
  /** Cumulative layout shift, unitless. */
  readonly cls?: number
  /** Total blocking time, in milliseconds. */
  readonly tbt?: number
  /** Long tasks counted above 50ms. */
  readonly longTasks?: number
}

/**
 * Read one entry as a number.
 * @param value - value returned by the page.
 * @returns the value when it is a finite number above zero.
 */
function positive(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

/**
 * Round one timing for display.
 * @param value - milliseconds.
 * @returns a compact millisecond or second figure.
 */
function ms(value: number): string {
  return value < 1000 ? `${String(Math.round(value))}ms` : `${(value / 1000).toFixed(2)}s`
}

/**
 * Normalize what the page returned.
 * @param raw - value of {@link READ_METRICS}.
 * @returns the metrics this package reports.
 */
export function readMetrics(raw: unknown): PageMetrics {
  const value = typeof raw === 'object' && raw !== null ? raw as Record<string, unknown> : {}
  const ttfb = positive(value.ttfb)
  const domContentLoaded = positive(value.domContentLoaded)
  const load = positive(value.load)
  const transferBytes = positive(value.transferBytes)
  const fcp = positive(value.fcp)
  const lcp = positive(value.lcp)
  const tbt = positive(value.tbt)
  const cls = typeof value.cls === 'number' && Number.isFinite(value.cls) ? value.cls : undefined
  const longTasks = typeof value.longTasks === 'number' && value.longTasks > 0 ? value.longTasks : undefined
  return {
    ...ttfb === undefined ? {} : { ttfb },
    ...domContentLoaded === undefined ? {} : { domContentLoaded },
    ...load === undefined ? {} : { load },
    ...transferBytes === undefined ? {} : { transferBytes },
    ...fcp === undefined ? {} : { fcp },
    ...lcp === undefined ? {} : { lcp },
    ...cls === undefined ? {} : { cls },
    ...tbt === undefined ? {} : { tbt },
    ...longTasks === undefined ? {} : { longTasks },
  }
}

/**
 * Render one metrics snapshot as three short lines.
 * @param metrics - numbers read from the page.
 * @param url - address the numbers belong to.
 * @returns the report, or an explanation when the page has no navigation entry.
 */
export function formatMetrics(metrics: PageMetrics, url: string): string {
  const load = [
    metrics.ttfb === undefined ? false : `TTFB ${ms(metrics.ttfb)}`,
    metrics.domContentLoaded === undefined ? false : `DOMContentLoaded ${ms(metrics.domContentLoaded)}`,
    metrics.load === undefined ? false : `load ${ms(metrics.load)}`,
    metrics.transferBytes === undefined ? false : `${String(Math.round(metrics.transferBytes / 1024))}kB transferred`,
  ].filter((item): item is string => item !== false)
  const paint = [
    metrics.fcp === undefined ? false : `FCP ${ms(metrics.fcp)}`,
    metrics.lcp === undefined ? false : `LCP ${ms(metrics.lcp)}`,
  ].filter((item): item is string => item !== false)
  const stability = [
    metrics.cls === undefined ? false : `CLS ${metrics.cls.toFixed(3)}`,
    metrics.tbt === undefined ? false : `TBT ${ms(metrics.tbt)}`,
    metrics.longTasks === undefined ? false : `${String(metrics.longTasks)} long task(s)`,
  ].filter((item): item is string => item !== false)
  if (load.length === 0 && paint.length === 0 && stability.length === 0) {
    return `No navigation timing for ${url}: the page has no document yet, or it is a browser-internal page. Navigate to a page and read again.`
  }
  return [
    `Page: ${url}`,
    ...load.length === 0 ? [] : [`Load: ${load.join(' · ')}`],
    ...paint.length === 0 ? [] : [`Paint: ${paint.join(' · ')}`],
    ...stability.length === 0 ? [] : [`Stability: ${stability.join(' · ')}`],
    'The numbers cover this document since it started loading; a client-side route change does not reset them.',
  ].join('\n')
}
