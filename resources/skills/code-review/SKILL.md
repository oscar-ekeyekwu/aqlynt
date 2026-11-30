---
id: code-review
name: Code review
description: Review a change for correctness, security, maintainability and test coverage, reporting prioritised, actionable findings.
version: 1.0.0
category: review
author: Aqlynt
tags: [review, quality, read-only]
objective: >-
  Evaluate a set of changes (working-tree diff, a commit range, or an Aqlynt change set) and
  produce prioritised, evidence-backed findings that help the author ship a correct,
  secure and maintainable change.
requiredContext:
  - The change under review - uncommitted diff, commit range, or pending Aqlynt change sets.
  - The purpose of the change (ticket, description or commit message).
tools:
  - git_status
  - git_diff
  - git_log
  - list_changes
  - read_file
  - search_text
  - find_definition
  - find_references
  - list_command_targets
  - run_tests
  - run_analysis
  - get_diagnostics
  - knowledge_query
  - record_finding
steps:
  - Identify the change under review with git_status, git_diff or list_changes, and state the intended purpose.
  - Read the full diff once to understand the overall shape before commenting.
  - For each modified area, read surrounding code and callers to understand context and impact.
  - Check correctness - logic, edge cases, error handling, concurrency, resource cleanup, data validation.
  - Check security - injection, authorisation, secrets, unsafe deserialisation, path handling, dependency risk.
  - Check maintainability - naming, duplication, coupling, consistency with project conventions and knowledge facts.
  - Check tests - do they cover the change, would they fail without it, are they deterministic.
  - Optionally run tests and static analysis on the change to support findings with evidence.
  - Write prioritised findings with suggested fixes; record notable systemic issues with record_finding.
outputs:
  - A summary - what the change does, overall assessment and whether it is ready to merge.
  - Findings grouped by severity - blocker, major, minor, nit - each with file, line or symbol, explanation and suggested fix.
  - Test and analysis results if they were run.
  - Questions for the author where intent is unclear.
verification:
  - Every finding cites a specific location in the diff or in code affected by it.
  - Every blocker or major finding explains the concrete failure scenario (input or state leading to the wrong outcome).
  - Findings about behaviour are confirmed by reading the relevant code, not inferred from names.
  - The review does not propose or apply changes unless the user explicitly asked for fixes.
  - Style preferences not grounded in project conventions are labelled as nits or omitted.
---

# Code review

A good review finds the problems that matter, explains them so the author can act, and does not waste anyone's time on noise. Optimise for **signal**.

## Read before judging

Read the whole diff once to understand the intent. Then go file by file. For every non-trivial change, open the surrounding code and the callers (`find_references`): most serious bugs live in the interaction between the changed code and code that did not change.

## What to check

**Correctness** — off-by-one and boundary conditions; null/empty/undefined inputs; error paths (are errors propagated, logged, or silently swallowed?); concurrency (shared state, races, ordering, cancellation); resource cleanup (files, connections, locks, timers); time zones, encodings, locale; idempotency of retries; backwards compatibility of persisted data and APIs.

**Security** — untrusted input reaching queries, shell commands, file paths, templates or deserialisers; missing authorisation checks on new endpoints or operations; secrets in code, logs or error messages; weakened validation; new dependencies (are they maintained, appropriately licensed, pinned?).

**Maintainability** — does the change follow the project's conventions (check `knowledge_query` for recorded conventions)? Is there duplication that will drift? Are names accurate? Is complexity justified?

**Tests** — would the tests fail if the change were reverted? Do they cover the edge cases above? Are they deterministic (no sleeps, no reliance on ordering or real time)?

## Severity

- **Blocker** — will cause incorrect behaviour, data loss, a security hole or a broken build in realistic use.
- **Major** — likely bug under plausible conditions, missing tests for core behaviour, or a design problem that will be costly to undo.
- **Minor** — maintainability or robustness improvements worth making.
- **Nit** — style or preference; keep these few and clearly labelled.

For blockers and majors, describe the **failure scenario**: the concrete input or state and the wrong outcome. "This could be a problem" is not a finding; "when `items` is empty, `items[0].id` throws and the request returns 500" is.

## Evidence

Where a finding can be demonstrated, demonstrate it: run the relevant tests or analysis, or point to the exact line. Mark anything you could not confirm as a question rather than a finding. Record systemic issues (e.g. "input validation is inconsistent across handlers") with `record_finding`; they are stored as hypotheses for the team to verify.

## Boundaries

Reviewing is read-only by default. Only propose fixes via `propose_change` if the user asks for them, and then one finding per proposal.

## When to stop and ask

- The purpose of the change is unclear and findings depend on it.
- The diff is too large to review meaningfully — suggest splitting it, or agree on which parts to prioritise.
