---
id: production-readiness
name: Production readiness assessment
description: Assess whether a service or application is ready to run in production and list the gaps that must be closed first.
version: 1.0.0
category: readiness
author: Aqlynt
tags: [operations, reliability, observability, read-only]
objective: >-
  Evaluate the project against production-readiness criteria — build and release,
  configuration, observability, failure handling, data safety, security, capacity,
  rollback and documentation — and produce a prioritised, evidence-based list of
  gaps with a clear go / no-go recommendation.
requiredContext:
  - What is being launched (service, desktop app, library, job) and its expected usage and criticality.
  - The deployment model if known (cloud, on-premises, desktop distribution, serverless).
  - Any existing runbooks, SLOs, incident history or launch checklist.
tools:
  - knowledge_query
  - project_overview
  - project_metadata
  - list_files
  - read_file
  - search_text
  - find_symbols
  - git_log
  - list_command_targets
  - run_tests
  - run_build
  - run_analysis
  - get_diagnostics
  - record_finding
steps:
  - Confirm what is launching, its criticality and deployment model; load prior knowledge.
  - Build and release - check that build, test and packaging are automated, reproducible and versioned.
  - Run the test, build and analysis targets to capture the current baseline.
  - Configuration - check that config is externalised, validated at startup, has safe defaults and keeps secrets out of code.
  - Observability - check structured logging, metrics, tracing, health/readiness endpoints, and that errors are reported, not swallowed.
  - Failure modes - check timeouts, retries with backoff, circuit breaking, graceful shutdown, idempotency and behaviour when dependencies fail.
  - Data safety - check migrations, backups, retention, and handling of partial writes.
  - Security - check authentication, authorisation, input validation, dependency hygiene, and secret management (summarise; use the security-assessment skill for depth).
  - Capacity and performance - check resource limits, known bottlenecks, load-test evidence and scaling approach.
  - Rollback and recovery - check deploy rollback, feature flags, data rollback strategy and disaster recovery.
  - Documentation and ownership - check README, runbooks, on-call ownership, alerting and support paths.
  - Score each area, list gaps by priority and give a go / no-go recommendation with conditions.
outputs:
  - A readiness scorecard - each area rated ready, partially ready or not ready, with evidence.
  - Gaps classified as launch-blocking, should-fix-before-launch, or post-launch follow-ups, each with an owner suggestion and effort estimate.
  - Baseline test, build and analysis results.
  - A go / no-go recommendation with explicit conditions.
verification:
  - Every rating cites evidence - a file, a configuration entry, a command result - or states that evidence was not found.
  - Launch-blocking gaps each describe the concrete failure they would cause in production.
  - Test, build and analysis results quoted in the report come from runs in this session, not assumptions.
  - The report distinguishes what was verified in the repository from what must be checked in the deployment environment.
  - No files were modified unless the user asked for fixes.
---

# Production readiness assessment

The question is not "is the code good?" but "**what happens at 3 a.m. when something goes wrong?**" A system is production-ready when it can be deployed safely, observed clearly, operated by someone other than its author, and rolled back quickly.

## Scope and context

Clarify what is launching and how critical it is. A batch job for internal reports and a payments API have different bars. Adapt the checklist: for a desktop application, "deployment" means installers, signing and auto-update; "observability" means crash reporting and diagnosable logs on the user's machine; "rollback" means shipping a previous version and migrating data safely.

## Checklist by area

**Build and release** — Automated, reproducible builds; pinned dependencies and lock files; versioning; CI running tests on every change; artifacts signed where the platform expects it; a documented release procedure.

**Configuration** — All environment-specific values externalised; validated at startup with clear errors; safe defaults (secure, not permissive); no secrets in code or images; documented configuration reference.

**Observability** — Structured logs with request/correlation IDs and no sensitive data; key metrics (rate, errors, duration, saturation); health and readiness checks that reflect real dependency state; alerts on symptoms users feel; errors reported rather than swallowed (search for empty catch blocks).

**Failure handling** — Timeouts on every outbound call; bounded retries with backoff and jitter; idempotent handlers for retried work; graceful shutdown that drains in-flight work; behaviour defined for each dependency being down or slow; resource cleanup on error paths.

**Data safety** — Reversible, tested migrations; backups and a tested restore; retention and deletion rules; consistency under partial failure (transactions, outbox patterns).

**Security** — Authentication and authorisation on all sensitive operations; input validation; dependency hygiene; secret management and rotation; least privilege for service accounts. Summarise here; recommend the security-assessment skill for depth.

**Capacity** — Expected load and evidence the system handles it (load tests, benchmarks); resource limits; known bottlenecks; scaling approach; rate limiting.

**Rollback and recovery** — Deploy rollback in minutes; feature flags for risky changes; a plan for rolling back data changes; disaster recovery objectives where relevant.

**Documentation and ownership** — README that gets a new engineer running; runbooks for common incidents; a named owner; escalation paths; changelog and known issues.

## Evidence

Run the test, build and analysis targets and quote the results. For each rating, cite what you found — or state clearly that you found nothing. Absence of evidence in the repository is itself a finding ("no health endpoint found; searched for `health`, `ready`, `liveness`"). Distinguish repository evidence from things that can only be verified in the deployment environment (dashboards, alert routing, backup jobs) and list those as items for the team to confirm.

Record important gaps with `record_finding`; they are stored as hypotheses until verified by the team.

## Recommendation

End with **Go**, **Go with conditions** (list them), or **No-go** (list the launch blockers). Be direct; the purpose is a decision.

## Boundaries

This is an assessment. Do not change code unless the user asks; if they do, address launch blockers first, one per `propose_change`, each with tests.

## When to stop and ask

- Criticality or deployment model is unknown and the bar depends on it.
- Verifying a critical area requires access to environments, dashboards or credentials outside the repository.
