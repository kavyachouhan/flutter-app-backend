/**
 * Takes an account deletion request for someone who cannot open the app
 * (asked by email or WhatsApp, as the Delete Account page offers).
 *
 * The person proves it is their account the same way the app makes them:
 * a one-time code goes to the sign-in number, and they read it back to support.
 * Nothing is deleted without that code.
 *
 *   1. Send the code:
 *      npm run account:delete -- --tenant <id> --phone <number> --scope business|login --send-code
 *   2. Delete, with the code the person read back:
 *      npm run account:delete -- --tenant <id> --phone <number> --scope business|login --code 123456 --confirm
 *
 * The request is the same as the in-app one (modules/account/account.service.ts):
 * same owner and last-owner rules, same erasure, same purge deadline. It is
 * recorded with channel 'support'. Lost-SIM cases are not handled here; they
 * follow the written support procedure.
 */
import { randomUUID } from 'node:crypto';
import { closeRedis, connectRedis } from '../cache/redis.js';
import { closePool } from './pool.js';
import { withReadTransaction } from './tx.js';
import { runWithContext } from '../lib/context.js';
import { executeAccountDeletion } from '../modules/account/account.service.js';
import { issueOtp } from '../modules/auth/otp.js';
import { maskPhone, normalizePhone } from '../modules/auth/phone.js';
import type { Role } from '../modules/auth/permissions.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function arg(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

interface Member {
  userId: string;
  role: Role;
  businessName: string;
}

/** The member of this business with this sign-in number, if any. */
function findMember(tenantId: string, phone: string): Promise<Member | undefined> {
  return withReadTransaction(
    (tx) =>
      tx.one<Member>(
        `SELECT u.id AS "userId", m.role, t.name AS "businessName"
         FROM memberships m
         JOIN users u ON u.id = m.user_id
         JOIN tenants t ON t.id = m.tenant_id
         WHERE m.tenant_id = $1 AND u.phone = $2
           AND m.deleted_at IS NULL AND m.is_active AND t.status = 'active'`,
        [tenantId, phone],
      ),
    { tenantId },
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const tenantId = arg(args, '--tenant') ?? '';
  const rawPhone = arg(args, '--phone') ?? '';
  const scope = arg(args, '--scope');
  const code = arg(args, '--code');

  if (!UUID.test(tenantId) || !rawPhone || (scope !== 'business' && scope !== 'login')) {
    console.error(
      'Usage: --tenant <business id> --phone <sign-in number> --scope business|login (--send-code | --code <code> --confirm)',
    );
    process.exitCode = 2;
    return;
  }
  await connectRedis();
  const phone = normalizePhone(rawPhone);
  const member = await findMember(tenantId, phone);
  if (!member) {
    console.error('No active member of that business has that sign-in number. Nothing done.');
    process.exitCode = 1;
    return;
  }
  console.log(
    `Business "${member.businessName}"; sign-in ${maskPhone(phone)} is ${member.role}. Scope: ${scope}.`,
  );
  if (scope === 'business' && member.role !== 'owner') {
    console.error('Only an owner can delete the business. Offer "login" instead. Nothing done.');
    process.exitCode = 1;
    return;
  }

  if (args.includes('--send-code')) {
    const issued = await issueOtp(phone);
    console.log(`Code sent (${JSON.stringify(issued)}). Ask the person to read it back.`);
    return;
  }
  if (!code || !args.includes('--confirm')) {
    console.error('Give --send-code first, then --code <code> --confirm. Nothing done.');
    process.exitCode = 2;
    return;
  }

  const result = await runWithContext(
    {
      requestId: `support-${randomUUID()}`,
      startedAt: Date.now(),
      ip: undefined,
      tenantId,
      userId: member.userId,
      role: member.role,
    },
    () =>
      executeAccountDeletion(
        { tenantId, userId: member.userId, channel: 'support' },
        { scope, code },
      ),
  );
  console.log(
    result.scope === 'business'
      ? `Business closed. Its records will be purged by ${result.purgeDueAt}.`
      : 'Sign-in deleted.',
  );
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
    await closeRedis();
  });
