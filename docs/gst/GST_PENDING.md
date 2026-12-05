# GST: what is still pending

Kept next to the architecture freeze (`A0A_ARCHITECTURE_FREEZE.md`). New to the GST module? Start with `GST_DEVELOPER_GUIDE.md` in this folder. Last updated 29 Nov 2026 (what was done on 28-29 Nov is in section 5). On 25 Nov 2026 the Phase 2 gap analysis (`GST_PHASE2_GAP_ANALYSIS.md`) was approved, the official data received for it is recorded in section 1a; what is still missing is listed in section 1. Update this file when an item closes; do not delete closed items, move them to "Done".

**Legal status.** In-force dates of every change that affects returns and ITC are in section 2 of `GST_PHASE2_GAP_ANALYSIS.md`. Date rule sets from that table.

**Phase 2 decisions (25 Nov 2026).**
- **Composition returns:** GSTR-4 and CMP-08 come back (they are legally required). They are built as Excel/CA working papers, because the only published GSTR-4 offline utility (v3.3) is for the old quarterly form and there is no CMP-08 tool.
- **Filing route:** import/export only, no GSP.
- **Marketplace reports:** imports are in scope.
- **No tenant is** an e-commerce operator, an ISD or a UIN holder.
- **Order of work:** P0 fixes, ITC, amendments and GSTR-1A, e-commerce, advances, composition, closing stock.

## 1. Waiting on official data (from you)

| Needed | Unblocks | Where it goes |
|---|---|---|
| Optional: the historical **compensation cess rates** are held (`docs/gst/compensation_cess_rate/`) but not encoded; only the end date is | Checking the cess rate on a bill dated before 01.02.2026 | `data/gst-rules/notifications/` |
| **A text copy or CBIC consolidation naming SAC codes for the reverse-charge services (13/2017) and s.9(5) (17/2017) categories**, or a decision to add a description-only category type | Encoding those two chains (their categories are described in words) | `data/CBIC/` |
| **Final IMS manual**, if GSTN has issued one (the FAQs of 22.09.2024, 17.10.2024 and October 2025 and the Bill of Entry advisory of 30.10.2025 are held; the app warns only) | Turning IMS warnings into rules | `data/advisory/` |
| **GSTR-3B hard-lock advisory** (liability, June 2025, reported as No. 606; and any on Table 4). Only the December 2020 auto-population advisory is held | Exact comparison with the portal's pre-filled 3B | `data/advisory/` |
| **Any advisory or API release note for the restructured GSTR-1 `at`/`txpd`/`supeco.clttx` layout** (the Save schema splits advances into b2b/b2c/exp/ecom and gives 14(a) `pos`/`typeOfRecipient`/`taxPeriod`; the manual, the GSTR-1A form, Offline Tool 3.2.4 and its CSVs do not; the Offline Tool sample in section 1b is still to be compared) | Table 11 and 14(a) JSON | `data/gstn-schemas/` |
| **Real GSTR-2B JSONs** for one or two months (credit notes, RCM, imports if possible) and a **September 2B** with Table 5 (Rule 37A) | Verifies the 2B parser and the ITC engine's Table 4 | `data/gstn-schemas/samples/` |
| **IMS JSON** downloaded from the IMS dashboard, and the JSON the IMS Offline Utility v2.0 writes after an action | Verifies the IMS import/export (ECO/ECOA keys were cut off in the macro extraction) | `data/gstn-schemas/samples/` |
| **ECRRS and RCM Liability/ITC Statement** exports or screenshots with opening balances | Statement mirrors in the ITC engine | `data/gstn-ledger/` |
| **Marketplace reports**: anonymised monthly exports, with returns, of every report tenants use (Amazon MTR B2B and B2C, Flipkart sales/tax report, others). Not official data | Marketplace import (blocked until samples exist; manual channel and ECO GSTIN tagging ships first) | `data/marketplace/` (new) |
| Optional: a CBIC clarification on Rule 43(1)(g), which still uses `Tr` after 16/2020-CT omitted clause (f) | Removes the Rule 43 assumption in section 3 | `docs/gst/` |
| QRMP and IFF API documents (GSTR-1A has no API document either; under the import/export decision it is an Excel/CA export) | Quarterly filers (see section 3) | `data/gstn-schemas/` |
| **A sample JSON saved from the GSTR-9 Offline Tool** (fill two tables, Generate JSON) and, ideally, one downloaded from the portal after saving a GSTR-9 | Confirms which Save-schema key is which row of the form (Table 6 `other` / `itc_otr`, all of Table 8), whether credit notes (4I, 5H) are written positive, and lets the file be called portal-compatible. Until then every GSTR-9 JSON is a draft. The Offline Tool will not generate a JSON until one downloaded from the portal has been opened in it, so this needs a GSTIN login | `data/gstn-schemas/samples/` |
| **Real cash, return-liability and credit-reversal ledger files** (redact as needed) | The ledger classification rules (see section 2, "Ledgers"): which `desc` / `dschrg_typ` values mean tax paid through cash or credit | `data/gstn-ledger/classification-rules.json` |

## 1a. Official data received (25 Nov 2026)

These items are no longer missing; what each settled is in `GST_PHASE2_GAP_ANALYSIS.md`.

**Acts and rules**
- **Consolidated CGST Act** (`docs/gst/acts/`, India Code, updated to 28.09.2022) and **CGST Rules** (`docs/gst/rules/`, updated to 26.12.2022). Both are stale. Current text = these plus the amending instruments below; every amendment after them is in the repo.
- **Finance Acts 2017–2026** (`docs/gst/finance_act/`).
  - FA (No.2) 2024 is in force from 01.11.2024 (17/2024).
  - FA 2025 is in force from 01.10.2025 (16/2025).
  - FA 2026 ss.153-155 are in force from 01.11.2026 (03/2026).

