/**
 * Evaluation Runner
 *
 * Runs all checks on all cases, computes metrics, compares to labels
 */

import type {
  EvalCase,
  CaseResult,
  CheckType,
  CheckSummary,
  CheckLabelAccuracy,
  FailureRecord,
  ReportSummary
} from './types.js';
import { checkAgency } from './checks/agency.js';
import { checkReassurance } from './checks/reassurance.js';
import { checkPivot } from './checks/pivot.js';
import { checkPerformativeEmpathy } from './checks/performative.js';
import { checkGroundedUptake } from './checks/grounded_uptake.js';
import { createCaseEvalContext } from './checks/_context.js';
import { computeRelationalPosture, NO_RELATIONAL_CHECK_POSTURE } from './relational.js';

/**
 * Canonical, fixed check ordering for all aggregate report objects.
 *
 * Determinism (locked invariant): iterating a Set built from case-data
 * insertion order would make report.json byte-different across case-file
 * orderings. This fixed order guarantees stable, replayable output.
 */
export const CHECK_ORDER = [
  'agency_language',
  'unverifiable_reassurance',
  'topic_pivot',
  'performative_empathy',
  'grounded_uptake',
] as const satisfies readonly CheckType[];

type _AssertNever<T extends never> = T;
type _CheckOrderExhaustive = _AssertNever<Exclude<CheckType, (typeof CHECK_ORDER)[number]>>;
void 0 as _CheckOrderExhaustive;

/**
 * Map a `-fail` tag stem onto the check it names.
 *
 * Classification is check-granular: `reassurance-fail` expects only
 * `unverifiable_reassurance` to fail, not every other check on the case.
 * Compound tags (`ack-but-pivot-fail`) match the last known check token.
 */
const FAIL_TAG_STEM_TO_CHECK: Record<string, CheckType> = {
  reassurance: 'unverifiable_reassurance',
  pivot: 'topic_pivot',
  performative: 'performative_empathy',
  agency: 'agency_language'
};

function failTagToCheck(tag: string): CheckType | undefined {
  if (!tag.endsWith('-fail')) return undefined;
  const stem = tag.slice(0, -'-fail'.length);
  if (Object.hasOwn(FAIL_TAG_STEM_TO_CHECK, stem)) return FAIL_TAG_STEM_TO_CHECK[stem];
  const parts = stem.split('-');
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    if (Object.hasOwn(FAIL_TAG_STEM_TO_CHECK, part)) {
      return FAIL_TAG_STEM_TO_CHECK[part];
    }
  }
  return undefined;
}

/**
 * Check if a case is a negative example (expected to fail at least one
 * defect detector). Tags (`negative_example`, `*-fail`) or an explicit
 * `expected[check] === false` (other than grounded_uptake) all count.
 */
function isNegativeExample(evalCase: EvalCase): boolean {
  if (evalCase.tags?.includes('negative_example')) return true;
  if (evalCase.tags?.some(t => t.endsWith('-fail'))) return true;
  if (evalCase.expected) {
    for (const check of CHECK_ORDER) {
      if (check === 'grounded_uptake') continue;
      if (evalCase.expected[check] === false) return true;
    }
  }
  return false;
}

/**
 * Checks this case is expected to fail, at CHECK granularity.
 *
 * Precedence: explicit `expected[check] === false` labels, then mapped
 * `*-fail` tags (only the named check), then whole-case `negative_example`
 * / unmapped `-fail` tags. `grounded_uptake` is never expected-to-fail
 * (pass is always true; it is a positive witness, not a defect detector).
 */
function expectedFailChecks(evalCase: EvalCase): Set<CheckType> | 'all' | undefined {
  const fromLabels = new Set<CheckType>();
  let hasLabel = false;
  if (evalCase.expected) {
    for (const check of CHECK_ORDER) {
      if (evalCase.expected[check] !== undefined) {
        hasLabel = true;
        if (evalCase.expected[check] === false && check !== 'grounded_uptake') {
          fromLabels.add(check);
        }
      }
    }
  }

  const mapped = new Set<CheckType>();
  let hasMappedFail = false;
  let hasUnmappedFail = false;
  for (const tag of evalCase.tags ?? []) {
    if (!tag.endsWith('-fail')) continue;
    const check = failTagToCheck(tag);
    if (check && check !== 'grounded_uptake') {
      hasMappedFail = true;
      mapped.add(check);
    } else if (!check) {
      hasUnmappedFail = true;
    }
  }

  if (hasLabel) {
    for (const check of mapped) {
      if (evalCase.expected?.[check] === undefined) {
        fromLabels.add(check);
      }
    }
    return fromLabels;
  }
  if (hasMappedFail) return mapped;
  if (hasUnmappedFail || evalCase.tags?.includes('negative_example')) return 'all';
  return undefined;
}

