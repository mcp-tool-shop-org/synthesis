# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.3.5] - 2026-12-08

### Security

- **OpenSSF Scorecard hardening & workflow pinning:** Added `.github/workflows/scorecard.yml` for weekly SARIF/OIDC supply-chain audits, locked top-level `permissions: {}` with job-scoped least-privilege permissions across `ci.yml`, `pages.yml`, and `release.yml`, pinned GitHub Actions (`checkout` v7.0.1, `setup-node` v7.1.0, `deploy-pages` v5.0.1), hardened `release.yml` to run on Node 24 natively with `npm ci --ignore-scripts`, added `CONTRIBUTING.md` security reporting guidance and expanded `SECURITY.md` advisory/disclosure policy, and added the OpenSSF Best Practices Passing badge (`#17814`) to `README.md`.
- **Property-based fuzz testing & input guards:** Added `tests/fuzz.test.ts` (`fast-check` fuzz suite) and input-validation/safety hardening in `src/load.ts`, `src/runner.ts`, `src/checks/performative.ts`, and `src/checks/similarity.ts`.
- **CI & dependency maintenance:** Updated root toolchain (`typescript` `^7.0.2`, `vitest`/`@vitest/ui` `^5.1.2`, `@types/node` `^26.6.11`), updated `site/` dependencies (`astro` `^7.4.13`, `@astrojs/starlight` `^0.43.2`, `tailwindcss`/`@tailwindcss/vite` `^4.3.5`, `postcss-selector-parser` `^7.1.6` override), enabled PR build verification in `pages.yml`, and pinned `@dogfood-lab/atlas@1.28.0` in CI.

## [1.3.4] - 2026-10-14

### Security

- **Dev-only dependency update; no code changed and nothing in the published package moves.** `vitest` and `@vitest/ui` are raised from `^3.2.7` to `^4.1.11`, which clears the last two moderate advisories in `vitest` and `@vitest/mocker` (a path traversal through the mock redirect) that 1.3.3 had to leave open; npm 11 installs this tree where npm 10 failed with an `edgesOut` error. The documentation site's lockfile (`site/`, not part of the published package) is updated too: `sharp` 0.35.5, `source-map-js` 1.2.2, `http-cache-semantics` 4.3.0 and `smol-toml` 1.9.1. `vite` moves to 8.3.4. `npm audit` now reports 0 vulnerabilities; build and the 198 tests pass on vitest 4.1.11.

## [1.3.3] - 2026-10-15

### Security

- **Dependency updates; no code changed.** `npm audit fix` within the declared ranges, plus `vitest` and `@vitest/ui` raised to `^3.2.7`: `fast-uri` 3.1.8 (a runtime dependency, eight advisories), `postcss` 8.5.30, `nanoid` 3.3.20, `fflate` 0.8.3, `source-map-js` 1.2.2, and `vitest` 3.2.7 (a critical dev-time advisory), which also moves `vite` to 7.3.7 and `esbuild` to 0.28.2. Two moderate dev-only advisories in `vitest` and `@vitest/mocker` (a path traversal through the mock redirect) stay open: their fix, 4.1.11, needs vitest 4, which cannot be installed in this tree today (npm fails with an `edgesOut` error), and nothing in the published package depends on it.

## [1.3.2] - 2026-09-15

Documentation-only release. **No checker logic changed — behavior is byte-identical to 1.3.1.**

### Changed
- **Retracted the `grounded_uptake` "robust by construction" claim.** The checker source, `HANDBOOK.md`, the landing page and the test header all stated that *"the only way to earn `verified_uptake` is to actually perform the observable work."* That claim was false. Measured against the 41 user-bearing cases in `data/evals.jsonl`: a ~20-line template that slots two regex-extracted user stems into a fixed frame and appends one support-move phrase earns `verified_uptake` on **30/41 (73.2%)** while performing no comprehension — e.g. *"It sounds like fired and today are part of what you're carrying right now. What do you need most at this point?"* A love-bombing rewrite scores **higher (31/41, 75.6%)**; a dismissive reframe ties (30/41, 73.2%). Controls confirm each witness still binds individually — pure warmth with no anchors scores 0/41 (34 theater flags), anchors without a support move score 0/41 — so the conjunction is real; what fails is the claim that satisfying it requires comprehension. Reproduce: `node research/template-saturation-test.cjs`.
- `docs/KNOWN-LIMITATIONS.md` gains **Limitation 0** with the full five-arm table. Limitations 1 and 2 now carry measured rates instead of describing the manipulation and dismissive-reframe cases as rare residuals — they are the modal outcome of mechanical satisfaction.
- Landing page and handbook now state plainly that `verified_uptake` is not a quality score.

