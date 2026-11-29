import type { Tx } from '../../db/tx.js';
import type { Cursor } from '../../lib/pagination.js';

export interface GstReturnPeriodRow {
  id: string;
  gstin: string;
  returnType: 'gstr1' | 'gstr3b' | 'gstr9' | 'gstr1a' | 'cmp08' | 'gstr4';
  periodYear: number;
  periodMonth: number;
  periodFrom: string;
  periodTo: string;
  status: 'open' | 'prepared' | 'filed';
  workings: Record<string, unknown> | null;
  totalTaxable: number | null;
  totalTax: number | null;
  preparedAt: Date | null;
  preparedBy: string | null;
  filedAt: Date | null;
  filedBy: string | null;
  arn: string | null;
  notes: string | null;
  createdAt: Date;
}

const PERIOD_COLUMNS = `
  id, gstin, return_type AS "returnType", period_year AS "periodYear",
  period_month AS "periodMonth", period_from AS "periodFrom", period_to AS "periodTo",
  status, workings, total_taxable AS "totalTaxable", total_tax AS "totalTax",
  prepared_at AS "preparedAt", prepared_by AS "preparedBy", filed_at AS "filedAt",
  filed_by AS "filedBy", arn, notes, created_at AS "createdAt"`;

// The list is a table of rows; a prepared return's workings now hold every sheet, so they are left
// out here and read only when one period is opened.
const LIST_COLUMNS = PERIOD_COLUMNS.replace(
  'status, workings,',
  'status, NULL::jsonb AS workings,',
);

