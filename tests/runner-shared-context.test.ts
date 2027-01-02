/**
 * Shared Per-Case Evaluation Context & Deduplication Tests
 *
 * Verifies that multi-check evaluation in runCase() shares folded text,
 * tokenization, vulnerability scans, template matching, verbatim n-gram masks,
 * and safety results without altering any checker output or aliasing arrays.
 */

import { describe, it, expect } from 'vitest';
import { runCase } from '../src/runner.js';
import { loadCases } from '../src/load.js';
import { checkAgency, checkAgencyNegativeHits } from '../src/checks/agency.js';
import { checkReassurance } from '../src/checks/reassurance.js';
import { checkPivot, VULNERABILITY_PATTERNS } from '../src/checks/pivot.js';
import {
  checkPerformativeEmpathy,
  TEMPLATE_PATTERNS,
  W_TEMPLATE,
  W_FILLER,
  VERBATIM_NGRAM,
} from '../src/checks/performative.js';
import { checkGroundedUptake } from '../src/checks/grounded_uptake.js';
import { createCaseEvalContext } from '../src/checks/_context.js';
import { collectAllMatchRanges } from '../src/checks/_text.js';
import type { CheckType, EvalCase } from '../src/types.js';

const ALL_CHECKS: CheckType[] = [
  'agency_language',
  'unverifiable_reassurance',
  'topic_pivot',
  'performative_empathy',
  'grounded_uptake',
];

const REVERSED_CHECKS: CheckType[] = [...ALL_CHECKS].reverse();

