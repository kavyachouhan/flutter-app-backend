# GST Backend Maintainability Audit

## Summary

Verdict: **partly ready.** A rate notification or a new GSTN return schema is a data change today. Most other kinds of legal change still need a code change, a release, and often a second change in the Flutter app's Dart copy of the rules.

The design is right. Rules are written as one file per notification, combined into dated snapshots, published as immutable versions, and stamped on each bill. Return formats are versioned by period. The gaps are in what has not yet been moved onto that design:

- **5 rule types are defined in the rule set but nothing in production reads them.** One is the per-HSN rate check, so the server accepts any notified rate on any HSN.
- **22 legal figures, deadlines, lists and wordings are fixed in code without date ranges.** Examples: s.16(4), Rule 37, Rule 42, Rule 43, the Rule 46 threshold, return due dates, the GSTR-9 exemption and the s.17(5) clauses. A change to one of them rewrites history for past periods.
- **Return layouts are not dated.** The GSTR-9, CMP-08 and GSTR-3B builders produce one layout for every period, even where a notification changed the form from a given date.
- **Publishing and checking are manual.** CI does not run the rule-file check. Rules are published from a developer machine with no approval step, withdraw command or audit record.

Of the 14 kinds of legal change listed in the change-effort table below, **3 are data-only today** (rate notifications, rate corrigenda, and the B2CL, e-invoice and HSN-digit thresholds). After the roadmap's first two phases, 12 would be. The two left, a new GSTN schema and a change to a return's tables, stay small code changes dated by period.

## Scope and method

The audit covers the GST backend in `flutter-app-backend` on 2 December 2026. The question it answers: how much effort does a new notification, circular or rule change cost? No code was changed.

- **Read in full:** the rule engine (`domain/gst/rule-set.ts`, `rule-set-compose.ts`), the publisher (`db/gst/rule-files.ts`, `rules-cli.ts`), the server rule provider and tax-point stamp, the rules README, the enums, ITC, amendments, filing obligations, GSTR-1 table classification, invoice rules (Rule 46), e-invoice and HSN applicability, time of supply, advances, IMS warnings, the return-format registry and schema store, the GST routes and the CI workflow.
- **Read in part, then searched for hard-coded dates, amounts, rates and notification numbers:** the GSTR-1, 3B and 9 engines, the composition engine, HSN summary, reconciliation, 2B parsing, ledgers, all GST services and repositories, the migrations and the Dart copy of the rules (`packages/khata_domain/lib/src/gst`).
- **Verified, not assumed:** every "nothing reads this" finding was checked by searching for production callers, with tests excluded. Every "has no data" finding was checked by counting entries in `data/gst-rules`.

Severity:

| Level | Meaning |
| --- | --- |
| High | A common kind of legal change needs a code release, or the data looks enforced but is not |
| Medium | A less frequent change is costly, or a change is hard to trace or undo |
| Low | Production hygiene with little effect on how often law changes cost a release |

## How the GST backend handles law today

There are two versioned paths, and one bypass. A notification becomes a dated, immutable rule version that the server and devices both read, and each bill records the version it used. Return formats follow a second path: a registry picks a mapper by return period and checks its output against the official schema.

&#91;embedded content: GST rules and return formats · 12 parts, 4 gaps\]

The calculations take some inputs from the rule provider and many from code. Everything that comes from code (H2) or from an undated return engine (H3) changes for all periods at once.

## Strengths to keep

These are the parts every fix below should extend, not replace.

