/**
 * Unit Quantity Code (UQC) for GST returns.
 *
 * GSTR-1 Table 12 and GSTR-9 Tables 17/18 report quantity against a UQC. The official list is the
 * `Master` sheet of the GSTR-9 Offline Tool (v2.2), copied into `data/gst-rules/base.json`.
 * How the app's free-text units (`pc`, `kg`, ...) map to codes is BillBanao's own mapping
 * (`unitAliases` in the same file), not law, so it is data a reviewer can read and correct.
 *
 * Pure: the reference list is passed in.
 */

export interface UqcEntry {
  readonly code: string;
  readonly description: string;
  readonly unitAliases: readonly string[];
}

export interface UqcReference {
  readonly entries: readonly UqcEntry[];
}

/** How a code was arrived at, so returns can say which lines fell back. */
export type UqcSource =
  /** The item names a code itself (an override chosen by the shop). */
  | 'item'
  /** The unit text is a code, a `CODE-NAME` pair, an official description or a listed alias. */
  | 'unit'
  /** Nothing matched: `OTH` (listed as "OTHERS" in the official list) is used and reported. */
  | 'fallback';

export interface UqcResolution {
  readonly code: string;
  readonly source: UqcSource;
}

export const UQC_FALLBACK = 'OTH';

interface Index {
  readonly codes: ReadonlySet<string>;
  readonly lookup: ReadonlyMap<string, string>;
}

const indexCache = new WeakMap<UqcReference, Index>();

function indexOf(ref: UqcReference): Index {
  const hit = indexCache.get(ref);
  if (hit) return hit;
  const codes = new Set<string>();
  const lookup = new Map<string, string>();
  for (const e of ref.entries) {
    codes.add(e.code);
    lookup.set(e.code.toLowerCase(), e.code);
    lookup.set(e.description.toLowerCase(), e.code);
    for (const a of e.unitAliases) lookup.set(a.toLowerCase(), e.code);
  }
  const idx = { codes, lookup };
  indexCache.set(ref, idx);
  return idx;
}

/** True when `code` is on the official list. */
export function isOfficialUqc(ref: UqcReference, code: string): boolean {
  return indexOf(ref).codes.has(code.trim().toUpperCase());
}

/** Code for a unit text, or null when it matches nothing. Accepts `KGS`, `KGS-KILOGRAMS`, `kg`. */
export function uqcForUnit(ref: UqcReference, unit: string | null | undefined): string | null {
  if (!unit) return null;
  const text = unit.trim().toLowerCase();
  if (text === '') return null;
  const { lookup } = indexOf(ref);
  const direct = lookup.get(text);
  if (direct) return direct;
  // "KGS-KILOGRAMS", the form the offline tools write.
  const dash = text.indexOf('-');
  if (dash > 0) return lookup.get(text.slice(0, dash)) ?? null;
  return null;
}

/**
 * Resolves the code for one document line. An item override wins when it is on the official list;
 * then the unit text; otherwise `OTH`, which the caller must report.
 */
export function resolveUqc(
  ref: UqcReference,
  input: { readonly itemUqc?: string | null; readonly unit?: string | null },
): UqcResolution {
  if (input.itemUqc && isOfficialUqc(ref, input.itemUqc)) {
    return { code: input.itemUqc.trim().toUpperCase(), source: 'item' };
  }
  const fromUnit = uqcForUnit(ref, input.unit);
  if (fromUnit) return { code: fromUnit, source: 'unit' };
  return { code: UQC_FALLBACK, source: 'fallback' };
}