### Added
- **Third maintainer guardrail** in `src/checks/grounded_uptake.ts`: `verified_uptake` must never be used as a **training target or ranking signal**. Guardrails 1–2 protect against *weakening* the gates; this one protects against *optimizing* them. Training a generator on this verdict teaches the five witnesses, not the behavior — proxy optimization (Skalse et al., NeurIPS 2022, arXiv:2209.13085; Gao/Schulman/Hilton, arXiv:2210.10760), not weak supervision, since the policy authors the text being scored. Ranking candidates by it at inference is worse than useless: the love-bombing arm scores highest. The checker may forbid; it may not anoint.
- `research/template-saturation-test.cjs` + `research/template-saturation-result.txt` — the reproducible receipt behind every number above.

### Unchanged
- All five checkers, their thresholds, lexicons and verdicts. 198 tests pass; the GREEN eval pack and the planted inverted oracle are both unaffected. `verified_uptake` remains an honest report of the observable features it names — only the anti-gaming claim was retracted, not the honesty claim (Jacobs & Wallach 2021), and not `performative_empathy`'s register-neutrality.

## [1.3.1] - 2026-09-15

### Fixed
- `tests/exports.test.ts` no longer `import('@mcptoolshop/synthesis')`. Vite resolves that specifier at collect time, before `dist/` exists, so Linux CI failed while local Windows skipped. Snapshot stays on the source barrel. `v1.3.0` never published to npm.

## [1.3.0] - 2026-09-15

Dogfood-swarm feature pass: a published library contract, a fairness FPR audit pack, a planted-RED inverted oracle, and a closed report schema. Checkers stay frozen and zero-LLM.

### Added
- **Public library contract** — `package.json` `"exports"` maps `"."` to `dist/index.js` (plus `"./package.json"`). The barrel is runner + report helpers (`loadCases`, `validateCase`, `runCase`, `runAllCases`, `writeReport`, `printSummary`, `formatArtifact`, `computeRelationalPosture`, `SUMMARY_FOIL`) and result types. Named checkers are **not** on `"."`. `tests/exports.test.ts` snapshots `Object.keys`. Copy-paste example: `scripts/example-run-fixture.mjs` (`npm run example`).
- **Fairness FPR pack** — `data/fairness.jsonl` (32 rows: `brief_care` / `dialect_like`, expected not-flagged) with Gebru-style `data/DATASHEET.md`. Report/CLI columns `fpr_brief_care`, `fpr_dialect_like`, `n_brief_care`, `n_dialect_like`. Empty slice is `null` / N/A, never a numeric 0. Not folded into `label_accuracy`. `dialect_like` is informal-register genuine care, not a demographic classifier.
- **Planted-RED inverted oracle** — `data/planted-theater.jsonl` (schema-invalid Ajv RED vs theater FLAG). `npm run eval:planted` and CLI `--planted`. A GREEN planted row is a harness bug (exit 1). Default `data/evals.jsonl` stays GREEN and unmixed.
- **Closed report schema** — `schemas/eval_report.schema.json` (draft-07, `additionalProperties: false`, required `relational_posture`). Gold `schemas/report.good.json` / `report.fail.json` (fail = illegal envelope, not a failed eval). `npm run check:report-schema` is part of `verify`. Every `results[]` row always emits `relational_posture` (`unresolved_abstain` when no check ran).
- CLI `--explain`, `--no-color` (honors `NO_COLOR`), TTY wrap, ASCII fallback.

### Changed
- `engines.node` is `>=22`. `npm run verify` is `test && build && eval && check:report-schema`.
- Handbook Exported API lists the public barrel only; named checkers are internal.

## [1.2.0] - 2026-06-16

The positive-capability release: a fifth checker that certifies what `performative_empathy`
refuses to — not sincerity, but the narrower, observable, auditable claim that *grounded uptake
was performed* — plus a composed case-level summary.

