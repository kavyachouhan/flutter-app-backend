import { env } from '../../config/env.js';
import { DEFAULT_COMPOSITION_RATES } from '../../domain/gst/composition.js';
import { withReadTransaction, withTransaction } from '../../db/tx.js';
import { ConflictError, ErrorCode, NotFoundError, ValidationError } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { diffFields, recordAudit } from '../audit/audit.js';
import { createSession } from '../auth/auth.service.js';
import {
  displayFeatures,
  getSubscriptionWithUsage,
  insertSubscription,
} from '../entitlements/entitlements.js';
import { membersRepository } from '../members/members.repository.js';
import { correctTenantGstin, setTenantGst } from '../gst/registrations.service.js';
import { seedDefaultSeries } from '../numbering/numbering.service.js';
import { outletsRepository } from '../outlets/outlets.repository.js';
import { tenantsRepository } from './tenants.repository.js';
import type { CreateTenantBody, UpdateTenantBody } from './tenants.schemas.js';

/** Checked here so a bad combination is a 400, not a CHECK-constraint 500. */
function assertGstConsistency(state: {
  isGstRegistered: boolean;
  gstin: string | null;
  isComposition: boolean;
}): void {
  if (state.isGstRegistered && !state.gstin) {
    throw new ValidationError('A GST-registered business needs a GSTIN.', {
      details: { fields: { gstin: 'required' } },
    });
  }
  if (state.isComposition && !state.isGstRegistered) {
    throw new ValidationError('Composition scheme requires GST registration.');
  }
}

export async function onboardTenant(userId: string, body: CreateTenantBody) {
  const isComposition = body.isComposition ?? false;
  assertGstConsistency({
    isGstRegistered: body.isGstRegistered,
    gstin: body.gstin ?? null,
    isComposition,
  });

  const tenant = await withTransaction(
    async (tx) => {
      if (await tenantsRepository.findCurrent(tx)) {
        throw new ConflictError('This tenant already exists.', ErrorCode.DUPLICATE);
      }

      await tenantsRepository.insert(tx, {
        id: body.id,
        name: body.name,
        legalName: body.legalName ?? null,
        // The GST facts are set below, on the registration, which mirrors them here.
        isGstRegistered: false,
        gstin: null,
        isComposition: false,
        pan: body.pan ?? null,
        stateCode: body.stateCode,
        addressLine1: body.addressLine1 ?? null,
        addressLine2: body.addressLine2 ?? null,
        city: body.city ?? null,
        pincode: body.pincode ?? null,
        phone: body.phone ?? null,
        email: body.email ?? null,
        locale: body.locale ?? env.TENANT_DEFAULT_LOCALE,
        timezone: body.timezone ?? env.TENANT_DEFAULT_TIMEZONE,
        currencyCode: body.currencyCode ?? env.TENANT_DEFAULT_CURRENCY_CODE,
        currencySymbol: body.currencySymbol ?? env.TENANT_DEFAULT_CURRENCY_SYMBOL,
        fyStartMonth: body.fyStartMonth ?? env.TENANT_DEFAULT_FY_START_MONTH,
        allowNegativeStock: body.allowNegativeStock ?? env.TENANT_DEFAULT_ALLOW_NEGATIVE_STOCK,
        defaultPricesIncludeTax:
          body.defaultPricesIncludeTax ?? env.TENANT_DEFAULT_PRICES_INCLUDE_TAX,
        compositionCategory: null,
        compositionRatePercent: null,
        filingFrequency: body.filingFrequency ?? 'monthly',
        registrationEffectiveFrom: null,
      });

      await insertSubscription(tx);
      await membersRepository.insert(tx, { id: newId(), userId, role: 'owner', outletIds: null });
      await outletsRepository.insertOutlet(tx, {
        id: body.outlet.id,
        name: body.outlet.name,
        code: body.outlet.code,
        gstin: null,
        stateCode: null,
        addressLine1: null,
        addressLine2: null,
        city: null,
        pincode: null,
        phone: null,
        isActive: true,
        isDefault: true,
      });
      await outletsRepository.insertCounter(tx, {
        id: body.counter.id,
        outletId: body.outlet.id,
        name: body.counter.name,
        code: body.counter.code,
        isActive: true,
        isDefault: true,
      });
      await setTenantGst(tx, {
        tenantId: body.id,
        isGstRegistered: body.isGstRegistered,
        gstin: body.gstin ?? null,
        stateCode: body.stateCode,
        isComposition,
        // A composition shop is asked for its category and rate in settings,
        // not at onboarding: the scheme has four rates and guessing one would
        // put a wrong rate on the shop's settings.
        compositionCategory: body.compositionCategory ?? null,
        // pg reads NUMERIC back as a string, so the row type is a string; the
        // wire takes a number, which is the right shape for a percentage.
        compositionRatePercent:
          body.compositionRatePercent !== undefined && body.compositionRatePercent !== null
            ? String(body.compositionRatePercent)
            : isComposition && body.compositionCategory
              ? String(DEFAULT_COMPOSITION_RATES[body.compositionCategory])
              : null,
        filingFrequency: body.filingFrequency ?? 'monthly',
        registrationEffectiveFrom: body.registrationEffectiveFrom ?? null,
        name: body.name,
        legalName: body.legalName ?? null,
      });
      // Sensible bill numbers from the first minute (INV/26-27/0001 …). Idempotent and race-safe, and
      // never replaces a series that already exists; the owner can change them in Bill Number Settings.
      await seedDefaultSeries(tx, body.outlet.id);
      await recordAudit(tx, { action: 'tenant.created', entityType: 'tenant', entityId: body.id });
      return tenantsRepository.findCurrent(tx);
    },
    { tenantId: body.id },
  );

  // The first device of a new business is the first counter's till: link them, so the phone is never
  // asked "which counter am I" on its very first bill.
  const session = await createSession(userId, {
    tenantId: body.id,
    device: body.device,
    till: { outletId: body.outlet.id, counterId: body.counter.id },
  });
  return { tenant, session };
}

