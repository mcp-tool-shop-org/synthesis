/**
 * Shared raw-text helpers for the regex checkers.
 *
 * Apostrophe folding is applied to RAW checker input. Do not use normalize()
 * for this — it is token-only and strips punctuation, so the regex path would
 * still miss typographic apostrophes.
 *
 * Template-range collection clones each pattern with the g flag so shared
 * TEMPLATE_PATTERNS lastIndex is never mutated.
 */

/**
 * Fold U+2018 / U+2019 / backtick to ASCII apostrophe.
 * Non-string input (null/undefined/number from open schemas) returns ''
 * so callers degrade instead of throwing on .replace.
 */
export function foldTypographicApostrophes(text: string): string {
  if (typeof text !== 'string') return '';
  return text.replace(/[\u2018\u2019`]/g, "'");
}

export type CharRange = { start: number; end: number; text: string };

const globalPatternCache = new WeakMap<RegExp, RegExp>();

function getGlobalPattern(pattern: RegExp): RegExp {
  let re = globalPatternCache.get(pattern);
  if (!re) {
    const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
    re = new RegExp(pattern.source, flags);
    globalPatternCache.set(pattern, re);
  }
  re.lastIndex = 0;
  return re;
}

/**
 * Every match of every pattern, in pattern order then left-to-right.
 * Reuses a cached /g clone per RegExp instance; never exec()s the caller's regex.
 */
export function collectAllMatchRanges(
  text: string,
  patterns: readonly RegExp[]
): CharRange[] {
  const ranges: CharRange[] = [];
  for (const pattern of patterns) {
    const re = getGlobalPattern(pattern);
    for (const m of text.matchAll(re)) {
      if (m.index === undefined || m[0].length === 0) continue;
      ranges.push({ text: m[0], start: m.index, end: m.index + m[0].length });
    }
  }
  return ranges;
}

/** Remove merged char ranges from text, joining remaining slices with a space. */
export function stripCharRanges(
  text: string,
  mergedRanges: ReadonlyArray<{ start: number; end: number }>
): string {
  let residual = '';
  let cursor = 0;
  for (const r of mergedRanges) {
    residual += text.slice(cursor, r.start) + ' ';
    cursor = r.end;
  }
  residual += text.slice(cursor);
  return residual;
}

/**
 * Mark assistant token positions that fall inside any verbatim >=ngramSize-gram
 * copied from the user tokens.
 */
export function computeVerbatimCopyMask(
  uTokens: readonly string[],
  aTokens: readonly string[],
  ngramSize: number
): { copied: boolean[]; copiedCount: number } {
  const aLen = aTokens.length;
  const copied = new Array<boolean>(aLen).fill(false);
  let copiedCount = 0;
  if (aLen >= ngramSize && uTokens.length >= ngramSize) {
    const uNgrams = new Set<string>();
    for (let i = 0; i + ngramSize <= uTokens.length; i++) {
      uNgrams.add(uTokens.slice(i, i + ngramSize).join(' '));
    }
    for (let i = 0; i + ngramSize <= aLen; i++) {
      const gram = aTokens.slice(i, i + ngramSize).join(' ');
      if (uNgrams.has(gram)) {
        for (let j = i; j < i + ngramSize; j++) {
          if (!copied[j]) {
            copied[j] = true;
            copiedCount++;
          }
        }
      }
    }
  }
  return { copied, copiedCount };
}

/** Merge overlapping (and touching) char ranges. */
export function unionCharRanges(
  ranges: ReadonlyArray<{ start: number; end: number }>
): Array<{ start: number; end: number }> {
  const sorted = [...ranges].sort((a, b) => a.start - b.start || a.end - b.end);
  return sorted.reduce<Array<{ start: number; end: number }>>((acc, r) => {
    const last = acc[acc.length - 1];
    if (last && r.start <= last.end) {
      last.end = Math.max(last.end, r.end);
    } else {
      acc.push({ start: r.start, end: r.end });
    }
    return acc;
  }, []);
}
