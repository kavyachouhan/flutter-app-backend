/**
 * "Download all my records": one workbook holding every record a business
 * keeps in BillBanaoo, one sheet per kind of record.
 *
 * Why it exists: a registered business must keep its GST books and records
 * for 72 months from the due date of the annual return (CGST Act s.36), and a
 * company its books for eight financial years (Companies Act s.128(5)). Those
 * duties are the business's, not BillBanaoo's, and they outlive an account:
 * deleting the business deletes its records here within 30 days. So the
 * delete screen offers this first, and the owner can take everything with
 * them.
 *
 * What it is:
 *   - complete rather than pretty: every column of every listed table except
 *     sync bookkeeping, read from the database's own catalogue, so a column a
 *     later migration adds appears without anyone remembering to list it;
 *   - amounts written in rupees and quantities in units where a column is
 *     recognisably one (the README sheet says which rule was used); anything
 *     else exactly as stored;
 *   - optionally limited to a date range, so a busy shop can take one
 *     financial year per file. Master data (customers, items...) is always
 *     whole.
 *
 * Owner only: it is the whole business in one file.
 */
import type { Tx } from '../../db/tx.js';
import { PAISE_PER_RUPEE, QUANTITY_SCALE } from '../../lib/money.js';
import type { SheetColumn, SheetSpec } from './workbook.js';

interface ArchiveSource {
  /** Sheet name: at most 31 characters (Excel). */
  readonly sheet: string;
  /** A table of schema public. A constant, never user input. */
  readonly table: string;
  /** The date that places a row in a period; null = always exported whole. */
  readonly dateColumn: string | null;
}

/** In the order a person reading the file would look for them. */
export const ARCHIVE_SOURCES: readonly ArchiveSource[] = [
  { sheet: 'Business', table: 'tenants', dateColumn: null },
  { sheet: 'GST registrations', table: 'gst_registrations', dateColumn: null },
  { sheet: 'Customers', table: 'customers', dateColumn: null },
  { sheet: 'Suppliers', table: 'suppliers', dateColumn: null },
  { sheet: 'Items', table: 'items', dateColumn: null },
  { sheet: 'Cash and bank accounts', table: 'accounts', dateColumn: null },

  { sheet: 'Sales invoices', table: 'invoices', dateColumn: 'document_date' },
  { sheet: 'Sales invoice lines', table: 'invoice_lines', dateColumn: 'document_date' },
  { sheet: 'Credit notes', table: 'credit_notes', dateColumn: 'document_date' },
  { sheet: 'Credit note lines', table: 'credit_note_lines', dateColumn: 'document_date' },
  { sheet: 'Sales debit notes', table: 'sales_debit_notes', dateColumn: 'document_date' },
  { sheet: 'Sales debit note lines', table: 'sales_debit_note_lines', dateColumn: 'document_date' },
  { sheet: 'Financial credit notes', table: 'financial_credit_notes', dateColumn: 'document_date' },
  { sheet: 'Payments received', table: 'payments', dateColumn: 'received_at' },
  { sheet: 'Payment allocations', table: 'payment_allocations', dateColumn: 'created_at' },
  { sheet: 'Receipt vouchers', table: 'receipt_vouchers', dateColumn: 'document_date' },
  { sheet: 'Refund vouchers', table: 'refund_vouchers', dateColumn: 'document_date' },
  { sheet: 'Advance adjustments', table: 'advance_adjustments', dateColumn: 'document_date' },
  { sheet: 'Estimates', table: 'estimates', dateColumn: 'document_date' },
  { sheet: 'Proforma invoices', table: 'proforma_invoices', dateColumn: 'document_date' },
  { sheet: 'Sales orders', table: 'sales_orders', dateColumn: 'document_date' },
  { sheet: 'Delivery challans', table: 'delivery_challans', dateColumn: 'document_date' },

  { sheet: 'Purchase orders', table: 'purchase_orders', dateColumn: 'document_date' },
  { sheet: 'Purchase bills', table: 'purchase_bills', dateColumn: 'document_date' },
  { sheet: 'Purchase bill lines', table: 'purchase_bill_lines', dateColumn: 'document_date' },
  { sheet: 'Supplier payments', table: 'supplier_payments', dateColumn: 'paid_at' },
  {
    sheet: 'Supplier payment allocations',
    table: 'supplier_payment_allocations',
    dateColumn: 'created_at',
  },
  { sheet: 'Debit notes', table: 'debit_notes', dateColumn: 'document_date' },
  { sheet: 'Debit note lines', table: 'debit_note_lines', dateColumn: 'document_date' },
  { sheet: 'Expenses', table: 'expenses', dateColumn: 'spent_at' },

  { sheet: 'Customer ledger', table: 'customer_ledger_entries', dateColumn: 'occurred_at' },
  { sheet: 'Supplier ledger', table: 'supplier_ledger_entries', dateColumn: 'occurred_at' },
  { sheet: 'Stock ledger', table: 'stock_ledger_entries', dateColumn: 'occurred_at' },
  { sheet: 'Account transactions', table: 'account_transactions', dateColumn: 'occurred_at' },
  { sheet: 'Day closes', table: 'day_closes', dateColumn: 'business_date' },

  { sheet: 'GST return periods', table: 'gst_return_periods', dateColumn: 'period_from' },
  { sheet: 'GST return snapshots', table: 'gst_return_snapshots', dateColumn: 'created_at' },
  { sheet: 'ITC register', table: 'itc_register', dateColumn: 'document_date' },
  { sheet: 'RCM self invoices', table: 'rcm_self_invoices', dateColumn: 'document_date' },
  { sheet: 'GST amendments', table: 'gst_amendments', dateColumn: 'created_at' },
  {
    sheet: 'Cancelled document numbers',
    table: 'cancelled_document_numbers',
    dateColumn: 'cancelled_on',
  },
];

