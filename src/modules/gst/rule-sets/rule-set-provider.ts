/**
 * Published GST rule sets, as the server needs them for a transaction's date.
 *
 * Every GST rule a calculation applies comes from the version selected for the document's date
 * (`selectRuleSet`), so an older bill is always judged by the rules of its own day and a later
 * notification never changes it.
 *
 * A version's content is large (about 1 MB since the rate schedules were encoded), so the server
 * never loads whole versions: it keeps the version list with each version's thresholds, and asks the
 * database for the rates of the one version a date selects. Versions are immutable once published and
 * change only when `npm run gst:rules -- publish` runs, so both are cached in the process; the list
 * is re-checked after a few minutes and everything is dropped when a new publication appears.
 *
 * When no version is published at all (an environment that has not been seeded yet), callers get
 * `null` and decide; a date that published versions do not cover raises RULE_SET_UNAVAILABLE.
 */
import type { Tx } from '../../../db/tx.js';
import { isCessAllowed, selectRuleSet, type GstRuleSet, type IsoDate } from '../../../domain/gst/rule-set.js';
import { ValidationError } from '../../../lib/errors.js';
import { createLogger } from '../../../lib/logger.js';

const log = createLogger('gst-rule-sets');
const REFRESH_MS = 5 * 60 * 1000;

/** One rate a version provides, with the dates it applies. */
interface DatedRate {
  readonly rate: number;
  readonly from: IsoDate;
  readonly to: IsoDate | null;
}

interface Cache {
  readonly stamp: string;
  /** Published versions carrying only their thresholds: enough to select and to read a threshold. */
  readonly versions: readonly GstRuleSet[];
  loadedAt: number;
}

let cache: Cache | null = null;
let loading: Promise<Cache> | null = null;
const ratesByVersion = new Map<string, Promise<readonly DatedRate[]>>();
let everAllowed: Promise<ReadonlySet<number>> | null = null;
let warnedNoRuleSet = false;

async function stampOf(tx: Tx): Promise<string> {
  const row = await tx.one<{ stamp: string | null }>(
    `SELECT count(*)::text || ':' || coalesce(max(published_at)::text, '') || ':' ||
            coalesce(max(withdrawn_at)::text, '') AS stamp
       FROM gst_rule_sets WHERE status IN ('published', 'withdrawn')`,
  );
  return row?.stamp ?? '0::';
}

async function load(tx: Tx, stamp: string): Promise<Cache> {
  const versions = await tx.many<GstRuleSet>(
    `SELECT version, to_char(effective_from, 'YYYY-MM-DD') AS "effectiveFrom", revision, supersedes,
            status, jsonb_build_object('thresholds', content -> 'thresholds', 'cess', content -> 'cess') AS content
       FROM gst_rule_sets WHERE status = 'published'`,
  );
  ratesByVersion.clear();
  everAllowed = null;
  log.info({ versions: versions.length }, 'GST rule set list loaded');
  return { stamp, versions, loadedAt: Date.now() };
}

/**
 * Published versions with their thresholds and cess end date only (selection, `thresholdValue` and
 * `isCessAllowed` work on them;
 * anything that needs rates must use `allowedRatesForDate`).
 */
export async function thresholdRuleSets(tx: Tx): Promise<readonly GstRuleSet[]> {
  if (cache && Date.now() - cache.loadedAt < REFRESH_MS) return cache.versions;
  const stamp = await stampOf(tx);
  if (cache && cache.stamp === stamp) {
    cache.loadedAt = Date.now();
    return cache.versions;
  }
  loading ??= load(tx, stamp).finally(() => {
    loading = null;
  });
  cache = await loading;
  return cache.versions;
}

/** Every (rate, dates) one version provides: its notified slabs and its taxable rate entries. */
function ratesOfVersion(tx: Tx, version: string): Promise<readonly DatedRate[]> {
  let hit = ratesByVersion.get(version);
  if (!hit) {
    hit = tx
      .many<{ rate: number; from: IsoDate; to: IsoDate | null }>(
        `WITH v AS (SELECT content FROM gst_rule_sets WHERE version = $1)
         SELECT DISTINCT (e ->> 'ratePercent')::float8 AS rate, e ->> 'effectiveFrom' AS "from",
                e ->> 'effectiveTo' AS "to"
           FROM v, jsonb_array_elements(v.content -> 'allowedRates') e
         UNION
         SELECT DISTINCT (e ->> 'ratePercent')::float8, e ->> 'effectiveFrom', e ->> 'effectiveTo'
           FROM v, jsonb_array_elements(v.content -> 'taxRates') e
          WHERE e ->> 'taxability' = 'taxable' AND e ->> 'ratePercent' IS NOT NULL`,
        [version],
      )
      .then((rows) => rows.map((r) => ({ rate: Number(r.rate), from: r.from, to: r.to })));
    // A failed query must not stay cached.
    hit.catch(() => ratesByVersion.delete(version));
    ratesByVersion.set(version, hit);
  }
  return hit;
}

