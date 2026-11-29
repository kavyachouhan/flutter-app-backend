import type { Tx } from '../../db/tx.js';
import type {
  BookBillOfEntry,
  BookInvoice,
  MatchType,
  PortalBillOfEntry,
  PortalInvoice,
} from '../../domain/gst/reconcile.js';
import type { Cursor } from '../../lib/pagination.js';

/** 2B document types that are supplier invoices, matched against purchase bills. */
export const MATCHABLE_2B_TYPES = ['b2b', 'b2b_amended', 'ecom', 'ecom_amended'] as const;

export interface Gstr2bImportRow {
  id: string;
  gstin: string;
  periodYear: number;
  periodMonth: number;
  objectKey: string;
  originalFilename: string | null;
  format: 'json' | 'xlsx';
  status:
    | 'pending'
    | 'ingesting'
    | 'ingested'
    | 'reconciling'
    | 'reconciled'
    | 'failed'
    | 'cancelled';
  invoiceCount: number;
  reconciledUpTo: number;
  exactCount: number;
  probableCount: number;
  missingInBooks: number;
  missingIn2b: number;
  mismatchCount: number;
  errorSummary: Record<string, unknown> | null;
  createdBy: string;
  ingestedAt: Date | null;
  reconciledAt: Date | null;
  createdAt: Date;
}

export interface Gstr2bInvoiceInsert {
  id: string;
  rowNo: number;
  supplierGstin: string;
  supplierName: string | null;
  invoiceNo: string;
  invoiceDate: string;
  documentType: string;
  invoiceValue: number;
  taxableAmount: number;
  cgst: number;
  sgst: number;
  igst: number;
  cess: number;
  placeOfSupply: string | null;
  isReverseCharge: boolean;
  itcAvailable: boolean | null;
  itcUnavailableReason: string | null;
  filedPeriod: string | null;
  raw: Record<string, unknown>;
}

export interface MatchRow {
  id: string;
  matchType: MatchType;
  gstr2bInvoiceId: string | null;
  purchaseBillId: string | null;
  /** Our debit note a supplier's credit note matched (0059). */
  debitNoteId: string | null;
  portalDocumentType: string | null;
  differences: Record<string, { ours: unknown; theirs: unknown }> | null;
  taxDifference: number;
  acceptedAt: Date | null;
  acceptedBy: string | null;
  note: string | null;
  /** Joined for the review screen, which needs both sides side by side. */
  portalInvoiceNo: string | null;
  portalInvoiceDate: string | null;
  portalSupplierGstin: string | null;
  portalSupplierName: string | null;
  bookInvoiceNo: string | null;
  bookInvoiceDate: string | null;
  bookDocumentNumber: string | null;
}

const IMPORT_COLUMNS = `
  id, gstin, period_year AS "periodYear", period_month AS "periodMonth",
  object_key AS "objectKey", original_filename AS "originalFilename", format, status,
  invoice_count AS "invoiceCount", reconciled_up_to AS "reconciledUpTo",
  exact_count AS "exactCount", probable_count AS "probableCount",
  missing_in_books AS "missingInBooks", missing_in_2b AS "missingIn2b",
  mismatch_count AS "mismatchCount", error_summary AS "errorSummary",
  created_by AS "createdBy", ingested_at AS "ingestedAt", reconciled_at AS "reconciledAt",
  created_at AS "createdAt"`;

