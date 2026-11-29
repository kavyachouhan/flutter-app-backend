/**
 * Loads the official UQC list (and BillBanao's unit aliases) from `data/gst-rules/base.json`.
 *
 * The same file feeds published rule sets, so the server and devices read one list. It is reference
 * data, not dated law, which is why the server may read it directly instead of from a published
 * rule-set version. A missing or empty list stops the caller loudly rather than writing `OTH`
 * everywhere again.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveUqc, type UqcEntry, type UqcReference, type UqcResolution } from '../../domain/gst/uqc.js';

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

function baseFile(): string {
  const candidates = [
    path.join(REPO_ROOT, 'data', 'gst-rules', 'base.json'),
    path.join(process.cwd(), 'data', 'gst-rules', 'base.json'),
  ];
  const found = candidates.find((c) => existsSync(c));
  if (!found) throw new Error(`GST base reference not found (looked in: ${candidates.join(', ')}).`);
  return found;
}

let cached: UqcReference | undefined;

export function uqcReference(): UqcReference {
  if (cached) return cached;
  const text = readFileSync(baseFile(), 'utf8').replace(String.fromCharCode(0xfeff), '');
  const json = JSON.parse(text) as { uqc?: UqcEntry[] };
  const entries = Array.isArray(json.uqc) ? json.uqc : [];
  if (entries.length === 0) throw new Error('data/gst-rules/base.json has no UQC list.');
  cached = { entries };
  return cached;
}

/** Code for a line from its unit text (the item override is applied in SQL at insert). */
export function uqcForLine(unit: string | null | undefined): UqcResolution {
  return resolveUqc(uqcReference(), { unit });
}

/**
 * Adds `uqc` to document lines about to be inserted. Only a matched code is stored: an unmatched
 * unit stays null, so returns keep reporting it (and a later alias can still derive it) instead of a
 * stored `OTH` hiding the gap. The item's own code, when set, wins in the insert's SQL.
 */
export function withUqc<T extends { readonly unit?: string | null }>(
  lines: readonly T[],
): (T & { uqc: string | null })[] {
  return lines.map((l) => {
    const r = uqcForLine(l.unit);
    return { ...l, uqc: r.source === 'fallback' ? null : r.code };
  });
}
