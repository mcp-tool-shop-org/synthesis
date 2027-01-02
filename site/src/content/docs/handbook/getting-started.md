---
title: Getting Started
description: Install Synthesis and run your first deterministic eval.
sidebar:
  order: 1
---

Synthesis is a deterministic eval framework that catches relational failure modes in AI assistant responses. No LLM judge, no probabilistic scoring — just rule-based pattern matching that produces auditable evidence.

## Installation

Use Node.js 22 or later. In your application directory, install from npm.

```bash
npm install @mcptoolshop/synthesis
```

Or clone and build from source:

```bash
git clone https://github.com/mcp-tool-shop-org/synthesis.git
cd synthesis
npm install
npm run build
```

## Run your first eval

After installing from npm, run the packaged CLI in your project:

```bash
npx synthesis
npx synthesis --planted
```

Both commands use the package's own data and schemas. Explicit input paths and the report path resolve from your working directory. In a source checkout, run `npm run build` followed by `npm run eval` for the standard suite.

The standard run loads the bundled GREEN pack from `data/evals.jsonl`, runs its checks, and writes a JSON report to `out/report.json`.

Exit code `0` means no unexpected failures.

A separate planted pack lives at `data/planted-theater.jsonl`. Run it with `npx synthesis --planted` after installation or `npm run eval:planted` from a built source checkout. Planted mode writes no standard report. That harness is inverted: every planted row must stay RED (schema-invalid or theater-flagged). Do **not** mix planted RED rows into `data/evals.jsonl` — `npm run eval` and `npm run verify` stay GREEN against the evals pack only.

## Development mode

From the Synthesis source checkout, run the TypeScript entry point without a build step.

```bash
npm run dev
```

## What happens during an eval

1. **Load** — Synthesis reads your JSONL test cases and validates each one against the JSON schema
2. **Check** — Each case runs through the checkers specified in its `checks` array
3. **Compare** — If `expected` labels are provided, computed results are compared against ground truth
4. **Report** — A structured JSON report is written with per-case results, evidence, and aggregate metrics

## Next steps

- Learn how the [checkers](/synthesis/handbook/checkers/) work under the hood
- Write your own [test cases](/synthesis/handbook/test-cases/)
- Set up [CI integration](/synthesis/handbook/ci/) for automated empathy regression testing
