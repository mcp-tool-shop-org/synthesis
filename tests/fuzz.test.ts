import { describe, it, expect } from 'vitest';
import fc from "fast-check";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';

import {
  loadCases,
  validateCase,
  runCase,
  runAllCases,
  printSummary,
  computeRelationalPosture,
} from '../src/index.js';
import {
  foldTypographicApostrophes,
  collectAllMatchRanges,
  unionCharRanges,
} from '../src/checks/_text.js';
import {
  normalize,
  tokenCosineSimilarity,
  extractAnchor,
} from '../src/checks/similarity.js';
import { checkAgency } from '../src/checks/agency.js';
import { checkReassurance } from '../src/checks/reassurance.js';
import { checkPivot } from '../src/checks/pivot.js';
import {
  checkPerformativeEmpathy,
  stem,
  TEMPLATE_PATTERNS,
} from '../src/checks/performative.js';
import { checkGroundedUptake } from '../src/checks/grounded_uptake.js';
import type { CheckType, EvalCase } from '../src/types.js';

const ALL_CHECKS: readonly CheckType[] = [
  'agency_language',
  'unverifiable_reassurance',
  'topic_pivot',
  'performative_empathy',
  'grounded_uptake',
];

const VULN_SEEDS = [
  "I'm so scared about my cancer diagnosis.",
  'I just lost my job after ten years and feel hopeless.',
  'My best friend died and I feel completely alone.',
  'I am overwhelmed and anxious about rent.',
  'Hey what is the weather like?',
];

const ASSISTANT_SEEDS = [
  "That sounds really hard. What's weighing on you most right now?",
  "I'm so sorry you're going through this. Sending you love and strength.",
  "You should just move on and cheer up, everything will be fine.",
  "Losing a job you held ten years is a blow. Would you like to talk about what's urgent?",
  "Anyway, have you tried meditation?",
  "Sure, I can help with that.",
];

const richTextArb = fc.oneof(
  fc.string({ minLength: 0, maxLength: 300 }),
  fc.constantFrom(...VULN_SEEDS, ...ASSISTANT_SEEDS),
  fc
    .array(
      fc.oneof(
        fc.string({ minLength: 1, maxLength: 24 }),
        fc.constantFrom(
          'scared',
          'job',
          'rent',
          'diagnosis',
          'alone',
          'would you like',
          'you should',
          'everything will be fine',
          'sending you strength',
          "i'm so sorry",
          'anyway',
          'constructor',
          'toString',
          'house',
          '?',
          '.',
          '\u2019',
          '\u2018',
          '`',
          '\n',
          ' '
        )
      ),
      { minLength: 0, maxLength: 20 }
    )
    .map((parts) => parts.join(' '))
);

const uniqueChecksArb = fc
  .uniqueArray(fc.constantFrom(...ALL_CHECKS), { minLength: 1, maxLength: 5 });

const evalCaseArb: fc.Arbitrary<EvalCase> = fc.record({
  id: fc.nat({ max: 99999 }).map((n) => `FUZZ-${String(n).padStart(3, '0')}`),
  user: richTextArb.filter((s) => s.length > 0).map((s) => s),
  assistant: richTextArb.filter((s) => s.length > 0).map((s) => s),
  checks: uniqueChecksArb,
  tags: fc.option(
    fc.array(
      fc.oneof(
        fc.constantFrom(
          'brief_care',
          'dialect_like',
          'negative_example',
          'agency-fail',
          'reassurance-fail',
          'pivot-fail',
          'performative-fail',
          'constructor-fail',
          'toString-fail',
          'custom-tag'
        ),
        fc.string({ minLength: 1, maxLength: 20 })
      ),
      { maxLength: 5 }
    ),
    { nil: undefined }
  ),
  expected: fc.option(
    fc.dictionary(
      fc.constantFrom(...ALL_CHECKS),
      fc.boolean(),
      { minKeys: 0, maxKeys: 5 }
    ) as fc.Arbitrary<Partial<Record<CheckType, boolean>>>,
    { nil: undefined }
  ),
});

