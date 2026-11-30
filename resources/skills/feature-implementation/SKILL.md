---
id: feature-implementation
name: Feature implementation
description: Implement a feature in small, reviewable, tested steps that follow the project's existing conventions.
version: 1.0.0
category: implement
author: Aqlynt
tags: [implementation, tests, changes]
objective: >-
  Deliver a working, tested implementation of the requested feature as one or more
  reviewable change proposals that match the project's conventions, with the test suite
  passing and the behaviour demonstrated.
requiredContext:
  - A clear feature request with acceptance criteria (ask for them if missing).
  - The relevant area of the codebase (understand-project output or knowledge facts help).
  - Detected test and build targets for the project.
tools:
  - knowledge_query
  - project_overview
  - list_files
  - read_file
  - search_text
  - find_symbols
  - find_definition
  - find_references
  - list_command_targets
  - run_tests
  - run_build
  - run_analysis
  - get_diagnostics
  - propose_change
  - list_changes
  - record_finding
steps:
  - Restate the feature and its acceptance criteria; ask the user to confirm anything ambiguous before writing code.
  - Load relevant knowledge and read the code paths the feature touches; identify conventions to follow.
  - Run the existing tests for the affected area to establish a baseline before any change.
  - Write a short plan listing the files to change, new files, and the tests that will prove the feature works.
  - Implement in small increments; propose each coherent increment with propose_change and a clear description.
  - Add or update tests that fail without the change and pass with it.
  - After each applied change, run the relevant tests, build and static analysis; fix regressions before continuing.
  - Check list_changes to confirm every proposal was applied or rejected, and adapt if the user rejected one.
  - Summarise what was built, how it was verified, and any follow-ups.
outputs:
  - An implementation plan, confirmed or adjusted by the user.
  - One or more applied change sets, each with a description of intent.
  - New or updated automated tests covering the acceptance criteria.
  - Test, build and analysis results after the final change.
  - A summary with known limitations and follow-up items.
verification:
  - Each acceptance criterion maps to at least one test or a documented manual check.
  - run_tests passes for the affected targets after the final change, and the baseline failures (if any) are unchanged or fixed.
  - run_build and run_analysis report no new errors compared with the baseline.
  - All changes went through propose_change; no change was made outside Aqlynt's change flow.
  - New code follows the conventions observed in neighbouring files (naming, error handling, logging, test layout).
---

# Feature implementation

Build the feature the way a careful senior engineer on this team would: understand first, change little at a time, prove each step, and leave the codebase at least as clean as you found it.

## Before writing code

- **Pin down the requirement.** If acceptance criteria are vague ("make it faster", "add export"), propose concrete criteria and ask the user to confirm. Building the wrong thing well is still a failure.
- **Find the seams.** Look for where similar features already live and copy their structure. Use `find_references` to see how the code you will touch is used; every caller is a potential regression.
- **Establish a baseline.** Run the relevant tests *before* changing anything. If some already fail, record that so you do not mistake old failures for new ones — and do not "fix" unrelated failures without asking.

## Making changes

- **All edits go through `propose_change`.** Aqlynt snapshots the original files, shows the diff to the user for approval (depending on project policy), and can revert any applied change. Never ask the user to edit files by hand to bypass this, and never attempt to write files another way.
- **Small, coherent proposals.** One proposal per logical step (e.g. "add data model", "add endpoint", "add UI"). Each description should say *why*, not just *what*. Small proposals are easier to review and to revert.
- **Tests with the code.** A test that would fail without your change is the strongest evidence the feature works. Prefer the project's existing test style and helpers.
- **No drive-by refactors.** If you notice unrelated problems, record them with `record_finding` instead of changing them.
- **Handle rejection.** If the user rejects a proposal, read their reason, adjust the plan, and propose again. Do not re-submit the same change.

## Verifying

After applying changes, run the tests for the affected targets, then the build and static analysis. Report exact results (counts, failures). A claim that the feature works must be backed by a passing test or a described manual check — never by assumption. If a check cannot be run (no test target detected, missing toolchain), say so plainly.

## Final summary

List: what changed (with change set references), how it was verified (commands and results), what is not covered, and follow-ups. Keep it short.

## When to stop and ask

- The feature requires a new dependency, a schema migration, a public API change, or touching security-sensitive code.
- The baseline test run fails in ways that block verification.
- The design has two reasonable options with different trade-offs — present both and let the user choose.