**Notifications** (`docs/gst/notification/<year>/`)
- **Central Tax:** 2023 (1-56), 2024 (1-31), 2025 (1-20), 2026 (01-07 and the 05/2026 corrigendum).
- **Specific notifications:** 66/2017, 17/2017-CT(Rate) original, 14/2019, 16/2020, 52/2018, 26/2022, Integrated Tax 01/2024.
- **ITC rules text** (old row "Rule 36(4), s.16(4), s.17(5), Rules 37, 37A, 38, 42, 43"): closed by the Act, Rules and amendment chain above. Rule 88D (38/2023) and Rule 47A (20/2024) are included.
- **Corrections texts** (old row "s.34, s.15(3)(b), 03/2026-CT, Rule 46A"): closed. FA 2025 s.126 (s.34(2) proviso, from 01.10.2025), FA 2026 s.153-154 (s.15(3)(b), s.34(1), from 01.11.2026) and 03/2026 are in the repo, and `rule_46a.txt` was already there. Open items C1/C2 in the freeze doc can now be closed against these.
- **Notified Form GSTR-9 changes** (old row): 12/2024 (4G1/5C1), 20/2024 (8A) and 13/2025 (6A1/6A2, 7A1/7A2, 8H1, new Table 9, FY 2024-25 onwards). The GSTR-9 sample JSON row above stays open.

**Other documents**
- **Circulars** 193/2023 and 255-266/2026; **instructions** 01-02/2026; **forms** ITC-01/02/02A/03/04 and TRAN-1/2.
- **GSTN pages** in `data/advisory/`: GSTR-1 manual (11A/11B, amendment tables, Table 14/15), GSTR-10 manual, GSTR-8 FAQs, Table 14 help, and the Tables 14/15 advisory.

**Tools and utilities**
- **IMS Offline Utility v2.0:** its macros were read, so the IMS JSON format is known (old row "IMS utility documentation and JSON format").
- **GSTR-4 Offline Utility v3.3** (`data/GSTR_4_Offline_Utility/`): the latest published version, but it is the quarterly FY 2017-19 form.
- **CMP-08 offline tool:** none is published.
- **ITC-04 Offline Tool:** v2.15.

## 1b. Official data and samples received (28 Nov 2026)

Received and filed. The rate notifications were encoded on 28-29 Nov 2026 (section 5).

**Rate notifications** (`data/CBIC/`, all Central Tax (Rate))
- Principal: 9/2025 and 10/2025, 1/2026 (`CTR-E-updated.pdf`), 4/2017, 11/2017, 12/2017, 13/2017.
- Amending 17/2017: 23/2017, 17/2021, 16/2023, 8/2025 (`ctr08-2025.pdf`), 17/2025; 9/2026 was already held. 9/2026 names 17/2025 as the previous amendment; that no other amendment is missing has not been confirmed. An unofficial ICAI consolidation (to 16/2023) is in `docs/gst/notification/2017/`.
- Every PDF in `data/CBIC` now has a rule file; `npm run gst:rules -- check` passes. 86 are `deferred` with their reason (concessional/procedural notifications, reverse-charge services, s.9(5), the scans).

**Advisories** (`data/advisory/`)
- HSN Table 12: B2B/B2C split and Phase 3 from the May 2025 return period; 4 digits up to ₹5 crore turnover, 6 above; Table 13 mandatory. No fuller UQC rules were found.
- Credit reversal and reclaim statement, RCM Liability/ITC statement (23.08.2024), and the advisory and FAQ of 29.12.2025 on both. The last says negative balances will "shortly" block GSTR-3B; at that date the portal only warned.
- Three-year filing bar: 29.10.2024 and 07.06.2025 (the latter: from the July 2025 tax period).
- GSTR-3B auto-population (05.12.2020).

**FAQs and manuals** (`docs/gst/FAQs/`)
- GSTR-2B manual (covers the rejected tab and Rule 37A), FAQs and the 12.10.2021 advisory.
- IMS FAQs: portal page, 22.09.2024, and the October 2025 changes (the file named `creative_faq_on_gstr9_...` is about IMS).
- GSTR-4 and CMP-08 FAQs.

**Samples made with the offline utilities (dummy data)**
- GSTR-1, Offline Tool 3.2.4: `data/gst_returns_offline_tool/returns_28112026_R1_27ABCDE1234F1Z0_offline.json` (has `at`, `txpd`, `ata`, `txpda`, `supeco`, `ecom` and amendment sections).
- GSTR-3B, Excel utility: `data/GSTR3B_Excel_Utility/GSTR3B_Excel_Utility/April_2024-GSTR3B27ABCDE1234F1Z5-Details.json`.

## 2. Not built yet