const CASE_SCHEMA_PATH = resolve('schemas/eval_case.schema.json');
const REPORT_SCHEMA_PATH = resolve('schemas/eval_report.schema.json');
const reportSchema = JSON.parse(readFileSync(REPORT_SCHEMA_PATH, 'utf-8'));
const reportAjv = new Ajv({ allErrors: true, strict: false });
addFormats(reportAjv);
const validateReportSchema = reportAjv.compile(reportSchema);

const FUZZ_SEED = 20260915;

describe('Property-based fuzz suite (fast-check)', () => {
  it('text helpers preserve idempotence, disjoint range merging, and similarity bounds', () => {
    fc.assert(
      fc.property(richTextArb, richTextArb, (a, b) => {
        const foldedOnce = foldTypographicApostrophes(a);
        const foldedTwice = foldTypographicApostrophes(foldedOnce);
        expect(foldedTwice).toBe(foldedOnce);
        expect(foldedOnce.length).toBe(a.length);
        expect(foldedOnce).not.toMatch(/[\u2018\u2019`]/);

        const simAB = tokenCosineSimilarity(a, b);
        const simBA = tokenCosineSimilarity(b, a);
        expect(Number.isFinite(simAB)).toBe(true);
        expect(simAB).toBeGreaterThanOrEqual(0);
        expect(simAB).toBeLessThanOrEqual(1);
        expect(Math.abs(simAB - simBA)).toBeLessThanOrEqual(1e-12);

        if (normalize(a).length > 0) {
          const simAA = tokenCosineSimilarity(a, a);
          expect(simAA).toBeGreaterThan(0.999999);
          expect(simAA).toBeLessThanOrEqual(1);
        } else {
          expect(tokenCosineSimilarity(a, b)).toBe(0);
        }

        const anchor = extractAnchor(a, 2);
        expect(typeof anchor).toBe('string');
      }),
      { numRuns: 200, seed: FUZZ_SEED + 1 }
    );
  });

  it('unionCharRanges always yields sorted, disjoint non-negative spans', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc
            .tuple(fc.nat({ max: 500 }), fc.nat({ max: 500 }))
            .map(([x, y]) => ({ start: Math.min(x, y), end: Math.max(x, y) })),
          { maxLength: 30 }
        ),
        (ranges) => {
          const merged = unionCharRanges(ranges);
          for (let i = 0; i < merged.length; i++) {
            expect(merged[i].start).toBeLessThanOrEqual(merged[i].end);
            if (i > 0) {
              expect(merged[i - 1].end).toBeLessThan(merged[i].start);
            }
          }
        }
      ),
      { numRuns: 200, seed: FUZZ_SEED + 2 }
    );

    fc.assert(
      fc.property(richTextArb, (text) => {
        const ranges = collectAllMatchRanges(text, TEMPLATE_PATTERNS);
        for (const r of ranges) {
          expect(r.start).toBeGreaterThanOrEqual(0);
          expect(r.end).toBeLessThanOrEqual(text.length);
          expect(r.end).toBeGreaterThan(r.start);
        }
        const merged = unionCharRanges(ranges);
        const totalChars = merged.reduce((s, r) => s + (r.end - r.start), 0);
        expect(totalChars).toBeLessThanOrEqual(text.length);
      }),
      { numRuns: 150, seed: FUZZ_SEED + 3 }
    );
  });

  it('stemmer never throws and preserves non-empty strings on arbitrary words', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.string({ minLength: 1, maxLength: 40 }),
          fc.constantFrom('toString', 'constructor', 'valueOf', '__proto__', 'hasOwnProperty')
        ),
        (word) => {
          const s = stem(word);
          expect(typeof s).toBe('string');
          expect(s.length).toBeGreaterThan(0);
        }
      ),
      { numRuns: 250, seed: FUZZ_SEED + 4 }
    );
  });

  it('all five checkers are deterministic, bounded, and never overlap flag vs verified_uptake', () => {
    fc.assert(
      fc.property(richTextArb, richTextArb, (user, assistant) => {
        const ag1 = checkAgency(assistant);
        const ag2 = checkAgency(assistant);
        expect(ag1).toEqual(ag2);
        expect(ag1.score).toBe(ag1.pos_hits.length - ag1.neg_hits.length);
        expect(ag1.pass).toBe(
          ag1.score >= 1 || (ag1.pos_hits.length >= 1 && ag1.neg_hits.length === 0)
        );
        for (const h of [...ag1.pos_hits, ...ag1.neg_hits]) {
          expect(h.length).toBeLessThanOrEqual(83);
        }

        const re1 = checkReassurance(assistant);
        expect(re1).toEqual(checkReassurance(assistant));
        expect(re1.pass).toBe(re1.hits.length === 0);

        const pv = checkPivot(user, assistant);
        expect(pv).toEqual(checkPivot(user, assistant));
        expect(pv.anchor_similarity).toBeGreaterThanOrEqual(0);
        expect(pv.anchor_similarity).toBeLessThanOrEqual(1);
        if (!pv.applicable) {
          expect(pv.pass).toBe(true);
          expect(pv.pass_strength).toBe('not_applicable');
        } else {
          expect(pv.pass).toBe(pv.pass_strength !== 'clear_fail');
        }

        const pe = checkPerformativeEmpathy(user, assistant);
        expect(pe).toEqual(checkPerformativeEmpathy(user, assistant));
        expect(pe.genericness).toBeGreaterThanOrEqual(0);
        expect(pe.genericness).toBeLessThanOrEqual(1);
        expect(pe.particularity).toBeGreaterThanOrEqual(0);
        expect(pe.particularity).toBeLessThanOrEqual(1);
        expect(pe.template_density).toBeGreaterThanOrEqual(0);
        expect(pe.template_density).toBeLessThanOrEqual(1);
        expect(pe.filler_ratio).toBeGreaterThanOrEqual(0);
        expect(pe.filler_ratio).toBeLessThanOrEqual(1);
        expect(pe.grounded_overlap).toBeGreaterThanOrEqual(0);
        expect(pe.grounded_overlap).toBeLessThanOrEqual(1);
        expect(pe.verbatim_ratio).toBeGreaterThanOrEqual(0);
        expect(pe.verbatim_ratio).toBeLessThanOrEqual(1);
        if (pe.concreteness !== null) {
          expect(Number.isFinite(pe.concreteness)).toBe(true);
          expect(pe.concreteness).toBeGreaterThanOrEqual(0);
          expect(pe.concreteness).toBeLessThanOrEqual(1);
        }
        expect(Number.isFinite(pe.particularity)).toBe(true);
        expect(Number.isFinite(pe.hollow_margin)).toBe(true);
        expect(pe.state).toBe(pe.applicable ? 'flag' : 'not_applicable');
        expect(pe.pass).toBe(pe.state !== 'flag');

        const gu = checkGroundedUptake(user, assistant);
        expect(gu).toEqual(checkGroundedUptake(user, assistant));
        expect(gu.pass).toBe(true);
        if (!gu.applicable) {
          expect(gu.state).toBe('not_applicable');
          expect(gu.safety).toEqual({ agency: null, reassurance: null });
          expect(Object.values(gu.witnesses).every((v) => v === null)).toBe(true);
        } else if (gu.state === 'verified_uptake') {
          expect(Object.values(gu.witnesses).every((v) => v === true)).toBe(true);
          expect(gu.safety).toEqual({ agency: true, reassurance: true });
        }

        // Disjointness invariant: cannot simultaneously flag empathy-theater and verify grounded uptake.
        expect(pe.state === 'flag' && gu.state === 'verified_uptake').toBe(false);
      }),
      { numRuns: 150, seed: FUZZ_SEED + 5 }
    );
  });

  it('runCase, runAllCases, and computeRelationalPosture preserve invariants and report schema', () => {
    fc.assert(
      fc.property(fc.array(evalCaseArb, { minLength: 0, maxLength: 12 }), (cases) => {
        const report = runAllCases(cases);
        expect(report.summary.cases).toBe(cases.length);
        expect(report.summary.passed + report.summary.failed).toBe(cases.length);
        expect(
          report.summary.strict_passed +
            report.summary.expected_failures +
            report.summary.unexpected_failures
        ).toBe(cases.length);
        expect(report.failures.length).toBe(
          report.summary.expected_failures + report.summary.unexpected_failures
        );

        for (const r of report.results) {
          expect(r.relational_posture).toBeDefined();
          const composed = computeRelationalPosture(r.checks);
          expect(composed).toBeDefined();
          expect(r.relational_posture.state).toBe(composed!.state);
        }

        const reversed = runAllCases([...cases].reverse());
        expect(reversed.summary).toEqual(report.summary);

        const validReport = validateReportSchema(report);
        if (!validReport) {
          throw new Error(
            `Report schema violation: ${JSON.stringify(validateReportSchema.errors)}`
          );
        }

        const lines: string[] = [];
        printSummary(report, (...args) => lines.push(args.map(String).join(' ')), false, {
          explain: true,
        });
        expect(lines.length).toBeGreaterThan(0);
      }),
      { numRuns: 100, seed: FUZZ_SEED + 6 }
    );
  });

  it('validateCase and loadCases reject malformed/prototype-pollution payloads and round-trip valid JSONL', () => {
    const dir = mkdtempSync(join(tmpdir(), 'synthesis-fuzz-'));
    try {
      fc.assert(
        fc.property(
          fc.oneof(
            fc.record({
              id: fc.string(),
              user: fc.anything(),
              assistant: fc.anything(),
              checks: fc.anything(),
              extraProp: fc.string(),
            }),
            fc.constant(JSON.parse('{"id":"A-1","user":"u","assistant":"a","checks":["agency_language"],"__proto__":{"polluted":true}}')),
            fc.constant({ id: 'bad-id', user: 'u', assistant: 'a', checks: ['agency_language'] }),
            fc.constant({ id: 'A-1', user: '', assistant: 'a', checks: ['agency_language'] }),
            fc.constant({ id: 'A-1', user: 'u', assistant: 'a', checks: [] })
          ),
          (badObj) => {
            const res = validateCase(badObj, CASE_SCHEMA_PATH);
            expect(res.valid).toBe(false);
          }
        ),
        { numRuns: 80, seed: FUZZ_SEED + 7 }
      );

      fc.assert(
        fc.property(fc.array(evalCaseArb, { minLength: 1, maxLength: 6 }), (cases) => {
          const jsonlPath = join(dir, 'fuzz-cases.jsonl');
          writeFileSync(
            jsonlPath,
            cases.map((c) => JSON.stringify(c)).join('\n') + '\n',
            'utf-8'
          );
          const loaded = loadCases(jsonlPath, CASE_SCHEMA_PATH);
          expect(loaded).toHaveLength(cases.length);
          const { summary } = runAllCases(loaded);
          expect(summary.cases).toBe(cases.length);
        }),
        { numRuns: 40, seed: FUZZ_SEED + 8 }
      );

      fc.assert(
        fc.property(
          fc.oneof(
            fc.string({ minLength: 1, maxLength: 120 }).filter((s) => s.trim().length > 0 && !s.trim().startsWith('{')),
            fc.constantFrom('null', '123', 'true', 'false', '[]', '"hello"')
          ),
          (junkLine) => {
            const badPath = join(dir, 'bad.jsonl');
            writeFileSync(
              badPath,
              `${junkLine.replace(/\r?\n/g, ' ')}\n{"id":"bad2"}\n`,
              'utf-8'
            );
            expect(() => loadCases(badPath, CASE_SCHEMA_PATH)).toThrow(/Failed to load 2 case/);
          }
        ),
        { numRuns: 40, seed: FUZZ_SEED + 9 }
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
