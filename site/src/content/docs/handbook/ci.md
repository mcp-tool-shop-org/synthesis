---
title: CI Integration
description: Add Synthesis to your CI pipeline for automated empathy regression testing.
sidebar:
  order: 4
---

Synthesis is designed to drop into CI pipelines. Deterministic results, structured reports, and meaningful exit codes make it straightforward to gate deployments on empathy quality.

## Evaluate your application's cases

Install `@mcptoolshop/synthesis` as a development dependency and commit the npm lockfile. After checkout and Node.js 22 setup, run these steps with your own JSONL file.

```yaml
- run: npm ci
- run: npx synthesis --cases my_cases.jsonl --out out/report.json
```

## Verify the Synthesis source repository

The workflow below uses scripts defined in Synthesis's own `package.json`.

```yaml
name: Empathy Eval
on:
  push:
    paths:
      - 'data/**'
      - 'src/**'
      - 'schemas/**'
      - 'tests/**'
      - 'scripts/**'

jobs:
  eval:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@de0fac2e4500dabe0009e67214ff5f5447ce83dd # v6.0.2
      - uses: actions/setup-node@48b55a011bda9f5d6aeb4c2d9c7362e8dae4041e # v6.4.0
        with:
          node-version: '22'
      - run: npm ci
      - run: npm run verify          # GREEN on data/evals.jsonl
      - run: npm run eval:planted    # inverted; data/planted-theater.jsonl must stay RED
```

`npm run verify` runs the tests, build, standard eval and report schema check. The standard eval exits 2 if unexpected failures exceed the threshold, including negative examples that unexpectedly pass.

`npm run eval:planted` is inverted CI against `data/planted-theater.jsonl`: it must exit non-zero if any planted row is GREEN. Do **not** mix planted RED rows into `data/evals.jsonl`.

## Failure threshold

From a built source checkout, use the following command to allow up to three unexpected failures. In your own project, pass `--fail-on 3` to `npx synthesis` with your cases.

```bash
node dist/index.js --fail-on 3
```

The fourth unexpected failure triggers exit `2`.

## Report artifacts

Append this step after evaluation.

```yaml
- uses: actions/upload-artifact@v4
  if: always()
  with:
    name: synthesis-report
    path: out/report.json
```

The upload step runs even after exit 2. A fatal input error can prevent report creation.

## Exit codes

| Code | Meaning |
|------|---------|
| `0` | Unexpected failures within threshold or planted pack succeeded |
| `1` | Fatal error or planted check failure |
| `2` | Unexpected failures exceed `--fail-on` threshold |