- **GSTR-1:** advances received and adjusted (tables 11A/11B: `at`, `txpd`), e-commerce operator tables (14, 15: `supeco`, `ecom`), all amendment sections (`b2ba`, `b2cla`, `b2csa`, `cdnra`, `cdnura`, `expa`, `ata`, `txpda`, `nila`, `hsna`). The schemas for all of them are in `data/gstn-schemas/GSTR1`; the engine does not compute them, and the portal export says so.
- **E-commerce operator GSTIN** on B2B, B2CL and B2CS rows: the Save schema has no field for it. These sales raise a warning and must be reported in the e-commerce tables on the portal.
- **GSTR-3B:** interest and late fee (5.1), payment of tax (`tx_pmt`) and liability breakup. They depend on due dates and GSTN's ledgers.
- **GSTR-2B:** the `itcrev` block is reported as unread; IMS statuses are kept in the row but no action is taken on them.
- **ITC engine:** the enums `ITC_RULES`, `ITC_STATUTORY_STATUSES`, `ITC_MOVEMENT_KINDS`, `GSTR3B_TABLE4_LINES` exist but nothing writes them (needs migration and the rules text above).
- **Export shipping bill, port code and date:** no columns exist. Export invoices raise a warning; the portal accepts them without. Adding the fields needs a migration and bill-form changes.
- **Time of supply stamping**: forward-charge tax invoices and ordinary purchases are stamped (29 Nov). Reverse-charge documents, credit and debit notes are not: the s.12(3)/13(3) day limits are not in the rule set and a note takes its original's rate.
- **Bill of Entry in IMS** (advisory of 30.10.2025: accept or keep pending; no action is deemed acceptance): the app records IMS decisions for supplier records only. Needs the IMS JSON sample first.
- **A2 on the device:** the app takes GST rates by date from the downloaded rule sets (29 Nov). Not yet from them: the Rule 46 threshold, HSN digit rule and per-HSN rate warnings. It holds only today's and later versions, so a note against a bill older than the current version is checked on the phone against the fixed list (the server decides on upload). Estimates, sales orders and proforma use the fixed list on both sides.
- **Item UQC in the app:** the server stores `items.uqc` and derives a code from the unit; the item form has no UQC field (needs a drift column and sync).
- **Rule 46 threshold, GSTR-9 exemption and blocked-credit dates** still come from code constants, not the rule set.
- **Ledgers (fix later, as decided 14 Nov 2026).** Ledger files are imported by hand (JSON saved from the portal); fetching them through a GSP is not built. The seam is `LedgerSource` in `src/modules/gst/ledgers/ledger.service.ts`: a GSP fetcher is a second implementation returning the same `LedgerEntry` list, and nothing in the GSTR-9 engine changes. **Tax paid (GSTR-9 Table 9) is unknown, not zero, until the classification rules are filled in** (`data/gstn-ledger/classification-rules.json` starts empty because the supplied schemas do not say which description / discharge-type values mean what; each rule must record what it was checked against, and unmatched entries are counted and reported, never guessed). Credit reclaimed (6H) is read from the credit reversal ledger, whose keys name what each amount is, and is not affected.
- **GSTR-9:** not computed and left out of the file, so the portal keeps whatever is entered there: 4G1 (supplies by e-commerce operators), 4K / 4L / 5J / 5K and Tables 10-13 amendments, Tables 14-16 (differential tax, refunds and demands, composition and job-work supplies), 6A1 / 6A2, 6K-6M and 7F / 7G (transitional and ITC-01/02), the rule-wise reversals 7A-7D (known only as blocked credit and "other"), and 8C / 8E / 8F / 8H1. Table 8 is shown and exported to Excel but **not written to the JSON**: the Save schema's descriptions of its keys are copied from other rows. Late fee (9F) and interest (9E) are summed from GSTR-3B 5.1, which is itself not computed (above).
- **GSTR-9 for a composition dealer (GSTR-9A)** and for an ISD or e-commerce operator: refused or not covered. GSTR-9A is still prescribed by Rule 80(1), but every annual return is exempt up to ₹2 crore turnover (32/2023, 14/2024, 15/2025), and composition is capped at ₹1.5 crore (14/2019). It is optional in practice and will not be built.
- **Composition dealers have no return at all (Phase 1 scope).** CMP-08 was removed on 14 Nov 2026 (code, Reports row and migration 0049); creating any return period for a composition tenant is refused with a plain message. Composition billing (bill of supply, `tenants.composition_*`, `DEFAULT_COMPOSITION_RATES`) is unchanged. **Phase 2 (25 Nov 2026) brings GSTR-4 (annual) and CMP-08 (quarterly) back as P3**, as Excel/CA working papers with the 05/2026 table layout (separate s.9(5) row). This needs a new migration; 0049 stays as it is.
- **Phase 2: built 25-26 Nov 2026, open follow-ups** (what was built is in section 5, "Phase 2"):
  - **ITC:**
    - Rule 37A reversal from the September GSTR-2B Table 5 is not read yet (2B `itcrev` parsing waits for a real 2B sample).
    - Interest under s.50 on Rule 37 reversals is flagged, not computed.
    - The Rule 42(2) / 43 annual true-up is not computed.
    - IMS: warnings on pending decisions only (`IMS_FAQ_READING.md`); no deemed acceptance, date limits or 3B blocking until an official IMS document is held (section 1).
    - ITC-01 / 02 / 03 / 04 forms are not produced; the closing-stock statement gives the ITC-03 stock figures.
  - **Amendments:** nil (`nila`), HSN (`hsna`), advance (`ata`, `txpda`) and table 14A amendments are not written. GSTR-9 4K / 4L / 5J / 5K are not filled from amendments. An amendment's 3.2 (inter-State to unregistered) effect is not moved.
  - **E-commerce:**
    - **s.9(5) invoices.** They carry no tax, so table 14(b) shows the operator's tax only at the line rate; billed at 0% it shows none. A "tax payable by the operator" mode in the shared tax engine (TS and Dart) and the `tax_payable_by` CHECK would fix this.
    - **Marketplace report imports** wait for sample files (section 1).
    - **Table 14(a) JSON** follows the Save schema layout, not confirmed by a sample.
  - **Advances:**
    - Table 11 is shown in the Offline Tool's at / atadj CSV layout. It is not written to the portal JSON, because the Save schema's layout conflicts with the manual (section 1).
    - Refunds of an earlier period's advance are put with 11B, with a note.
  - **Composition:** GSTR-4 Table 7 (TDS/TCS) and Table 8 (interest, late fee) are not computed. CMP-08 interest is not computed. Both returns are Excel/CA only.
  - **Closing stock:** the s.29(5) "output tax on the goods" comparison is not computed. Stock without invoices is listed, not valued (Rule 44(3) needs a CA/CMA estimate).
  - **App:**
    - Hindi, Gujarati and Marathi texts for the Phase 2 screens were added on 26 Nov 2026 (69 strings each); like the rest of the GST wording, they need a native reader's review.
    - The IMS upload file is shared as a `.json` file (GSTR-2B statement screen, upload icon) named like the IMS utility's output. It was built from the utility's macros and has not been tried on the portal.
    - The amendment form edits one rate line; a multi-rate invoice is amended with one revised rate. It sends the tax as CGST/SGST, and the server moves it to IGST when the reported original was inter-State (`matchHeads`, fixed 26 Nov 2026).
