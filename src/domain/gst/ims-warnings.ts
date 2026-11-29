/**
 * Warnings about an IMS decision, from what GSTN's IMS FAQs state (`docs/gst/IMS_FAQ_READING.md`).
 *
 * FAQs are not law and no IMS manual after October 2025 is held, so these only warn: nothing is
 * blocked, nothing is deemed accepted, and no deadline is computed.
 */

/** First GSTR-2B period (`YYYY-MM`) to which the October 2025 changes apply (F25 Q3). */
export const IMS_PENDING_CHANGE_PERIOD = '2025-10';

export interface ImsDecision {
  readonly section: string;
  readonly action: 'accept' | 'reject' | 'pending' | 'no_action';
  readonly documentNumber: string;
  /** The GSTR-2B period the record is in (`YYYY-MM`), when it is known. Decides which rules apply. */
  readonly twoBPeriod: string | null;
}

export interface ImsWarning {
  readonly code: 'ims_pending_not_in_return' | 'ims_pending_not_allowed' | 'ims_pending_one_period' | 'ims_pending_period_unknown';
  readonly documentNumber: string;
  readonly message: string;
}

/** IMS sections that hold credit notes and their amendments. */
const CREDIT_NOTE_SECTIONS = new Set(['b2bcn', 'b2bcna']);

export function imsWarnings(decisions: readonly ImsDecision[]): ImsWarning[] {
  const out: ImsWarning[] = [];
  for (const d of decisions) {
    if (d.action !== 'pending') continue;
    const warn = (code: ImsWarning['code'], message: string) =>
      out.push({ code, documentNumber: d.documentNumber, message });
    warn(
      'ims_pending_not_in_return',
      'A pending record is not part of GSTR-2B or GSTR-3B until you accept or reject it (GSTN IMS FAQ).',
    );
    if (!CREDIT_NOTE_SECTIONS.has(d.section)) continue;
    if (d.twoBPeriod === null) {
      warn(
        'ims_pending_period_unknown',
        'This credit note is not linked to an imported GSTR-2B, so it is not known whether the portal allows keeping it pending (it depends on the GSTR-2B period).',
      );
    } else if (d.twoBPeriod < IMS_PENDING_CHANGE_PERIOD) {
      warn(
        'ims_pending_not_allowed',
        'GSTN IMS FAQ: before the October 2025 GSTR-2B, a credit note could not be kept pending.',
      );
    } else {
      warn(
        'ims_pending_one_period',
        'GSTN IMS FAQ: a credit note can be kept pending for one tax period only; after that, with no action, the portal treats it as accepted.',
      );
    }
  }
  return out;
}
