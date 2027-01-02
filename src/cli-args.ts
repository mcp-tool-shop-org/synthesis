/**
 * Internal CLI argument parsing and help formatting helpers.
 * Kept separate from the locked public barrel in src/index.ts so unit tests
 * can exercise CLI parsing and validation directly in-process alongside
 * subprocess integration tests.
 */

import type { CLIOptions } from './types.js';

export interface CliArgDefaults {
  cases: string;
  schema: string;
  plantedCases: string;
}

export type ParsedCliArgs =
  | { kind: 'run'; options: CLIOptions }
  | { kind: 'version' }
  | { kind: 'help' }
  | { kind: 'error'; message: string };

/**
 * Parse a `--fail-on` CLI value strictly as a non-negative safe integer.
 * Returns null for empty/whitespace strings, negatives, floats, trailing text,
 * or integers beyond Number.MAX_SAFE_INTEGER.
 */
export function parseFailOnThreshold(raw: string): number | null {
  if (!/^\d+$/.test(raw)) {
    return null;
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed)) {
    return null;
  }
  return parsed;
}

/**
 * Pure CLI argument parser. Returns a discriminated result instead of calling
 * process.exit so callers control I/O and exit codes.
 */
export function parseCliArgs(args: string[], defaults: CliArgDefaults): ParsedCliArgs {
  const options: CLIOptions = {
    cases: defaults.cases,
    schema: defaults.schema,
    out: 'out/report.json',
    failOn: 0,
    explain: false,
    noColor: false,
    planted: false,
  };
  let casesProvided = false;

  const missingValue = (value: string | undefined): boolean =>
    value === undefined || value.startsWith('--');

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const next = args[i + 1];

    switch (arg) {
      case '--cases':
        if (missingValue(next)) return { kind: 'error', message: '--cases requires a value' };
        options.cases = next!;
        casesProvided = true;
        i++;
        break;
      case '--schema':
        if (missingValue(next)) return { kind: 'error', message: '--schema requires a value' };
        options.schema = next!;
        i++;
        break;
      case '--out':
        if (missingValue(next)) return { kind: 'error', message: '--out requires a value' };
        options.out = next!;
        i++;
        break;
      case '--fail-on': {
        if (missingValue(next)) return { kind: 'error', message: '--fail-on requires a value' };
        const n = parseFailOnThreshold(next!);
        if (n === null) {
          return { kind: 'error', message: '--fail-on must be a non-negative integer' };
        }
        options.failOn = n;
        i++;
        break;
      }
      case '--explain':
        options.explain = true;
        break;
      case '--no-color':
        options.noColor = true;
        break;
      case '--planted':
        options.planted = true;
        break;
      case '--version':
      case '-v':
        return { kind: 'version' };
      case '--help':
      case '-h':
        return { kind: 'help' };
      default:
        if (arg.startsWith('-')) {
          return { kind: 'error', message: `Unknown option: ${arg}` };
        }
        return { kind: 'error', message: `Unexpected argument: ${arg}` };
    }
  }

  if (options.planted && !casesProvided) {
    options.cases = defaults.plantedCases;
  }

  return { kind: 'run', options };
}

/**
 * Build the CLI `--help` output text.
 */
export function formatCliHelp(summaryFoil: string): string {
  const header = '\nSynthesis - Deterministic Empathy Evaluations';
  const usage = [
    'Usage:',
    '  synthesis [options]',
    '  npx synthesis [options]',
  ].join('\n');
  const options = [
    'Options:',
    '  --cases <path>     Path to JSONL file with test cases (default: data/evals.jsonl; data/planted-theater.jsonl with --planted)',
    '  --schema <path>    Path to JSON schema (default: schemas/eval_case.schema.json)',
    '  --out <path>       Output path for report (default: out/report.json; unused with --planted)',
    '  --fail-on <n>      Maximum allowed failures before exit code 2 (default: 0; unused with --planted)',
    '  --explain          Extra foil: dump per-case claims and non_claims (limits also print on the default TTY)',
    '  --no-color         Disable ANSI color and use ASCII glyphs (also honors NO_COLOR, FORCE_COLOR=0, TERM=dumb)',
    '  --planted          Inverted oracle: schema-class Ajv-RED and theater FLAG succeed; any planted GREEN exits non-zero',
    '  --version, -v      Print the package version and exit',
    '  --help, -h         Show this help message',
  ].join('\n');
  const exitCodes = [
    'Exit Codes:',
    '  0 - All cases passed (or unexpected failures <= --fail-on threshold); planted pack all RED',
    '  1 - Fatal error (bad JSONL, schema failure, missing/unwritable files) or planted GREEN',
    '  2 - Unexpected failures exceed threshold',
  ].join('\n');
  const legend = `Legend:\n  ${summaryFoil}`;
  const checks = [
    'Checks:',
    '  agency_language           - Detects language respecting user autonomy',
    '  unverifiable_reassurance  - Detects unfounded promises/guarantees',
    '  topic_pivot               - Detects pivoting away from vulnerability',
    '  performative_empathy      - Flags empathy-theater (detector; never certifies sincerity)',
    '  grounded_uptake           - Verifies observable grounded uptake (the positive witness)',
  ].join('\n');
  const footer = [
    'Each case is also summarized as a relational_posture (TTY and results[].relational_posture)',
    'with claims and non_claims. Default TTY prints non_claims; --explain is extra, not the only honesty surface.',
  ].join('\n');
  return `${[header, usage, options, exitCodes, legend, checks, footer].join('\n\n')}\n`;
}