- **Planned in the Phase 2 report, not built yet** (found by the completion check on 26 Nov 2026):
  - **Amendment snapshots:** filings and reopens are chained (0058) and a GSTR-1A links to its GSTR-1; amendments reported in a later GSTR-1 are not linked to the original.
    - **Line-level ITC.** ITC facts (`itc_use`, `blocked_credit_code`, category) are per purchase bill, so one bill cannot mix blocked and eligible items. Split such a purchase into two bills until then.
  - **Credit notes and s.34(2) (from 01.10.2025).** `credit_notes.recipient_itc_reversal_status` exists, but no return holds back a credit note's reduction until the buyer has reversed the ITC. The IMS "ITC reduction" decision is only exported.
  - **E-commerce operator list and s.9(5) by rule.** The operator GSTIN is typed per bill and the s.9(5) choice is the shop's tick. There is no operator master, and nothing decides s.9(5) from the service category (the 17/2017-CT(Rate) amendments are held, section 1b, but not encoded).
  - **Rule 88D reason codes:** 3B credit above 2B is a warning only. The DRC-01C reasons (Rule 37/37A reclaim, imports, earlier instalments) are not recorded against the difference.
- **API built, no app screen yet:**
  - `PATCH /v1/purchase-bills/:id/itc`: correct a bill's ITC facts after saving, until the credit is filed.
  - `POST /v1/gst/itc/statement-balances`: declare opening balances of the ECRRS and RCM statements, which the statement balance checks (GSTN advisory of 29.12.2025) need.
  - `POST /v1/payments/:id/allocations`: settle an invoice from a khata advance.
- **Phase 2 screens** (Amendments, Advances, Closing-stock credit, ITC history sheet, IMS decision, marketplace chip, purchase ITC fields) have not been run on a device and have no widget tests yet.
- **Phase 1 defects found by the Phase 2 audit: still open** (the fixed ones are in section 5, "P0 fixes"):
  - **2B amendment tables for bills of entry** (`impga`, `impgasez`, October 2025): the held 2B schema defines no records for them, so they are reported as unread. A real file is needed.
  - **Import bills can only be entered at 0%**: a purchase from an overseas supplier (no state) with a GST rate is refused ("Add this supplier's state"), so IGST on the bill of entry cannot be recorded on it.
  - **Supplier credit note reference**: `PATCH /v1/debit-notes/{id}/supplier-note` has no app screen.
  - **Thresholds**: B2CL and the ₹5 crore e-invoice threshold are in the rule set; RCM e-invoicing (from 01.01.2027, 04/2026) is not.
  - **App side:** there is still no "settle from advance" action on a khata receipt in the app (the API `POST /v1/payments/:id/allocations` exists). GST receipt vouchers are adjusted from the Advances screen.
- **Purchase register (GSTR-2 format):** no portal JSON exists (GSTR-2 has been suspended since 2017). It is a register for reconciliation, not a filing. Debit-note reasons are mapped to the nearest GSTR-2 reason; the mapping is listed in the file's issues.

## 3. Rules assumed, not verified

