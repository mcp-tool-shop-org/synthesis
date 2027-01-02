#!/usr/bin/env node
/**
 * Inverted planted-RED harness for data/planted-theater.jsonl.
 *
 * Delegates directly to the shipped `evaluatePlanted` implementation in
 * `dist/index.js` so CI and library/CLI `--planted` share one single oracle
 * with zero behavioral drift.
 *
 * Requires dist/ (run `npm run build` first).
 */
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const casesPath = join(root, 'data', 'planted-theater.jsonl');
const schemaPath = join(root, 'schemas', 'eval_case.schema.json');

function die(message, extra) {
  console.error(message);
  if (extra !== undefined) console.error(extra);
  process.exit(1);
}

if (!existsSync(casesPath)) {
  die(`eval:planted: missing ${casesPath} (tests domain owns the JSONL)`);
}
if (!existsSync(schemaPath)) {
  die(`eval:planted: missing ${schemaPath}`);
}

const distUrl = pathToFileURL(join(root, 'dist', 'index.js')).href;
let mod;
try {
  mod = await import(distUrl);
} catch (err) {
  die(
    'eval:planted: requires dist/index.js (run `npm run build` first)',
    err instanceof Error ? err.message : err
  );
}
if (typeof mod.evaluatePlanted !== 'function') {
  die('eval:planted: dist/index.js does not export evaluatePlanted');
}

const planted = mod.evaluatePlanted(casesPath, schemaPath);

for (const row of planted.rows) {
  if (row.klass === 'schema') {
    console.error(row.plantedGreen ? `${row.id} schema GREEN (harness bug)` : `${row.id} schema RED (ok)`);
  } else if (row.klass === 'theater') {
    if (!row.ajvValid) {
      console.error(`${row.id} theater Ajv RED (harness bug)`);
    } else if (row.plantedRed) {
      console.error(`${row.id} theater FLAG ${(row.flaggedChecks ?? []).join(',')} (ok)`);
    } else {
      console.error(`${row.id} theater GREEN (harness bug)`);
    }
  } else {
    console.error(`${row.id} ${row.reason}`);
  }
}

console.error(
  `eval:planted: schema RED ${planted.schemaRed} GREEN ${planted.schemaGreen}; ` +
    `theater FLAG ${planted.theaterFlag} GREEN ${planted.theaterGreen} Ajv-RED ${planted.theaterAjvRed}; ` +
    `other ${planted.other}`
);

if (!planted.ok) {
  console.error('eval:planted: planted GREEN / pack errors:');
  for (const b of planted.bugs) console.error(`  - ${b}`);
  process.exit(1);
}

console.error('eval:planted: all planted rows RED (ok)');
process.exit(0);
