# Account deletion: operations

How account deletion works once it leaves the app, and what operators must do.
Code lives in `src/modules/account/`. The schema is in migrations 0050, 0051 and 0062.

## Timeline of one deletion

| When | What happens | Where |
|---|---|---|
| Request (in app or via support) | One-time code checked. Role re-read inside the transaction. Business closed. Sessions revoked. Devices deactivated. Members who belong to no other business erased. | `account.service.ts` |
| Same moment, sign-in only | The person's IP addresses and device names are cleared from that business's audit trail. The audit rows stay. | `app.scrub_user_audit` |
| Next refresh on every other phone | `401 ACCOUNT_DISABLED` with `details.reason` set to `business_deleted`, `login_deleted` or `membership_removed`. The app wipes its copy of that business. | `auth.service.ts` and the Flutter `AuthController` |
| By 02:00 IST daily, at most 30 days later | Stored files deleted, then a deletion-ledger entry written, then every row of the business deleted in one transaction. Other businesses are not locked. | `purge.ts`, `app.purge_deleted_business` |
| Daily, after the purge | Audit IPs older than `AUDIT_IP_RETENTION_DAYS` (180) cleared. Deletion proofs older than `ACCOUNT_DELETION_RECORD_RETENTION_DAYS` (1095) removed. Overdue gauge refreshed. | `runDeletionHousekeeping` |
| Within 90 days | The deleted data ages out of database backups. Check that the Supabase backup/PITR retention really is 90 days or less. | Supabase settings |

## Someone cannot open the app (email or WhatsApp request)

The person must read back a code sent to their sign-in number. Never delete without the code.

```bash
# 1. Send the code
npm run account:delete -- --tenant <business id> --phone <number> --scope business --send-code
# 2. With the code they read back
npm run account:delete -- --tenant <business id> --phone <number> --scope business --code 123456 --confirm
```

- The same owner and last-owner rules apply as in the app.
- Use `--scope login` to remove just one person's sign-in.
- The request is recorded with `channel = 'support'`.
- In production, use `npm run account:delete:deploy` with the same arguments.

Lost SIM, or the number no longer reachable: do not use this tool. Follow the written support procedure, which is still pending legal review.

## After restoring the database from a backup

A backup taken before a purge brings deleted businesses back. Before the API takes traffic, run:

```bash
npm run purge:accounts -- --reconcile
```

This reads the deletion ledger (`ops/deletion-ledger/` in storage, which holds only ids and dates). It closes again every business found there and purges it at once.

The ledger lives in storage, not the database, so it survives the restore. Do not delete `ops/`.

## Alerts

- **`<prefix>account_purge_overdue` above 0.** A deletion is past its 30-day promise. Check the API logs for `Account purge ... failed`, then run `npm run purge:accounts -- --tenant <id> --rehearse`. If that is clean, run it again with `--execute`.
- **Storage refuses JSON uploads.** The deletion ledger fails and purges stop, which the gauge will show. If the bucket restricts content types, allow `application/json`.

## Deploying migration 0062

0062 is additive. It changes three things:
- The guard functions and the purge function are replaced.
- The audit IP index and `account_deletions.channel` are added.
- The privileged-operation table is created.

While 0062 runs, building the index on `audit_log` blocks audit writes for as long as the build takes. Run it in a quiet hour if `audit_log` is large.

Deploy order:
1. Migration.
2. API. The new refresh reason is additive, and older apps already sign out on `ACCOUNT_DISABLED`.
3. App release.

## Open questions for legal counsel

These must be settled before 13 May 2027, when DPDP Rules 3 and 5–16 come into force.
- Does DPDP Rule 8(3) (a 1-year minimum retention of personal data and logs) apply to us, and to which data? If it does, the 30-day purge needs a restricted legal-hold copy, and the policies must change.
- CERT-In requires logs for 180 days. The privacy policy still says 90 days.
- How long to keep the proof of deletion (currently 3 years).
- Refunds on deletion for direct payments.
- Erasure terms in the processor agreements with Twilio, MSG91, 2Factor, Supabase and Sentry. 2Factor is not yet named in the privacy policy.
