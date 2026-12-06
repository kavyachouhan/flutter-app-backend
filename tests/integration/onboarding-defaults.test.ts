/**
 * What a business has the moment it is registered: default bill-number series, and a first device
 * that already knows which counter it is. Needs the integration database (see vitest.integration).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeOwnerClient } from './setup/database.js';
import { createTenant, type TenantFixture } from './setup/tenant.js';
import { data } from './setup/body.js';
import { closePool } from '../../src/db/pool.js';

interface SeriesRow {
  id: string;
  documentType: string;
  outletId: string;
  counterId: string | null;
  prefix: string;
}
interface DeviceRow {
  id: string;
  outletId: string | null;
  counterId: string | null;
}

describe('onboarding defaults', () => {
  let t: TenantFixture;

  beforeAll(async () => {
    t = await createTenant({ name: 'Defaults Shop' });
  });

  afterAll(async () => {
    await closeOwnerClient();
    await closePool();
  });

  it('creates the always-available series for the default outlet, once each', async () => {
    const rows = data<SeriesRow[]>(await t.get('/v1/series').expect(200));
    const types = rows.map((r) => r.documentType);
    for (const type of ['invoice', 'credit_note', 'sales_debit_note', 'financial_credit_note']) {
      expect(types.filter((x) => x === type), type).toHaveLength(1);
    }
    expect(rows.every((r) => r.outletId === t.outletId)).toBe(true);
  });

  it('a first pull after onboarding creates no duplicates of those series', async () => {
    const before = data<SeriesRow[]>(await t.get('/v1/series').expect(200));
    await t.get('/v1/sync/changes').expect(200);
    const after = data<SeriesRow[]>(await t.get('/v1/series').expect(200));
    const count = (rows: SeriesRow[], type: string) =>
      rows.filter((r) => r.documentType === type).length;
    expect(count(after, 'invoice')).toBe(count(before, 'invoice'));
  });

  it("links the first device to the business's first outlet and counter", async () => {
    const devices = data<DeviceRow[]>(await t.get('/v1/devices').expect(200));
    const mine = devices.find((d) => d.id === t.deviceId);
    expect(mine?.outletId).toBe(t.outletId);
    expect(mine?.counterId).toBe(t.counterId);
  });
});
