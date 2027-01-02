/**
 * JSONL Loader with AJV Schema Validation
 */

import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv, { type ValidateFunction } from 'ajv';
import addFormats from 'ajv-formats';
import type { EvalCase } from './types.js';
import { useAsciiGlyphs } from './color.js';

export const DEFAULT_SCHEMA = fileURLToPath(new URL('../schemas/eval_case.schema.json', import.meta.url));
export const DEFAULT_CASES = fileURLToPath(new URL('../data/evals.jsonl', import.meta.url));

const RESOLVED_DEFAULT_SCHEMA = resolve(DEFAULT_SCHEMA);

interface CachedValidator {
  validate: ValidateFunction;
  mtimeNs: bigint;
  size: bigint;
  ino: bigint;
}

let defaultSchemaValidator: ValidateFunction | null = null;
const validatorCache = new Map<string, CachedValidator>();

function compileSchemaFile(resolvedPath: string): ValidateFunction {
  // NOTE: the schema's `additionalProperties: false` is load-bearing for safety:
  // it rejects unexpected keys (e.g. `__proto__`, `constructor`) in untrusted JSONL
  // input, providing prototype-pollution protection at the validation boundary.
  const schemaContent = readFileSync(resolvedPath, 'utf-8');
  const schema = JSON.parse(schemaContent);
  const ajv = new Ajv({ allErrors: true, strict: false });
  addFormats(ajv);
  return ajv.compile(schema);
}

/**
 * Return a cached AJV validator for `schemaPath`, invalidating automatically
 * when a custom schema file changes on disk.
 */
export function getCompiledValidator(schemaPath = DEFAULT_SCHEMA): ValidateFunction {
  const resolvedPath = resolve(schemaPath);
  if (resolvedPath === RESOLVED_DEFAULT_SCHEMA) {
    if (!defaultSchemaValidator) {
      defaultSchemaValidator = compileSchemaFile(resolvedPath);
    }
    return defaultSchemaValidator;
  }

  const stat = statSync(resolvedPath, { bigint: true });
  const cached = validatorCache.get(resolvedPath);
  if (
    cached &&
    cached.mtimeNs === stat.mtimeNs &&
    cached.size === stat.size &&
    cached.ino === stat.ino
  ) {
    return cached.validate;
  }

  const validate = compileSchemaFile(resolvedPath);
  validatorCache.set(resolvedPath, {
    validate,
    mtimeNs: stat.mtimeNs,
    size: stat.size,
    ino: stat.ino,
  });
  return validate;
}

/**
 * Load and validate evaluation cases from a JSONL file.
 * Throws if any line is Ajv-invalid — mixed planted-RED packs must use
 * evaluatePlanted() instead.
 */
export function loadCases(casesPath = DEFAULT_CASES, schemaPath = DEFAULT_SCHEMA): EvalCase[] {
  const validate = getCompiledValidator(schemaPath);

  // Load JSONL file
  const content = readFileSync(casesPath, 'utf-8');
  const lines = content.trim().split('\n');

  const cases: EvalCase[] = [];
  const errors: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch (e) {
      errors.push(`Line ${i + 1}: Invalid JSON - ${(e as Error).message}`);
      continue;
    }

    // Validate against schema
    if (!validate(parsed)) {
      const errorMessages = validate.errors
        ?.map(err => `${err.instancePath || '/'}: ${err.message}`)
        .join(', ');
      const caseId =
        parsed !== null && typeof parsed === 'object' && typeof (parsed as { id?: unknown }).id === 'string'
          ? (parsed as { id: string }).id || 'unknown'
          : 'unknown';
      errors.push(`Line ${i + 1} (${caseId}): ${errorMessages}`);
      continue;
    }

    cases.push(parsed as EvalCase);
  }

  if (errors.length > 0) {
    const ascii = useAsciiGlyphs(process.stderr);
    console.error(ascii ? '\n[x] Schema validation errors:' : '\n❌ Schema validation errors:');
    const bullet = ascii ? '*' : '•';
    for (const err of errors) {
      console.error(`  ${bullet} ${err}`);
    }
    throw new Error(`Failed to load ${errors.length} case(s)`);
  }

  // An empty/whitespace-only cases file is not a vacuous pass — it is a fatal
  // input error. Without this guard, zero cases would exit 0 (N/A != clean).
  if (cases.length === 0 && errors.length === 0) {
    throw new Error('No valid cases found in ' + casesPath);
  }

  return cases;
}

/**
 * Validate a single case (useful for testing)
 */
export function validateCase(evalCase: unknown, schemaPath = DEFAULT_SCHEMA): { valid: boolean; errors?: string[] } {
  const validate = getCompiledValidator(schemaPath);

  if (validate(evalCase)) {
    return { valid: true };
  }

  return {
    valid: false,
    errors: validate.errors?.map(err => `${err.instancePath || '/'}: ${err.message}`)
  };
}
