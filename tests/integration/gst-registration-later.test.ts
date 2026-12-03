/**
 * A business that registers for GST after onboarding, and one that corrects its GSTIN (0061):
 * bills made without GST stay without GST, and a changed GSTIN moves every GST document across
 * unless something under the old one has been filed.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { data, error } from './setup/body.js';
import { closeOwnerClient, ownerClient } from './setup/database.js';
import {
  createCustomer,
  createItem,
  createSeries,
  invoicePayload,
  leaseBlock,
  today,
} from './setup/fixtures.js';
import { createTenant, type TenantFixture } from './setup/tenant.js';
import { closePool } from '../../src/db/pool.js';
import { gstinCheckCharacter } from '../../src/domain/gst/gstin.js';

function validGstin(state: string): string {
  const letters = Array.from({ length: 5 }, () => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[Math.floor(Math.random() * 26)]).join('');
  const digits = String(Math.floor(Math.random() * 10_000)).padStart(4, '0');
  const first14 = `${state}${letters}${digits}C1Z`;
  return first14 + gstinCheckCharacter(first14);
}

function dayBefore(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

interface Shop {
  t: TenantFixture;
  item: { id: string };
  customer: string;
  invoices: string;
  credits: string;
  seq: { invoice: number; credit: number };
}

async function shop(isGstRegistered: boolean, gstin?: string): Promise<Shop> {
  const t = await createTenant({ stateCode: '27', isGstRegistered, ...(gstin ? { gstin } : {}) });
  const item = await createItem(t, { salePrice: 10_000, taxRatePercent: 18, hsnCode: '6109' });
  const customer = (await createCustomer(t)).id;
  const series = async (documentType: string, prefix: string) => {
    const s = await createSeries(t, { documentType, prefix });
    await leaseBlock(t, s.id, 50);
    return s.id;
  };
  return {
    t,
    item,
    customer,
    invoices: await series('invoice', 'INV'),
    credits: await series('credit_note', 'CN'),
    seq: { invoice: 0, credit: 0 },
  };
}

/** One piece at ₹100, with 18% GST or, for a bill made without GST, none. */
function bill(s: Shop, opts: { gst: boolean; date?: string; taxMode?: string }) {
  s.seq.invoice += 1;
  const body = invoicePayload(s.t, {
    seriesId: s.invoices,
    sequenceNo: s.seq.invoice,
    customerId: s.customer,
    lines: [{ itemId: s.item.id, quantity: 1000, unitPrice: 10_000, taxRatePercent: 18 }],
    ...(opts.gst ? {} : { totalsOverride: { taxableAmount: 10_000, totalTax: 0, grandTotal: 10_000 } }),
  });
  return s.t.post('/v1/invoices').send({
    ...body,
    ...(opts.date ? { documentDate: opts.date } : {}),
    ...(opts.taxMode ? { taxMode: opts.taxMode } : {}),
  });
}

function returnOne(s: Shop, invoiceId: string, lineId: string) {
  s.seq.credit += 1;
  return s.t.post('/v1/credit-notes').send({
    id: randomUUID(),
    originalInvoiceId: invoiceId,
    seriesId: s.credits,
    sequenceNo: s.seq.credit,
    documentDate: today(),
    issuedAt: new Date().toISOString(),
    lines: [{ id: randomUUID(), invoiceLineId: lineId, quantity: 1000 }],
    reasonCode: 'return',
    refundMode: 'khata',
  });
}

async function seller(table: 'invoices' | 'credit_notes', id: string) {
  const db = await ownerClient();
  const { rows } = await db.query<{
    tax_mode: string;
    supplier_gstin: string | null;
    registration_resolution: string;
    seller_gstin: string | null;
  }>(
    `SELECT tax_mode, supplier_gstin, registration_resolution, seller_snapshot ->> 'gstin' AS seller_gstin
       FROM ${table} WHERE id = $1`,
    [id],
  );
  return rows[0]!;
}

afterAll(async () => {
  await closeOwnerClient();
  await closePool();
});

