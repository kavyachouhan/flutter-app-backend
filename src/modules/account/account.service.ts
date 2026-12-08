/**
 * Deleting an account from inside the app — required by the App Store
 * (guideline 5.1.1(v)) and Google Play.
 *
 * Two kinds of request:
 *
 *   business  An owner closes the whole business. From this moment nobody can
 *             sign in to it or sync it: it is cancelled, every session is
 *             revoked, every device deactivated, every membership removed, and
 *             the members who belong to no other business are erased. The
 *             records themselves are deleted by the purge job
 *             (src/db/purge-deleted-accounts.ts) within ACCOUNT_PURGE_WITHIN_DAYS.
 *
 *   login     Anyone removes their own sign-in for this business. The business
 *             and its records carry on — they belong to the business, which may
 *             be legally required to keep them. If the person belongs to no
 *             other business, their name, email and phone number are erased.
 *             Their IP addresses and device names leave this business's audit
 *             trail (app.scrub_user_audit); the audit rows themselves stay.
 *
 * Both need a fresh one-time code sent to the person's own phone: a signed-in
 * phone left on the counter must not be enough to destroy a business.
 *
 * The role is re-read inside the transaction, with the business row locked:
 * the access token's role may be minutes old (an owner demoted since), and
 * the lock serialises this request against a co-owner deleting at the same
 * moment.
 *
 * Requests made in the app run as the signed-in person. Support takes the same
 * request for someone who cannot open the app (src/db/request-account-deletion.ts),
 * with the same one-time code read back by the person; it is recorded with
 * channel 'support'.
 */
import { env } from '../../config/env.js';
import { withReadTransaction, withTransaction, type Tx } from '../../db/tx.js';
import { requireAuthContext } from '../../lib/context.js';
import {
  ConflictError,
  ErrorCode,
  ForbiddenError,
  NotFoundError,
  UnprocessableError,
} from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { createLogger } from '../../lib/logger.js';
import { recordAudit } from '../audit/audit.js';
import { authRepository } from '../auth/auth.repository.js';
import { verifyOtp } from '../auth/otp.js';
import { revokeTenantAccess, revokeUserAccess } from '../auth/revocations.js';
import { membersRepository } from '../members/members.repository.js';
import { accountRepository } from './account.repository.js';
import type { AccountDeletionBody } from './account.schemas.js';

const log = createLogger('account');

/** What the Privacy Policy promises: deleted within this many days of the request. */
export const PURGE_WITHIN_DAYS = 30;

export type DeletionChannel = 'app' | 'support';

export interface DeletionActor {
  tenantId: string;
  userId: string;
  channel: DeletionChannel;
}

export interface AccountDeletionResult {
  scope: AccountDeletionBody['scope'];
  /** When the business's records will be gone by; null for a login, which is done now. */
  purgeDueAt: string | null;
}

/** The in-app request: the signed-in person, for the business they are signed in to. */
export async function requestAccountDeletion(
  body: AccountDeletionBody,
): Promise<AccountDeletionResult> {
  const auth = requireAuthContext();
  // Early, friendly refusal before a code is spent. The transaction re-checks.
  if (body.scope === 'business' && auth.role !== 'owner') throw notOwner();
  return executeAccountDeletion(
    { tenantId: auth.tenantId, userId: auth.userId, channel: 'app' },
    body,
  );
}

/** Verifies the code, then deletes. Shared by the app route and the support tool. */
export async function executeAccountDeletion(
  actor: DeletionActor,
  body: AccountDeletionBody,
): Promise<AccountDeletionResult> {
  const profile = await withReadTransaction(
    (tx) => authRepository.findUserProfile(tx, actor.userId),
    { tenantId: actor.tenantId },
  );
  if (!profile) throw new NotFoundError('User');
  // Throws on a wrong, expired or over-used code; attempts are counted.
  await verifyOtp(profile.phone, body.code);

  return body.scope === 'business' ? deleteBusiness(actor) : deleteLogin(actor);
}

async function deleteBusiness(actor: DeletionActor): Promise<AccountDeletionResult> {
  const { tenantId, userId } = actor;
  const { purgeDueAt } = await withTransaction(
    async (tx) => {
      await lockOpenBusiness(tx, tenantId);
      const role = await currentRole(tx, tenantId, userId);
      if (role !== 'owner') throw notOwner();

      const members = await accountRepository.memberUserIds(tx);
      await recordAudit(tx, {
        action: 'account.business_deletion_requested',
        entityType: 'tenant',
        entityId: tenantId,
        metadata: { members: members.length, channel: actor.channel },
      });
      const recorded = await accountRepository.recordDeletion(tx, {
        id: newId(),
        tenantId,
        userId,
        scope: 'business',
        channel: actor.channel,
        purgeWithinDays: env.ACCOUNT_PURGE_WITHIN_DAYS,
        purged: false,
      });
      await closeBusiness(tx, tenantId, members);
      return recorded;
    },
    { tenantId },
  );
  // After commit: a request racing the deletion must not be cut off for a
  // deletion that then rolled back. Access tokens already issued stop now,
  // not at their expiry.
  await revokeTenantAccess(tenantId);

  log.info(
    { tenantId, channel: actor.channel },
    'Business deletion requested; data will be purged',
  );
  return { scope: 'business', purgeDueAt: purgeDueAt.toISOString() };
}