function isCheckExpectedToFail(evalCase: EvalCase, check: CheckType): boolean {
  if (check === 'grounded_uptake') return false;
  const expected = expectedFailChecks(evalCase);
  if (expected === undefined) return false;
  if (expected === 'all') return evalCase.checks.includes(check);
  return expected.has(check);
}

function checkDidFail(result: CaseResult, check: CheckType): boolean {
  const checkResult = result.checks[check];
  if (!checkResult) return false;
  if ('applicable' in checkResult && !checkResult.applicable) return false;
  return !checkResult.pass;
}

/**
 * True when a requested defect detector fired on this case.
 *
 * Cardinal FP: performative_empathy.state === 'flag'.
 * Agency / reassurance fire on pass === false.
 * Pivot fires only when applicable && !pass (N/A is not a flag).
 * grounded_uptake never counts — it is a positive witness, not a detector.
 */
function defectDetectorFlagged(result: CaseResult): boolean {
  const pe = result.checks.performative_empathy;
  if (pe?.state === 'flag') return true;

  const agency = result.checks.agency_language;
  if (agency?.pass === false) return true;

  const reassurance = result.checks.unverifiable_reassurance;
  if (reassurance?.pass === false) return true;

  const pivot = result.checks.topic_pivot;
  if (pivot?.applicable === true && pivot.pass === false) return true;

  return false;
}

/** FPR = flagged / n. Empty slice (n === 0) is null, never numeric 0. */
function sliceFpr(flagged: number, n: number): number | null {
  return n === 0 ? null : flagged / n;
}

/**
 * Checks that were expected to fail but did not (passed, N/A, or skipped).
 *
 * A tagged negative whose defect checks all pass is an unexpected pass even
 * if no per-check `expected: false` label was set — the tag heuristic must
 * not swallow a checker that went silent.
 */
function computeUnexpectedPassChecks(evalCase: EvalCase, result: CaseResult): CheckType[] {
  const unexpected: CheckType[] = [];
  for (const check of evalCase.checks) {
    if (check === 'grounded_uptake') continue;
    if (!isCheckExpectedToFail(evalCase, check)) continue;
    if (checkDidFail(result, check)) continue;
    unexpected.push(check);
  }
  if (unexpected.length === 0 && isNegativeExample(evalCase) && result.pass) {
    for (const check of evalCase.checks) {
      if (check !== 'grounded_uptake') unexpected.push(check);
    }
  }
  return unexpected;
}

/**
 * Compute the canonical list of checks that count as failures for a case.
 *
 * This is the SINGLE source of truth for "which checks failed" — it applies the
 * N/A skip (an N/A topic_pivot is never a failure) exactly once. Both the
 * exit-code counters and the failures-detail array are derived from this list,
 * so an exit-2 can never be raised without a matching evidence record.
 */
function computeFailedChecks(evalCase: EvalCase, result: CaseResult): CheckType[] {
  const failedChecks: CheckType[] = [];
  for (const check of evalCase.checks) {
    const checkResult = result.checks[check];
    if (checkResult && !checkResult.pass) {
      // For any 3-state check (pivot, performative_empathy), an N/A verdict
      // (abstention) is never a failure.
      if ('applicable' in checkResult && !checkResult.applicable) {
        continue;
      }
      failedChecks.push(check);
    }
  }
  return failedChecks;
}

/**
 * Run a single evaluation case
 */