| Assumption | Where | Risk |
|---|---|---|
| Rate schedules are description-bound: every row naming a code (at any prefix length) and the residual row are candidates; the shop's choice is not verified against the description | `rule-set.ts` `ratesFor`, `data/gst-rules` | A correct rate is never flagged, but a wrong rate that some row of the heading carries is not flagged either |
| Services are encoded at heading level: any item rate of a SAC heading is a candidate; conditions (ITC, either/or) are text | `data/gst-rules` (11/2017, 12/2017) | Same as above for services |
| Where column (3) of a rate row was amended by word edits that could not be applied to the text, the entry keeps the old words with a note | `data/gst-rules` (1/2017, 2/2017 chains) | Wording only; codes and rates are applied |
| The app's units map to UQC codes by BillBanao's own alias list | `data/gst-rules/base.json` | A reviewer should confirm the aliases (e.g. `pc` = PCS) |
| 3B 4(D) pairing: `RUL` = reclaimed after reversal, `OTH` = ineligible under s.16(4)/PoS | `mappers/gstr3b-v2026.11.ts` | The schema only says "RUL / OTH"; the older form read RUL as s.17(5) |
| 3B Table 4: 4(A) holds all credit per books, ineligible credit comes out through 4(B)(1) | `gstr3b-engine.ts` | Matches how the portal pre-fills, but is a design choice |
| Reverse-charge purchases without a self-invoice fall in the month of the bill date | `returns.repository.ts`, `itc-engine.repository.ts` | From 01.11.2024 the RCM tax point is the self-invoice date (s.13(3)(c), Rule 47A). When a self-invoice exists its date is used (since 26 Nov 2026). Bills from a **registered** supplier under reverse charge, and unregistered ones before the self-invoice is issued, still use the bill date |
| Rule 43(1)(g) common credit for exempt supplies uses `Tm` | `domain/gst/itc-engine.ts` | The official formula reads `Te = (E/F) x Tr`, but 16/2020-CT omitted clause (f), which defined `Tr`, and left (g) unchanged. `Tm` (clause (e)) is the only per-period common-credit amount left. Confirm with a CBIC clarification if one exists |
| IMS rules (pending limits, deemed acceptance, 3B blocking) | ITC engine (Phase 2) | No official IMS manual or advisory in the repo; these checks ship as warnings only |
| s.9(5) is the shop's tick; no service category decides it | app and rule set | The 17/2017 chain is held in full but its categories have no SAC codes, so they are not encoded |
| Outward reverse-charge sales: placement in 3.1 not decided | `gstr3b-engine.ts` (warning) | Wrong figure in 3.1 if used |
| Exports are listed under HSN B2C | `gstr1-engine.ts` | Portal rule for exports in the B2B/B2C split not confirmed |
| B2CS rows may go negative after netting credit notes | `gstr1-engine.ts` (warning) | Portal acceptance not confirmed (the B2CS schema has no minimum on `txval`) |
| E-invoiced bills are left out of the portal file by default (the portal fills them from the IRP) | `gstr1-engine.ts` option | Table 8 and HSN still count them |
| `B2B_4F` / `CDNR_4F` section codes in the filing summary | not used | Meaning not documented in anything supplied |
| HSN quantity is rounded to two decimals | `mappers/gstr1-v2026.11.ts` (warning) | Schema takes two |
| GSTR-9 key-to-row pairing was checked against the Offline Tool v2.2 import code, and positive 4I/5H against its formulas (29 Nov), but no tool- or portal-generated file | `mappers/gstr9-v2026.11.ts`, registry `schema_checked_mapping_tool_checked` | Every export is still labelled DRAFT |
| GSTR-9 4B excludes outward reverse-charge supplies, which go to 5C | `gstr9-engine.ts` | Read from the Offline Tool labels; instructions not checked |
| GSTR-9 6B-6F are split from the credit each period's GSTR-3B claims (register only for returns stored without movements), by category, reverse charge, supplier registration, bill of entry and country; ineligible credit has lost its type and is shown as inputs | `gstr9-engine.ts` (`buildItcBreakdown`), warning `itc_type_assumed` | 6J (difference from the 3B total) flags any gap |
| GSTR-9 blocked credit (7E) is taken as all of GSTR-3B 4(B)(1); 4(B)(2) goes to 7H1 "other" | `gstr9-engine.ts` | Rules 37, 37A, 38, 39, 42, 43 are not split |
| GSTR-9 8A is credit marked available in imported GSTR-2B (reverse-charge rows excluded) | `gstr9.service.ts` | Not confirmed against 2B Table 3(I); 8G and 8H come from the same register rows, so 8I is zero |
| A GSTR-1 stored without e-invoiced invoices is recomputed for GSTR-9 | `gstr9.service.ts` (issue `period_recomputed`) | Recomputing means that month is not exactly the filed snapshot |
| A QRMP filer's GSTR-9 uses the four quarterly returns | `gstr9.service.ts` `returnPeriodKeys` | Not exercised against a real QRMP business |
| Official ledger schemas are used as published, with three relaxations: the cash schema's `required` list names `refNo` (the property is `ref_no`) and `igstbal`, `cgstbal`, `sgstbal`, `cessbal` inside `op_bal` / `cl_bal` (which define `igst`, `cgst`, `sgst`, `cess`), so those keys are dropped from `required`; free-text `pattern` violations are warnings; draft-04 meta-schema is registered | registry `ledger_cash`, `schema-store.ts` | A real file may differ from the schema in other ways; the first real file will show |
| The SAC report treats a code as a service when it starts with `99` or the HSN/SAC master lists it as a service; lines without a code are counted, not placed | `hsn-summary.ts` | No separate SAC return exists; this is an analysis view over Table 12 / Table 17 data |
| GSTR transaction reports and the HSN/SAC reports are worked out live from current documents, not snapshotted | `gst-reports.service.ts` | They do not replace preparing a return; a later bill changes them |

## 4. Environment and database

| Environment | Migrations | State |
|---|---|---|
| TEST | 0001-0059 applied. On 28 Nov two ledger rows (0050/0051) were renamed to 0056/0057 (same checksums, the files had been renumbered), then 0046, 0050, 0051 and 0058 applied; 0059 on 29 Nov (its checksum row updated once, after the grant line was appended). Rule sets: 37 versions published (revisions 1 and 2). Earlier history: 0049 narrows `gst_return_periods.return_type` to gstr1/gstr3b/gstr9 and stops (raises) if any cmp08 period exists; TEST and DEV had none on 14 Nov | Proper. 0047 widens `gst_return_periods.return_type` for GSTR-9; 0048 adds `gst_ledger_imports` and `gst_ledger_entries`. They were first numbered 0046 and 0047 and renamed because DEV already held a different `0046_import_mappings.sql` from other work; the TEST ledger rows were renumbered to match |
| DEV | 0001-0045 applied (13 Nov 2026). **0047 to 0059 are pending on DEV and were not applied; no rule set is published on DEV** (run `npm run gst:rules -- publish` after migrating). DEV also holds `0046_import_mappings.sql` (applied 14 Nov, from other work, not in this branch): when that branch merges, TEST will show it pending, and it applies out of order after 0047 and 0048 there | Proper. The preflight had 93 blocking rows (checksum-invalid GSTINs on 93 of 99 tenants, all created 26-28 Oct, names like "Catalogue Shop", holding 119 invoices). With approval, those 93 fixture tenants were backed up and removed, the preflight re-ran with 0 blocking rows, and 0037-0045 applied. 6 tenants remain |