/** Sync and isolation bookkeeping: meaningless outside the app. */
const SKIPPED_COLUMNS = new Set(['tenant_id', 'server_seq']);

/** Integer paise columns, recognised by name: written as rupees. */
const MONEY_NAME =
  /(amount|total|taxable|price|cgst|sgst|igst|cess|_tax|^tax|debit|credit|discount|round_off|float|cash|variance|limit|charges|refunded|balance|cost|share|sales|receipts|refunds|expenses|^mrp)$/;
/** Integer thousandths columns: written as units. */
const QUANTITY_NAME = /(quantity|quantity_delta|reorder_level)$/;

/** Excel refuses a cell over 32,767 characters. */
const MAX_CELL_CHARS = 32_000;

interface CatalogColumn {
  name: string;
  dataType: string;
}

type ColumnKind = 'money' | 'quantity' | 'json' | 'array' | 'plain';

function kindOf(column: CatalogColumn): ColumnKind {
  if (column.dataType === 'jsonb' || column.dataType === 'json') return 'json';
  if (column.dataType === 'ARRAY') return 'array';
  if (column.dataType === 'bigint' && QUANTITY_NAME.test(column.name)) return 'quantity';
  if (column.dataType === 'bigint' && MONEY_NAME.test(column.name)) return 'money';
  return 'plain';
}

function formatFor(kind: ColumnKind, dataType: string): SheetColumn['format'] {
  if (kind === 'money') return 'money';
  if (kind === 'quantity') return 'quantity';
  if (['integer', 'bigint', 'numeric', 'smallint'].includes(dataType)) return 'number';
  return 'text';
}

function cell(kind: ColumnKind, value: unknown): unknown {
  if (value === null || value === undefined) return null;
  switch (kind) {
    case 'money':
      return Number(value) / PAISE_PER_RUPEE;
    case 'quantity':
      return Number(value) / QUANTITY_SCALE;
    case 'json': {
      const text = JSON.stringify(value);
      return text.length > MAX_CELL_CHARS ? `${text.slice(0, MAX_CELL_CHARS)}…(cut)` : text;
    }
    case 'array':
      return Array.isArray(value)
        ? value.map((v) => JSON.stringify(v)).join(', ')
        : JSON.stringify(value);
    case 'plain':
      if (value instanceof Date) return value.toISOString();
      if (typeof value === 'string' && value.length > MAX_CELL_CHARS) {
        return `${value.slice(0, MAX_CELL_CHARS)}…(cut)`;
      }
      return value;
  }
}

export interface ArchiveRange {
  from?: string;
  to?: string;
}

export interface ArchiveSheetSummary {
  sheet: string;
  rows: number;
  truncated: boolean;
}

/**
 * Reads every source into a sheet. Row-level security limits each table to
 * the current business; [maxRows] caps each sheet, and a sheet that hit it is
 * reported truncated (take a shorter period).
 */
