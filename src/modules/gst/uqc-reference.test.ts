import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { uqcForLine, uqcReference } from './uqc-reference.js';

describe('UQC reference data', () => {
  it('loads from the repo and resolves a unit', () => {
    expect(uqcReference().entries.length).toBeGreaterThan(0);
    expect(uqcForLine('pcs').code).toBeTruthy();
  });

  // The image only holds what the Dockerfile copies. A runtime-read data file that is not copied
  // fails every sale in production (it did, for data/gst-rules/base.json).
  it('Dockerfile copies every data file read at runtime', () => {
    const dockerfile = readFileSync(new URL('../../../Dockerfile', import.meta.url), 'utf8');
    for (const path of ['data/gst-rules/base.json', 'data/gstn-schemas', 'data/gstn-ledger']) {
      expect(dockerfile, path).toContain(`/app/${path}`);
    }
  });
});
