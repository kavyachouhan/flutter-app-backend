/**
 * Account deletion against the real database: the request, the refresh that
 * tells other phones why, the purge, and the guarantees around them.
 *
 * Only the one-time code is stubbed: the suite runs without Redis, where the
 * code check fails closed. Everything else — the HTTP route, row-level
 * security, the guard triggers, migration 0062's sanctioned bypass, the purge
 * function — is the real thing.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import pg from 'pg';
import request from 'supertest';
import { randomUUID } from 'node:crypto';

vi.mock('../../src/modules/auth/otp.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/modules/auth/otp.js')>();
  const { AuthError, ErrorCode } = await import('../../src/lib/errors.js');
  return {
    ...real,
    // 123456 is the code "sent"; anything else is wrong, as it would be.
    verifyOtp: (_phone: string, code: string) =>
      code === '123456'
        ? Promise.resolve()
        : Promise.reject(new AuthError('Wrong code.', ErrorCode.OTP_INVALID)),
  };
});
const CODE = '123456';

// Real round trips to the remote test database: tenants, sessions and bills take seconds each.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

import { closePool } from '../../src/db/pool.js';
import { purgeBusiness } from '../../src/modules/account/purge.js';
import { data, error } from './setup/body.js';
import { closeOwnerClient, ownerClient } from './setup/database.js';
import { integrationEnv } from './setup/env.js';
import {
  createCustomer,
  createItem,
  createSeries,
  invoicePayload,
  leaseBlock,
} from './setup/fixtures.js';
import { app, createTenant, type TenantFixture } from './setup/tenant.js';

interface MemberSession {
  userId: string;
  phone: string;
  accessToken: string;
  refreshToken: string;
  post: (path: string) => request.Test;
}

function uniquePhone(): string {
  return `9${String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, '0')}`;
}

/** Adds a member to [owner]'s business, or reuses [phone], and signs them in there. */
async function signInMember(
  owner: TenantFixture,
  role: string,
  phone = uniquePhone(),
): Promise<MemberSession> {
  await owner
    .post('/v1/members')
    .send({ phone, name: 'Staff Member', role, outletIds: null })
    .expect(201);
  const login = await request(app).post('/v1/auth/dev-login').send({ phone }).expect(200);
  const identity = data<{ identity: { identityToken: string } }>(login).identity.identityToken;
  const created = await request(app)
    .post('/v1/auth/sessions')
    .set('Authorization', `Bearer ${identity}`)
    .send({
      tenantId: owner.tenantId,
      device: { deviceKey: randomUUID(), platform: 'android', label: 'staff phone' },
    })
    .expect(201);
  const session = data<{ accessToken: string; refreshToken: string; userId: string }>(created);
  return {
    phone,
    userId: session.userId,
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
    post: (path) => request(app).post(path).set('Authorization', `Bearer ${session.accessToken}`),
  };
}

async function issueInvoice(t: TenantFixture): Promise<void> {
  const series = await createSeries(t, { prefix: `D${Math.floor(Math.random() * 1000)}` });
  const block = await leaseBlock(t, series.id, 2);
  const item = await createItem(t);
  await t
    .post('/v1/invoices')
    .send(
      invoicePayload(t, {
        seriesId: series.id,
        sequenceNo: block.startSeq,
        lines: [{ itemId: item.id, quantity: 1000, unitPrice: 10_000, taxRatePercent: 18 }],
        payments: [{ id: randomUUID(), mode: 'cash', amount: 11_800 }],
      }),
    )
    .expect(201);
}

function refresh(refreshToken: string) {
  return request(app).post('/v1/auth/refresh').send({ refreshToken });
}

async function count(sql: string, params: unknown[]): Promise<number> {
  const db = await ownerClient();
  return Number((await db.query<{ n: string }>(sql, params)).rows[0]?.n ?? 0);
}

const noFiles = { deleteFiles: () => Promise.resolve(0), writeLedger: () => Promise.resolve() };

afterAll(async () => {
  await closeOwnerClient();
  await closePool();
});

