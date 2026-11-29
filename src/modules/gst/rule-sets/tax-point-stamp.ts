/**
 * The tax point and rule-set version a new tax document records (freeze §4.4 and §6), so what it was
 * judged by can always be shown and a later publication never changes it.
 *
 * Only the cases whose facts the document carries are stamped:
 * - a forward-charge sale: the invoice date (CGST s.12(2) goods, s.13(2) services). A bill carries no
 *   separate removal or completion date, so no day limit or s.14 rate-change rule applies;
 * - an ordinary purchase: the supplier's invoice date, as reported by the supplier.
 * Reverse-charge documents are left unstamped: their day limits (s.12(3), s.13(3)) are not in the rule
 * set yet. Documents are immutable, so the stamp is written with the insert.
 */
import type { Tx } from '../../../db/tx.js';
import type { TaxPointProvision } from '../../../domain/gst/enums.js';
import { selectRuleSet, type IsoDate } from '../../../domain/gst/rule-set.js';
import { thresholdRuleSets } from './rule-set-provider.js';

export interface TaxPointStamp {
  readonly date: IsoDate;
  readonly provision: TaxPointProvision;
  readonly facts: Record<string, string>;
  readonly ruleSetVersion: string;
}

export async function taxPointStamp(
  tx: Tx,
  input: {
    readonly date: IsoDate;
    readonly provision: Extract<TaxPointProvision, 'cgst_12_2' | 'cgst_13_2' | 'supplier_reported'>;
  },
): Promise<TaxPointStamp | null> {
  const versions = await thresholdRuleSets(tx);
  // Nothing published (an unseeded environment), or a date before the law: nothing to record.
  if (!versions.some((v) => v.effectiveFrom <= input.date)) return null;
  return {
    date: input.date,
    provision: input.provision,
    facts: input.provision === 'supplier_reported' ? { supplierInvoiceDate: input.date } : { invoiceDate: input.date },
    ruleSetVersion: selectRuleSet(input.date, versions).version,
  };
}
