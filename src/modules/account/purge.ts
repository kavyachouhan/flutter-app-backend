/**
 * Purges businesses whose owners deleted them in the app.
 *
 * The privileged part — deleting rows of tables whose triggers forbid it —
 * is `app.purge_deleted_business` (migration 0051), which the API's own
 * database role may call. So this runs inside the API, on a schedule
 * (purge-scheduler.ts), and from `npm run purge:accounts`, without anyone
 * holding the owner's credentials.
 *
 * Per business, in this order:
 *   1. its stored files are deleted (storage is not transactional);
 *   2. it is written to the deletion ledger (ops/deletion-ledger in storage,
 *      outside the database, ids and dates only) — so a database restored
 *      from a backup taken before the purge can be put right
 *      ({@link reconcileDeletionLedger});
 *   3. its rows are deleted in one transaction, all or nothing.
 *
 * The guards that keep bills and ledgers undeletable let the purge through
 * for that one business in that one transaction (migration 0062); no table is
 * locked against other businesses.
 * If step 1 fails, step 2 is not attempted and the next run tries both
 * again. If step 2 fails, the files are already gone — the business was
 * closed when its owner deleted it, so nothing can miss them — and the next
 * run purges the rows.
 *
 * Only businesses listed by `app.due_business_deletions` are touched: ones
 * whose owner asked for deletion and that are already closed.
 */
import { env } from '../../config/env.js';
import { pool } from '../../db/pool.js';
import { createLogger } from '../../lib/logger.js';
import { putOpsRecord, readOpsRecords, removeAllForTenant } from '../../lib/storage.js';
import { accountPurgeOverdue } from '../../observability/metrics.js';
import { reapplyBusinessDeletion } from './account.service.js';

const log = createLogger('account-purge');

/** Where the deletion ledger lives in storage (under ops/, no tenant's prefix). */
export const DELETION_LEDGER = 'deletion-ledger';

export interface LedgerEntry {
  tenantId: string;
  requestedAt: string;
  ledgerAt: string;
}

export interface DueDeletion {
  tenantId: string;
  requestedAt: Date;
  purgeDueAt: Date;
}

export type PurgeStatus = 'purged' | 'rehearsed' | 'already_purged' | 'failed';

export interface PurgeOutcome {
  tenantId: string;
  status: PurgeStatus;
  rowsDeleted?: number;
  usersDeleted?: number;
  filesDeleted?: number;
  error?: string;
}

export interface PurgeOptions {
  /** Only deletions whose promised date is on or before this; all when absent. */
  dueBy?: Date;
  /** Narrow to one business. */
  onlyTenant?: string;
  /** Delete the rows, then roll back. Files are left alone. */
  rehearse?: boolean;
  /** Replaced in tests. */
  deleteFiles?: (tenantId: string) => Promise<number>;
  /** Replaced in tests. */
  writeLedger?: (entry: LedgerEntry) => Promise<void>;
}

/** How long one business's delete may take before it is abandoned and retried. */
const STATEMENT_TIMEOUT = '10min';
/**
 * How long to wait for a row lock (the deletion request, or a row another
 * transaction holds). A wait gives up the purge, never anyone's billing; the
 * next run tries again.
 */
const LOCK_TIMEOUT = '15s';

export async function listDueDeletions(options: PurgeOptions = {}): Promise<DueDeletion[]> {
  const r = await pool.query<DueDeletion>(
    `SELECT tenant_id AS "tenantId", requested_at AS "requestedAt", purge_due_at AS "purgeDueAt"
     FROM app.due_business_deletions($1)`,
    [options.dueBy ?? null],
  );
  return options.onlyTenant ? r.rows.filter((d) => d.tenantId === options.onlyTenant) : r.rows;
}