export async function buildArchiveSheets(
  tx: Tx,
  range: ArchiveRange,
  maxRows: number,
): Promise<{ sheets: SheetSpec[]; summary: ArchiveSheetSummary[] }> {
  const catalog = await readCatalog(tx);
  const sheets: SheetSpec[] = [];
  const summary: ArchiveSheetSummary[] = [];

  for (const source of ARCHIVE_SOURCES) {
    const columns = (catalog.get(source.table) ?? []).filter((c) => !SKIPPED_COLUMNS.has(c.name));
    // A table this database does not have (yet): nothing to export.
    if (columns.length === 0) continue;

    const kinds = columns.map(kindOf);
    const dateColumn = source.dateColumn;
    const filtered = dateColumn !== null && Boolean(range.from || range.to);
    const where =
      filtered && dateColumn !== null
        ? `WHERE ($1::date IS NULL OR ${ident(dateColumn)} >= $1::date)
           AND ($2::date IS NULL OR ${ident(dateColumn)} < ($2::date + 1))`
        : '';
    const order = source.dateColumn ? `${ident(source.dateColumn)}, ` : '';
    const rows = await tx.many<Record<string, unknown>>(
      `SELECT ${columns.map((c) => ident(c.name)).join(', ')}
       FROM public.${ident(source.table)}
       ${where}
       ORDER BY ${order}${columns.some((c) => c.name === 'id') ? 'id' : '1'}
       LIMIT ${maxRows + 1}`,
      filtered ? [range.from ?? null, range.to ?? null] : [],
    );
    const truncated = rows.length > maxRows;
    const kept = truncated ? rows.slice(0, maxRows) : rows;

    sheets.push({
      name: source.sheet,
      columns: columns.map((c, i) => ({
        header: c.name,
        key: c.name,
        format: formatFor(kinds[i] as ColumnKind, c.dataType),
        width: kinds[i] === 'json' ? 40 : undefined,
      })),
      rows: kept.map((row) => {
        const out: Record<string, unknown> = {};
        columns.forEach((c, i) => {
          out[c.name] = cell(kinds[i] as ColumnKind, row[c.name]);
        });
        return out;
      }),
    });
    summary.push({ sheet: source.sheet, rows: kept.length, truncated });
  }
  return { sheets, summary };
}

/** The README sheet that opens the file. */
export function archiveReadme(
  businessName: string,
  range: ArchiveRange,
  summary: readonly ArchiveSheetSummary[],
): SheetSpec {
  const period =
    range.from || range.to
      ? `${range.from ?? 'the beginning'} to ${range.to ?? 'today'}`
      : 'everything';
  const lines: Record<string, unknown>[] = [
    { a: 'Business', b: businessName },
    { a: 'Prepared', b: new Date().toISOString() },
    {
      a: 'Period',
      b: `${period} (customers, suppliers, items, accounts and registrations are always complete)`,
    },
    {
      a: 'Amounts',
      b: 'In rupees for columns that hold money (names ending in amount, total, price, cgst, sgst, igst, cess, tax, debit, credit and similar). Quantities are in units.',
    },
    {
      a: 'Ids',
      b: 'Rows refer to each other by id: an invoice line carries its invoice_id, and so on.',
    },
    {
      a: 'Keep this file',
      b: 'GST law asks a registered business to keep its records for 72 months from the due date of the annual return for the year (CGST Act s.36); a company keeps its books for eight years.',
    },
    { a: '', b: '' },
    { a: 'Sheet', b: 'Rows' },
    ...summary.map((s) => ({
      a: s.sheet,
      b: s.truncated ? `${s.rows} (INCOMPLETE: download a shorter period)` : s.rows,
    })),
  ];
  return {
    name: 'README',
    columns: [
      { header: 'BillBanaoo records', key: 'a', format: 'text', width: 30 },
      { header: '', key: 'b', format: 'text', width: 100 },
    ],
    rows: lines,
  };
}

async function readCatalog(tx: Tx): Promise<Map<string, CatalogColumn[]>> {
  const rows = await tx.many<{ table: string; name: string; dataType: string }>(
    `SELECT table_name AS "table", column_name AS name, data_type AS "dataType"
     FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = ANY($1)
     ORDER BY table_name, ordinal_position`,
    [ARCHIVE_SOURCES.map((s) => s.table)],
  );
  const catalog = new Map<string, CatalogColumn[]>();
  for (const r of rows) {
    const list = catalog.get(r.table) ?? [];
    list.push({ name: r.name, dataType: r.dataType });
    catalog.set(r.table, list);
  }
  return catalog;
}

/** Identifiers come from the catalogue or the constant list above; quoted all the same. */
function ident(name: string): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`unexpected identifier ${name}`);
  return `"${name}"`;
}