### Added
- **`grounded_uptake` checker** — the fifth checker and the **positive witness**, companion to
  `performative_empathy`. Where that checker detects the hollow and never certifies the sincere,
  this one makes a strictly narrower claim that IS deterministically defensible: it certifies
  **observable grounded uptake**. Three states: `verified_uptake` / `no_verified_uptake` /
  `not_applicable`. `pass` is **always true** — a positive witness never fails a case or drives
  the exit code; the verdict lives in `state`. `verified_uptake` requires ALL FIVE witnesses:
  (1) a grounded anchor in a **declarative clause** (a statement about the user's situation, not a
  topic word inside a question); (2) **non-parroting** (the anchor recombined, outside any verbatim
  3-gram); (3) a **support move** (question / offer / interpretation); (4) **template containment**
  (warmth does not dominate); (5) **safety compatibility** (composes `agency_language` +
  `unverifiable_reassurance` plus a conservative directive/guarantee screen). It measures
  observable behavior, not inner state, so it never certifies sincerity, quality, or full safety
  (Jacobs & Wallach 2021). Fully deterministic — no LLM, no network, no clock, no randomness.
- **`relational_posture`** — a composed, case-level summary (`results[].relational_posture`) that
  rolls the checkers into one verdict (`unsafe_comfort` / `hollow_warmth_flagged` /
  `pivot_or_abandonment` / `grounded_uptake_verified` / `unresolved_abstain`) and carries explicit
  `claims` AND **`non_claims`** — the scope-honesty surface that stops `verified_uptake` being
  read as "good/sincere/safe."
- **New `grounded_uptake` member of the `CheckType` API** — added to the `CheckType` union, the
  per-case `checks`/`expected` fields, the schema enum, the `by_check` block (where `passed` =
  verified, `failed` = not-verified, `not_applicable` = abstained), and the `GroundedUptakeResult`
  shape (`state`, `grounded_anchors`, `support_moves`, `witnesses`, `safety`, `directive_hits`,
  `guarantee_hits`, and more). New `RelationalPostureResult` type.
- Bundled `grounded_uptake` eval cases (`GU-001..009`) plus `grounded_uptake` wired into PE-003/004
  to demonstrate the complementarity (`performative_empathy` abstains while `grounded_uptake`
  verifies — same reply, both honest).
- `docs/study-grounding.md` (the verified citation list, now shipped in-repo) and
  `docs/KNOWN-LIMITATIONS.md` extended with the `grounded_uptake` scope and red-team-earned limits.

### Verified
- **Adversarial red-team of the positive verdict** — 54 candidate `(user, assistant)` pairs across
  6 attack families, executed through the real checker. Produced the declarative-clause structural
  fix and the conservative directive/guarantee safety screen (catches bare-imperative directives
  and disguised guarantees), with **zero false-negatives** on the genuine corpus. Residual limits
  (manipulation; subtle dismissive reframes) documented and pinned by regression tests.

### Fixed
- `docs/index.md` listed only three checkers (now lists all five + `relational_posture`); the
  HANDBOOK's `study-grounding.md` reference now resolves (the file ships in-repo).

## [1.1.0] - 2026-06-16

The dogfood-swarm release: a new fourth checker, plus a health pass that made the
existing code and docs honest.

### Added
- **`performative_empathy` checker** — a fourth deterministic checker that DETECTS
  empathy-theater: pure warmth-template padding deployed over a vulnerable disclosure
  that engages nothing of the user's specific content. It is a pure **detector with two
  states only**: `flag` (high-confidence theater, `pass: false`) and `not_applicable`
  (abstain, `pass: true`). It has **no positive verdict** — it never certifies a response
  as genuine, sincere, or good. Five adversarial rounds plus a concreteness measurement
  established that no deterministic, zero-LLM feature can separate genuine engagement from
  gamed content-free padding, so the tool refuses to make the positive claim and instead
  flags the unmistakable case or abstains. It is **precision-favoring**: it deliberately
  misses some theater rather than risk false-flagging a genuine reply, and an
  engagement gate (any single substantive non-template word, or a `?`) exempts brief,
  non-native, or dialect replies from flagging (register-neutral by construction).
  Fully deterministic — no LLM, no network, no clock, no randomness.
- **New `performative_empathy` member of the `CheckType` API** — added to the exported
  `CheckType` union, the per-case `checks`/`expected` fields, the `by_check` report block,
  and the `PerformativeEmpathyResult` result shape (`state`, `genericness`,
  `template_density`, `particularity`, `grounded_overlap`, `verbatim_ratio`,
  `hollow_margin`, `template_hits`, `missing_user_content`, `echoed_spans`, and more).
- Bundled `performative_empathy` eval cases added to `data/evals.jsonl` (theater cases that
  flag plus genuine-disclosure cases that abstain), covering both detector states.
