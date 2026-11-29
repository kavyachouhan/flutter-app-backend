/** Reusable Zod fields. Formats here are defined by GST law or ISO standards. */
import { z } from 'zod';
import { isGstinValid } from '../domain/gst/gstin.js';

export const nonEmpty = z.string().trim().min(1);

/**
 * A storage object key, as returned by `/uploads/sign`. Only its shape is
 * checked here; the service also proves it sits under the caller's own tenant
 * prefix and was signed for the right kind (see `assertKeyHasKind`).
 */
export const objectKey = z.string().min(1).max(512);

/** The name of an icon the app bundles, e.g. `shopping-cart`. Not a path and not a URL. */
export const iconName = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, 'must be an icon name');

export const gstin = z
  .string()
  .trim()
  .toUpperCase()
  .refine(isGstinValid, 'must be a valid GSTIN');

export const pan = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, 'must be a valid PAN');

export const stateCode = z.string().regex(/^[0-9]{2}$/, 'must be a two-digit GST state code');
/** Freeze open item U1: 15 characters, uppercase, no checksum, until the GSTN structure is confirmed. */
export const uin = z.string().regex(/^[0-9A-Z]{15}$/, 'must be a 15-character UIN');
export const countryCode = z.string().regex(/^[A-Z]{2}$/, 'must be a two-letter country code');

export const hsnCode = z.string().regex(/^[0-9]{4,8}$/, 'must be a 4-8 digit HSN/SAC code');

/** Outlet and counter codes appear inside document numbers, so only GST-legal characters. */
export const shortCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]+$/, 'letters and digits only');

/** RBI's fixed format: 4-letter bank code, a literal '0', 6-char branch code. */
export const ifsc = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'must be a valid IFSC code');

/**
 * No single length is correct across Indian banks (SBI 11, HDFC 14, ICICI 12,
 * some co-operative banks fewer) — this is a sanity bound, not a real format.
 */
export const bankAccountNumber = z
  .string()
  .trim()
  .regex(/^[0-9]{9,18}$/, 'must be 9-18 digits');

const safeInt = z.number().int().refine(Number.isSafeInteger, 'is out of range');

export const paise = safeInt.refine((v) => v >= 0, 'cannot be negative');
export const positivePaise = safeInt.refine((v) => v > 0, 'must be positive');
export const signedPaise = safeInt;
/** Thousandths of a unit. */
export const quantity = safeInt.refine((v) => v > 0, 'must be positive');
export const signedQuantity = safeInt.refine((v) => v !== 0, 'cannot be zero');

/**
 * The shape of a GST rate. Whether it is notified depends on the date: documents are checked by the
 * tax engine against the rule set of their date (`allowedRatesForDate`), and catalogue items against
 * every rate the rule set has ever allowed (`assertCatalogueRate`). With no rule set published, both
 * use the configured GST_ALLOWED_RATES list.
 */
export const gstRate = z
  .number()
  .nonnegative()
  .max(100)
  .refine((v) => Number.isInteger(Math.round(v * 1000)) && Math.abs(v * 1000 - Math.round(v * 1000)) < 1e-6, 'has more than three decimals');

export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD')
  .refine(
    (v) => new Date(`${v}T00:00:00Z`).toISOString().startsWith(v),
    'is not a real calendar date',
  );

export const timestamp = z.string().datetime({ offset: true });

/**
 * Cash always means the one Cash In-Hand account — nothing to choose. Any
 * other tender mode has to say which bank account the money moved through,
 * so the Cash & Bank ledger knows where to put it.
 */
export function requireAccountForNonCashMode(
  obj: { mode: string; accountId?: string | null },
  ctx: z.RefinementCtx,
): void {
  if (obj.mode !== 'cash' && !obj.accountId) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['accountId'],
      message: 'Choose which account this payment moved through.',
    });
  }
}

export const booleanQuery = z.enum(['true', 'false']).transform((v) => v === 'true');

export const idParams = z.object({ id: z.string().uuid() });

/**
 * How a line is classified for the GST return. One definition, shared by every
 * document type, because a sale, a return and a purchase are reported out of
 * the same four buckets and a divergence between them would be a filing error
 * nobody could see.
 *
 * Optional everywhere on the wire and absent means `taxable`, so an installed
 * app that predates classification keeps uploading.
 */
export const SUPPLY_CATEGORIES = ['taxable', 'exempt', 'nil_rated', 'non_gst'] as const;
export const supplyCategory = z.enum(SUPPLY_CATEGORIES);

/**
 * Supply types a caller may declare. The two state-based ones are derived from
 * the place of supply and need not be sent; the export and SEZ ones cannot be
 * derived from anything, so only the caller can say.
 */
export const DECLARABLE_SUPPLY_TYPES = [
  'inter_state',
  'export_with_tax',
  'export_without_tax',
  'sez_with_tax',
  'sez_without_tax',
] as const;
export const declaredSupplyType = z.enum(DECLARABLE_SUPPLY_TYPES);