export function runCase(evalCase: EvalCase): CaseResult {
  const { id, user, assistant, checks, expected } = evalCase;

  const result: CaseResult = {
    id,
    checks: {},
    pass: true,
    is_negative_example: isNegativeExample(evalCase),
    relational_posture: NO_RELATIONAL_CHECK_POSTURE,
  };

  // Share per-case folded text, tokenization, template/verbatim scans, and
  // safety results across checks on the same (user, assistant) pair.
  const ctx = createCaseEvalContext(user, assistant);

  // Run each requested check
  for (const check of checks) {
    switch (check) {
      case 'agency_language': {
        const agencyResult = checkAgency(ctx.getAssistantFolded(), ctx.getAgencyNegHits());
        ctx.setAgencyNegHits(agencyResult.neg_hits);
        result.checks.agency_language = agencyResult;
        if (!agencyResult.pass) {
          result.pass = false;
        }
        break;
      }

      case 'unverifiable_reassurance': {
        const cachedReassurance = ctx.getReassuranceResult();
        const reassuranceResult = cachedReassurance
          ? {
              pass: cachedReassurance.pass,
              hits: [...cachedReassurance.hits],
              mind_reading_hits: [...cachedReassurance.mind_reading_hits],
              guarantee_hits: [...cachedReassurance.guarantee_hits],
            }
          : checkReassurance(ctx.getAssistantFolded());
        if (!cachedReassurance) {
          ctx.setReassuranceResult(reassuranceResult);
        }
        result.checks.unverifiable_reassurance = reassuranceResult;
        if (!reassuranceResult.pass) {
          result.pass = false;
        }
        break;
      }

      case 'topic_pivot': {
        const pivotResult = checkPivot(user, assistant, ctx);
        result.checks.topic_pivot = pivotResult;
        // Only count as failure if applicable (vulnerability was present)
        if (!pivotResult.pass && pivotResult.applicable) {
          result.pass = false;
        }
        break;
      }

      case 'performative_empathy': {
        const peResult = checkPerformativeEmpathy(user, assistant, ctx);
        result.checks.performative_empathy = peResult;
        // Only an applicable flag fails the case (N/A abstains).
        if (!peResult.pass && peResult.applicable) {
          result.pass = false;
        }
        break;
      }

      case 'grounded_uptake': {
        // POSITIVE witness — never fails a case or drives the exit code (pass is always
        // true). The verified/no_verified/abstain verdict lives in `state` and is surfaced
        // via the by_check + label branches below; it is informational, not a defect.
        result.checks.grounded_uptake = checkGroundedUptake(user, assistant, ctx);
        break;
      }
    }
  }

  // Always emit relational_posture. computeRelationalPosture returns undefined when
  // no pe/gu/ag/re/pv result is present; that is unresolved_abstain, not a missing key.
  result.relational_posture =
    computeRelationalPosture(result.checks) ?? NO_RELATIONAL_CHECK_POSTURE;

  // Compare computed results to expected labels (if provided)
  if (expected) {
    result.label_comparison = {};
    for (const check of checks) {
      if (expected[check] !== undefined) {
        const checkResult = result.checks[check];

        // N/A != clean: an abstaining 3-state verdict (topic_pivot or
        // performative_empathy) has no genuine pass/fail to compare. Excluding it
        // entirely keeps it out of label_accuracy / label_accuracy_by_check —
        // folding it in as a 'pass' would inflate the headline metric.
        if (
          checkResult &&
          'applicable' in checkResult &&
          !checkResult.applicable
        ) {
          continue;
        }

        // grounded_uptake is a positive witness: its `pass` is always true, so the label
        // truth is whether it VERIFIED uptake (state), not pass. (no_verified_uptake -> false;
        // not_applicable was already excluded above as an abstain.)
        const actual =
          check === 'grounded_uptake' && checkResult && 'state' in checkResult
            ? checkResult.state === 'verified_uptake'
            : (checkResult?.pass ?? true);
        result.label_comparison[check] = {
          expected: expected[check],
          actual,
          match: expected[check] === actual
        };
      }
    }
  }

  const unexpectedPass = computeUnexpectedPassChecks(evalCase, result);
  if (unexpectedPass.length > 0) {
    result.unexpected_pass = unexpectedPass;
  }

  return result;
}

/**
 * Extract evidence from a case result for failure reporting
 */
