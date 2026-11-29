import { describe, expect, it } from 'vitest';
import {
  reconcileBillsOfEntry,
  reconcileCreditNotes,
  type BookBillOfEntry,
  type BookInvoice,
  type PortalBillOfEntry,
  type PortalInvoice,
} from './reconcile.js';

const portalBoe = (over: Partial<PortalBillOfEntry> = {}): PortalBillOfEntry => ({
  id: 'p1', boeNumber: '1234567', boeDate: '2026-10-05', portCode: 'INNSA1', totalTax: 180_000, ...over,
});
const bookBoe = (over: Partial<BookBillOfEntry> = {}): BookBillOfEntry => ({
  id: 'b1', boeNumber: '1234567', boeDate: '2026-10-05', portCode: 'INNSA1', totalTax: 180_000, ...over,
});

describe('bills of entry', () => {
  it('matches exactly on number, date, port and tax', () => {
    expect(reconcileBillsOfEntry([portalBoe()], [bookBoe()])[0]).toMatchObject({ matchType: 'exact', bookInvoiceId: 'b1' });
  });

  it('flags a different date, port or tax as a mismatch', () => {
    expect(reconcileBillsOfEntry([portalBoe({ boeDate: '2026-10-06' })], [bookBoe()])[0]!.differences).toHaveProperty('boeDate');
    expect(reconcileBillsOfEntry([portalBoe({ portCode: 'INMAA1' })], [bookBoe()])[0]!.differences).toHaveProperty('portCode');
    expect(reconcileBillsOfEntry([portalBoe({ totalTax: 200_000 })], [bookBoe()])[0]!.differences).toHaveProperty('totalTax');
  });

  it('ignores a port code only one side has, and tax the bill does not record', () => {
    expect(reconcileBillsOfEntry([portalBoe()], [bookBoe({ portCode: null, totalTax: 0 })])[0]!.matchType).toBe('exact');
  });

  it('reports both leftovers', () => {
    const out = reconcileBillsOfEntry([portalBoe({ boeNumber: '999' })], [bookBoe()]);
    expect(out.map((r) => r.matchType).sort()).toEqual(['missing_in_2b', 'missing_in_books']);
  });
});

const cn: PortalInvoice = { id: 'p', supplierGstin: '27AAAAA0000A1Z5', invoiceNo: 'CN-7', invoiceDate: '2026-10-10', taxableAmount: 100_000, totalTax: 18_000 };
const dn = (over: Partial<BookInvoice> = {}): BookInvoice => ({
  id: 'd', supplierGstin: '27AAAAA0000A1Z5', supplierInvoiceNo: 'CN7', supplierInvoiceDate: '2026-10-10', taxableAmount: 100_000, totalTax: 18_000, ...over,
});

describe('supplier credit notes against our debit notes', () => {
  it('matches the recorded supplier note number', () => {
    expect(reconcileCreditNotes([cn], [dn()])[0]!.matchType).toBe('exact');
  });

  it('without the number it is only probable, from amount and date', () => {
    expect(reconcileCreditNotes([cn], [dn({ supplierInvoiceNo: '' })])[0]!.matchType).toBe('probable');
  });

  it('does not count an unmatched debit note as credit at risk', () => {
    expect(reconcileCreditNotes([], [dn()])).toEqual([]);
  });
});