DEV backup of the removed tenants: `D:/Projects/Khataapp/backups/dev_fixture_tenants_2026-11-13/` (one JSONL file per table plus `MANIFEST.json` with row counts and hashes). It holds customer data from those fixtures; keep it out of both git repos.

Other follow-ups:

- Integration suites against the remote TEST database are slow and sometimes time out (`gst-amendments` failed once at 225 s on 26 Nov 2026 and passed on re-run); re-run before treating a failure as real.
- Run the app on a device or emulator and walk the GST screens (not done; only analyze and unit/widget tests).
- Have the Hindi, Gujarati and Marathi GST wording reviewed by a native reader.
- `estimate_detail_test.dart` has 5 failures that look date-dependent and are unrelated to GST.
- The HSN master file leaves out 7 rows: the portal finds `040210` and not `40210`; do not call the official file defective.
- vitest only runs from a shell whose working folder has an uppercase drive letter (`cd "$(cygpath -m ...)"`) or from PowerShell.
- Nothing from this work is committed.
- The vendor utilities under `data/` (`gst_returns_offline_tool` with a 39 MB .exe, `IMS_Offline_Utility`, `GSTR_9_Offline_Utility`, `GSTR3B_Excel_Utility`, `ITC_01_Offline_v1.3`, `ITC_04_Offline_Utility`) are already tracked in git; no code reads them. Untracking them (`git rm --cached` + `.gitignore`) is your decision.
- Housekeeping, all your call:
  - `data/gst_offline_tool/` is a byte-identical copy of `data/gst_returns_offline_tool/`.
  - `docs/gst/notification/` (root) still holds copies of `corri-noti-centraltax5-19112026.pdf`, `notfctn_06_CT_En.pdf` and `notfctn_07_CT_En.pdf`, which are also in `notification/2026/`.
  - `docs/gst/notification/grep.exe.stackdump` is a crash dump from a search tool and can be deleted.
  - `docs/gst/notification/2017/download.pdf` is 66/2017-CT and `download-1.pdf` is 17/2017-CT (a 2017 rules amendment, not the rate notification); renaming them would help.
- `src/modules/delivery-challans/delivery-challans.service.ts` has an unused import (`randomUUID`) that fails `npm run lint`; not part of the GST work and left alone.
- The Dockerfile now also copies `data/gstn-ledger` (ledger schemas and the classification rules); rebuild the image before deploying.
- GSTR-9 prepare reads a whole year (about 10 queries per period that was never prepared). It was brought down by reading the year's documents once; on a slow remote database a first prepare still takes tens of seconds.
- A ledger file is sent as the request body (no upload step); a very large file is refused by the body limit.
- Not yet run on a device after the 14 Nov navigation fix: open GSTR-1, GSTR-3B and GSTR-2B from the GST reports list and press "New return" / upload / open a row.

## 5. Done (for reference)

- **2/2019-CT(Rate), composition for service providers under s.10(2A)** (closed 1 Dec 2026; was optional in section 1): the text is held at `data/CBIC/02-2019-CTR-eng.pdf` and has a rule file (`data/gst-rules/notifications/2019-04-01-02-2019-ctr.json`), but that file is `deferred`: its rates and conditions are **not encoded**, so no composition eligibility check for services rests on it yet.
- **Second data batch (29 Nov 2026)**, published on TEST as new revisions:
  - The five 2017 corrigenda to 1/2017 and 2/2017 (inserts Sch. I S.No. 103A, II 16A, IV 163A; corrects codes). All applied; 30.06.2017 item (ii) is Sch. III S.No. 42 (nitrogenous fertilisers).
  - 4/2020, 4/2024 and 18/2025-CT(R). **Fixed:** 12/2017 S.Nos. 19A and 19B were still exempt today; they lapse after 30.09.2022.
  - E-invoice turnover thresholds from 01.10.2020 (13/2020 and its amendments) and the HSN digit threshold from 01.04.2021 (78/2020).
  - **Compensation cess ends 31.01.2026:** new invoices and purchase bills dated later are refused if they charge it; the app blocks such a bill and names the item, whose cess can be removed on the item screen. Credit and debit notes are not checked, so an old charge can be reversed.