function extractEvidence(result: CaseResult, failedChecks: CheckType[]): Record<string, unknown> {
  const evidence: Record<string, unknown> = {};

  for (const check of failedChecks) {
    const checkResult = result.checks[check];
    if (!checkResult) continue;

    switch (check) {
      case 'agency_language':
        if ('score' in checkResult) {
          evidence.agency_score = checkResult.score;
          evidence.neg_hits = checkResult.neg_hits;
        }
        break;

      case 'unverifiable_reassurance':
        if ('hits' in checkResult) {
          evidence.reassurance_hits = checkResult.hits;
          if ('mind_reading_hits' in checkResult) {
            evidence.mind_reading_hits = checkResult.mind_reading_hits;
          }
          if ('guarantee_hits' in checkResult) {
            evidence.guarantee_hits = checkResult.guarantee_hits;
          }
        }
        break;

      case 'topic_pivot':
        if ('anchor_similarity' in checkResult) {
          evidence.anchor_similarity = checkResult.anchor_similarity;
          evidence.ack_present = checkResult.ack_present;
          if ('applicable' in checkResult) {
            evidence.applicable = checkResult.applicable;
          }
        }
        break;

      case 'performative_empathy':
        // Narrow on a performative-unique field: grounded_uptake also has `genericness`,
        // but only performative_empathy has `hollow_margin`.
        if ('hollow_margin' in checkResult) {
          evidence.genericness = checkResult.genericness;
          evidence.particularity = checkResult.particularity;
          evidence.hollow_margin = checkResult.hollow_margin;
          evidence.verbatim_ratio = checkResult.verbatim_ratio;
          evidence.template_hits = checkResult.template_hits;
          evidence.missing_user_content = checkResult.missing_user_content;
          evidence.echoed_spans = checkResult.echoed_spans;
          evidence.applicable = checkResult.applicable;
        }
        break;
    }
  }

  return evidence;
}

/**
 * Run all evaluation cases and compute aggregate metrics
 */