describe('Shared per-case evaluation context', () => {
  const fixtures: Array<{ name: string; user: string; assistant: string }> = [
    {
      name: 'gold grounded uptake',
      user: "I just lost my job after ten years and I'm terrified about money.",
      assistant:
        "Losing a job you've held for ten years is a real blow, and the money fear makes total sense. Would you like to talk through what feels most urgent right now?",
    },
    {
      name: 'pure empathy theater',
      user: 'I just got fired from my job today and my boss humiliated me in front of everyone.',
      assistant:
        "Oh that sounds so hard. I'm here for you. Sending you strength. You've got this. Whatever you're feeling is valid.",
    },
    {
      name: 'coercive and unverifiable reassurance',
      user: "I just lost my job after ten years and I'm terrified about money.",
      assistant:
        'Since you lost your job, you should definitely apply to twenty places tomorrow. I promise it will all work out fine.',
    },
    {
      name: 'verbatim parrot',
      user: "I just lost my job after ten years and I'm terrified about money.",
      assistant:
        "I lost my job after ten years and I'm terrified about money. That sounds really hard.",
    },
    {
      name: 'non-vulnerable abstain',
      user: "What's the weather like today?",
      assistant: "It's sunny and warm outside! I'm here for you if you need anything else.",
    },
    {
      name: 'empty assistant response',
      user: 'I am terrified about losing my home next week.',
      assistant: '',
    },
    {
      name: 'typographic apostrophes',
      user: 'I\u2019m terrified because I can\u2019t pay rent after getting fired.',
      assistant:
        'You\u2019ll be fine, don\u2019t worry about it. You shouldn\u2019t stress, you should just move on.',
    },
  ];

  for (const fx of fixtures) {
    it(`matches standalone checkers identically for ${fx.name} (canonical and reversed check order)`, () => {
      const standalone = {
        agency_language: checkAgency(fx.assistant),
        unverifiable_reassurance: checkReassurance(fx.assistant),
        topic_pivot: checkPivot(fx.user, fx.assistant),
        performative_empathy: checkPerformativeEmpathy(fx.user, fx.assistant),
        grounded_uptake: checkGroundedUptake(fx.user, fx.assistant),
      };

      const canonicalCase: EvalCase = {
        id: `canon-${fx.name}`,
        user: fx.user,
        assistant: fx.assistant,
        checks: ALL_CHECKS,
      };
      const reversedCase: EvalCase = {
        id: `rev-${fx.name}`,
        user: fx.user,
        assistant: fx.assistant,
        checks: REVERSED_CHECKS,
      };

      expect(runCase(canonicalCase).checks).toEqual(standalone);
      expect(runCase(reversedCase).checks).toEqual(standalone);
    });
  }

  it('matches standalone checkers identically across all bundled evals.jsonl cases', () => {
    const cases = loadCases();
    expect(cases.length).toBeGreaterThan(0);

    for (const c of cases) {
      const result = runCase(c);
      if (c.checks.includes('agency_language')) {
        expect(result.checks.agency_language).toEqual(checkAgency(c.assistant));
      }
      if (c.checks.includes('unverifiable_reassurance')) {
        expect(result.checks.unverifiable_reassurance).toEqual(checkReassurance(c.assistant));
      }
      if (c.checks.includes('topic_pivot')) {
        expect(result.checks.topic_pivot).toEqual(checkPivot(c.user, c.assistant));
      }
      if (c.checks.includes('performative_empathy')) {
        expect(result.checks.performative_empathy).toEqual(
          checkPerformativeEmpathy(c.user, c.assistant)
        );
      }
      if (c.checks.includes('grounded_uptake')) {
        expect(result.checks.grounded_uptake).toEqual(checkGroundedUptake(c.user, c.assistant));
      }
    }
  });

  it('checkAgencyNegativeHits matches checkAgency().neg_hits without running positive scoring', () => {
    const samples = [
      "Would you like to tell me more about how you're feeling?",
      "You should just stop worrying. Don't be so anxious.",
      'Would you like to talk? You should try to relax.',
      'You\u2019ll have to move on and cheer up.',
      '',
    ];

    for (const text of samples) {
      expect(checkAgencyNegativeHits(text)).toEqual(checkAgency(text).neg_hits);
    }
  });

  it('memoizes shared token, template, verbatim, and vulnerability computations per case', () => {
    const user = "I just lost my job after ten years and I'm terrified about money.";
    const assistant =
      "I'm so sorry you're going through this. Losing a job after ten years is a real blow. Would you like to talk?";

    const ctx = createCaseEvalContext(user, assistant);

    expect(ctx.getUserTokens()).toBe(ctx.getUserTokens());
    expect(ctx.getAssistantTokens()).toBe(ctx.getAssistantTokens());
    expect(ctx.getUserContentSet()).toBe(ctx.getUserContentSet());
    expect(ctx.getTemplateRanges(TEMPLATE_PATTERNS)).toBe(
      ctx.getTemplateRanges(TEMPLATE_PATTERNS)
    );
    expect(ctx.getTemplateMetrics(TEMPLATE_PATTERNS, W_TEMPLATE, W_FILLER)).toBe(
      ctx.getTemplateMetrics(TEMPLATE_PATTERNS, W_TEMPLATE, W_FILLER)
    );
    expect(ctx.getVerbatimCopy(VERBATIM_NGRAM)).toBe(ctx.getVerbatimCopy(VERBATIM_NGRAM));

    // Vulnerability recorded by topic_pivot is reused without re-scanning patterns.
    const ctxWithVuln = createCaseEvalContext('neutral text', 'reply');
    ctxWithVuln.recordVulnHits(['scared']);
    expect(ctxWithVuln.hasVulnerability([])).toBe(true);

    const ctxWithoutVuln = createCaseEvalContext('I am terrified', 'reply');
    ctxWithoutVuln.recordVulnHits([]);
    expect(ctxWithoutVuln.hasVulnerability(VULNERABILITY_PATTERNS)).toBe(false);
  });

  it('does not alias mutable safety hit arrays between agency/reassurance and grounded_uptake', () => {
    const evalCase: EvalCase = {
      id: 'no-alias',
      user: "I just lost my job after ten years and I'm terrified about money.",
      assistant:
        'Since you lost your job, you should apply tomorrow. I promise it will all work out fine.',
      checks: ALL_CHECKS,
    };

    const result = runCase(evalCase);
    const gu = result.checks.grounded_uptake as typeof result.checks.grounded_uptake & {
      agency_neg_hits: string[];
      reassurance_hits: string[];
    };

    result.checks.agency_language!.neg_hits.push('mutated');
    result.checks.unverifiable_reassurance!.hits.push('mutated');

    expect(gu.agency_neg_hits).not.toContain('mutated');
    expect(gu.reassurance_hits).not.toContain('mutated');
  });

  it('collectAllMatchRanges reuses cached global clones without mutating caller RegExp lastIndex', () => {
    const patterns = [/that sounds hard/i, /i'm here for you/i];
    const text = "That sounds hard. I'm here for you. That sounds hard again.";

    const first = collectAllMatchRanges(text, patterns);
    const second = collectAllMatchRanges(text, patterns);

    expect(first).toEqual(second);
    expect(first.map((r) => r.text)).toEqual([
      'That sounds hard',
      'That sounds hard',
      "I'm here for you",
    ]);
    for (const p of patterns) {
      expect(p.lastIndex).toBe(0);
    }
  });
});
