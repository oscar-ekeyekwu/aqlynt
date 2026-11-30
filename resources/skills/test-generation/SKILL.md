---
id: test-generation
name: Test generation
description: Add meaningful, deterministic tests that follow the project's conventions and would catch real regressions.
version: 1.0.0
category: test
author: Aqlynt
tags: [testing, coverage, regression]
objective: >-
  Increase confidence in the targeted code by adding tests that exercise its important
  behaviour and edge cases, follow the project's existing test conventions, run
  deterministically, and fail when the behaviour regresses.
requiredContext:
  - The code to test (module, function, endpoint) and why - new code, a risky area, or a coverage gap.
  - The project's test framework and test targets (detected via list_command_targets).
tools:
  - knowledge_query
  - list_files
  - read_file
  - search_text
  - find_symbols
  - find_definition
  - find_references
  - list_command_targets
  - run_tests
  - get_diagnostics
  - propose_change
  - record_finding
steps:
  - Identify the test framework, test locations, naming conventions, fixtures and helpers already in use.
  - Read the code under test and its callers; list its behaviours, inputs, outputs, side effects and error paths.
  - Run the existing tests for the area to establish a baseline.
  - Design test cases - typical cases, boundaries, invalid input, error handling, and any bug-prone interactions.
  - Decide the right level for each case (unit, integration, contract) and how to isolate external dependencies.
  - Write the tests using existing helpers and conventions; propose them via propose_change.
  - Run the new tests; each must pass against the current code unless it documents a known bug.
  - Check that the key tests fail when the behaviour they protect is broken (reason it through or demonstrate it).
  - Report the cases covered, gaps remaining and any bugs found.
outputs:
  - A test plan listing behaviours and cases, mapped to test names.
  - New or updated test files applied through Aqlynt's change flow.
  - Test run results showing the new tests passing (and any intentionally failing tests documenting bugs, clearly marked).
  - Remaining gaps and recommendations.
verification:
  - New tests pass deterministically when run twice in a row.
  - No test relies on wall-clock sleeps, real network access, test ordering or shared mutable global state.
  - Each test asserts observable behaviour (outputs, state, emitted events), not implementation details such as private calls.
  - At least one test per targeted behaviour would fail if that behaviour were broken.
  - Existing tests were not modified to make them pass, unless the user approved the change.
---

# Test generation

The point of a test is to fail when something important breaks. Coverage numbers are a side effect; **regression-catching power** is the goal.

## Learn the local conventions

Before writing anything, read two or three existing test files near the code under test. Match the framework, file naming and location, fixture and factory helpers, assertion style, and how external services are mocked or faked. A test that looks foreign to the codebase will be rewritten or deleted.

## Decide what to test

From reading the code, list its behaviours:

- **Happy paths** — the main documented uses.
- **Boundaries** — empty, one, many; zero, negative, maximum; first/last element; time-zone and date boundaries; Unicode.
- **Invalid input** — wrong types, missing fields, malformed data; the code should fail in the intended way.
- **Error handling** — dependency failures, timeouts, partial failures; are errors propagated or handled as designed?
- **State and side effects** — what is persisted, emitted or called; idempotency on retry.

Prioritise behaviours that are business-critical, complex, or have broken before (`knowledge_query` and git history help).

## Choose the right level

- Unit tests for pure logic and edge cases — fast and precise.
- Integration tests for boundaries with databases, file systems or frameworks — use the project's existing approach (test containers, in-memory adapters, fixtures).
- Contract tests for public APIs consumed by others.

Isolate what is non-deterministic: inject clocks and random sources, fake network calls, use temporary directories. Never depend on real external services.

## Write good tests

- One behaviour per test, named after the behaviour ("returns empty list when no orders match").
- Arrange–act–assert structure; minimal setup; no logic in tests beyond what is needed.
- Assert on observable outcomes, not on private methods or call sequences unless the interaction *is* the behaviour.
- Propose tests via `propose_change`. If a test reveals a bug, do not silently "fix" the code: mark the test as an expected failure (using the framework's mechanism) or leave it failing with a clear name, record the bug with `record_finding`, and tell the user.

## Prove they work

Run the new tests (`run_tests`), and run them again to check determinism. For the most important tests, confirm they would fail if the behaviour broke — reason it through explicitly, or demonstrate by temporarily proposing a mutation only if the user wants that.

## When to stop and ask

- The code is untestable without refactoring (hidden globals, hard-wired dependencies) — suggest the smallest seam, but ask before changing production code.
- Tests require infrastructure or credentials that are not available.
- Existing tests are failing or flaky in the area — report this before adding more.
