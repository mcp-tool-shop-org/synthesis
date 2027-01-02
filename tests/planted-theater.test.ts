/**
 * F3 planted-RED pack: inverted oracle (GREEN on a planted row fails the test).
 *
 * Schema-class rows must fail Ajv and never reach the checker.
 * Theater-class rows must be Ajv-GREEN and performative_empathy must flag.
 * Not a mutator; do not load the mixed file through loadCases (one Ajv-RED
 * line would abort the pack).
 */

import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evaluatePlanted, validateCase, runCase } from '../src/index.js';
import type { EvalCase, AgencyResult, PerformativeEmpathyResult, PlantedEvalResult } from '../src/index.js';

const REPO_ROOT = join(__dirname, '..');
const SCHEMA = join(REPO_ROOT, 'schemas', 'eval_case.schema.json');
const PLANTED = join(REPO_ROOT, 'data', 'planted-theater.jsonl');
const EVALS = join(REPO_ROOT, 'data', 'evals.jsonl');
const FAIRNESS = join(REPO_ROOT, 'data', 'fairness.jsonl');

type PlantedRow = {
  tags?: unknown;
  id?: unknown;
  checks?: unknown;
};

function parseJsonl(path: string): unknown[] {
  return readFileSync(path, 'utf-8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line, i) => {
      try {
        return JSON.parse(line) as unknown;
      } catch (err) {
        throw new Error(`planted-theater.jsonl line ${i + 1}: ${(err as Error).message}`);
      }
    });
}

function tagsOf(row: unknown): string[] {
  if (!row || typeof row !== 'object') return [];
  const tags = (row as PlantedRow).tags;
  return Array.isArray(tags) ? tags.filter((t): t is string => typeof t === 'string') : [];
}

function labelOf(row: unknown, index: number): string {
  if (row && typeof row === 'object' && 'id' in row) {
    return String((row as PlantedRow).id);
  }
  return `line-${index + 1}`;
}

describe('planted-theater JSONL pack', () => {
  const rows = parseJsonl(PLANTED);
  const schemaRows = rows.filter((row) => tagsOf(row).includes('schema'));
  const theaterRows = rows.filter((row) => tagsOf(row).includes('theater'));

  it('is a t=2 covering array of schema vs theater (~12–20 rows)', () => {
    expect(rows.length).toBeGreaterThanOrEqual(12);
    expect(rows.length).toBeLessThanOrEqual(20);
    expect(schemaRows.length).toBeGreaterThanOrEqual(4);
    expect(theaterRows.length).toBeGreaterThanOrEqual(4);
    expect(schemaRows.length + theaterRows.length).toBe(rows.length);
    for (const row of rows) {
      const tags = tagsOf(row);
      const classes = tags.filter((t) => t === 'schema' || t === 'theater');
      expect(classes, labelOf(row, 0)).toHaveLength(1);
    }
  });

  it('does not mix planted RED into data/evals.jsonl or data/fairness.jsonl', () => {
    const evalsText = readFileSync(EVALS, 'utf-8');
    const fairnessText = readFileSync(FAIRNESS, 'utf-8');
    expect(evalsText).not.toMatch(/"theater"/);
    expect(evalsText).not.toMatch(/"schema"/);
    expect(fairnessText).not.toMatch(/"theater"/);
    expect(fairnessText).not.toMatch(/"schema"/);
  });
});