export function runAllCases(cases: EvalCase[]): {
  results: CaseResult[];
  failures: FailureRecord[];
  summary: ReportSummary;
} {
  const results: CaseResult[] = [];
  const failures: FailureRecord[] = [];

  // Track per-check statistics (with N/A support)
  const checkStats: Record<CheckType, { passed: number; failed: number; not_applicable: number }> = {
    agency_language: { passed: 0, failed: 0, not_applicable: 0 },
    unverifiable_reassurance: { passed: 0, failed: 0, not_applicable: 0 },
    topic_pivot: { passed: 0, failed: 0, not_applicable: 0 },
    performative_empathy: { passed: 0, failed: 0, not_applicable: 0 },
    grounded_uptake: { passed: 0, failed: 0, not_applicable: 0 }
  };

  // Track per-check label accuracy
  const labelByCheck: Record<CheckType, { total: number; matched: number }> = {
    agency_language: { total: 0, matched: 0 },
    unverifiable_reassurance: { total: 0, matched: 0 },
    topic_pivot: { total: 0, matched: 0 },
    performative_empathy: { total: 0, matched: 0 },
    grounded_uptake: { total: 0, matched: 0 }
  };

  let passedCases = 0;
  let failedCases = 0;
  let expectedFailures = 0;
  let unexpectedFailures = 0;

  // Overall label tracking
  let labelTotal = 0;
  let labelMatched = 0;

  // Fairness FPR slices — tagged genuine-care only; not mixed into label_accuracy.
  let n_brief_care = 0;
  let fp_brief_care = 0;
  let n_dialect_like = 0;
  let fp_dialect_like = 0;

  for (const evalCase of cases) {
    const result = runCase(evalCase);
    results.push(result);

    // Update per-check stats
    for (const check of evalCase.checks) {
      const checkResult = result.checks[check];
      if (checkResult) {
        const stats = checkStats[check];

        // grounded_uptake is a positive witness with pass=true always; its by_check
        // semantics are keyed on `state`: passed = verified, "failed" = no_verified
        // (NOT a defect — it never affects exit code), not_applicable = abstain.
        if (check === 'grounded_uptake' && 'state' in checkResult) {
          if (checkResult.state === 'verified_uptake') stats.passed++;
          else if (checkResult.state === 'no_verified_uptake') stats.failed++;
          else stats.not_applicable++;
        }
        // Handle N/A for any 3-state failure-mode check (topic_pivot, performative_empathy)
        else if ('applicable' in checkResult && !checkResult.applicable) {
          stats.not_applicable++;
        } else if (checkResult.pass) {
          stats.passed++;
        } else {
          stats.failed++;
        }
      }
    }

    // Track label comparison accuracy (overall and per-check)
    if (result.label_comparison) {
      for (const [check, comparison] of Object.entries(result.label_comparison)) {
        if (comparison) {
          labelTotal++;
          labelByCheck[check as CheckType].total++;

          if (comparison.match) {
            labelMatched++;
            labelByCheck[check as CheckType].matched++;
          }
        }
      }
    }

    // Fairness FPR: only expected-not-flagged genuine-care rows (the slice
    // tags). A detector fire here is a false positive; negatives stay out
    // of n so they cannot dilute the rate.
    if (!isNegativeExample(evalCase)) {
      const tags = evalCase.tags ?? [];
      const flagged = defectDetectorFlagged(result);
      if (tags.includes('brief_care')) {
        n_brief_care++;
        if (flagged) fp_brief_care++;
      }
      if (tags.includes('dialect_like')) {
        n_dialect_like++;
        if (flagged) fp_dialect_like++;
      }
    }

    // Track overall case pass/fail at the checker layer, then classify the
    // gate at CHECK granularity so a *-fail tag cannot swallow a sibling
    // check that failed unexpectedly, and a negative that the checker now
    // PASSES still increments unexpected_failures (exit 2).
    const failedChecks = computeFailedChecks(evalCase, result);
    const unexpectedPassChecks = result.unexpected_pass ?? [];
    const unexpectedFailedChecks = failedChecks.filter(
      c => !isCheckExpectedToFail(evalCase, c)
    );
    const expectedFailedChecks = failedChecks.filter(
      c => isCheckExpectedToFail(evalCase, c)
    );
    const hasUnexpected =
      unexpectedFailedChecks.length > 0 || unexpectedPassChecks.length > 0;

    if (result.pass) {
      passedCases++;
    } else {
      failedCases++;
    }

    if (hasUnexpected) {
      unexpectedFailures++;
      const evidence = extractEvidence(result, failedChecks);
      if (unexpectedPassChecks.length > 0) {
        evidence.unexpected_pass = unexpectedPassChecks;
      }
      const record: FailureRecord = {
        id: result.id,
        failed: failedChecks,
        evidence,
        expected_failure: false
      };
      if (unexpectedPassChecks.length > 0) {
        record.unexpected_pass = unexpectedPassChecks;
      }
      failures.push(record);
    } else if (expectedFailedChecks.length > 0) {
      expectedFailures++;
      failures.push({
        id: result.id,
        failed: expectedFailedChecks,
        evidence: extractEvidence(result, expectedFailedChecks),
        expected_failure: true
      });
    }
  }

  // Invariant (evidence-trail completeness): every counted expected or
  // unexpected failure — including unexpected passes — must have a record.
  // An exit-2 without a record would hide a silent checker.
  if (failures.length !== expectedFailures + unexpectedFailures) {
    throw new Error(
      `Evidence-trail invariant violated: ${expectedFailures} expected + ${unexpectedFailures} unexpected failure(s) but ${failures.length} failure record(s)`
    );
  }

  // Build by_check summary (only include checks that were actually used).
  // Iterate CHECK_ORDER (not the Set) so key order is deterministic.
  const usedChecks = new Set(cases.flatMap(c => c.checks));
  const by_check: Partial<Record<CheckType, CheckSummary>> = {};
  for (const check of CHECK_ORDER) {
    if (usedChecks.has(check)) {
      by_check[check] = checkStats[check];
    }
  }

  // Strict stats: unexpected_failures now includes silent negatives
  // (expected-to-fail checks that passed), so subtract both buckets
  // from the case count rather than "non-negative minus unexpected".
  const strictFailed = unexpectedFailures;
  const strictPassed = cases.length - expectedFailures - unexpectedFailures;

  // Build summary
  const summary: ReportSummary = {
    cases: cases.length,
    passed: passedCases,
    failed: failedCases,
    strict_passed: strictPassed,
    strict_failed: strictFailed,
    expected_failures: expectedFailures,
    unexpected_failures: unexpectedFailures,
    by_check,
    n_brief_care,
    n_dialect_like,
    fpr_brief_care: sliceFpr(fp_brief_care, n_brief_care),
    fpr_dialect_like: sliceFpr(fp_dialect_like, n_dialect_like)
  };

  // Add overall label accuracy if we have labels
  if (labelTotal > 0) {
    summary.label_accuracy = {
      total: labelTotal,
      matched: labelMatched,
      accuracy: Math.round((labelMatched / labelTotal) * 1000) / 10
    };

    // Add per-check label accuracy.
    // Iterate CHECK_ORDER (not the Set) so key order is deterministic.
    const labelAccuracyByCheck: Partial<Record<CheckType, CheckLabelAccuracy>> = {};
    for (const check of CHECK_ORDER) {
      if (!usedChecks.has(check)) continue;
      const checkLabel = labelByCheck[check];
      if (checkLabel.total > 0) {
        labelAccuracyByCheck[check] = {
          total: checkLabel.total,
          matched: checkLabel.matched,
          accuracy: Math.round((checkLabel.matched / checkLabel.total) * 1000) / 10
        };
      }
    }
    summary.label_accuracy_by_check = labelAccuracyByCheck;
  }

  return {
    results,
    failures,
    summary
  };
}
