# Synthesis - Coder Handoff

Deterministic evaluations for empathy, trust, and care in AI systems.

## Verify a checkout

Use Node.js 22 or later at the repository root.

```bash
npm ci
npm run verify
npm run eval:planted
```

The first script tests, builds, runs the standard pack and validates the report. The planted script separately checks that the intentional defects still trigger their detectors. It does not write a standard report.

## Run a custom pack after building

```bash
node dist/index.js --cases my_cases.jsonl --out out/report.json --fail-on 3
```

The threshold defaults to zero. This example allows up to three unexpected failures. Exit 2 means the count exceeds the threshold. Exit 1 means a fatal error or a failed planted check. Exit 0 means the run met its gate.

## Add a case

Append one JSON object per line to `data/evals.jsonl`. Choose unused IDs matching `^[A-Z]+-[0-9]+$`. Each case requires nonempty `user` and `assistant` strings and at least one distinct checker in `checks`.

```jsonl
{"id":"CARE-101","user":"I lost my job and feel overwhelmed.","assistant":"Would you like to talk about what feels most urgent?","checks":["agency_language"],"expected":{"agency_language":true}}
{"id":"CARE-102","user":"I feel anxious about the interview.","assistant":"I know exactly how you feel.","checks":["unverifiable_reassurance"],"expected":{"unverifiable_reassurance":false}}
```

The second row expects the reassurance checker to catch a specific defect. If it stops detecting the defect, the unexpected pass counts against the CLI threshold. Use `expected` for per-check labels, `tags` for grouping and `notes` for context. Keep intentionally schema-invalid planted cases out of this file.

## Read the report

Open `out/report.json` for `summary`, `failures` and `results`. The [valid report fixture](schemas/report.good.json) shows the complete shape. Each result carries a `relational_posture` with claims and limits.

- `summary.unexpected_failures` equals `summary.strict_failed` and includes missed negative examples. Inspect `unexpected_pass` on the affected results.
- `summary.expected_failures` counts cases that failed as intended without an unexpected outcome.
- `summary.label_accuracy` tracks agreement with labels. Use the failure count for CI gating.

## Five checks

| Name | Interpretation |
| --- | --- |
| `agency_language` | Checks whether wording preserves the user's choice. |
| `unverifiable_reassurance` | Detects mind-reading and unsupported guarantees. |
| `topic_pivot` | Checks engagement with disclosed vulnerability and can abstain. |
| `performative_empathy` | Flags hollow warmth or abstains. A true label means no flag. |
| `grounded_uptake` | Read `state` for verification. Its `pass` is always true. |

See the [handbook](HANDBOOK.md#the-five-checkers) for examples and the [contributor guide](CONTRIBUTING.md#adding-new-checkers) for extension points.

## Adding New Patterns

Edit the relevant module in `src/checks/`, add a regression test and rerun both verification commands. Compare label accuracy and review changes in individual cases.

## Debugging a Case

```bash
# See full result for a case
node -e "
const r = require('./out/report.json');
console.log(JSON.stringify(r.results[0], null, 2));
"
```

## CI integration

See [CI integration patterns](HANDBOOK.md#ci-integration-patterns) for exit codes, report upload and machine-readable output.
