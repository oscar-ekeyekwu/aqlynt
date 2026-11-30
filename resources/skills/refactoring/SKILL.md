---
id: refactoring
name: Refactoring
description: Improve code structure in small behaviour-preserving steps, each protected by tests.
version: 1.0.0
category: refactor
author: Aqlynt
tags: [refactoring, maintainability, tests]
objective: >-
  Improve the internal structure of the targeted code — readability, modularity, coupling,
  duplication — without changing its observable behaviour, using small, reversible,
  test-verified steps.
requiredContext:
  - The refactoring goal and the code in scope (a module, a pattern, a dependency to untangle).
  - Detected test targets; adequate test coverage of the code in scope, or agreement to add it first.
tools:
  - knowledge_query
  - read_file
  - search_text
  - find_symbols
  - find_definition
  - find_references
  - git_log
  - list_command_targets
  - run_tests
  - run_build
  - run_analysis
  - get_diagnostics
  - propose_change
  - list_changes
  - record_finding
steps:
  - State the refactoring goal and the boundary of what will and will not change.
  - Map the code in scope and all of its callers with find_references.
  - Run the tests that cover the scope; if coverage is insufficient, first propose characterisation tests that pin current behaviour.
  - Plan a sequence of small, independent transformations (rename, extract, move, inline, introduce interface).
  - Apply one transformation at a time via propose_change, keeping each change behaviour-preserving.
  - After each applied step, run tests, build and static analysis; stop and fix or revert on any failure.
  - Remove dead code only when references confirm it is unused.
  - Summarise the structural improvement and how behaviour preservation was verified.
outputs:
  - A refactoring plan with ordered steps and the safety net for each step.
  - Characterisation tests where coverage was missing.
  - A series of applied, individually reviewable change sets.
  - Test, build and analysis results after each step and at the end.
  - A before/after description of the structure (and a Mermaid diagram for structural changes).
verification:
  - The same test targets pass before and after the refactoring, with no tests deleted or weakened to make them pass.
  - Each change set is behaviour-preserving on its own and could be reverted independently.
  - Public interfaces are unchanged unless the user explicitly approved a change.
  - Static analysis reports no new warnings in the refactored code.
  - Every removed symbol had zero remaining references.
---

# Refactoring

A refactoring changes structure, not behaviour. The discipline is in the word *small*: each step should be so simple that its correctness is obvious, and the tests should confirm it.

## Safety net first

Refactoring without tests is rewriting with hope. Before the first change:

1. Find the tests that exercise the code in scope (`search_text` for imports of the module, test file naming conventions).
2. Run them and record the baseline.
3. If important behaviour is untested, propose **characterisation tests** that capture what the code does today — even odd behaviour. They are the contract you must preserve. Get these applied before restructuring anything.

## Step by step

- Use classic, named transformations: rename, extract function/module, inline, move, introduce parameter object, replace conditional with polymorphism, introduce an interface/adapter at a boundary.
- **One transformation per `propose_change`**, with a description such as "Extract `parseHeader` from `readFrame` (no behaviour change)". Reviewers can approve these quickly, and each one can be reverted on its own.
- After each applied step, run tests, build and analysis. If anything fails, stop. Either fix forward with a clearly described change or ask the user to revert via Aqlynt's change history.
- Do not mix refactoring with feature work or bug fixes. If you find a bug, record it with `record_finding` and keep going — or stop and ask if it blocks the refactoring.

## Mind the callers

`find_references` before every rename, move or signature change. Watch for indirect use that static search can miss: reflection, string-based lookups, dependency-injection configuration, serialisation formats, public APIs consumed by other repositories. When in doubt, keep a deprecated alias and mention it.

## Report

Describe the structure before and after (a Mermaid diagram helps for module moves), list the change sets in order, and show the test results at baseline and at the end. Note anything deliberately left for later.

## When to stop and ask

- The refactoring would change a public API, a persisted format or a wire protocol.
- Test coverage cannot be established for a risky area.
- The scope keeps growing — agree a smaller first milestone with the user.
