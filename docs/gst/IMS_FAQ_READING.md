# IMS: what the held FAQs say (read 29 Nov 2026)

**Status of these sources.** They are GSTN FAQs, not notified law. The 2024 FAQ says its tables are "for advisory and informational purposes" and "should not be construed as a statement of law". No final IMS manual is held (`GST_PENDING.md` §1). So everything below may only drive **warnings**; nothing blocks a user, and no deemed acceptance is applied by the app.

## Sources

| Ref | File (`docs/gst/FAQs/IMS/`) | Covers |
|---|---|---|
| F24 | `final_faqs_on_ims_22_09_2024.pdf` (dated 22.09.2024) | IMS from 1 Oct 2024 |
| F25 | `creative_faq_on_gstr9_for_24_25_dt_15_oct_25_v6_final.pdf` (the file name says GSTR-9; the content is IMS) | Changes from the October 2025 tax period |
| P | `IMS_FAQs.htm` (portal page, undated) | F24 plus import of goods (BoE) |
| A24 | `data/advisory/additional_faqs_ims_17_10_2024.pdf` | Additional FAQ (received 29 Nov) |
| B25 | `data/advisory/creative_advisory_on_boe_in_ims_final_30th_october_2025.pdf` | Bill of Entry in IMS (received 29 Nov) |
| R24 | `data/advisory/revised_advisory_on_ims.pdf` | The advisory before launch; adds no rule used here |

## Rules stated

**Actions** (F24 Q10, P Q10): accept, reject, pending. "By default all the records will flow into 'No Action' category and records with 'No Action' will be deemed accepted at the time of GSTR-2B generation."

**Effect** (F24 Q15, P Q14):
- Accepted: in "ITC Available" of GSTR-2B and auto-populated in GSTR-3B.
- Rejected: in "ITC Rejected" of GSTR-2B; not auto-populated in GSTR-3B.
- Pending: not part of GSTR-2B or GSTR-3B; stays on IMS until accepted, rejected, or past the s.16(4) cut-off.

**Pending not allowed** (F24 Q11), for GSTR-2B periods before October 2025:
1. original credit note;
2. upward amendment of a credit note, whatever was done with the original;
3. downward amendment of a credit note whose original was rejected;
4. downward amendment of an invoice or debit note whose original was accepted and its GSTR-3B filed.

**From the October 2025 GSTR-2B period** (F25 Q1-Q5), prospectively:
- Pending is also allowed for those four cases (plus ECO-document downward amendments), but only for **one tax period** (a month for monthly filers, a quarter for QRMP). F25 Q4: last date = due date of GSTR-3B for (the record's GSTR-2B period + 1 period).
- After that the pending option is disabled; "If no action is taken then system will consider such record as deemed accepted."
- A record's GSTR-2B period, not its document date, decides which rules apply (F25 Q3 examples).

**Declaring the ITC to reduce** (F25 Q6): on accepting a credit note, upward credit-note amendment, or downward invoice/debit-note amendment, the portal asks "Whether ITC need to be reduced". "No" means no reduction. "Yes" without a value reduces the full amount; declaring a value is optional and is for partial reversal.

**Remarks** (F25 Q7): offered on reject and pending. The text also says "In case of Partial and no reversal remarks will be mandatory", but partial and no reversal are chosen on **accept**, and the app (like the IMS Offline Utility format it was built from) only stores remarks on reject and pending. **Open point:** confirm against the portal or utility how a mandatory remark is given for partial or no reversal.

**Not on IMS** (F24 Q8, P Q8): documents from GSTR-5 and GSTR-6, ICEGATE documents, reverse-charge records, records ineligible by place of supply or s.16(4), and Rule 37A reversals. Note: the portal page also describes bill-of-entry records flowing into IMS from ICEGATE (IMPG/IMPGA, accept or pending), so the "ICEGATE documents" exclusion in F24 is out of date for imports.

**Freeze** (F24 Q12): the action can change until GSTR-3B is filed; the latest wins.

**Amendments** (F24 Q13, Q14): when original and amendment fall in different GSTR-2B periods, the original must be acted on and that GSTR-3B filed before the amendment can be acted on; in the same period, the amendment's action prevails. For credit notes the amendment's action always prevails.

**After rejection** (F24 Q20, Q35): the supplier amends or re-reports it in GSTR-1A or a later GSTR-1; a rejected credit note adds to the supplier's liability in a later GSTR-3B.

**Additional FAQ (A24):** records with no action are treated as accepted (Q4); a rejected record gives no ITC (Q5), and an invoice rejected by mistake can be accepted again before GSTR-3B is filed (Q6); a credit note cannot be kept pending (Q10, the position before October 2025); a rejected credit note adds to the supplier's liability in a later GSTR-3B (Q11). None of these changes the warnings below.

**Bill of Entry (B25), from the October 2025 period:** a BoE can be accepted or kept pending (not rejected); no action is deemed acceptance; the action can change until GSTR-3B is filed. Sections IMPG, IMPGA, IMPGSEZ, IMPGSEZA. For a changed GSTIN the previous holder may declare the ITC to reverse. The app does not record BoE decisions.

## What the app does with this

Warnings only, when an IMS action is recorded (see `itc.service.ts`):

| Warning | When | Source |
|---|---|---|
| `ims_pending_not_allowed` | pending on a credit note whose record is in a GSTR-2B period before October 2025 | F24 Q11 |
| `ims_pending_one_period` | pending on a credit note from October 2025 on | F25 Q4-Q5 |
| `ims_pending_not_in_return` | any pending action | F24 Q15 |

Not implemented, on purpose: no deemed acceptance, no blocking of GSTR-3B, no date arithmetic on the one-period limit (it depends on GSTR-3B due dates, which are not in the rule set).

## Still needed

A final IMS manual; the IMS JSON the portal and the Offline Utility write; and confirmation of the remark rule above.