describe('deleting a whole business', () => {
  let doomed: TenantFixture;
  let other: TenantFixture;
  let shared: MemberSession;

  beforeAll(async () => {
    doomed = await createTenant({ name: 'Closing Down Shop' });
    other = await createTenant({ name: 'Neighbour Shop' });
    await issueInvoice(doomed);
    await issueInvoice(other);
    // One person on the staff of both businesses.
    shared = await signInMember(doomed, 'cashier');
    await signInMember(other, 'cashier', shared.phone);
  });

  it('refuses a wrong code and changes nothing', async () => {
    await doomed
      .post('/v1/account/deletion')
      .send({ scope: 'business', code: '999999' })
      .expect(401);
    expect(
      await count(`SELECT count(*) n FROM tenants WHERE id = $1 AND status = 'active'`, [
        doomed.tenantId,
      ]),
    ).toBe(1);
  });

  it('refuses a cashier', async () => {
    await shared.post('/v1/account/deletion').send({ scope: 'business', code: CODE }).expect(403);
  });

  it('closes the business at once, erasing only people who belong nowhere else', async () => {
    const res = await doomed
      .post('/v1/account/deletion')
      .send({ scope: 'business', code: CODE })
      .expect(200);
    expect(data<{ scope: string; purgeDueAt: string }>(res).scope).toBe('business');

    expect(
      await count(`SELECT count(*) n FROM tenants WHERE id = $1 AND status = 'cancelled'`, [
        doomed.tenantId,
      ]),
    ).toBe(1);
    // The owner belonged only here: erased.
    expect(
      await count(
        `SELECT count(*) n FROM users WHERE id = $1 AND name IS NULL AND phone LIKE '999%'`,
        [doomed.userId],
      ),
    ).toBe(1);
    // The shared cashier still works next door: untouched.
    expect(
      await count(
        `SELECT count(*) n FROM users WHERE id = $1 AND name IS NOT NULL AND phone NOT LIKE '999%'`,
        [shared.userId],
      ),
    ).toBe(1);
    expect(
      await count(
        `SELECT count(*) n FROM memberships WHERE tenant_id = $1 AND deleted_at IS NULL`,
        [other.tenantId],
      ),
    ).toBe(2);
  });

  it('a second request is refused and records nothing', async () => {
    // The owner's access token outlives the deletion when Redis is down (it is
    // here); their membership does not, so the request finds no one to act for.
    const res = await doomed.post('/v1/account/deletion').send({ scope: 'business', code: CODE });
    expect([404, 409]).toContain(res.status);
    expect(
      await count(`SELECT count(*) n FROM account_deletions WHERE tenant_id = $1`, [
        doomed.tenantId,
      ]),
    ).toBe(1);
  });

  it('tells every other phone why it lost access, at its next refresh', async () => {
    for (const token of [doomed.refreshToken, shared.refreshToken]) {
      const res = await refresh(token).expect(401);
      expect(error(res).code).toBe('ACCOUNT_DISABLED');
      expect(error(res).details).toEqual({ reason: 'business_deleted' });
    }
  });

  it('purges every row of the business, and nothing of its neighbour', async () => {
    const neighbourInvoices = await count(`SELECT count(*) n FROM invoices WHERE tenant_id = $1`, [
      other.tenantId,
    ]);

    const outcome = await purgeBusiness(doomed.tenantId, noFiles);
    expect(outcome.status).toBe('purged');
    expect(outcome.rowsDeleted).toBeGreaterThan(0);

    expect(await count(`SELECT count(*) n FROM tenants WHERE id = $1`, [doomed.tenantId])).toBe(0);
    expect(
      await count(`SELECT count(*) n FROM invoices WHERE tenant_id = $1`, [doomed.tenantId]),
    ).toBe(0);
    expect(
      await count(`SELECT count(*) n FROM audit_log WHERE tenant_id = $1`, [doomed.tenantId]),
    ).toBe(0);
    expect(await count(`SELECT count(*) n FROM users WHERE id = $1`, [doomed.userId])).toBe(0);
    expect(await count(`SELECT count(*) n FROM users WHERE id = $1`, [shared.userId])).toBe(1);
    expect(
      await count(`SELECT count(*) n FROM invoices WHERE tenant_id = $1`, [other.tenantId]),
    ).toBe(neighbourInvoices);
    // The proof that it was asked for and done: ids and dates only.
    expect(
      await count(
        `SELECT count(*) n FROM account_deletions WHERE tenant_id = $1 AND purged_at IS NOT NULL`,
        [doomed.tenantId],
      ),
    ).toBe(1);
    expect(await count('SELECT count(*) n FROM app.privileged_ops', [])).toBe(0);
  });

  it('running the purge again is harmless', async () => {
    expect((await purgeBusiness(doomed.tenantId, noFiles)).status).toBe('already_purged');
  });

  it('the guards are back for everyone else: no business can delete a bill', async () => {
    const db = await ownerClient();
    await db.query('BEGIN');
    try {
      await db.query(`SELECT set_config('app.privileged_op', 'purge', true)`);
      await expect(
        db.query('DELETE FROM invoices WHERE tenant_id = $1', [other.tenantId]),
      ).rejects.toThrow(/does not permit DELETE/);
    } finally {
      await db.query('ROLLBACK');
    }
  });
});

describe('a purge in progress', () => {
  it('does not stop other businesses from writing', async () => {
    const closing = await createTenant({ name: 'Purged Slowly' });
    const busy = await createTenant({ name: 'Busy Shop' });
    await issueInvoice(closing);
    await closing.post('/v1/account/deletion').send({ scope: 'business', code: CODE }).expect(200);

    // The purge, held open in its own transaction.
    const purger = new pg.Client({
      connectionString: integrationEnv.migrationUrl,
      ssl: { rejectUnauthorized: false },
    });
    await purger.connect();
    try {
      await purger.query('BEGIN');
      await purger.query('SELECT * FROM app.purge_deleted_business($1)', [closing.tenantId]);

      // A sale and a new customer next door, while it is uncommitted. Anything
      // waiting on a lock the purge holds is reported by name.
      const writes = (async () => {
        await createCustomer(busy);
        await issueInvoice(busy);
      })();
      const waits: string[] = [];
      const watcher = setInterval(() => {
        void ownerClient()
          .then((db) =>
            db.query<{ q: string }>(
              `SELECT left(query, 120) q FROM pg_stat_activity
               WHERE wait_event_type = 'Lock' AND pid <> pg_backend_pid()`,
            ),
          )
          .then((r) => waits.push(...r.rows.map((x) => x.q)))
          .catch(() => undefined);
      }, 1000);
      try {
        await writes;
      } finally {
        clearInterval(watcher);
      }
      expect(waits).toEqual([]);
    } finally {
      await purger.query('ROLLBACK');
      await purger.end();
    }
  });
});