async function deleteLogin(actor: DeletionActor): Promise<AccountDeletionResult> {
  const { tenantId, userId } = actor;
  await withTransaction(
    async (tx) => {
      await lockOpenBusiness(tx, tenantId);
      const role = await currentRole(tx, tenantId, userId);
      if (role === 'owner') {
        // The same rule as removing an owner from the staff screen.
        const owners = await membersRepository.lockActiveOwnerIds(tx);
        if (owners.length <= 1) {
          throw new UnprocessableError(
            'You are the only owner. Delete the business instead, or make someone else an owner first.',
            ErrorCode.LAST_OWNER,
          );
        }
      }

      const elsewhere = (await authRepository.findMemberships(tx, userId)).filter(
        (m) => m.tenantId !== tenantId,
      );

      await recordAudit(tx, {
        action: 'account.login_deleted',
        entityType: 'user',
        entityId: userId,
        metadata: { channel: actor.channel },
      });
      await accountRepository.recordDeletion(tx, {
        id: newId(),
        tenantId,
        userId,
        scope: 'login',
        channel: actor.channel,
        purgeWithinDays: 0,
        purged: true,
      });
      if (elsewhere.length === 0) await accountRepository.eraseUser(tx, userId);
      // After the audit row above, so the request's own IP goes too.
      await accountRepository.scrubUserAudit(tx, userId);
      await authRepository.revokeForUser(tx, userId, 'login_deleted');
      await accountRepository.deactivateDevicesOf(tx, userId);
      await accountRepository.removeMembershipOf(tx, userId);
    },
    { tenantId },
  );
  await revokeUserAccess(tenantId, userId);

  log.info({ tenantId, channel: actor.channel }, 'Login deleted');
  return { scope: 'login', purgeDueAt: null };
}

/**
 * Everything that makes a business unreachable at once: its members who belong
 * nowhere else erased, every session revoked, every device and membership
 * ended, the business closed. [members] is read before anything is removed.
 */
async function closeBusiness(tx: Tx, tenantId: string, members: string[]): Promise<void> {
  const onlyHere: string[] = [];
  for (const memberId of members) {
    const elsewhere = (await authRepository.findMemberships(tx, memberId)).filter(
      (m) => m.tenantId !== tenantId,
    );
    if (elsewhere.length === 0) onlyHere.push(memberId);
  }
  // Users are erased while their membership still lets this business update them (users RLS).
  for (const memberId of onlyHere) await accountRepository.eraseUser(tx, memberId);
  await accountRepository.revokeAllSessions(tx, 'business_deleted');
  await accountRepository.deactivateAllDevices(tx);
  await accountRepository.removeAllMemberships(tx);
  await accountRepository.closeTenant(tx, tenantId);
}

/** Stands in for the requester when a deletion is re-applied from the ledger. */
const LEDGER_ACTOR = '00000000-0000-0000-0000-000000000000';

/**
 * Re-applies a business deletion found in the deletion ledger to a database
 * restored from a backup older than the purge. The business is closed again
 * (as at the original request) and queued for an immediate purge.
 *   absent          the business is not in this database: nothing to do;
 *   already_closed  it is closed; its deletion request is (re)queued;
 *   reclosed        it was open again, and is closed now.
 */
export async function reapplyBusinessDeletion(
  tenantId: string,
): Promise<'absent' | 'already_closed' | 'reclosed'> {
  const status = await withTransaction(
    async (tx) => {
      const tenant = await accountRepository.lockTenant(tx, tenantId);
      if (!tenant) return 'absent' as const;
      if (!(await accountRepository.hasBusinessDeletion(tx))) {
        await accountRepository.recordDeletion(tx, {
          id: newId(),
          tenantId,
          userId: LEDGER_ACTOR,
          scope: 'business',
          channel: 'support',
          purgeWithinDays: 0,
          purged: false,
        });
      }
      if (tenant.status === 'cancelled') return 'already_closed' as const;
      await closeBusiness(tx, tenantId, await accountRepository.memberUserIds(tx));
      return 'reclosed' as const;
    },
    { tenantId },
  );
  if (status === 'reclosed') await revokeTenantAccess(tenantId);
  log.warn({ tenantId, status }, 'Deletion ledger re-applied after a restore');
  return status;
}

/** Locks the business row; refuses one already closed (a second request, or a co-owner first). */
async function lockOpenBusiness(tx: Tx, tenantId: string): Promise<void> {
  if (!(await accountRepository.lockOpenTenant(tx, tenantId))) {
    throw new ConflictError('This business has already been deleted.', ErrorCode.CONFLICT);
  }
}

/** The person's role in the business now, not as the access token remembers it. */
async function currentRole(tx: Tx, tenantId: string, userId: string): Promise<string> {
  const mine = (await authRepository.findMemberships(tx, userId)).find(
    (m) => m.tenantId === tenantId,
  );
  if (!mine) throw new NotFoundError('Membership');
  return mine.role;
}

function notOwner(): ForbiddenError {
  return new ForbiddenError(
    'Only an owner can delete the business. You can delete your own sign-in instead.',
    ErrorCode.INSUFFICIENT_ROLE,
  );
}