- **Completion pass (28-29 Nov 2026).** Backend and app, not committed.
  - **Rule data:** goods rates and exemptions from 01.07.2017 (1/2017 + 31 amendments, 2/2017 + 15, 9/2025 + corrigendum, 19/2025, 1/2026, 02/2026, 10/2025 + 03/2026), services at heading level (11/2017 + 27, 12/2017 + 25), reverse-charge goods (4/2017 chain), B2CL (Rule 59(4), 12/2024) and e-invoice (10/2023) thresholds, UQC list (GSTR-9 tool). Published on TEST.
  - **Rule sets on the phone:** the app lists versions, downloads `/rule-sets/{version}` for today and later after a sync, and totals bills, purchases and notes offline with the rates of their date (`lib/core/gst/gst_rates.dart`).
  - **Applied by date:** bills, purchases and notes check rates against the rule set of their date (notes use the original's); items accept any rate ever notified; GSTR-1 B2CL uses the document's date; the server never loads a whole version (about 1 MB each). `GET /v1/gst/rule-sets` lists versions without content; `/rule-sets/{version}` serves one.
  - **UQC:** lines store the code (`uqc`), items can set their own; older lines derive it from the unit when a return is prepared. No more `OTH` for mapped units.
  - **Reopen a filed return** (0058): owner only, OTP and reason; refused while a later or dependent return, a filed GSTR-9 or an amendment relies on it; snapshot kept, ITC movements voided, lock lowered with an audited event. App button and dialog.
  - **GSTR-2B:** bills of entry matched to import bills; suppliers' credit notes to debit notes (supplier note number, 0058/0059); debit notes and ISD counted, not "missing in books".
  - **IMS:** `IMS_FAQ_READING.md`; warnings on pending decisions.
  - **GSTR-9:** key pairing and signs checked against the Offline Tool's code.
  - **Stamping:** tax point and rule-set version on forward-charge tax invoices and ordinary purchases.
  - **Held bills** keep reverse charge (app).

- **Phase 2 (25-26 Nov 2026).** Backend and app, not committed. Design and law: `GST_PHASE2_GAP_ANALYSIS.md`.
  - **ITC engine (A7)**, migration 0051.
    - `domain/gst/itc-engine.ts` (pure). Credit only to the extent it is in GSTR-2B (s.16(2)(aa)). Months without an imported 2B follow the books, with the warning `itc_without_2b`.
    - Goods received and the last lot (s.16(2)(b)); the s.16(4) limit to 4(D)(2); 2B "not available" to 4(D)(2).
    - s.17(5) and exclusive exempt / non-business use: claimed and reversed in 4(B)(1).
    - Rule 42 D1/D2 and Rule 43 Te monthly, with `Tm` assumed.
    - Rule 37: reverse after 180 days in 4(B)(2), reclaim on payment in 4(A)(5) and 4(D)(1).
    - Reverse charge in 4(A)(2)/(3), with tax from the line rates; imports with a bill of entry in 4(A)(1).
    - Unfiled earlier returns are simulated so credit is never claimed twice.
    - Filing a GSTR-3B writes append-only `itc_movements`; returns filed before the engine are left as filed.
    - Checks on the two statements (GSTN advisory of 29.12.2025): the ECRRS balance (declared plus movements) going negative, and RCM credit above RCM tax paid.
    - **Purchase bills:** `itcUse`, `blockedCreditCode`, receipt dates, `receiptComplete` and bill of entry. `PATCH /v1/purchase-bills/:id/itc` corrects them until the credit is filed.
    - **`/v1/gst/itc`:** RCM self-invoices (Rule 47A, `SI/yyyy/n`; the date sets the RCM time of supply in 3.1(d) and 4(A), Table 13 nature 2), IMS decisions with the IMS Offline Utility v2.0 upload JSON, ECRRS / RCM statement balances, and each register entry's movements.
  - **Amendments and GSTR-1A (A6)**, migration 0052.
    - `gst_amendments`: the original is taken from the filed GSTR-1 snapshot.
    - Routes: `gstr1a` (same period, before 3B, no GSTIN change) and `later_gstr1` (9A/9C/10, s.37(3) limit).
    - The mapper writes `b2ba`, `b2cla`, `b2csa`, `cdnra`, `cdnura` and `expa`, schema-validated.
    - GSTR-3B adds each amendment's difference to 3.1.
    - GSTR-1A return type: documents added after filing plus 1A amendments, Excel/CA only.
  - **E-commerce**, migration 0053.
    - `eco_liability` (`tcs_s52` or `s9_5`) on invoices and credit notes; invoices accept `ecoLiability`. A s.9(5) invoice must carry no tax.
    - Table 14 (`supeco`) in GSTR-1, with s.9(5) supplies taken out of tables 4-8.
    - GSTR-3B 3.1.1(ii); GSTR-9 5C1.
  - **Advances**, migration 0054.
    - Receipt vouchers (Rule 50: tax-inclusive, 18% when the rate is unknown, inter-State when the nature is unknown, no tax on goods) and refund vouchers (Rule 51), each numbered `RV/yyyy/n` and `RF/yyyy/n`. Adjustment against invoices.
    - GSTR-1 table 11A/11B sheets; 3.1(a) adds 11A tax and takes off 11B tax; Table 13 natures 6 and 8; GSTR-9 4F.
  - **Composition**, migration 0055.
    - CMP-08 (quarterly, 05/2026 Table 3 rows including 1(b) for s.9(5)) and GSTR-4 (annual Tables 4, 5, 6), Excel/CA only.
    - A composition dealer can open only these; a regular dealer cannot.
  - **Closing-stock ITC** (`GET /v1/gst/closing-stock-itc`): Rule 44 inputs matched to the latest invoices, stock without invoices listed, capital goods at remaining months over 60. For GSTR-10, REG-16 Table 10 and ITC-03.
  - **App:**
    - GST hub: Amendments, Advances (receipt vouchers: issue, adjust, refund, cancel) and Closing-stock credit.
    - Return types GSTR-1A, CMP-08 and GSTR-4.
    - The ITC register row shows credit history and the RCM self-invoice action. The 2B statement row records an IMS decision.
    - The bill screen has a marketplace chip (operator GSTIN, s.9(5)); the bill detail has "Amend a filed invoice".
    - The purchase bill form has the ITC fields.
  - **Tests:** unit `itc-engine`, `amendments`, `advances`, `ecommerce`, `closing-stock`, plus payload-export schema cases for the amendment sections and `supeco`. Integration `gst-itc`, `gst-amendments`, `gst-advances`, `gst-composition` against TEST.

- **P0 fixes from the Phase 2 audit (25 Nov 2026).** Backend only, not committed.
  - **Filed returns are immutable and lock the period** (migration 0050). A trigger refuses any change to a filed `gst_return_periods` row's status, workings, totals, prepared/filed fields or ARN, and refuses deleting it, for every role (reopen will need `app.gst_reopen_period`, not built). Filing a GSTR-1 or GSTR-3B calls `app.record_gst_period_lock`: an append-only `gst_period_lock_events` row, `gstr1_locked_through` / `gstr3b_locked_through` raised, `lock_epoch` bumped.
  - **Purchase bills and debit notes can't be voided once their credit is in a filed GSTR-3B** (`gstr3bFiledForItc` in `filing-state.ts`, error `CORRECTION_NOT_ALLOWED`).
  - **ITC register GSTIN** comes from the document's resolved registration (never ''), and the backfill only takes bills of the GSTIN being prepared.
  - **GSTIN filters** on `inwardReverseCharge`, `inwardExempt` and the 2B `bookInvoices` (which also leaves out bills of entry). The 2B matcher only pairs invoice rows with bills.
  - **B2CL threshold** is ₹2.5 lakh up to 31.07.2024 and ₹1 lakh from 01.08.2024 (`b2clThresholdPaise`, Rule 59(4) / 12/2024); the GSTR-1 engine uses the document date (original invoice's date for notes).
  - **Obligation warnings on prepare** (`domain/gst/filing-obligations.ts`): `return_time_barred` past three years from the standard due date (s.37(5), 39(11), 44(2)); `gstr9_optional` / `gstr9_obligation_unknown` against the ₹2 crore exemption (32/2023, 14/2024, 15/2025) using `entity_turnover_by_fy`.
  - **Invoices take `salesChannel` / `ecoGstin`** (create API, read API, OpenAPI); a marketplace sale without the operator GSTIN is refused with 422. Credit notes inherit both from their invoice.
  - **`POST /v1/payments/:id/allocations`** settles invoices from the unallocated part of a khata receipt (no ledger entry; audited as `payment.allocated`).
  - Tests: unit `filing-obligations.test.ts` and a B2CL-by-date case in `returns-engine.test.ts`; integration in `gst-returns.test.ts` (lock and immutability, marketplace sale) and `billing.test.ts` (advance allocation). The unit suite (539) passes. gst-returns, gst-gstr9, gst-corrections, gst-supply, billing and proforma-invoices pass against TEST. The only failure is the known `sync-purchases` "pays a bill" case, which isn't GST.

- **Phase 1 scope cleanup (14 Nov 2026).** Audit report: `~/.claude/plans/pasted-content-id-cf7c-billbanao-serene-coral.md`. The Reports tab's GST section ("GST reports") now lists exactly GSTR-1, GSTR-2B, GSTR-3B, GST Transaction Report, GSTR-9, Sales Summary by HSN and SAC Report, each with its own screen (GSTR-1/3B open the return periods filtered by type; GSTR-2B opens the 2B import and match screen). Removed: the pre-engine live-SQL reports in `reports/queries/compliance.ts` (GSTR-1 B2B/B2C/CDN/HSN/Nil/Bills Issued, GSTR-3B summary, 2B reconciliation list, ITC register list, CMP-08 turnover), which could disagree with the prepared returns (they missed sales debit notes and counted purchase debit notes in Table 13); CMP-08 end to end; dead `gst.repository` queries. Kept as supporting: the ITC register (More → GST Filing), adjustment notes, ledgers, `hsn_master`, rule sets, reserved schema. (The audit report path is a local planning file on the main dev PC, not in the repo; this section and `GST_DEVELOPER_GUIDE.md` carry its conclusions.) Tests after the cleanup: backend 528 unit and all 7 GST integration files (76 tests) against TEST; Flutter GST, reports and app-routing tests pass.
- **Crash fix: GST pages opened from the GST reports list (14 Nov 2026).** The GST reports routes (`/report-gst/...`) sit outside the tab shell, and pushing a `/more/gst/...` page from them built the shell twice and failed with "A GlobalKey was used multiple times" (seen on GSTR-3B "New return"; the same applied to opening a period, saving a new one, GSTR-2B upload/open and GSTR-9 "open period"). Fix: twin routes `/report-gst/periods/new`, `/report-gst/periods/:id`, `/report-gst/statements/new`, `/report-gst/statements/:id`, and the helpers `Routes.gstPeriodNewFor`, `gstPeriodPathFor`, `gstStatementNewFor`, `gstStatementPathFor` in `flutter-app/lib/app/router.dart`, which pick the route matching where the screen was opened. Regression test: `flutter-app/test/app/gst_reports_nav_test.dart` (real router).

- Neutral return model, line-level GSTR-1 and GSTR-3B engines, versioned mappers with `data/gstn-schemas/registry.json`.
- GSTR-1 (official Save schema) and GSTR-3B (official Save schema) portal JSON, checked against the schemas.
- GSTR-2B parser rewritten to the official field names; credit per books against 2B in the 3B workings.
- Excel, CA package (in-app download), PDF built on the device, all from the same stored tables.
- Flutter tables, summary, issues tab; Hindi, Gujarati and Marathi text.
- Integration test `tests/integration/gst-returns.test.ts` (9 tests against TEST), 453 unit tests.
- **GST reports (14 Nov 2026).** GSTR transaction report (GSTR-1 sales, GSTR-1 credit/debit notes, GSTR-2 purchases and credit/debit notes in the official GSTR-2 offline layout) with the Excel Options sheet (open, share, export); GSTR-9 as a saved financial-year return (prepare, tables, Excel, CA package, draft JSON, mark filed); Sales Summary by HSN; SAC report; ledger import (credit reversal ledger feeding 6H; cash and liability stored, paid awaiting rules). All four sat in the Reports tab under Compliance (since the Phase 1 cleanup above, the group is "GST reports" and holds all seven Phase 1 entries). HSN accumulation is shared by GSTR-1 Table 12, the HSN report, the SAC report and GSTR-9 Tables 17/18. Tests: unit (purchase register, HSN/SAC, GSTR-9 engine and mapper, ledger parsers, rules and summary), integration `gst-reports`, `gst-gstr9`, `gst-ledgers` against TEST, and widget tests for the Excel Options sheet, table report, GSTR-9 and ledger card.