/** Purges one business that {@link listDueDeletions} listed. */
export async function purgeBusiness(
  tenantId: string,
  options: Pick<PurgeOptions, 'rehearse' | 'deleteFiles' | 'writeLedger'> & {
    requestedAt?: Date;
  } = {},
): Promise<PurgeOutcome> {
  let filesDeleted: number | undefined;
  if (!options.rehearse) {
    try {
      filesDeleted = await (options.deleteFiles ?? removeAllForTenant)(tenantId);
    } catch (error) {
      return { tenantId, status: 'failed', error: `stored files: ${message(error)}` };
    }
    // Before the rows go: the ledger must list every business that may have been purged.
    try {
      await (options.writeLedger ?? writeLedgerEntry)({
        tenantId,
        requestedAt: (options.requestedAt ?? new Date()).toISOString(),
        ledgerAt: new Date().toISOString(),
      });
    } catch (error) {
      return {
        tenantId,
        status: 'failed',
        filesDeleted,
        error: `deletion ledger: ${message(error)}`,
      };
    }
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL statement_timeout = '${STATEMENT_TIMEOUT}'`);
    await client.query(`SET LOCAL lock_timeout = '${LOCK_TIMEOUT}'`);
    const r = await client.query<{ rows_deleted: string; users_deleted: number }>(
      'SELECT rows_deleted, users_deleted FROM app.purge_deleted_business($1)',
      [tenantId],
    );
    await client.query(options.rehearse ? 'ROLLBACK' : 'COMMIT');
    const row = r.rows[0];
    if (!row) return { tenantId, status: 'already_purged', filesDeleted };
    return {
      tenantId,
      status: options.rehearse ? 'rehearsed' : 'purged',
      rowsDeleted: Number(row.rows_deleted),
      usersDeleted: row.users_deleted,
      filesDeleted,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    return { tenantId, status: 'failed', filesDeleted, error: message(error) };
  } finally {
    client.release();
  }
}

/** Purges every due business, one after another. One failing does not stop the rest. */
export async function purgeDueDeletions(options: PurgeOptions = {}): Promise<PurgeOutcome[]> {
  const due = await listDueDeletions(options);
  const outcomes: PurgeOutcome[] = [];
  for (const d of due) {
    outcomes.push(await purgeBusiness(d.tenantId, { ...options, requestedAt: d.requestedAt }));
  }
  return outcomes;
}

function writeLedgerEntry(entry: LedgerEntry): Promise<void> {
  return putOpsRecord(DELETION_LEDGER, `${entry.tenantId}.json`, entry);
}

export interface ReconcileOutcome {
  tenantId: string;
  status: 'absent' | 'already_closed' | 'reclosed' | 'failed';
  error?: string;
}

/**
 * After a database restore: every business in the deletion ledger that the
 * restored database still holds open is closed again and queued for an
 * immediate purge. Run before the API takes traffic again
 * (`npm run purge:accounts -- --reconcile`). Harmless to repeat.
 */
export async function reconcileDeletionLedger(): Promise<ReconcileOutcome[]> {
  const entries = await readOpsRecords<LedgerEntry>(DELETION_LEDGER);
  const outcomes: ReconcileOutcome[] = [];
  for (const entry of entries) {
    try {
      const status = await reapplyBusinessDeletion(entry.tenantId);
      outcomes.push({ tenantId: entry.tenantId, status });
    } catch (error) {
      outcomes.push({ tenantId: entry.tenantId, status: 'failed', error: message(error) });
    }
  }
  return outcomes;
}

/**
 * The daily upkeep that goes with the purge:
 *   - IP addresses older than AUDIT_IP_RETENTION_DAYS leave the audit trail;
 *   - proofs of completed deletions older than ACCOUNT_DELETION_RECORD_RETENTION_DAYS go;
 *   - the overdue-purge gauge is refreshed (alert on > 0).
 * Each step is independent; one failing is logged and the rest still run.
 */
export async function runDeletionHousekeeping(): Promise<void> {
  try {
    let cleared = 0;
    for (;;) {
      const r = await pool.query<{ n: number }>(
        'SELECT app.scrub_audit_ip(make_interval(days => $1), $2) AS n',
        [env.AUDIT_IP_RETENTION_DAYS, AUDIT_SCRUB_BATCH],
      );
      const n = r.rows[0]?.n ?? 0;
      cleared += n;
      if (n < AUDIT_SCRUB_BATCH) break;
    }
    if (cleared > 0) log.info({ cleared }, 'Old IP addresses cleared from the audit trail');
  } catch (error) {
    log.error({ err: error }, 'Audit IP scrub failed; retried next run');
  }

  try {
    const r = await pool.query<{ n: number }>(
      'SELECT app.purge_old_deletion_records(make_interval(days => $1)) AS n',
      [env.ACCOUNT_DELETION_RECORD_RETENTION_DAYS],
    );
    const n = r.rows[0]?.n ?? 0;
    if (n > 0) log.info({ removed: n }, 'Old proofs of deletion removed');
  } catch (error) {
    log.error({ err: error }, 'Deletion record retention failed; retried next run');
  }

  await refreshOverdueGauge();
}

/** Business deletions past their promised date and not yet purged. */
export async function refreshOverdueGauge(): Promise<number> {
  try {
    const r = await pool.query<{ n: string }>(
      'SELECT count(*) AS n FROM app.due_business_deletions(now())',
    );
    const overdue = Number(r.rows[0]?.n ?? 0);
    accountPurgeOverdue.set(overdue);
    if (overdue > 0)
      log.error({ overdue }, 'Business deletions are past their promised purge date');
    return overdue;
  } catch (error) {
    log.error({ err: error }, 'Could not count overdue deletions');
    return -1;
  }
}

/** Rows per audit-scrub statement; small enough never to hold locks for long. */
const AUDIT_SCRUB_BATCH = 5000;

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
