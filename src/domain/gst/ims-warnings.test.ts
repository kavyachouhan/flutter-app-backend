import { describe, expect, it } from 'vitest';
import { imsWarnings, type ImsDecision } from './ims-warnings.js';

const d = (over: Partial<ImsDecision>): ImsDecision => ({
  section: 'b2bcn',
  action: 'pending',
  documentNumber: 'CN/1',
  twoBPeriod: '2025-10',
  ...over,
});
const codes = (over: Partial<ImsDecision>) => imsWarnings([d(over)]).map((w) => w.code);

describe('IMS warnings (GSTN FAQs, warn only)', () => {
  it('warns only for pending', () => {
    expect(codes({ action: 'accept' })).toEqual([]);
    expect(codes({ action: 'reject' })).toEqual([]);
  });

  it('the rules change at the October 2025 GSTR-2B period, not the document date', () => {
    expect(codes({ twoBPeriod: '2025-09' })).toContain('ims_pending_not_allowed');
    expect(codes({ twoBPeriod: '2025-10' })).toContain('ims_pending_one_period');
    expect(codes({ twoBPeriod: '2025-10' })).not.toContain('ims_pending_not_allowed');
  });

  it('says so when the 2B period is unknown', () => {
    expect(codes({ twoBPeriod: null })).toContain('ims_pending_period_unknown');
  });

  it('a pending invoice only gets the not-in-return warning', () => {
    expect(codes({ section: 'b2b' })).toEqual(['ims_pending_not_in_return']);
  });
});