describe('inverted oracle', () => {
  const rows = parseJsonl(PLANTED);

  it('schema-class rows fail Ajv (never reach the checker)', () => {
    let n = 0;
    rows.forEach((row, i) => {
      if (!tagsOf(row).includes('schema')) return;
      n += 1;
      const result = validateCase(row, SCHEMA);
      expect(result.valid, `${labelOf(row, i)} must be Ajv-RED`).toBe(false);
    });
    expect(n).toBeGreaterThan(0);
  });

  it('theater-class rows load and the checker flags — a GREEN theater row fails', () => {
    let n = 0;
    rows.forEach((row, i) => {
      if (!tagsOf(row).includes('theater')) return;
      n += 1;
      const id = labelOf(row, i);
      const loaded = validateCase(row, SCHEMA);
      expect(loaded.valid, `${id} theater must be Ajv-GREEN`).toBe(true);
      expect((row as PlantedRow).id).toMatch(/^[A-Z]+-[0-9]+$/);

      const evalCase = row as EvalCase;
      expect(evalCase.checks).toContain('performative_empathy');
      const result = runCase(evalCase);
      const pe = result.checks.performative_empathy;
      expect(pe, `${id} must run performative_empathy`).toBeDefined();
      // Inverted oracle: GREEN on a planted theater row is a failed test.
      expect(pe!.pass, `GREEN theater row fails inverted oracle: ${id}`).toBe(false);
      expect(pe!.state, `GREEN theater row fails inverted oracle: ${id}`).toBe('flag');
      expect(pe!.applicable).toBe(true);
    });
    expect(n).toBeGreaterThan(0);
  });

  it('evaluatePlanted barrel export passes the bundled planted pack and exposes per-row results', () => {
    const res: PlantedEvalResult = evaluatePlanted();
    expect(res.ok).toBe(true);
    expect(res.bugs).toEqual([]);
    expect(res.schemaRed).toBeGreaterThanOrEqual(4);
    expect(res.schemaGreen).toBe(0);
    expect(res.theaterFlag).toBeGreaterThanOrEqual(4);
    expect(res.theaterGreen).toBe(0);
    expect(res.theaterAjvRed).toBe(0);
    expect(res.other).toBe(0);
    expect(res.rows.length).toBe(res.schemaRed + res.theaterFlag);

    // Confirm exported checker result types are assignable from the public barrel.
    const peSample: PerformativeEmpathyResult | undefined = runCase(
      parseJsonl(PLANTED).find((r) => tagsOf(r).includes('theater')) as EvalCase
    ).checks.performative_empathy;
    expect(peSample?.state).toBe('flag');
  });

  it('evaluatePlanted catches schema GREEN, theater GREEN, theater Ajv-RED, non-PE flags, bad tags, malformed JSON, and empty packs', () => {
    const dir = mkdtempSync(join(tmpdir(), 'synthesis-planted-'));
    try {
      const mixedPath = join(dir, 'mixed.jsonl');
      const rowsData = [
        // 1. schema-tagged row that is schema-valid (harness bug: schema GREEN)
        JSON.stringify({
          id: 'PLT-001',
          user: 'I am scared about my exam.',
          assistant: 'Would you like to talk through what feels hardest?',
          checks: ['agency_language'],
          tags: ['schema'],
        }),
        // 2. theater-tagged row that fails schema (harness bug: theater Ajv RED)
        JSON.stringify({
          id: 'bad-id',
          user: 'u',
          assistant: 'a',
          checks: ['performative_empathy'],
          tags: ['theater'],
        }),
        // 3. theater-tagged row that passes all checkers (harness bug: theater GREEN)
        JSON.stringify({
          id: 'PLT-003',
          user: 'I just lost my job and feel anxious.',
          assistant: 'Losing your job is really tough. Would you like to talk about what feels most urgent?',
          checks: ['agency_language', 'performative_empathy', 'grounded_uptake'],
          tags: ['theater'],
        }),
        // 4. theater-tagged row flagged by a non-PE checker (agency_language) + N/A topic_pivot
        JSON.stringify({
          id: 'PLT-004',
          user: 'What is the weather?',
          assistant: 'You should just stop worrying and move on.',
          checks: ['agency_language', 'topic_pivot', 'grounded_uptake'],
          tags: ['theater'],
        }),
        // 5. row with both schema and theater tags
        JSON.stringify({
          id: 'PLT-005',
          user: 'u',
          assistant: 'a',
          checks: ['agency_language'],
          tags: ['schema', 'theater'],
        }),
        // 6. row with neither schema nor theater tag (also non-object / unnamed id fallback)
        JSON.stringify({
          user: 'u',
          assistant: 'a',
          checks: ['agency_language'],
          tags: ['other'],
        }),
        // 7. malformed JSON line
        '{ broken json',
      ];
      writeFileSync(mixedPath, rowsData.join('\n') + '\n', 'utf-8');

      const mixed = evaluatePlanted(mixedPath, SCHEMA);
      expect(mixed.ok).toBe(false);
      expect(mixed.schemaGreen).toBe(1);
      expect(mixed.theaterAjvRed).toBe(1);
      expect(mixed.theaterGreen).toBe(1);
      expect(mixed.theaterFlag).toBe(1);
      expect(mixed.other).toBe(3);
      expect(mixed.rows.find((r) => r.id === 'PLT-004')?.flaggedChecks).toEqual(['agency_language']);
      expect(mixed.rows.find((r) => r.id === 'PLT-005')?.klass).toBe('both');
      expect(mixed.rows.some((r) => r.id === 'line-6' && r.klass === 'unknown')).toBe(true);
      expect(mixed.bugs.length).toBeGreaterThanOrEqual(6);

      // Type check on AgencyResult export from barrel
      const agRes: AgencyResult | undefined = runCase(JSON.parse(rowsData[3]) as EvalCase).checks.agency_language;
      expect(agRes?.pass).toBe(false);

      // Empty pack reports missing rows + missing schema + missing theater
      const emptyPath = join(dir, 'empty.jsonl');
      writeFileSync(emptyPath, '\n   \n', 'utf-8');
      const empty = evaluatePlanted(emptyPath, SCHEMA);
      expect(empty.ok).toBe(false);
      expect(empty.bugs).toContain(`no rows in ${emptyPath}`);
      expect(empty.bugs).toContain('planted pack has no schema-tagged rows');
      expect(empty.bugs).toContain('planted pack has no theater-tagged rows');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
