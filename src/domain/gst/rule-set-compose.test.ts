import { describe, expect, it } from 'vitest';
import { checkRuleFiles, loadRuleFiles } from '../../db/gst/rule-files.js';
import {
  composeRuleSet,
  normaliseHsnMaster,
  ruleSetProblems,
  unverifiedRates,
  versionDates,
  type NotificationFile,
  type RuleBaseFile,
} from './rule-set-compose.js';
import { RULE_46_UNREGISTERED_TAXABLE_PAISE } from './invoice-rules.js';
import { isCessAllowed, isInForce, ratesFor, selectRuleSet, thresholdValue, type GstRuleSet } from './rule-set.js';
import { b2clThresholdPaise } from './classify.js';

const base: RuleBaseFile = { stateCodes: [], uqc: [], gstr1aAmendableFields: {} };
const n = (over: Partial<NotificationFile> & Pick<NotificationFile, 'notification' | 'effectiveFrom'>): NotificationFile => ({
  issued: null,
  sourceFile: null,
  verificationStatus: 'secondary_only',
  treatment: 'encoded',
  cess: { allowedUntil: '2099-12-31' },
  ...over,
});

describe('composing rule files', () => {
  it('ends an earlier entry on the later notification, keeping its history', () => {
    const files = [
      n({ notification: 'A', effectiveFrom: '2020-01-01', add: { allowedRates: [{ id: 'r12', ratePercent: 12 }] } }),
      n({ notification: 'B', effectiveFrom: '2025-09-22', end: { allowedRates: ['r12'] } }),
    ];
    expect(composeRuleSet(base, files, '2020-06-01').allowedRates[0]).toMatchObject({ effectiveTo: null });
    expect(composeRuleSet(base, files, '2025-09-22').allowedRates[0]).toMatchObject({
      effectiveFrom: '2020-01-01',
      effectiveTo: '2025-09-22',
      notificationRef: 'A',
    });
  });

  it('leaves out notifications not yet in effect and those not encoded', () => {
    const files = [
      n({ notification: 'A', effectiveFrom: '2020-01-01' }),
      n({ notification: 'B', effectiveFrom: '2027-01-01', add: { allowedRates: [{ id: 'r5', ratePercent: 5 }] } }),
      n({ notification: 'C', effectiveFrom: '2020-02-01', treatment: 'deferred', reason: 'x', add: { allowedRates: [{ id: 'r9', ratePercent: 9 }] } }),
    ];
    expect(composeRuleSet(base, files, '2026-01-01').allowedRates).toEqual([]);
    expect(versionDates(files)).toEqual(['2020-01-01', '2027-01-01']);
  });

  it('refuses a duplicate id and ending something unknown', () => {
    const dup = [
      n({ notification: 'A', effectiveFrom: '2020-01-01', add: { allowedRates: [{ id: 'x', ratePercent: 5 }] } }),
      n({ notification: 'B', effectiveFrom: '2021-01-01', add: { allowedRates: [{ id: 'x', ratePercent: 5 }] } }),
    ];
    expect(() => composeRuleSet(base, dup, '2021-01-01')).toThrow(/already exists/);
    const unknown = [n({ notification: 'A', effectiveFrom: '2020-01-01', end: { taxRates: ['nope'] } })];
    expect(() => composeRuleSet(base, unknown, '2020-01-01')).toThrow(/unknown taxRates/);
  });

  it('reports contradictory entries and overlapping thresholds', () => {
    const content = composeRuleSet(
      base,
      [
        n({
          notification: 'A',
          effectiveFrom: '2020-01-01',
          add: {
            taxRates: [
              { id: 'no-rate', scope: { kind: 'hsn', codePrefixes: ['12'] }, taxability: 'taxable', ratePercent: null, condition: null, exemptionBasis: null, rcmCategoryCode: null },
              { id: 'no-basis', scope: { kind: 'hsn', codePrefixes: ['13'] }, taxability: 'exempt', ratePercent: null, condition: null, exemptionBasis: null, rcmCategoryCode: null },
            ],
            thresholds: [
              { id: 't1', key: 'b2cl_invoice_value', value: 1 },
              { id: 't2', key: 'b2cl_invoice_value', value: 2, effectiveFrom: '2021-01-01' },
            ],
          },
        }),
      ],
      '2021-06-01',
    );
    const problems = ruleSetProblems(content).join('\n');
    expect(problems).toMatch(/no-rate/);
    expect(problems).toMatch(/no-basis/);
    expect(problems).toMatch(/b2cl_invoice_value" overlaps/);
  });

  it('holds back publication while an in-force rate rests on secondary sources', () => {
    const content = composeRuleSet(
      base,
      [
        n({ notification: 'A', effectiveFrom: '2020-01-01', add: { allowedRates: [{ id: 'r5', ratePercent: 5 }, { id: 'old', ratePercent: 12, effectiveTo: '2021-01-01' }] } }),
      ],
      '2022-01-01',
    );
    expect(unverifiedRates(content, '2022-01-01')).toEqual(['allowed rate 5% (A)']);
  });
});

describe('the rule files in this repository', () => {
  const files = loadRuleFiles();

  it('account for every notification in data/CBIC and compose without problems on every version date', () => {
    expect(checkRuleFiles(files)).toEqual([]);
  });

  it('record the same Rule 46 limit the invoice check uses', () => {
    const rule46 = files.notifications.find((f) => f.notification === 'CGST Rule 46');
    expect(rule46?.add?.thresholds?.[0]?.['value']).toBe(RULE_46_UNREGISTERED_TAXABLE_PAISE);
  });

  describe('evaluated on the date of the transaction', () => {
    const versions = versionDates(files.notifications).map(
      (date): GstRuleSet => ({
        version: `${date}.1`,
        effectiveFrom: date,
        revision: 1,
        supersedes: null,
        status: 'published',
        content: composeRuleSet(files.base, files.notifications, date),
      }),
    );
    const on = (date: string): GstRuleSet => selectRuleSet(date, versions);
    const rates = (kind: 'hsn' | 'sac', code: string, date: string): number[] =>
      [...new Set(ratesFor(on(date), kind, code, date).filter((r) => r.taxability === 'taxable').map((r) => r.ratePercent as number))].sort((a, b) => a - b);
    const ids = (kind: 'hsn' | 'sac', code: string, date: string): string[] =>
      ratesFor(on(date), kind, code, date).map((r) => r.id);

    it('02/2026: retreaded tractor tyres get 5% from 01.11.2026, not the day before', () => {
      expect(rates('hsn', '40121010', '2026-10-31')).not.toContain(5);
      expect(rates('hsn', '40121010', '2026-11-01')).toContain(5);
      expect(rates('hsn', '40121010', '2026-11-01')).toContain(18);
    });

    it('19/2025: cigarettes move from 28% (Sch VII) to 40% (Sch III) on 01.02.2026; the 28% goods slab ends', () => {
      expect(rates('hsn', '24021010', '2026-01-31')).toContain(28);
      expect(rates('hsn', '24021010', '2026-01-31')).not.toContain(40);
      expect(rates('hsn', '24021010', '2026-02-01')).toContain(40);
      expect(rates('hsn', '24021010', '2026-02-01')).not.toContain(28);
      const slab = (date: string, id: string) =>
        on(date).content.allowedRates.some((r) => (r as unknown as { id: string }).id === id && isInForce(r, date));
      expect(slab('2026-01-31', 'ctr9-2025-slab-28')).toBe(true);
      expect(slab('2026-02-01', 'ctr9-2025-slab-28')).toBe(false);
    });

    it('9/2025 supersedes 1/2017 on 22.09.2025: the old 12% goods slab ends and old entries stop', () => {
      const slab12 = (date: string) =>
        on(date).content.allowedRates.some((r) => r.ratePercent === 12 && isInForce(r, date));
      expect(slab12('2025-09-21')).toBe(true);
      expect(slab12('2025-09-22')).toBe(false);
      expect(ids('hsn', '84799090', '2025-09-21').some((i) => i.startsWith('ctr1-2017-'))).toBe(true);
      expect(ids('hsn', '84799090', '2025-09-22').some((i) => i.startsWith('ctr1-2017-'))).toBe(false);
      expect(ids('hsn', '84799090', '2025-09-22').some((i) => i.startsWith('ctr9-2025-'))).toBe(true);
    });

    it('a goods code no row describes still has the residual rate of its period', () => {
      expect(rates('hsn', '84799090', '2019-06-01')).toContain(18); // 1/2017 Sch III S.No. 453
      expect(rates('hsn', '84799090', '2026-11-01')).toContain(18); // 9/2025 Sch II S.No. 639
    });

    it('03/2026: S.No. 87A exempts psyllium seeds from 01.11.2026', () => {
      expect(ids('hsn', '12119013', '2026-10-31')).not.toContain('ctr10-2025-87a');
      expect(ids('hsn', '12119013', '2026-11-01')).toContain('ctr10-2025-87a');
    });

    it('services are evaluated at heading level (11/2017): 9963 restaurant and hotel rates of 2017', () => {
      expect(rates('sac', '996331', '2017-07-01')).toEqual(expect.arrayContaining([12, 18, 28]));
    });

    it('a document dated before a later notification keeps the earlier rules', () => {
      // The 2026 additions are not candidates for a 2024 bill.
      expect(ids('hsn', '40121010', '2024-06-01').some((i) => i.startsWith('ctr9-2025-'))).toBe(false);
    });

    it('B2CL threshold: the rule data and the code figures agree on both sides of 01.08.2024', () => {
      for (const date of ['2017-07-01', '2024-07-31', '2024-08-01', '2026-11-01']) {
        expect(b2clThresholdPaise(date, versions)).toBe(b2clThresholdPaise(date));
      }
      expect(b2clThresholdPaise('2024-07-31', versions)).toBe(25_000_000);
      expect(b2clThresholdPaise('2024-08-01', versions)).toBe(10_000_000);
    });

    it('e-invoice threshold steps down from 13/2020 to 10/2023, to the day', () => {
      const crore = 1_000_000_000;
      const at = (date: string) => thresholdValue(on(date), 'einvoice_aato', date) / crore;
      expect(() => thresholdValue(on('2020-09-30'), 'einvoice_aato', '2020-09-30')).toThrow();
      const steps: [string, number][] = [
        ['2020-10-01', 500], ['2020-12-31', 500], ['2021-01-01', 100], ['2021-04-01', 50], ['2022-03-31', 50],
        ['2022-04-01', 20], ['2022-10-01', 10], ['2023-07-31', 10], ['2023-08-01', 5],
      ];
      for (const [date, value] of steps) expect(at(date), date).toBe(value);
    });

    it('78/2020: six HSN digits above ₹5 crore from 01.04.2021', () => {
      expect(() => thresholdValue(on('2021-03-31'), 'hsn_6digit_aato', '2021-03-31')).toThrow();
      expect(thresholdValue(on('2021-04-01'), 'hsn_6digit_aato', '2021-04-01')).toBe(5_000_000_000);
    });

    it('2017 corrigenda: inserted entries and corrected codes apply from 01.07.2017', () => {
      expect(ids('hsn', '23023000', '2017-07-01')).toContain('ctr1-2017-s1-103a');
      expect(ids('hsn', '08059000', '2017-07-01')).toContain('ctr1-2017-s2-16a');
      expect(ids('hsn', '22029910', '2017-07-01')).toContain('ctr1-2017-s2-47');
      expect(ids('hsn', '22029010', '2017-07-01')).not.toContain('ctr1-2017-s2-47');
      expect(ids('hsn', '10011900', '2017-07-01')).toContain('ctr2-2017-59');
      // 30.06.2017 item (ii): the 18% row is fertiliser clearly *not* used as fertiliser.
      const urea = ratesFor(on('2017-07-01'), 'hsn', '31021000', '2017-07-01').find((r) => r.id === 'ctr1-2017-s3-42');
      expect(urea?.condition?.description).toContain('nitrogenous, which are clearly not');
    });

    it('103A is substituted by 12/2022 and ends with the schedule', () => {
      expect(ids('hsn', '23023000', '2022-12-31')).toContain('ctr1-2017-s1-103a');
      expect(ids('hsn', '23023000', '2023-01-01')).toContain('ctr1-2017-s1-103a@12-2022');
      expect(ids('hsn', '23023000', '2023-01-01')).not.toContain('ctr1-2017-s1-103a');
      expect(ids('hsn', '23023000', '2025-09-22').some((i) => i.startsWith('ctr1-2017-'))).toBe(false);
    });

    it('12/2017 S.Nos. 19A and 19B lapse after 30.09.2022 (the last sunset, 07/2021)', () => {
      expect(ids('sac', '996531', '2022-09-30')).toContain('ctr12-2017-19a@02-2018');
      expect(ids('sac', '996531', '2022-10-01')).not.toContain('ctr12-2017-19a@02-2018');
      expect(ids('sac', '996531', '2022-10-01')).not.toContain('ctr12-2017-19b@02-2018');
    });

    it('04/2024: hostel accommodation exemption from 15.07.2024; 9963 leaves S.No. 12', () => {
      expect(ids('sac', '996322', '2024-07-14')).toContain('ctr12-2017-12');
      expect(ids('sac', '996322', '2024-07-15')).toContain('ctr12-2017-12a@04-2024');
      expect(ids('sac', '996322', '2024-07-15')).not.toContain('ctr12-2017-12@04-2024');
    });

    it('compensation cess may be charged up to 31.01.2026 and not after', () => {
      expect(isCessAllowed(on('2026-01-31'), '2026-01-31')).toBeNull();
      expect(isCessAllowed(on('2026-02-01'), '2026-02-01')).toBe(false);
      expect(isCessAllowed(on('2026-11-29'), '2026-11-29')).toBe(false);
    });

    it('4/2017 and 04/2026: reverse-charge goods by date', () => {
      const codes = (date: string) =>
        on(date).content.rcmCategories.filter((c) => isInForce(c, date)).flatMap((c) => c.codePrefixes);
      expect(codes('2017-07-01')).toEqual(expect.arrayContaining(['0801', '2401']));
      expect(codes('2017-07-01')).not.toContain('5201');
      expect(codes('2017-11-15')).toContain('5201');
      expect(codes('2026-10-31')).not.toContain('1518');
      expect(codes('2026-11-01')).toContain('1518');
    });
  });
});

describe('preparing the HSN/SAC master', () => {
  it('keeps the properly formed code and reports every row it changes or leaves out', () => {
    const { rows, corrections, errors } = normaliseHsnMaster([
      { code: '04', description: 'DAIRY', kind: 'goods' },
      { code: '0402', description: 'MILK', kind: 'goods' },
      { code: '40210', description: ' MILK   POWDER ', kind: 'goods' },
      { code: '2307 00', description: 'WINE LEES', kind: 'goods' },
      { code: 9954, description: 'Construction', kind: 'service' },
      { code: '090121', description: 'NOT DECAFFEINATED', kind: 'goods' },
      { code: '90121', description: 'COFFEE~Not decaffeinated', kind: 'goods' },
    ]);
    expect(errors).toEqual([]);
    expect(corrections).toEqual([
      { raw: '40210', code: '040210', fix: 'leading_zero_restored' },
      { raw: '2307 00', code: '230700', fix: 'spaces_removed' },
      { raw: '90121', code: '090121', fix: 'left_out_for_proper_code' },
    ]);
    expect(rows.find((r) => r.code === '090121')?.description).toBe('NOT DECAFFEINATED');
    expect(rows.find((r) => r.code === '040210')).toEqual({
      code: '040210',
      kind: 'goods',
      description: 'MILK POWDER',
      parentCode: '0402',
    });
    expect(rows.find((r) => r.code === '9954')).toMatchObject({ kind: 'service', parentCode: null });
  });

  it('reports what it cannot repair rather than guessing', () => {
    const { errors } = normaliseHsnMaster([
      { code: 'ABC', description: 'x', kind: 'goods' },
      { code: '12', description: '', kind: 'goods' },
      { code: '13', description: 'a', kind: 'goods' },
      { code: '13', description: 'b', kind: 'goods' },
    ]);
    expect(errors).toEqual(['Unusable code "ABC"', 'Code 12 has no description', 'Duplicate code 13']);
  });
});
