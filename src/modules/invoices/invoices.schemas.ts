import { z } from 'zod';
import { GST_TREATMENTS, RESERVED_SUPPLY_SCENARIOS, SUPPLY_SCENARIOS } from '../../domain/gst/enums.js';
import { attachmentsField } from '../../lib/attachments.js';
import { clientId } from '../../lib/ids.js';
import { pageQuery } from '../../lib/pagination.js';
import { discountApproval } from '../price-lists/price-lists.schemas.js';
import {
  countryCode,
  declaredSupplyType,
  gstin,
  hsnCode,
  isoDate,
  nonEmpty,
  paise,
  positivePaise,
  quantity,
  requireAccountForNonCashMode,
  stateCode,
  supplyCategory,
  timestamp,
  uin,
} from '../../lib/validators.js';

export const discount = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('amount'), value: paise }),
  z.object({ kind: z.literal('percent'), value: z.number().min(0).max(100) }),
]);

const line = z
  .object({
    id: clientId,
    itemId: z.string().uuid().nullable().optional(),
    /** Required for an ad-hoc line with no catalogue item. */
    itemName: nonEmpty.optional(),
    hsnCode: hsnCode.optional(),
    unit: nonEmpty.optional(),
    quantity,
    unitPrice: paise,
    discount: discount.optional(),
    // Validated by the tax engine against the tenant's tax mode rather than here.
    taxRatePercent: z.number().nonnegative(),
    cessRatePercent: z.number().nonnegative().optional(),
    /** Omitted, the item's own classification applies, then `taxable`. */
    supplyCategory: supplyCategory.optional(),
    /**
     * This line bills goods a delivery challan already dispatched: its
     * stock moved at the challan, not here, and the challan line's own
     * billed-so-far quantity is checked and updated against it.
     */
    deliveryChallanLineId: z.string().uuid().optional(),
    /** The sales order line this invoice line fulfils; needs `salesOrderId` on the invoice. */
    salesOrderLineId: z.string().uuid().optional(),
  })
  .refine((l) => l.itemId || l.itemName, {
    message: 'itemName is required without itemId',
    path: ['itemName'],
  });

export const additionalCharge = z.object({
  id: nonEmpty,
  label: nonEmpty,
  amount: paise,
  taxable: z.boolean(),
  taxRatePercent: z.number().nonnegative().optional(),
});

export const TENDER_MODES = ['cash', 'card', 'upi', 'wallet', 'bank_transfer', 'cheque'] as const;

const tender = z
  .object({
    id: clientId,
    mode: z.enum(TENDER_MODES),
    amount: positivePaise,
    tenderedAmount: paise.optional(),
    reference: nonEmpty.max(100).optional(),
    /** Which Cash & Bank account this payment moved through; required unless mode is 'cash'. */
    accountId: z.string().uuid().optional(),
  })
  .superRefine(requireAccountForNonCashMode);

/** Freeze §4.3: the frozen shape of a party on a document. */
const partySnapshot = z.object({
  name: nonEmpty.max(200),
  legalName: z.string().max(200).nullable(),
  gstin: gstin.nullable(),
  uin: uin.nullable(),
  gstTreatment: z.enum(GST_TREATMENTS).nullable(),
  address: z.object({
    line1: z.string().max(200).nullable(),
    line2: z.string().max(200).nullable(),
    city: z.string().max(100).nullable(),
    postalCode: z.string().max(16).nullable(),
    stateCode: stateCode.nullable(),
    countryCode,
  }),
  phone: z.string().max(32).nullable(),
  email: z.string().max(200).nullable(),
});

