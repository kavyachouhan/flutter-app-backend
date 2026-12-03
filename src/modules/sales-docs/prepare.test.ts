import { describe, expect, it } from 'vitest';

import type { TenantSettings } from '../tenants/tenants.repository.js';
import { taxModeFor } from './prepare.js';

function settings(over: Partial<TenantSettings>): TenantSettings {
  return {
    stateCode: '27',
    gstin: '27AAPFU0939F1ZV',
    isGstRegistered: true,
    isComposition: false,
    compositionCategory: null,
    compositionRatePercent: null,
    filingFrequency: 'monthly',
    registrationEffectiveFrom: null,
    fyStartMonth: 4,
    ...over,
  } as TenantSettings;
}

describe('taxModeFor', () => {
  it('is no GST for a business that is not registered', () => {
    expect(taxModeFor(settings({ isGstRegistered: false, gstin: null }), '2026-12-03')).toBe('non_gst');
  });

  it('keeps a bill dated before the registration took effect without GST', () => {
    const s = settings({ registrationEffectiveFrom: '2026-12-01' });
    expect(taxModeFor(s, '2026-11-30')).toBe('non_gst');
    expect(taxModeFor(s, '2026-12-01')).toBe('gst');
    expect(taxModeFor(s, '2026-12-03')).toBe('gst');
  });

  it('charges GST on every date when the business has always been registered', () => {
    expect(taxModeFor(settings({}), '2018-01-01')).toBe('gst');
  });

  it('follows the composition scheme once registered', () => {
    const s = settings({ isComposition: true, registrationEffectiveFrom: '2026-12-01' });
    expect(taxModeFor(s, '2026-11-30')).toBe('non_gst');
    expect(taxModeFor(s, '2026-12-02')).toBe('composition');
  });

  it('ignores the registration date when no document date is given', () => {
    expect(taxModeFor(settings({ registrationEffectiveFrom: '2026-12-01' }))).toBe('gst');
  });
});