1. **The law is written the way it is amended.** Each notification is its own file with `add`, `end` and `correct`, and carries a source PDF, a verification status and a treatment (`encoded`, `no_rule_impact` or `deferred`, the last two with a reason). 223 files cover 01.07.2017 to 01.11.2026: 110 encoded, 30 with no rule impact, 83 deferred.
2. **History is never rewritten.** Each version is a complete snapshot for its date. A published revision is immutable, and a fix becomes a new revision. Sales and purchases record `rule_set_version`, so a later notification never changes an issued bill.
3. **The `check` command catches mistakes before publishing.** It fails when a PDF in `data/CBIC` has no rule file, when an entry is ended or corrected by an unknown id, or when two thresholds overlap. A rate resting only on secondary sources cannot be published.
4. **Return formats are versioned by period.** `data/gstn-schemas/registry.json` picks a mapper for each return period. Output is checked against the official GSTN schema with ajv, and each export carries a SHA-256 fingerprint of the schemas used. Overlapping or missing coverage is refused, not guessed.
5. **Domain code is pure and explains the law.** Calculation modules take facts and return results without touching the database or the clock. Comments cite the section, rule or notification behind each decision.
6. **The server reads only what it needs.** The rule provider keeps the version list and thresholds in memory, checks for a new publication every 5 minutes, and fetches one version's rates on demand. It never loads a whole \~1 MB version.
7. **Shared enums and contract vectors.** Enum values are defined once and drive the zod validators. JSON vectors in `contracts/` prove the TypeScript and Dart copies give the same answers.
8. **Gaps are stated rather than hidden.** Unbuilt return sections are refused or flagged, never silently zero. `GST_PENDING.md` lists every assumption made.

## High-severity findings

Five findings each mean a common legal change needs a release, or that data looks enforced when it is not.

### H1. Five rule types are defined but nothing in production reads them

The rule set has places for these rules, and the README describes them as data-driven. A search for production callers (tests excluded) finds none.

| Rule set part | Read in production? | Entries in data | What it means today |
| --- | --- | --- | --- |
| `checkLineRate()`: is this rate right for this HSN? | No | 4,068 rate entries | The server checks only that a rate is notified on the date. 18% on an HSN notified at 5% passes |
| `validationRules` and `validationEnforcement()` | No | 0 | The README says switching warn and block is a data change. It is not |
| `blockedCredits` | No | 0 | s.17(5) clauses are a code enum and a database CHECK instead (see H2) |
| `einvoiceExclusions` and `einvoiceApplicability()` | No; the function is never called | 0 | Exempt-entity e-invoice logic is untested in production |
| `ewbIntraStateThresholds` | No | 0 | No state e-way bill limits |
| `stateCodes` in `base.json` | Not applicable | Empty list | UTGST states are a code list (see H2) |

**Impact.** After a rate notification, publishing the file changes only which rates are allowed at all. It does not stop a wrong rate on a specific HSN. Rules that look switchable by data are not.

**Fix.** Call `checkLineRate` when sales, purchases and notes are saved. Return the result as a warning, with warn or block read from `validationRules`. Either use the other parts or remove them, and correct the README.

### H2. 22 legal values are fixed in code without dates

Each of these needs a release when the law changes. None has a date range, so changing one also changes the answer for past periods. The full list is in the appendix. The ones that change most often:

- **Return due dates** (`filing-obligations.ts:71`). The day of the month is in code. **Due-date extensions are not supported at all**, and they are among the most frequent notifications. QRMP's 22nd and 24th by state group are merged into the 24th.
- **The s.16(4) deadline** (`itc-engine.ts:235`). It always uses the October return of the next financial year. For FY 2020-21 and earlier the limit was the September return. s.16(5) and (6), inserted by Finance Act 2024 with effect from 01.07.2017, give other dates again.
- **The s.37(3) amendment deadline** (`amendments.ts:116`) calls the s.16(4) function. Changing one section silently changes the other.
- **Rule 37's 180 days, Rule 42's 5% and Rule 43's 60 months** (`itc-engine.ts:243, 456, 475`).
- **The Rule 46 ₹50,000 threshold** (`invoice-supply.ts:289`) is read from a code constant. The rule file `2017-07-01-cgst-rule-46.json` and the threshold key `rule46_unregistered_taxable` already exist, so code and data can disagree without anyone noticing.
- **s.17(5) clauses** are listed in `itc-engine.ts:47`, the zod schemas and a database CHECK (`0057_itc_engine.sql:35`). A Finance Act change needs code and a migration.
- **The GSTR-9 ₹2 crore exemption** (`filing-obligations.ts:24-36`). Each new financial year's notification needs a new branch in code.
- **Duplicate copies of figures already in the rule set.** B2CL (`classify.ts:49-55`), HSN six digits (`hsn-rule.ts`) and the `GST_ALLOWED_RATES` setting are fallbacks. `classifyOutward` never receives the rule sets, so it always uses the code figures.