describe('deleting only my sign-in', () => {
  let shop: TenantFixture;
  let staff: MemberSession;

  beforeAll(async () => {
    shop = await createTenant({ name: 'Staff Leaves' });
    staff = await signInMember(shop, 'cashier');
    // What the API records for a request from their phone (supertest has no client address).
    const db = await ownerClient();
    await db.query(
      `INSERT INTO audit_log (tenant_id, user_id, ip, action, entity_type, entity_id)
       VALUES ($1, $2, '203.0.113.7', 'customer.created', 'customer', $3)`,
      [shop.tenantId, staff.userId, randomUUID()],
    );
  });

  it('removes the person, keeps the business, and clears their IP addresses', async () => {
    expect(
      await count(
        `SELECT count(*) n FROM audit_log WHERE tenant_id = $1 AND user_id = $2 AND ip IS NOT NULL`,
        [shop.tenantId, staff.userId],
      ),
    ).toBe(1);

    await staff.post('/v1/account/deletion').send({ scope: 'login', code: CODE }).expect(200);

    expect(
      await count(`SELECT count(*) n FROM tenants WHERE id = $1 AND status = 'active'`, [
        shop.tenantId,
      ]),
    ).toBe(1);
    expect(
      await count(
        `SELECT count(*) n FROM memberships WHERE tenant_id = $1 AND user_id = $2 AND deleted_at IS NULL`,
        [shop.tenantId, staff.userId],
      ),
    ).toBe(0);
    expect(
      await count(`SELECT count(*) n FROM users WHERE id = $1 AND name IS NULL`, [staff.userId]),
    ).toBe(1);
    // Their audit rows stay with the business; their network addresses do not.
    expect(
      await count(`SELECT count(*) n FROM audit_log WHERE tenant_id = $1 AND user_id = $2`, [
        shop.tenantId,
        staff.userId,
      ]),
    ).toBeGreaterThan(0);
    expect(
      await count(
        `SELECT count(*) n FROM audit_log WHERE tenant_id = $1 AND user_id = $2 AND ip IS NOT NULL`,
        [shop.tenantId, staff.userId],
      ),
    ).toBe(0);
    expect(
      await count(
        `SELECT count(*) n FROM account_deletions WHERE tenant_id = $1 AND user_id = $2 AND scope = 'login' AND channel = 'app'`,
        [shop.tenantId, staff.userId],
      ),
    ).toBe(1);
  });

  it('tells their other phones why', async () => {
    const res = await refresh(staff.refreshToken).expect(401);
    expect(error(res).details).toEqual({ reason: 'login_deleted' });
  });

  it('the only owner cannot delete just their sign-in', async () => {
    await shop.post('/v1/account/deletion').send({ scope: 'login', code: CODE }).expect(422);
  });
});

describe('access taken away by someone else', () => {
  it('a removed staff member is told so at their next refresh', async () => {
    const shop = await createTenant({ name: 'Removes Staff' });
    const staff = await signInMember(shop, 'cashier');
    const members = data<{ id: string; userId: string }[]>(
      await shop.get('/v1/members').expect(200),
    );
    const membership = members.find((m) => m.userId === staff.userId);
    await shop.del(`/v1/members/${membership?.id}`).expect(204);

    const res = await refresh(staff.refreshToken).expect(401);
    expect(error(res).code).toBe('ACCOUNT_DISABLED');
    expect(error(res).details).toEqual({ reason: 'membership_removed' });
  });

  it('an owner demoted since their token was issued cannot delete the business', async () => {
    const shop = await createTenant({ name: 'Two Owners' });
    const second = await signInMember(shop, 'owner');
    const members = data<{ id: string; userId: string }[]>(
      await shop.get('/v1/members').expect(200),
    );
    const first = members.find((m) => m.userId === shop.userId);
    await request(app)
      .patch(`/v1/members/${first?.id}`)
      .set('Authorization', `Bearer ${second.accessToken}`)
      .send({ role: 'manager' })
      .expect(200);

    // The first token still says owner; the database no longer does.
    await shop.post('/v1/account/deletion').send({ scope: 'business', code: CODE }).expect(403);
    expect(
      await count(`SELECT count(*) n FROM tenants WHERE id = $1 AND status = 'active'`, [
        shop.tenantId,
      ]),
    ).toBe(1);
  });
});