export async function getTenant() {
  const tenant = await withReadTransaction((tx) => tenantsRepository.findCurrent(tx));
  if (!tenant) throw new NotFoundError('Tenant');
  return tenant;
}

export function updateTenant(patch: UpdateTenantBody) {
  return withTransaction(async (tx) => {
    const before = await tenantsRepository.findCurrent(tx);
    if (!before) throw new NotFoundError('Tenant');

    assertGstConsistency({
      isGstRegistered: patch.isGstRegistered ?? before.isGstRegistered,
      gstin: patch.gstin === undefined ? before.gstin : patch.gstin,
      isComposition: patch.isComposition ?? before.isComposition,
    });

    // GST facts go to the registration, which mirrors them onto the tenant row.
    const {
      isGstRegistered,
      gstin,
      stateCode,
      isComposition,
      compositionCategory,
      compositionRatePercent,
      filingFrequency,
      registrationEffectiveFrom,
      ...rest
    } = patch;
    await tenantsRepository.update(tx, rest);
    const gstTouched =
      Object.keys(patch).length !== Object.keys(rest).length ||
      patch.name !== undefined ||
      patch.legalName !== undefined;
    if (gstTouched) {
      const registered = isGstRegistered ?? before.isGstRegistered;
      const nextGstin = gstin === undefined ? before.gstin : gstin;
      // A changed GSTIN corrects the old one: everything filed under it moves across.
      if (before.isGstRegistered && registered && before.gstin && nextGstin && nextGstin !== before.gstin) {
        await correctTenantGstin(tx, before.id, before.gstin, nextGstin);
      }
      // Registering after onboarding: GST applies from today unless the owner says otherwise.
      // Bills made before then stay without GST.
      let effectiveFrom =
        registrationEffectiveFrom === undefined ? before.registrationEffectiveFrom : registrationEffectiveFrom;
      if (!before.isGstRegistered && registered && registrationEffectiveFrom === undefined) {
        const { rows } = await tx.query<{ today: string }>(
          `SELECT (now() AT TIME ZONE $1)::date::text AS today`,
          [before.timezone],
        );
        effectiveFrom = rows[0]!.today;
      }
      await setTenantGst(tx, {
        tenantId: before.id,
        isGstRegistered: registered,
        gstin: nextGstin,
        stateCode: stateCode ?? before.stateCode,
        isComposition: isComposition ?? before.isComposition,
        compositionCategory:
          compositionCategory === undefined ? before.compositionCategory : compositionCategory,
        compositionRatePercent:
          compositionRatePercent === undefined ? before.compositionRatePercent : compositionRatePercent,
        filingFrequency: filingFrequency ?? before.filingFrequency,
        registrationEffectiveFrom: effectiveFrom,
        name: patch.name ?? before.name,
        legalName: patch.legalName === undefined ? before.legalName : patch.legalName,
      });
    }
    const changes = diffFields(before, patch);
    if (changes)
      await recordAudit(tx, {
        action: 'tenant.updated',
        entityType: 'tenant',
        entityId: before.id,
        changes,
      });
    return tenantsRepository.findCurrent(tx);
  });
}

export async function getSubscription() {
  const subscription = await withReadTransaction((tx) => getSubscriptionWithUsage(tx));
  // Resolved to concrete keys for display — the app has no catalogue of its
  // own to expand a bare '*' against, and `hasFeature`'s own precedence
  // (an explicit withholding still wins) is exactly what a person should see.
  return { ...subscription, features: displayFeatures(subscription.features) };
}