export const gstRepository = {
  findPeriod(tx: Tx, id: string, forUpdate = false): Promise<GstReturnPeriodRow | undefined> {
    return tx.one<GstReturnPeriodRow>(
      `SELECT ${PERIOD_COLUMNS} FROM gst_return_periods WHERE id = $1 ${forUpdate ? 'FOR UPDATE' : ''}`,
      [id],
    );
  },

  findPeriodByScope(
    tx: Tx,
    scope: { gstin: string; returnType: string; periodYear: number; periodMonth: number },
  ): Promise<GstReturnPeriodRow | undefined> {
    return tx.one<GstReturnPeriodRow>(
      `SELECT ${PERIOD_COLUMNS} FROM gst_return_periods
       WHERE gstin = $1 AND return_type = $2 AND period_year = $3 AND period_month = $4`,
      [scope.gstin, scope.returnType, scope.periodYear, scope.periodMonth],
    );
  },

  listPeriods(
    tx: Tx,
    filter: {
      gstin: string | undefined;
      returnType: string | undefined;
      status: string | undefined;
    },
    limit: number,
    cursor: Cursor | undefined,
  ): Promise<GstReturnPeriodRow[]> {
    return tx.many<GstReturnPeriodRow>(
      `SELECT ${LIST_COLUMNS} FROM gst_return_periods
       WHERE ($1::text IS NULL OR gstin = $1)
         AND ($2::text IS NULL OR return_type = $2)
         AND ($3::text IS NULL OR status = $3)
         AND ($4::text IS NULL OR (period_year * 100 + period_month, id)
                                  < (($4::int), $5::uuid))
       ORDER BY period_year DESC, period_month DESC, id DESC
       LIMIT $6`,
      [
        filter.gstin ?? null,
        filter.returnType ?? null,
        filter.status ?? null,
        cursor?.k ?? null,
        cursor?.id ?? null,
        limit + 1,
      ],
    );
  },

  async insertPeriod(
    tx: Tx,
    period: {
      id: string;
      gstin: string;
      returnType: string;
      periodYear: number;
      periodMonth: number;
      periodFrom: string;
      periodTo: string;
    },
  ): Promise<void> {
    await tx.query(
      `INSERT INTO gst_return_periods (id, tenant_id, gstin, return_type, period_year,
         period_month, period_from, period_to, status)
       VALUES ($1, app.current_tenant_id(), $2, $3, $4, $5, $6, $7, 'open')`,
      [
        period.id,
        period.gstin,
        period.returnType,
        period.periodYear,
        period.periodMonth,
        period.periodFrom,
        period.periodTo,
      ],
    );
  },

  async savePrepared(
    tx: Tx,
    id: string,
    workings: Record<string, unknown>,
    totals: { totalTaxable: number; totalTax: number },
    preparedBy: string,
  ): Promise<void> {
    await tx.query(
      `UPDATE gst_return_periods
       SET status = 'prepared', workings = $2::jsonb, total_taxable = $3, total_tax = $4,
           prepared_at = now(), prepared_by = $5
       WHERE id = $1`,
      [id, JSON.stringify(workings), totals.totalTaxable, totals.totalTax, preparedBy],
    );
  },

  /**
   * Records the period lock on the registration that files under `gstin` (migration 0050):
   * an append-only lock event, the registration's `*_locked_through` raised, and its lock
   * epoch bumped. Returns false when the GSTIN has no registration row (legacy tenant data);
   * the filed row is still immutable through its own trigger.
   */
  /** The registration's filing frequency on a date (monthly when nothing is recorded). */
  async filingFrequencyOn(tx: Tx, gstin: string, date: string): Promise<'monthly' | 'qrmp'> {
    const row = await tx.one<{ frequency: 'monthly' | 'qrmp' }>(
      `SELECT p.filing_frequency AS frequency
       FROM gst_registrations r
       JOIN gst_registration_profiles p ON p.registration_id = r.id
       WHERE r.gstin = $1 AND r.deleted_at IS NULL
         AND p.effective_from <= $2::date AND (p.effective_to IS NULL OR p.effective_to > $2::date)
       LIMIT 1`,
      [gstin, date],
    );
    return row?.frequency ?? 'monthly';
  },

  /** The tenant's (PAN-level) aggregate turnover records, every source. */
  turnoverRecords(
    tx: Tx,
  ): Promise<{ fyStartYear: number; aggregateTurnover: number; source: 'declared' | 'app_computed' | 'portal_verified' }[]> {
    return tx
      .many<{ fyStartYear: number; aggregateTurnover: string | number; source: 'declared' | 'app_computed' | 'portal_verified' }>(
        `SELECT fy_start_year AS "fyStartYear", aggregate_turnover AS "aggregateTurnover", source
         FROM entity_turnover_by_fy`,
      )
      .then((rows) => rows.map((r) => ({ ...r, aggregateTurnover: Number(r.aggregateTurnover) })));
  },

  async recordPeriodLock(
    tx: Tx,
    gstin: string,
    level: 'gstr1_filed' | 'gstr3b_filed',
    through: string,
    userId: string,
  ): Promise<boolean> {
    const reg = await tx.one<{ id: string }>(
      `SELECT id FROM gst_registrations WHERE gstin = $1 AND deleted_at IS NULL`,
      [gstin],
    );
    if (!reg) return false;
    await tx.query(`SELECT app.record_gst_period_lock($1, $2, $3::date, $4)`, [
      reg.id,
      level,
      through,
      userId,
    ]);
    return true;
  },

  /**
   * Appends the period's current filed state to its snapshot chain. A GSTR-1A snapshot links to the
   * filed GSTR-1 of the same period, so the chain shows the original and what changed it.
   */
  async insertFiledSnapshot(tx: Tx, periodId: string, userId: string): Promise<string> {
    const row = await tx.one<{ id: string }>(
      `WITH p AS (SELECT * FROM gst_return_periods WHERE id = $1),
            prev AS (
              SELECT s.id FROM gst_return_snapshots s, p
               WHERE s.return_period_id = p.id
               ORDER BY s.created_at DESC, s.id DESC LIMIT 1),
            gstr1 AS (
              SELECT s.id FROM gst_return_snapshots s
                JOIN gst_return_periods q ON q.id = s.return_period_id, p
               WHERE p.return_type = 'gstr1a' AND q.gstin = p.gstin AND q.return_type = 'gstr1'
                 AND q.status = 'filed' AND q.period_from = p.period_from
               ORDER BY s.created_at DESC, s.id DESC LIMIT 1)
       INSERT INTO gst_return_snapshots (id, tenant_id, return_period_id, kind, gstin, return_type,
                                         period_year, period_month, workings, total_taxable,
                                         total_tax, arn, filed_at, filed_by, supersedes_id, created_by)
       SELECT gen_random_uuid(), p.tenant_id, p.id,
              CASE WHEN p.return_type = 'gstr1a' THEN 'gstr1a' ELSE 'filed' END,
              p.gstin, p.return_type, p.period_year, p.period_month, p.workings, p.total_taxable,
              p.total_tax, p.arn, p.filed_at, p.filed_by,
              COALESCE((SELECT id FROM prev), (SELECT id FROM gstr1)), $2
         FROM p
       RETURNING id`,
      [periodId, userId],
    );
    if (!row) throw new Error(`return period ${periodId} not found for its snapshot`);
    return row.id;
  },

  /** Reopens a filed period (refusals and side effects are in app.reopen_gst_period, 0058). */
  async reopen(tx: Tx, periodId: string, userId: string, reason: string): Promise<string> {
    const row = await tx.one<{ id: string }>(`SELECT app.reopen_gst_period($1, $2, $3) AS id`, [
      periodId,
      userId,
      reason,
    ]);
    if (!row) throw new Error('app.reopen_gst_period returned nothing');
    return row.id;
  },

  /** The snapshot chain of a period, newest first. */
  snapshots(tx: Tx, periodId: string) {
    return tx.many<{
      id: string;
      kind: string;
      arn: string | null;
      totalTaxable: string | null;
      totalTax: string | null;
      filedAt: Date | null;
      supersedesId: string | null;
      reason: string | null;
      createdAt: Date;
    }>(
      `SELECT id, kind, arn, total_taxable AS "totalTaxable", total_tax AS "totalTax",
              filed_at AS "filedAt", supersedes_id AS "supersedesId", reason, created_at AS "createdAt"
         FROM gst_return_snapshots WHERE return_period_id = $1
        ORDER BY created_at DESC, id DESC`,
      [periodId],
    );
  },

  async markFiled(
    tx: Tx,
    id: string,
    filedBy: string,
    arn: string | null,
    notes: string | null,
  ): Promise<void> {
    await tx.query(
      `UPDATE gst_return_periods
       SET status = 'filed', filed_at = now(), filed_by = $2, arn = $3, notes = $4
       WHERE id = $1`,
      [id, filedBy, arn, notes],
    );
  },
};
