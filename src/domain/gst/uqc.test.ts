import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isOfficialUqc, resolveUqc, uqcForUnit, type UqcReference } from './uqc.js';

// The real list, so a broken base.json fails here and not in a return.
const base = JSON.parse(readFileSync(new URL('../../../data/gst-rules/base.json', import.meta.url), 'utf8')) as {
  uqc: UqcReference['entries'];
};
const ref: UqcReference = { entries: base.uqc };

describe('UQC list (GSTR-9 Offline Tool v2.2, Master sheet)', () => {
  it('holds the 45 official codes, OTH and LTR among them', () => {
    expect(ref.entries).toHaveLength(45);
    for (const c of ['NOS', 'PCS', 'KGS', 'GMS', 'LTR', 'MLT', 'MTR', 'BOX', 'DOZ', 'PAC', 'QTL', 'OTH', 'TBS']) {
      expect(isOfficialUqc(ref, c)).toBe(true);
    }
    expect(isOfficialUqc(ref, 'KG')).toBe(false);
  });

  it('gives each alias exactly one code', () => {
    const seen = new Map<string, string>();
    for (const e of ref.entries) {
      for (const a of e.unitAliases) {
        expect(seen.has(a), `alias ${a}`).toBe(false);
        seen.set(a, e.code);
      }
    }
  });
});

describe('uqcForUnit', () => {
  it.each([
    ['pc', 'PCS'],
    ['pcs', 'PCS'],
    ['kg', 'KGS'],
    ['g', 'GMS'],
    ['l', 'LTR'],
    ['ml', 'MLT'],
    ['m', 'MTR'],
    ['box', 'BOX'],
    ['dozen', 'DOZ'],
    ['pack', 'PAC'],
    ['KGS', 'KGS'],
    ['kgs-kilograms', 'KGS'],
    ['NOS-NUMBERS', 'NOS'],
    ['  Quintal ', 'QTL'],
    ['KILOGRAMS', 'KGS'],
  ])('%s -> %s', (unit, code) => {
    expect(uqcForUnit(ref, unit)).toBe(code);
  });

  it('returns null for a unit that maps to nothing', () => {
    expect(uqcForUnit(ref, 'thali')).toBeNull();
    expect(uqcForUnit(ref, '')).toBeNull();
    expect(uqcForUnit(ref, null)).toBeNull();
  });
});

describe('resolveUqc', () => {
  it('prefers an official item code, then the unit, then OTH as a reported fallback', () => {
    expect(resolveUqc(ref, { itemUqc: 'qtl', unit: 'kg' })).toEqual({ code: 'QTL', source: 'item' });
    expect(resolveUqc(ref, { itemUqc: 'XYZ', unit: 'kg' })).toEqual({ code: 'KGS', source: 'unit' });
    expect(resolveUqc(ref, { unit: 'thali' })).toEqual({ code: 'OTH', source: 'fallback' });
  });
});