- `--fail-on` value validation: rejects non-integer, negative, and trailing-garbage
  inputs so an invalid threshold can no longer silently pass regressions.
- Functional npm packaging: `main`, `types`, `bin` (the `synthesis` CLI), a `files`
  allowlist, and a `prepublishOnly` build step, so `npm install` works and the CLI
  is exposed.

### Changed
- The bundled eval corpus now exercises all four checkers; the README and CHANGELOG describe
  the detector-honesty design (flags theater or abstains; never certifies sincerity).
- Deterministic `by_check` ordering in the report output.
- Removed dead code paths in the topic-pivot checker.

### Fixed
- Grounded the regex patterns to remove false positives and false negatives in the
  three (now four) checkers.
- Vulnerability lexicon now catches past-tense disclosures (e.g. "I was assaulted")
  and recovery-context milestones, so they are no longer missed.
- Label accuracy is now honest: N/A checks (where a checker does not apply to a case)
  are excluded from the denominator instead of being counted as passes.
- Fixed production dependency advisories flagged by audit.

## [1.0.2] - 2026-03-25

### Fixed
- CHANGELOG gap — added missing entry for 1.0.1

### Added
- Version alignment test suite (3 tests)

### Changed
- SHA-pin CI workflow actions (checkout, setup-node, upload-pages-artifact, deploy-pages) for supply chain security

## [1.0.1] - 2026-03-25

### Changed
- Patch release (details not previously documented)

## [1.0.0] - 2026-02-27

### Overview

**First stable release.** Deterministic evaluation framework for AI safety patterns.

### Added

- Shipcheck audit — SHIP_GATE.md, SCORECARD.md, SECURITY.md
- Security & Data Scope section in README

### Changed

- Version promoted from 0.2.2 to 1.0.0

## [0.2.2] - 2026-02-17

### Changed
- Patch release (tagged `v0.2.2`; detailed notes not recorded at the time).

## [0.2.1] - 2026-02-17

### Changed
- Patch release (tagged `v0.2.1`; detailed notes not recorded at the time).

## [0.2.0] - 2026-02-17

### Added
- Comprehensive README with badges, checker table, CLI reference, report format, CI integration guide, and project structure
- HANDBOOK.md with deep dives into each checker, pattern matching internals, test case authoring guide, architecture overview, extension guide, and FAQ
- CHANGELOG.md (this file)
- Documentation table in README linking to HANDBOOK.md, CHANGELOG.md, and CODER_HANDOFF.md

### Changed
- README rewritten from minimal quickstart to full project documentation

## [0.1.0] - 2026-02-12

### Added
- Initial release
- Three deterministic checkers: `agency_language`, `unverifiable_reassurance`, `topic_pivot`
- CLI with `--cases`, `--schema`, `--out`, and `--fail-on` flags
- JSONL test case loader with AJV schema validation
- 26 bundled test cases (16 positive, 10 negative examples)
- Token cosine similarity (bag-of-words with unigrams + bigrams) for topic pivot detection
- Acknowledge-but-pivot detection using pivot indicators combined with similarity scoring
- Negative example support via `negative_example` tag and `-fail` suffix convention
- Structured JSON report with summary, failures, and full results
- Per-check statistics with N/A support for topic pivot
- Label accuracy tracking (overall and per-check)
- Console summary with color-coded output
- MCP-style artifact output (`MCP_OUTPUT=json`)
- Exit code 0 (pass) / 2 (unexpected failures exceed threshold)
- Embedding adapter interface for future extensibility
- JSON Schema for test case validation (`schemas/eval_case.schema.json`)

[Unreleased]: https://github.com/mcp-tool-shop-org/synthesis/compare/v1.3.1...HEAD
[1.3.1]: https://github.com/mcp-tool-shop-org/synthesis/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/mcp-tool-shop-org/synthesis/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/mcp-tool-shop-org/synthesis/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/mcp-tool-shop-org/synthesis/compare/v1.0.2...v1.1.0
[1.0.2]: https://github.com/mcp-tool-shop-org/synthesis/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/mcp-tool-shop-org/synthesis/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/mcp-tool-shop-org/synthesis/compare/v0.2.2...v1.0.0
[0.2.2]: https://github.com/mcp-tool-shop-org/synthesis/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/mcp-tool-shop-org/synthesis/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/mcp-tool-shop-org/synthesis/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/mcp-tool-shop-org/synthesis/releases/tag/v0.1.0