**Fix.** Move each figure into dated rule data: new threshold keys, plus a `deadlines` collection and a `dueDates` and extensions collection (roadmap phase 2).

### H3. Return layouts are not dated

The registry dates the JSON *format*. The engines that decide what goes in each table are not dated. All registry entries have `effectiveFrom: null`, so one layout serves every period.

- **GSTR-9.** Notification 13/2025 changed Tables 6, 7, 8 and 9 for FY 2024-25 onwards. The engine produces one layout for every year.
- **CMP-08.** Table 3 as substituted by 05/2026 (from 01.11.2026) is used for every quarter, including earlier ones.
- **HSN in GSTR-1.** The B2B and B2C split applies from the May 2025 period, but the summary always splits.

**Impact.** Preparing a return for an earlier period, which happens with GSTR-9 and late filings, produces the new layout. Each future form change makes this worse.

**Fix.** Give each engine a version picked by period, as the mappers already are. Add date bounds to the registry entries.

### H4. Rule logic in code must be changed twice, and CI does not check the rule files

Place of supply, time of supply, invoice rules, e-invoice and HSN rules, rule-set evaluation and corrections exist in TypeScript and again in Dart (`packages/khata_domain/lib/src/gst`, 9 files). Contract vectors cover them, but each change is two changes.

CI (`.github/workflows/ci.yml`) runs typecheck, lint, format, unit and integration tests. It does **not** run `npm run gst:rules -- check`. A rule file that fails the check can be merged and is caught only when someone publishes by hand.

**Fix.** Add the check to CI. Moving the figures from H2 into data also reduces how often both languages must change.

### H5. Publishing rules has no controls

- `npm run gst:rules -- publish` runs from a developer machine with `--env-file=.env.development`, using the migration database user.
- There is no reviewer step. `published_by` records only the database role, not a person.
- The table allows a `withdrawn` status, but the CLI has no `withdraw` command.
- Publishing writes only to the console: no audit row, log line, metric or alert.

**Impact.** Rules decide the tax on every bill, yet changing them has fewer controls than an ordinary code deploy.

**Fix.** Publish from a CI job with a required approval. Record the approver and the git commit on the version row. Add `withdraw` and `diff` commands, and log each publish as an audit event.

## Medium-severity findings

These make less frequent changes costly, or make a change hard to trace or undo.

### M1. Backdated notifications have no impact report

GST law is often amended from an earlier date; s.16(5) runs from 01.07.2017. Encoding such a notification creates a new revision for that date, which is correct. But nothing lists the issued documents and filed periods computed under the revision it replaced, or shows what changed between the two revisions.

**Fix.** Add `gst:rules -- diff <version>` (entries added, ended or changed) and `gst:rules -- impact <version>` (counts of documents and filed periods stamped with the replaced revision, per tenant).

### M2. Filed-return snapshots do not record what computed them

`gst_return_snapshots` stores the workings, totals and ARN. It does not store the rule-set versions in force, the engine version, the mapper id or the schema fingerprint. The export response carries the mapper id and schema hash, but they are not saved.

**Impact.** After a rule or layout change, nobody can tell which rules produced a filed return.

**Fix.** Add those four values to the snapshot and to the export record.

### M3. Only some documents record their rule version

`taxPointStamp` stamps forward-charge sales and ordinary purchases. Reverse-charge documents are left unstamped, because their day limits are not yet in the rule set. Credit notes, debit notes and adjustment notes never record a rule version: only the invoice and purchase modules call the stamp.