export const reconciliationRepository = {
  findImport(tx: Tx, id: string, forUpdate = false): Promise<Gstr2bImportRow | undefined> {
    return tx.one<Gstr2bImportRow>(
      `SELECT ${IMPORT_COLUMNS} FROM gstr2b_imports WHERE id = $1 ${forUpdate ? 'FOR UPDATE' : ''}`,
      [id],
    );
  },

  listImports(tx: Tx, limit: number, cursor: Cursor | undefined): Promise<Gstr2bImportRow[]> {
    return tx.many<Gstr2bImportRow>(
      `SELECT ${IMPORT_COLUMNS} FROM gstr2b_imports
       WHERE ($1::timestamptz IS NULL OR (created_at, id) < ($1::timestamptz, $2::uuid))
       ORDER BY created_at DESC, id DESC
       LIMIT $3`,
      [cursor?.k ?? null, cursor?.id ?? null, limit + 1],
    );
  },

  async insertImport(
    tx: Tx,
    input: {
      id: string;
      gstin: string;
      periodYear: number;
      periodMonth: number;
      objectKey: string;
      originalFilename: string | null;
      format: string;
      createdBy: string;
    },
  ): Promise<void> {
    await tx.query(
      `INSERT INTO gstr2b_imports (id, tenant_id, gstin, period_year, period_month, object_key,
         original_filename, format, status, created_by, last_progress_at)
       VALUES ($1, app.current_tenant_id(), $2, $3, $4, $5, $6, $7, 'pending', $8, now())`,
      [
        input.id,
        input.gstin,
        input.periodYear,
        input.periodMonth,
        input.objectKey,
        input.originalFilename,
        input.format,
        input.createdBy,
      ],
    );
  },

  async setImportStatus(tx: Tx, id: string, status: string): Promise<void> {
    await tx.query(
      'UPDATE gstr2b_imports SET status = $2, last_progress_at = now() WHERE id = $1',
      [id, status],
    );
  },

  async failImport(tx: Tx, id: string, errorSummary: Record<string, unknown>): Promise<void> {
    await tx.query(
      `UPDATE gstr2b_imports SET status = 'failed', error_summary = $2::jsonb,
         last_progress_at = now() WHERE id = $1`,
      [id, JSON.stringify(errorSummary)],
    );
  },

  /** Replaces a previous ingest: a re-upload of the same period starts clean. */
  async clearInvoices(tx: Tx, importId: string): Promise<void> {
    await tx.query('DELETE FROM gstr2b_matches WHERE import_id = $1', [importId]);
    await tx.query('DELETE FROM gstr2b_invoices WHERE import_id = $1', [importId]);
  },

  async insertInvoices(
    tx: Tx,
    importId: string,
    rows: readonly Gstr2bInvoiceInsert[],
  ): Promise<void> {
    if (rows.length === 0) return;
    await tx.query(
      `INSERT INTO gstr2b_invoices (id, tenant_id, import_id, row_no, supplier_gstin,
         supplier_name, invoice_no, invoice_date, document_type, invoice_value, taxable_amount,
         cgst, sgst, igst, cess, place_of_supply, is_reverse_charge, itc_available,
         itc_unavailable_reason, filed_period, raw)
       SELECT r.id, app.current_tenant_id(), $1, r."rowNo", r."supplierGstin", r."supplierName",
              r."invoiceNo", r."invoiceDate", r."documentType", r."invoiceValue",
              r."taxableAmount", r.cgst, r.sgst, r.igst, r.cess, r."placeOfSupply",
              r."isReverseCharge", r."itcAvailable", r."itcUnavailableReason", r."filedPeriod",
              r.raw
       FROM jsonb_to_recordset($2::jsonb) AS r(
         id uuid, "rowNo" int, "supplierGstin" text, "supplierName" text, "invoiceNo" text,
         "invoiceDate" date, "documentType" text, "invoiceValue" bigint, "taxableAmount" bigint,
         cgst bigint, sgst bigint, igst bigint, cess bigint, "placeOfSupply" text,
         "isReverseCharge" boolean, "itcAvailable" boolean, "itcUnavailableReason" text,
         "filedPeriod" text, raw jsonb)`,
      [importId, JSON.stringify(rows)],
    );
  },

  async setInvoiceCount(tx: Tx, id: string, count: number): Promise<void> {
    await tx.query(
      `UPDATE gstr2b_imports SET invoice_count = $2, status = 'ingested', ingested_at = now(),
         last_progress_at = now() WHERE id = $1`,
      [id, count],
    );
  },

  /**
   * The portal's invoice rows, in the shape the pure matcher takes.
   *
   * Only supplier invoices (B2B and e-commerce, with their amendments) are matched against
   * purchase bills. Credit and debit notes, ISD documents and bills of entry are different
   * documents: matching them to bills by number and amount paired a supplier's credit note
   * with an unrelated bill. They stay in the import and still count in the 2B credit
   * (`returnsRepository.gstr2bCredit`); matching them to purchase debit notes, ISD
   * receipts and bills of entry comes with the ITC engine.
   */
  portalInvoices(tx: Tx, importId: string): Promise<PortalInvoice[]> {
    return tx.many<PortalInvoice>(
      `SELECT id, supplier_gstin AS "supplierGstin", invoice_no AS "invoiceNo",
              invoice_date AS "invoiceDate", taxable_amount AS "taxableAmount",
              (cgst + sgst + igst + cess) AS "totalTax"
       FROM gstr2b_invoices
       WHERE import_id = $1 AND document_type IN ($2, $3, $4, $5)
       ORDER BY row_no`,
      [importId, ...MATCHABLE_2B_TYPES],
    );
  },

  /** 2B bill-of-entry records (`impg`, `impgsez`); IGST plus cess is their tax. */
  portalBillsOfEntry(tx: Tx, importId: string): Promise<PortalBillOfEntry[]> {
    return tx.many<PortalBillOfEntry>(
      `SELECT id, invoice_no AS "boeNumber", to_char(invoice_date, 'YYYY-MM-DD') AS "boeDate",
              raw ->> 'portcode' AS "portCode", (igst + cess) AS "totalTax"
       FROM gstr2b_invoices
       WHERE import_id = $1 AND document_type IN ('import_goods', 'import_goods_sez')
       ORDER BY row_no`,
      [importId],
    );
  },

  /** 2B credit notes from suppliers (`cdnr` type C and its amendments). */
  portalCreditNotes(tx: Tx, importId: string): Promise<PortalInvoice[]> {
    return tx.many<PortalInvoice>(
      `SELECT id, supplier_gstin AS "supplierGstin", invoice_no AS "invoiceNo",
              invoice_date AS "invoiceDate", taxable_amount AS "taxableAmount",
              (cgst + sgst + igst + cess) AS "totalTax"
       FROM gstr2b_invoices
       WHERE import_id = $1 AND document_type IN ('credit_note', 'credit_note_amended')
       ORDER BY row_no`,
      [importId],
    );
  },

  /** 2B documents we hold no book document for: supplier debit notes and ISD distributions. */
  async portalWithoutBookDocument(tx: Tx, importId: string): Promise<{ debitNotes: number; isd: number }> {
    const row = await tx.one<{ debitNotes: string; isd: string }>(
      `SELECT count(*) FILTER (WHERE document_type IN ('debit_note', 'debit_note_amended'))::text AS "debitNotes",
              count(*) FILTER (WHERE document_type IN ('isd', 'isd_amended', 'isd_credit_note'))::text AS isd
       FROM gstr2b_invoices WHERE import_id = $1`,
      [importId],
    );
    return { debitNotes: Number(row?.debitNotes ?? 0), isd: Number(row?.isd ?? 0) };
  },

  /** Import bills (with a bill of entry) of this registration in the window. */
  bookBillsOfEntry(tx: Tx, gstin: string, from: string, to: string): Promise<BookBillOfEntry[]> {
    return tx.many<BookBillOfEntry>(
      `SELECT b.id, b.boe_number AS "boeNumber", to_char(b.boe_date, 'YYYY-MM-DD') AS "boeDate",
              b.boe_port_code AS "portCode", (b.total_igst + b.total_cess) AS "totalTax"
       FROM purchase_bills b
       LEFT JOIN gst_registrations reg ON reg.id = b.registration_id
       WHERE b.status <> 'void' AND b.boe_number IS NOT NULL
         AND (reg.gstin IS NULL OR reg.gstin = $1)
         AND b.boe_date >= $2::date AND b.boe_date <= $3::date
       ORDER BY b.boe_date, b.id`,
      [gstin, from, to],
    );
  },

  /**
   * Our purchase debit notes, as the other side of a supplier's credit note: matched by the supplier
   * note number recorded on it (0058), else by amount and date.
   */
  bookDebitNotes(tx: Tx, gstin: string, from: string, to: string): Promise<BookInvoice[]> {
    return tx.many<BookInvoice>(
      `SELECT d.id, b.supplier_gstin AS "supplierGstin",
              COALESCE(d.supplier_note_number, '') AS "supplierInvoiceNo",
              COALESCE(d.supplier_note_date, d.document_date) AS "supplierInvoiceDate",
              d.taxable_amount AS "taxableAmount", d.total_tax AS "totalTax"
       FROM debit_notes d
       JOIN purchase_bills b ON b.id = d.purchase_bill_id
       LEFT JOIN gst_registrations reg ON reg.id = b.registration_id
       WHERE d.status <> 'void'
         AND (reg.gstin IS NULL OR reg.gstin = $1)
         AND COALESCE(d.supplier_note_date, d.document_date) >= $2::date
         AND COALESCE(d.supplier_note_date, d.document_date) <= $3::date
       ORDER BY d.document_date, d.id`,
      [gstin, from, to],
    );
  },

  /**
   * The shop's own bills for the comparison window.
   *
   * The window is deliberately wider than the 2B period: a bill of ours dated
   * in March can appear in a supplier's April filing, and a strictly
   * period-bounded comparison reports both as problems — a gap in one month
   * and an unknown invoice in the next. One month either side catches the
   * ordinary late filing without pulling in a year of history.
   */
  /**
   * Bills received by `gstin` only (a 2B statement is per registration; a multi-GSTIN
   * tenant's other registrations' bills would otherwise show as "missing in 2B"). Bills with
   * no resolved registration (legacy) are kept. Import bills (with a bill of entry) are left
   * out: they appear in 2B's IMPG section, which is not matched against invoices.
   */
  bookInvoices(tx: Tx, gstin: string, from: string, to: string): Promise<BookInvoice[]> {
    return tx.many<BookInvoice>(
      `SELECT b.id, b.supplier_gstin AS "supplierGstin", b.supplier_invoice_no AS "supplierInvoiceNo",
              b.supplier_invoice_date AS "supplierInvoiceDate", b.taxable_amount AS "taxableAmount",
              (b.total_cgst + b.total_sgst + b.total_igst + b.total_cess) AS "totalTax"
       FROM purchase_bills b
       LEFT JOIN gst_registrations reg ON reg.id = b.registration_id
       WHERE b.status <> 'void' AND b.boe_number IS NULL
         AND (reg.gstin IS NULL OR reg.gstin = $1)
         AND b.supplier_invoice_date >= $2::date AND b.supplier_invoice_date <= $3::date
       ORDER BY b.supplier_invoice_date, b.id`,
      [gstin, from, to],
    );
  },

  async replaceMatches(
    tx: Tx,
    importId: string,
    rows: readonly {
      id: string;
      matchType: string;
      gstr2bInvoiceId: string | null;
      purchaseBillId: string | null;
      debitNoteId: string | null;
      differences: Record<string, unknown> | null;
      taxDifference: number;
    }[],
  ): Promise<void> {
    // A rerun supersedes the previous conclusion, except where someone has
    // accepted a probable match by hand: that is a human decision and
    // re-running must not quietly undo it.
    await tx.query('DELETE FROM gstr2b_matches WHERE import_id = $1 AND accepted_at IS NULL', [
      importId,
    ]);
    if (rows.length === 0) return;
    await tx.query(
      `INSERT INTO gstr2b_matches (id, tenant_id, import_id, gstr2b_invoice_id, purchase_bill_id,
         debit_note_id, match_type, differences, tax_difference)
       SELECT r.id, app.current_tenant_id(), $1, r."gstr2bInvoiceId", r."purchaseBillId",
              r."debitNoteId", r."matchType", r.differences, r."taxDifference"
       FROM jsonb_to_recordset($2::jsonb) AS r(
         id uuid, "gstr2bInvoiceId" uuid, "purchaseBillId" uuid, "debitNoteId" uuid, "matchType" text,
         differences jsonb, "taxDifference" bigint)
       ON CONFLICT DO NOTHING`,
      [importId, JSON.stringify(rows)],
    );
  },

  async recordCounts(
    tx: Tx,
    id: string,
    counts: Record<MatchType, number>,
    finished: boolean,
  ): Promise<void> {
    await tx.query(
      `UPDATE gstr2b_imports
       SET exact_count = $2, probable_count = $3, missing_in_books = $4, missing_in_2b = $5,
           mismatch_count = $6, reconciled_up_to = invoice_count,
           status = CASE WHEN $7 THEN 'reconciled' ELSE 'reconciling' END,
           reconciled_at = CASE WHEN $7 THEN now() ELSE reconciled_at END,
           last_progress_at = now()
       WHERE id = $1`,
      [
        id,
        counts.exact,
        counts.probable,
        counts.missing_in_books,
        counts.missing_in_2b,
        counts.mismatch,
        finished,
      ],
    );
  },

  listMatches(
    tx: Tx,
    importId: string,
    matchType: string | undefined,
    limit: number,
    cursor: Cursor | undefined,
  ): Promise<MatchRow[]> {
    return tx.many<MatchRow>(
      `SELECT m.id, m.match_type AS "matchType", m.gstr2b_invoice_id AS "gstr2bInvoiceId",
              m.purchase_bill_id AS "purchaseBillId", m.debit_note_id AS "debitNoteId", m.differences,
              m.tax_difference AS "taxDifference", m.accepted_at AS "acceptedAt",
              m.accepted_by AS "acceptedBy", m.note,
              g.invoice_no AS "portalInvoiceNo", g.invoice_date AS "portalInvoiceDate",
              g.supplier_gstin AS "portalSupplierGstin", g.supplier_name AS "portalSupplierName",
              g.document_type AS "portalDocumentType",
              COALESCE(b.boe_number, b.supplier_invoice_no, d.supplier_note_number) AS "bookInvoiceNo",
              COALESCE(b.boe_date, b.supplier_invoice_date, d.supplier_note_date) AS "bookInvoiceDate",
              COALESCE(b.document_number, d.document_number) AS "bookDocumentNumber"
       FROM gstr2b_matches m
       LEFT JOIN gstr2b_invoices g ON g.id = m.gstr2b_invoice_id
       LEFT JOIN purchase_bills b ON b.id = m.purchase_bill_id
       LEFT JOIN debit_notes d ON d.id = m.debit_note_id
       WHERE m.import_id = $1
         AND ($2::text IS NULL OR m.match_type = $2)
         AND ($3::timestamptz IS NULL OR (m.created_at, m.id) < ($3::timestamptz, $4::uuid))
       ORDER BY m.created_at DESC, m.id DESC
       LIMIT $5`,
      [importId, matchType ?? null, cursor?.k ?? null, cursor?.id ?? null, limit + 1],
    );
  },

  findMatch(tx: Tx, id: string): Promise<MatchRow | undefined> {
    return tx.one<MatchRow>(
      `SELECT m.id, m.match_type AS "matchType", m.gstr2b_invoice_id AS "gstr2bInvoiceId",
              m.purchase_bill_id AS "purchaseBillId", m.debit_note_id AS "debitNoteId", m.differences,
              m.tax_difference AS "taxDifference", m.accepted_at AS "acceptedAt",
              m.accepted_by AS "acceptedBy", m.note, NULL::text AS "portalDocumentType",
              NULL::text AS "portalInvoiceNo", NULL::date AS "portalInvoiceDate",
              NULL::text AS "portalSupplierGstin", NULL::text AS "portalSupplierName",
              NULL::text AS "bookInvoiceNo", NULL::date AS "bookInvoiceDate",
              NULL::text AS "bookDocumentNumber"
       FROM gstr2b_matches m WHERE m.id = $1`,
      [id],
    );
  },

  async acceptMatch(tx: Tx, id: string, acceptedBy: string, note: string | null): Promise<void> {
    await tx.query(
      `UPDATE gstr2b_matches SET accepted_at = now(), accepted_by = $2, note = $3,
         updated_at = now()
       WHERE id = $1`,
      [id, acceptedBy, note],
    );
  },

  /** Total tax on bills the portal does not support: the exposure figure. */
  async creditAtRisk(tx: Tx, importId: string): Promise<number> {
    const row = await tx.one<{ total: string }>(
      `SELECT COALESCE(SUM(abs(tax_difference)), 0)::text AS total
       FROM gstr2b_matches
       WHERE import_id = $1 AND match_type = 'missing_in_2b'`,
      [importId],
    );
    return Number(row?.total ?? 0);
  },
};