export const createInvoiceBody = z.object({
  id: clientId,
  outletId: z.string().uuid(),
  counterId: z.string().uuid().nullable().optional(),
  seriesId: z.string().uuid(),
  sequenceNo: z.number().int().positive().refine(Number.isSafeInteger),
  documentDate: isoDate,
  issuedAt: timestamp,
  customerId: z.string().uuid().nullable().optional(),
  /** Fulfils (part of) this sales order; lines name which order lines they cover. */
  salesOrderId: z.string().uuid().optional(),
  /**
   * Raised from this estimate. If it is still open it becomes converted in the same transaction;
   * if not (already converted elsewhere, or gone) the link is dropped and the sale still issues.
   */
  estimateId: z.string().uuid().optional(),
  /**
   * Raised from this proforma invoice. Same rule as `estimateId`: converted if still open and in
   * date, otherwise the link is dropped and the sale still issues.
   */
  proformaInvoiceId: z.string().uuid().optional(),
  /**
   * Replaces this invoice. The original must already be fully credited: an
   * amendment is a credit note for the whole of it plus this new invoice.
   */
  amendsInvoiceId: z.string().uuid().optional(),
  /** Why the bill discount was given, kept with the document. */
  billDiscountReason: nonEmpty.max(280).optional(),
  /** What physically happened (D24). The server re-resolves the place of supply from it. */
  // Reserved scenarios pass here so the resolver can refuse them with its typed error.
  supplyScenario: z.enum([...SUPPLY_SCENARIOS, ...RESERVED_SUPPLY_SCENARIOS]).optional(),
  /** Only for `goods_without_movement`: the state the goods are in. */
  goodsLocationStateCode: stateCode.optional(),
  /** Only for `supply_to_sez`. */
  sezAuthorisedOperations: z.boolean().optional(),
  sezUnderLut: z.boolean().optional(),
  lutReference: nonEmpty.max(64).optional(),
  /** The bill-to as the till held it when billing. Omitted, it comes from the customer. */
  buyerSnapshot: partySnapshot.optional(),
  /** Omitted with no `shipToAddressId`, the goods go to the bill-to or leave over the counter. */
  shipToSnapshot: partySnapshot.optional(),
  shipToAddressId: z.string().uuid().optional(),
  /** Needs `gst:manage`. Recorded with who and why. */
  posOverride: z.object({ placeOfSupply: stateCode, reason: nonEmpty.max(280) }).optional(),
  placeOfSupplyStateCode: stateCode.optional(),
  /**
   * Declares an export or SEZ supply, which no state code implies. Omitted,
   * the supply type is derived from the place of supply.
   */
  supplyType: declaredSupplyType.optional(),
  /** Reverse charge: the recipient pays the tax, so this document carries none. */
  isReverseCharge: z.boolean().optional(),
  /**
   * Sold through an e-commerce operator (Amazon, Flipkart, Swiggy...). `marketplace` needs the
   * operator's GSTIN: the sale is still reported in GSTR-1 tables 4-10, and the operator-wise
   * total goes in table 14 (26/2022-CT). Omitted, the sale is direct.
   */
  salesChannel: z.enum(['direct', 'marketplace']).optional(),
  ecoGstin: gstin.optional(),
  /**
   * For a marketplace sale: 'tcs_s52' (the operator collects TCS; default) or 's9_5' (the operator
   * pays the tax under s.9(5), so this invoice carries none and goes to GSTR-1 table 14(b)).
   */
  ecoLiability: z.enum(['tcs_s52', 's9_5']).optional(),
  pricesIncludeTax: z.boolean(),
  roundOff: z.boolean(),
  lines: z.array(line).nonempty(),
  billDiscount: discount.optional(),
  additionalCharges: z.array(additionalCharge).optional(),
  /** Paid at billing. Whatever is left of the total goes to the customer's khata. */
  payments: z.array(tender).optional(),
  notes: nonEmpty.optional(),
  /** A saved T&C; its text is snapshotted onto the invoice when issued. */
  termsId: z.string().uuid().nullable().optional(),
  /** Values for the tenant's user-defined fields (PO no, vehicle no...); write-once. */
  customFields: z.record(z.string()).optional(),
  /**
   * Photos and documents (a signed delivery note, a PO scan). Upload each first, then list
   * the keys here; like everything else on an issued invoice they cannot change afterwards.
   */
  attachments: attachmentsField.optional(),
  /**
   * Approvals for discounts that breach the shop's policy, captured at the
   * till and travelling with the document so the authority and the discount
   * commit together. The server checks each named approver actually holds the
   * permission the policy requires.
   */
  discountApprovals: z.array(discountApproval).max(50).optional(),
  /**
   * How the device taxed the bill. Only 'non_gst' is acted on: a phone that had not yet heard the
   * business registered for GST billed without it, and that bill stays without GST.
   */
  taxMode: z.enum(['gst', 'non_gst', 'composition']).optional(),
  /** The device's own computation, re-checked on the server. */
  expectedTotals: z.object({
    grandTotal: z.number().int(),
    totalTax: z.number().int(),
    taxableAmount: z.number().int(),
  }),
});
export type CreateInvoiceBody = z.infer<typeof createInvoiceBody>;

export const voidInvoiceBody = z.object({ reason: nonEmpty });

export const listInvoicesQuery = pageQuery.extend({
  from: isoDate.optional(),
  to: isoDate.optional(),
  status: z.enum(['issued', 'void']).optional(),
  customerId: z.string().uuid().optional(),
  outletId: z.string().uuid().optional(),
});
export type ListInvoicesQuery = z.infer<typeof listInvoicesQuery>;