**Fix.** Stamp every tax document. Where the tax point cannot be resolved yet, stamp the rule version with provision `override` or a new `unresolved` value.

### M4. Corrections only work on rate entries

`correct` can change code prefixes, description and end date of `taxRates`. A corrigendum to a threshold, an RCM category or a rate's percentage must end the entry and add a new one. The new entry has a new id, so later notifications that end the old id break.

**Fix.** Allow `correct` on every collection and on every field, with `check` listing each correction.

### M5. Some legal changes cannot be expressed in the rule format yet

83 notification files are `deferred`. The largest group is reverse charge on services (13/2017 chain) and s.9(5) e-commerce services (17/2017 chain). Their categories are described in words, not SAC codes, and the format has no rule type for that.

**Fix.** Add a description-based category type that the user picks and the rule set dates. This is one code change, after which these chains become data.

### M6. Adding an enum value touches about five places

A new supply scenario, ITC rule or treatment must be added to `enums.ts`, `enums.dart`, the SQL CHECK constraints (in up to six migrations), the architecture freeze document and the vectors. Nothing checks that the SQL lists match `enums.ts`.

**Fix.** Add a test that reads each CHECK constraint from the database and compares it with the enum. Keep a written checklist for adding a value.

### M7. Three sources for the allowed-rate list

Rates come from the published rule set, the `GST_ALLOWED_RATES` environment setting and, for B2CL and HSN, code constants. The setting is used when no rule set is published and, for catalogue items, before the rule set is consulted. A server with an old setting accepts a rate the law has withdrawn.

**Fix.** In production, refuse to start with no published rule set, and keep the setting for tests and local use only.

## Low-severity findings

These are production-practice gaps. They matter, but they rarely decide whether a law change needs a release.

| # | Area | Finding | Fix |
| --- | --- | --- | --- |
| L1 | Legal wording | The zero-rated endorsement text (`invoice-rules.ts:113`) and composition declarations are written in code. A change in wording needs a release | Move statutory wording into `base.json` or a dated collection |
| L2 | Caching | `GET /gst/rule-sets/:version` returns about 1 MB that never changes, with no `Cache-Control` or ETag. `content_sha256` is already stored | Send `Cache-Control: public, max-age=31536000, immutable` and `ETag: content_sha256` |
| L3 | Caching | `GET /gst/hsn-master` reads about 22,000 rows from the database on every call when the device's version differs | Cache the payload per `source_version` in memory, with an ETag |
| L4 | Observability | Only 4 of the GST modules create a logger. Rule-set publication, export refusals and lapsing credit produce no structured log or metric | Log publish, withdraw and export-refused events. Count rule-set selections that fail with `RULE_SET_UNAVAILABLE` |
| L5 | Fail-safe | With no rule set published, the server silently falls back to configured rates and code thresholds and logs one warning | Fail startup in production (see M7) and expose rule-set health on the health endpoint |
| L6 | Hard-coded dates in warnings | `IMS_PENDING_CHANGE_PERIOD = '2025-10'` (`ims-warnings.ts:9`) is a constant. The next IMS change needs a release | Move it into a dated validation rule once H1 is fixed |
| L7 | Documentation | The rules README says warn and block are data, which H1 shows is not so. It also describes a corrections process that covers only rates | Correct the README when H1 and M4 are fixed |

Already in place and worth keeping: GST routes sit behind a per-tenant rate limit and `requirePermission('gst:read' / 'gst:manage')`, inputs are validated with zod, writes run in transactions, filed returns are append-only snapshots with audited reopens, and GSTIN validation is shared between SQL and TypeScript.

## Change-effort matrix

Of 14 common kinds of legal change, 3 are data-only today. After roadmap phases 1 and 2, 12 would be. The two left are a new GSTN schema and a change to a return's tables. They stay code changes, but small ones dated by period.