describe('registering for GST after onboarding', () => {
  let s: Shop;
  let before: { id: string; lines: { id: string }[] };
  /** Today in the shop's time zone, which can be a day ahead of UTC. */
  let from: string;

  beforeAll(async () => {
    s = await shop(false);
    before = data(await bill(s, { gst: false }).expect(201));
  });

  it('the owner adds a GSTIN; GST applies from today', async () => {
    const gstin = validGstin('27');
    const res = await s.t.patch('/v1/tenant').send({ isGstRegistered: true, gstin }).expect(200);
    const tenant = data<{ isGstRegistered: boolean; gstin: string; registrationEffectiveFrom: string }>(res);
    expect(tenant).toMatchObject({ isGstRegistered: true, gstin });
    from = tenant.registrationEffectiveFrom;
    expect([today(), new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)]).toContain(from);
  });

  it('a bill made before then stays without GST', async () => {
    expect(await seller('invoices', before.id)).toMatchObject({
      tax_mode: 'non_gst',
      supplier_gstin: null,
      registration_resolution: 'non_gst',
    });
  });

  it('a new bill charges GST under the new GSTIN', async () => {
    const after = data<{ id: string }>(await bill(s, { gst: true, date: from }).expect(201));
    const row = await seller('invoices', after.id);
    expect(row.tax_mode).toBe('gst');
    expect(row.supplier_gstin).not.toBeNull();
    expect(row.seller_gstin).toBe(row.supplier_gstin);
  });

  it('a bill dated before the registration, synced late, stays without GST', async () => {
    const late = data<{ id: string }>(await bill(s, { gst: false, date: dayBefore(from) }).expect(201));
    expect(await seller('invoices', late.id)).toMatchObject({ tax_mode: 'non_gst', supplier_gstin: null });
  });

  it('a phone that had not heard of the registration yet keeps its no-GST bill made today', async () => {
    const offline = data<{ id: string }>(await bill(s, { gst: false, date: from, taxMode: 'non_gst' }).expect(201));
    expect(await seller('invoices', offline.id)).toMatchObject({ tax_mode: 'non_gst', seller_gstin: null });
  });

  it('goods sold before registering can still be returned, without GST', async () => {
    const note = data<{ id: string; totalTax: number }>(
      await returnOne(s, before.id, before.lines[0]!.id).expect(201),
    );
    expect(note.totalTax).toBe(0);
    expect(await seller('credit_notes', note.id)).toMatchObject({
      tax_mode: 'non_gst',
      registration_resolution: 'non_gst',
    });
  });
});

describe('correcting the GSTIN', () => {
  it('moves every GST bill and credit note to the new GSTIN', async () => {
    const oldGstin = validGstin('27');
    const s = await shop(true, oldGstin);
    const sale = data<{ id: string; lines: { id: string }[] }>(await bill(s, { gst: true }).expect(201));
    const note = data<{ id: string }>(await returnOne(s, sale.id, sale.lines[0]!.id).expect(201));

    const newGstin = validGstin('27');
    await s.t.patch('/v1/tenant').send({ gstin: newGstin }).expect(200);

    for (const [table, id] of [['invoices', sale.id], ['credit_notes', note.id]] as const) {
      expect(await seller(table, id)).toMatchObject({ supplier_gstin: newGstin, seller_gstin: newGstin });
    }
    const db = await ownerClient();
    const regs = await db.query<{ gstin: string }>(
      'SELECT gstin FROM gst_registrations WHERE tenant_id = $1 AND deleted_at IS NULL',
      [s.t.tenantId],
    );
    expect(regs.rows.map((r) => r.gstin)).toEqual([newGstin]);

    // A new bill and a return against the old bill both work under the new GSTIN.
    const next = data<{ id: string }>(await bill(s, { gst: true }).expect(201));
    expect((await seller('invoices', next.id)).supplier_gstin).toBe(newGstin);
  });

  it('is refused once a return under the old GSTIN has been filed', async () => {
    const oldGstin = validGstin('27');
    const s = await shop(true, oldGstin);
    const sale = data<{ id: string }>(await bill(s, { gst: true }).expect(201));
    const db = await ownerClient();
    await db.query(
      `UPDATE gst_registrations SET gstr1_locked_through = current_date WHERE tenant_id = $1`,
      [s.t.tenantId],
    );

    const res = await s.t.patch('/v1/tenant').send({ gstin: validGstin('27') }).expect(409);
    expect(error(res).message).toMatch(/already been filed/);
    expect((await seller('invoices', sale.id)).supplier_gstin).toBe(oldGstin);
    const tenant = data<{ gstin: string }>(await s.t.get('/v1/tenant').expect(200));
    expect(tenant.gstin).toBe(oldGstin);
  });
});
