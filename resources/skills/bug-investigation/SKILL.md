---
id: bug-investigation
name: Bug investigation
description: Find the root cause of a defect through reproduction and evidence, then fix it with a regression test.
version: 1.0.0
category: debug
author: Aqlynt
tags: [debugging, root-cause, regression-test]
objective: >-
  Reproduce the reported defect, identify its root cause with evidence, propose a minimal
  fix together with a regression test, and confirm the fix without introducing regressions.
requiredContext:
  - A description of the bug — expected versus actual behaviour, and steps, inputs or logs if available.
  - The environment where it occurs (version, platform, configuration) when relevant.
tools:
  - knowledge_query
  - search_text
  - read_file
  - find_symbols
  - find_definition
  - find_references
  - git_log
  - git_diff
  - list_command_targets
  - run_tests
  - run_build
  - get_diagnostics
  - propose_change
  - record_finding
  - task_history
steps:
  - Restate the bug precisely - expected behaviour, actual behaviour, and conditions; ask for missing details.
  - Check knowledge_query and task_history for known issues or earlier work on the same area.
  - Locate the code involved by searching for error messages, identifiers and entry points from the report.
  - Reproduce the failure, preferably as an automated test that fails for the reported reason.
  - Form hypotheses about the cause and test each against evidence (code reading, diagnostics, git history).
  - Use git_log and git_diff to check whether a recent change introduced the behaviour.
  - Confirm the root cause - explain why the code produces the wrong result under the given conditions.
  - Propose the smallest fix that addresses the root cause, plus the regression test, via propose_change.
  - Run the regression test and the surrounding test suite; confirm the fix and the absence of regressions.
  - Record the root cause with record_finding and report.
outputs:
  - A precise problem statement and reproduction (test, input or steps).
  - The root cause with an explanation of the failure mechanism and cited code.
  - Hypotheses considered and how each was confirmed or ruled out.
  - An applied fix and a regression test.
  - Test results before and after the fix.
verification:
  - A test or reproducible procedure demonstrates the bug before the fix.
  - The same test passes after the fix.
  - The surrounding test targets pass, or remaining failures are shown to pre-date the fix.
  - The fix addresses the stated root cause rather than masking the symptom (e.g. no blanket try/catch or silenced error).
  - If the bug could not be reproduced, the report says so and no speculative fix was applied without user consent.
---

# Bug investigation

Debugging is a search for the *cause*, not for a change that makes the symptom go away. Work like a scientist: observe, hypothesise, test, conclude — and keep a record.

## 1. Understand the report

Write down: what should happen, what happens instead, and under which conditions (input, configuration, platform, version, frequency). Vague reports produce vague fixes. If information is missing and cannot be inferred from code or logs, ask for it.

## 2. Reproduce

A failing automated test is the gold standard: it proves the bug, documents it, and guards against regressions. If an automated reproduction is impractical, write precise manual steps. **If you cannot reproduce the bug, say so.** Do not apply a speculative fix without the user's agreement — a "fix" for an unreproduced bug is a guess.

## 3. Narrow down

- Search for the error message, the failing identifier or the user-visible text.
- Follow the data: where does the wrong value come from? Trace backwards from the symptom with `find_definition` and `find_references`.
- Check recent history: `git_log` on the affected files, then `git_diff` on suspicious commits. Many bugs are recent regressions.
- Use `get_diagnostics` — type errors and lint warnings sometimes point straight at the cause.

Keep a list of hypotheses. For each, write what evidence would confirm or refute it, then gather that evidence. Strike out refuted hypotheses in the report rather than deleting them; the reasoning is useful to reviewers.

## 4. Fix the root cause

- Propose the **smallest** change that corrects the faulty logic, plus the regression test, via `propose_change`.
- Avoid symptom patches: catching and ignoring exceptions, adding special cases for one input, or retrying until it works.
- If the root cause is in a shared component, check other callers with `find_references` — the same bug may hide elsewhere, and your fix may change their behaviour.
- If the proper fix is large or risky, propose a minimal mitigation and describe the full fix as a follow-up; let the user decide.

## 5. Verify and record

Run the regression test and the related test targets. Report exact results. Record the root cause with `record_finding`, citing files and the regression test; it is stored as a hypothesis until a person verifies it, which keeps the project's memory honest.

## When to stop and ask

- The bug involves data loss, security, or production data you cannot access.
- Reproduction requires sensitive configuration or credentials.
- The fix requires changing a public API, a database schema, or behaviour other code depends on.