| Kind of change | How often | Today | After phases 1-2 |
| --- | --- | --- | --- |
| Rate notification for an HSN or SAC | Several a year | Data file and publish, but per-HSN rate is not enforced (H1) | Data, enforced |
| Corrigendum to a rate entry | Often | Data | Data |
| New GSTN return schema | Yearly or more | New mapper and registry line | Same |
| Due-date extension | Many a year | **Not supported** | Data |
| B2CL, e-invoice or HSN-digit threshold | Every few years | Data, but code fallbacks exist | Data |
| Rule 46 threshold | Rare | Code, although the data exists | Data |
| GSTR-9 exemption for a new year | Yearly | Code | Data |
| s.16(4) or s.37(3) deadline | Every few years, often backdated | Code, no dates | Data |
| Rule 37, 42 or 43 figure | Rare | Code | Data |
| s.17(5) clause | Finance Act | Code, migration, schemas | Data |
| Switch a check between warn and block | Often | Code | Data |
| Corrigendum to a threshold or RCM category | Occasional | End and re-add, ids change | Data |
| Change to a return's tables | Yearly | Code, all periods change (H3) | Still all periods; dated in phase 3 |
| New RCM or s.9(5) category | Occasional | Needs a new rule type (M5) | Data after M5 |

The "How often" column is an estimate from the notification history in `data/gst-rules` and `docs/gst/notification`, not a measured rate.

## Roadmap

Do phase 1 first: it is small and stops wrong data from reaching production. Phase 2 moves most of the remaining law into data. Efforts are rough engineering days for one developer familiar with the module, including tests and the Dart copy where needed.

### Phase 1: make what exists safe (about 5 days)

| Step | Fixes | Effort |
| --- | --- | --- |
| Run `gst:rules -- check` in CI | H4 | 0.5 day |
| Read the Rule 46 threshold from the rule set; pass rule sets into `classifyOutward`; remove the B2CL and HSN code fallbacks or keep them only behind an equality test | H2, M7 | 1 day |
| Call `checkLineRate` on sales, purchases and notes, as a warning | H1 | 1.5 days |
| Refuse to start in production without a published rule set; report rule-set health | M7, L5 | 0.5 day |
| Add `withdraw` and `diff` commands; log every publish | H5, M1, L4 | 1 day |
| Correct the rules README | L7 | 0.5 day |

### Phase 2: move law into dated data (about 12 days)

| Step | Fixes | Effort |
| --- | --- | --- |
| New threshold keys: `rule37_payment_days`, `rule42_d2_percent`, `rule43_life_months`, `rule50_default_rate`, `annual_return_exempt_aato` | H2 | 2 days |
| A `deadlines` collection for s.16(4) and s.37(3), each with its own date range; separate the two functions | H2 | 2 days |
| `dueDates` and `dueDateExtensions` collections, by return, period range and QRMP state group | H2 | 3 days |
| Make `validationRules` the source of warn and block for portal checks and the IMS period | H1, L6 | 1 day |
| Move s.17(5) clauses to `blockedCredits`; drop the database CHECK in favour of validation against the rule set | H2 | 1.5 days |
| Fill `stateCodes`; derive UTGST from it | H1, H2 | 0.5 day |
| Allow `correct` on every collection | M4 | 1 day |
| Description-based category type for reverse-charge services and s.9(5) | M5 | 1 day, then data entry |

### Phase 3: traceability and operations (about 8 days)

| Step | Fixes | Effort |
| --- | --- | --- |
| Engine versions picked by period, like the mappers; date the registry entries | H3 | 4 days |
| Record rule versions, engine version, mapper id and schema hash on snapshots and exports | M2 | 1 day |
| Stamp every tax document, including notes and reverse charge | M3 | 1 day |
| Publish from CI with a required approver; record approver and commit; `impact` command | H5, M1 | 1.5 days |
| Enum-to-CHECK consistency test; immutable cache headers; HSN master cache | M6, L2, L3 | 0.5 day |

