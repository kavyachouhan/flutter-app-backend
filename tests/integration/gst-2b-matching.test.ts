/**
 * GSTR-2B matching of the documents beyond invoices, through the real API: a bill of entry against an
 * import bill, a supplier's credit note against our debit note (by the note number recorded on it),
 * and the sections with no book document (supplier debit notes, ISD).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { closeOwnerClient } from './setup/database.js';
import { createTenant, type TenantFixture } from './setup/tenant.js';
import { today } from './setup/fixtures.js';
import { data } from './setup/body.js';
import { closePool } from '../../src/db/pool.js';
import { gstinCheckCharacter } from '../../src/domain/gst/gstin.js';

// Object storage is not configured for the test database: the "upload" is held here.
const files = new Map<string, Buffer>();
let nextKey = '';
vi.mock('../../src/lib/storage.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/lib/storage.js')>()),
  signUpload: () => {
    nextKey = `test/${files.size}.json`;
    return Promise.resolve({ objectKey: nextKey, url: 'https://files.test/up', expiresAt: new Date().toISOString(), headers: {} });
  },
  download: (key: string) => Promise.resolve(files.get(key)!),
}));

function validGstin(state: string): string {
  const letters = randomUUID().replace(/[^a-f]/g, '').toUpperCase().padEnd(5, 'A').slice(0, 5);
  const digits = String(Math.floor(Math.random() * 10_000)).padStart(4, '0');
  const first14 = `${state}${letters}${digits}B1Z`;
  return first14 + gstinCheckCharacter(first14);
}

const ddmmyyyy = (iso: string) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;

interface Match {
  matchType: string;
  purchaseBillId: string | null;
  debitNoteId: string | null;
  portalInvoiceNo: string | null;
  portalDocumentType: string | null;
  differences: Record<string, unknown> | null;
}

describe('GSTR-2B matching beyond invoices', () => {
  let shop: TenantFixture;
  let gstin: string;
  let supplierGstin: string;
  let importBill: string;
  let debitNote: string;
  let importId: string;
  const year = Number(today().slice(0, 4));
  const month = Number(today().slice(5, 7));

  const post = async (path: string, body: Record<string, unknown>) => {
    const res = await shop.post(path).send(body);
    if (res.status >= 300) throw new Error(`${path} ${res.status}: ${JSON.stringify(res.body)}`);
    return res;
  };

  beforeAll(async () => {
    gstin = validGstin('27');
    supplierGstin = validGstin('29');
    shop = await createTenant({ gstin, stateCode: '27' });

    const itemId = randomUUID();
    await post('/v1/items', { id: itemId, itemType: 'goods', name: 'Widget', taxRatePercent: 18, unit: 'pc', salePrice: 10_000 });
    const local = randomUUID();
    await post('/v1/suppliers', { id: local, name: 'Local', stateCode: '29', gstin: supplierGstin });
    const overseas = randomUUID();
    await post('/v1/suppliers', { id: overseas, name: 'Overseas', countryCode: 'US', gstTreatment: 'overseas' });

    // An import bill is entered at 0%: a bill from an overseas supplier (no state) cannot carry a rate today.
    const bill = async (supplierId: string, no: string, extra: Record<string, unknown> = {}, rate = 18) => {
      const id = randomUUID();
      const lineId = randomUUID();
      await post('/v1/purchase-bills', {
        id,
        outletId: shop.outletId,
        supplierId,
        documentDate: today(),
        supplierInvoiceNo: no,
        supplierInvoiceDate: today(),
        receivedAt: new Date().toISOString(),
        lines: [{ id: lineId, itemId, quantity: 2000, unitPrice: 10_000, taxRatePercent: rate }],
        ...extra,
      });
      return { id, lineId };
    };
    importBill = (await bill(overseas, 'IMP-1', { boeNumber: '4567890', boeDate: today(), boePortCode: 'INNSA1' }, 0)).id;
    const local1 = await bill(local, 'SUP-1');

    debitNote = randomUUID();
    await post('/v1/debit-notes', {
      id: debitNote,
      purchaseBillId: local1.id,
      documentDate: today(),
      reasonCode: 'damaged',
      lines: [{ id: randomUUID(), purchaseBillLineId: local1.lineId, quantity: 1000 }],
      issuedAt: new Date().toISOString(),
    });
    await shop
      .patch(`/v1/debit-notes/${debitNote}/supplier-note`)
      .send({ supplierNoteNumber: 'SCN-9', supplierNoteDate: today() })
      .expect(200);

    // The portal's shape: one bill of entry, the supplier's credit note, a debit note and an ISD invoice.
    const statement = {
      data: {
        rtnprd: `${String(month).padStart(2, '0')}${year}`,
        docdata: {
          impg: [{ boenum: '4567890', boedt: ddmmyyyy(today()), portcode: 'INNSA1', txval: 200, igst: 36, cess: 0 }],
          cdnr: [
            {
              ctin: supplierGstin,
              trdnm: 'Local',
              nt: [
                { ntnum: 'SCN-9', typ: 'C', dt: ddmmyyyy(today()), val: 118, txval: 100, igst: 18, cgst: 0, sgst: 0, cess: 0 },
                { ntnum: 'SDN-1', typ: 'D', dt: ddmmyyyy(today()), val: 11.8, txval: 10, igst: 1.8, cgst: 0, sgst: 0, cess: 0 },
              ],
            },
          ],
          isd: [{ ctin: validGstin('07'), doclist: [{ docnum: 'ISD-1', docdt: ddmmyyyy(today()), doctyp: 'ISDI', igst: 5, cgst: 0, sgst: 0, cess: 0 }] }],
        },
      },
    };

    importId = randomUUID();
    await post('/v1/gst/2b-imports', {
      id: importId,
      periodYear: year,
      periodMonth: month,
      contentType: 'application/json',
      sizeBytes: 100,
    });
    files.set(nextKey, Buffer.from(JSON.stringify(statement)));
    await post(`/v1/gst/2b-imports/${importId}/ingest`, {});
    await post(`/v1/gst/2b-imports/${importId}/reconcile`, {});
  }, 240_000);

  afterAll(async () => {
    await closeOwnerClient();
    await closePool();
  });

  const matches = async (): Promise<Match[]> =>
    data<Match[]>(await shop.get(`/v1/gst/2b-imports/${importId}/matches?limit=100`).expect(200));

  it('matches the bill of entry to the import bill', async () => {
    const boe = (await matches()).find((m) => m.portalInvoiceNo === '4567890')!;
    expect(boe.purchaseBillId).toBe(importBill);
    // Number, date and port agree; the import bill carries no tax, so tax is not compared.
    expect(boe.matchType).toBe('exact');
  });

  it("matches the supplier's credit note to our debit note by its recorded number", async () => {
    const note = (await matches()).find((m) => m.portalInvoiceNo === 'SCN-9')!;
    expect(note.debitNoteId).toBe(debitNote);
    expect(note.purchaseBillId).toBeNull();
    expect(note.matchType).toBe('exact');
  });

  it('does not report supplier debit notes or ISD documents as missing in books', async () => {
    const rows = await matches();
    expect(rows.some((m) => m.portalInvoiceNo === 'SDN-1' || m.portalInvoiceNo === 'ISD-1')).toBe(false);
    const job = data<{ withoutBookDocument: { debitNotes: number; isd: number } }>(
      await shop.get(`/v1/gst/2b-imports/${importId}`).expect(200),
    );
    expect(job.withoutBookDocument).toEqual({ debitNotes: 1, isd: 1 });
  });

  it('keeps the pairing on a rerun', async () => {
    await shop.post(`/v1/gst/2b-imports/${importId}/reconcile`).send({}).expect(200);
    const rows = await matches();
    expect(rows.filter((m) => m.debitNoteId === debitNote)).toHaveLength(1);
    expect(rows.filter((m) => m.purchaseBillId === importBill)).toHaveLength(1);
  });
});