/**
 * The rates a document dated `date` may use, for the tax engine's `allowedGstRates`: 0, the slabs in
 * force and every rate an in-force rate entry carries. 0 is always included because exempt,
 * nil-rated and zero-rated (LUT) lines carry it; their taxability is checked by the tax engine.
 *
 * With no version published at all the configured list is used and a warning is logged once; that is
 * an unseeded environment, not a fallback for a date the published versions fail to cover (that
 * throws RULE_SET_UNAVAILABLE).
 */
export async function allowedRatesForDate(
  tx: Tx,
  date: IsoDate,
  configured: ReadonlySet<number>,
): Promise<ReadonlySet<number>> {
  const versions = await thresholdRuleSets(tx);
  if (versions.length === 0) {
    if (!warnedNoRuleSet) {
      log.warn('No GST rule set is published; using GST_ALLOWED_RATES. Run `npm run gst:rules -- publish`.');
      warnedNoRuleSet = true;
    }
    return configured;
  }
  const selected = selectRuleSet(date, versions);
  const out = new Set<number>([0]);
  for (const r of await ratesOfVersion(tx, selected.version)) {
    if (r.from <= date && (r.to === null || date < r.to)) out.add(r.rate);
  }
  return out;
}

/**
 * Refuses a new charge of compensation cess on a date after it ended. Only for documents that
 * raise a charge: a note reversing one must still be able to carry it. Where the version holds no
 * cess rule (dates before 01.02.2026) nothing is checked.
 */
export async function assertCessChargeable(tx: Tx, date: IsoDate, lines: readonly { readonly cess: number }[]): Promise<void> {
  if (!lines.some((l) => l.cess > 0)) return;
  const versions = await thresholdRuleSets(tx);
  if (versions.length === 0 || isCessAllowed(selectRuleSet(date, versions), date) !== false) return;
  throw new ValidationError(
    'Compensation cess has ended: no goods carry it on a document dated after 31.01.2026. Remove the cess rate.',
    { details: { field: 'cessRatePercent', date } },
  );
}

/** Every rate any published version has ever provided (for undated master data such as items). */
function ratesEverAllowed(tx: Tx): Promise<ReadonlySet<number>> {
  everAllowed ??= tx
    .many<{ rate: number }>(
      `SELECT DISTINCT (e ->> 'ratePercent')::float8 AS rate
         FROM gst_rule_sets g, jsonb_array_elements(g.content -> 'allowedRates') e
        WHERE g.status = 'published'
        UNION
       SELECT DISTINCT (e ->> 'ratePercent')::float8
         FROM gst_rule_sets g, jsonb_array_elements(g.content -> 'taxRates') e
        WHERE g.status = 'published' AND e ->> 'taxability' = 'taxable' AND e ->> 'ratePercent' IS NOT NULL`,
    )
    .then((rows) => new Set<number>([0, ...rows.map((r) => Number(r.rate))]));
  everAllowed.catch(() => (everAllowed = null));
  return everAllowed;
}

/**
 * A catalogue item's rate must be one the law has provided at some time (an item is not dated; the
 * document using it is checked against its own date). Unseeded environment: the configured list.
 */
export async function assertCatalogueRate(
  tx: Tx,
  ratePercent: number,
  configured: ReadonlySet<number>,
): Promise<void> {
  // The configured list covers the ordinary slabs without touching the rule sets.
  if (configured.has(ratePercent)) return;
  const versions = await thresholdRuleSets(tx);
  const allowed = versions.length === 0 ? configured : await ratesEverAllowed(tx);
  if (!allowed.has(ratePercent)) {
    throw new ValidationError(`${ratePercent}% is not a notified GST rate.`, {
      details: { field: 'taxRatePercent', ratePercent },
    });
  }
}

/** Test seam: forget the caches. */
export function resetRuleSetCache(): void {
  cache = null;
  loading = null;
  everAllowed = null;
  ratesByVersion.clear();
}