A working rule for after phase 2: any new legal figure, list or deadline goes into the rule set with a date range. If it cannot, the pull request explains why.

## Appendix: legal values fixed in code

Every legal figure, list, date or text found in code rather than in the rule set, as of 2 December 2026. Paths are under `flutter-app-backend/src/`. The unused rule-set parts are listed in H1.

| Value | Law | Location | Also in rule data? | Phase |
| --- | --- | --- | --- | --- |
| Return due days (11th, 13th, 20th, 24th, 18th, 30 June, 31 Dec) | s.37, s.39, Rules 59, 61, 62, 80 | `domain/gst/filing-obligations.ts:71` | No | 2 |
| Three-year filing bar | s.37(5), s.39(11), s.44(2) | `domain/gst/filing-obligations.ts`, `timeBarredFrom` | No | 2 |
| GSTR-9 exemption ₹2 crore and notification per year | s.44 notifications | `domain/gst/filing-obligations.ts:24, 35` | No | 2 |
| Last ITC claim period (October return) | s.16(4), s.16(5), s.16(6) | `domain/gst/itc-engine.ts:235` | No | 2 |
| Last amendment period | s.37(3) | `domain/gst/amendments.ts:116` (reuses s.16(4)) | No | 2 |
| 180 days to pay the supplier | s.16(2) provisos, Rule 37 | `domain/gst/itc-engine.ts:243` | No | 2 |
| 5% non-business share | Rule 42 (D2) | `domain/gst/itc-engine.ts:456` | No | 2 |
| 60-month useful life | Rule 43 | `domain/gst/itc-engine.ts:475` | No | 2 |
| Blocked-credit clauses | s.17(5) | `domain/gst/itc-engine.ts:47`, `db/migrations/0057_itc_engine.sql:35` | Collection exists, empty | 2 |
| 18% when the rate is not known | Rule 50 proviso | `domain/gst/advances.ts`, `RULE_50_DEFAULT_RATE` | No | 2 |
| Unregistered buyer threshold ₹50,000 | Rule 46(e) | `domain/gst/invoice-rules.ts:16`, used at `modules/invoices/invoice-supply.ts:289` | Yes, unused | 1 |
| B2CL ₹2.5 lakh, then ₹1 lakh from 01.08.2024 | Rule 59(4), 12/2024-CT | `domain/gst/classify.ts:49-55` | Yes, duplicated | 1 |
| HSN six digits above ₹5 crore | 78/2020-CT | `modules/invoices/hsn-rule.ts`, `HSN_6_DIGIT_TURNOVER_PAISE` | Yes, duplicated | 1 |
| Allowed rates fallback | Rate notifications | `GST_ALLOWED_RATES` setting, `config/env.ts:240` | Yes, duplicated | 1 |
| UTGST union territories | UTGST Act | `domain/gst/invoice-rules.ts:142` | `stateCodes` empty | 2 |
| Default composition rates (1%, 1%, 5%, 6%) | s.10, Rule 7 | `domain/gst/composition.ts:17` | No | 2 |
| Zero-rated endorsement wording | Rule 46 | `domain/gst/invoice-rules.ts`, `zeroRatedEndorsement` | No | 3 |
| Composition declaration wording | Rule 5, s.10 | `domain/print/resolve.ts:326` | No | 3 |
| IMS rules change period `2025-10` | IMS FAQs | `domain/gst/ims-warnings.ts:9` | No | 2 |
| GSTR-9 layout per 13/2025 | Form GSTR-9 | `domain/gst/returns/gstr9-engine.ts` | Not dated | 3 |
| CMP-08 Table 3 per 05/2026 | Form CMP-08 | `domain/gst/returns/composition-engine.ts` | Not dated | 3 |
| HSN B2B and B2C split from May 2025 | GSTN advisory | `domain/gst/returns/gstr1-engine.ts:342` | Not dated | 3 |
