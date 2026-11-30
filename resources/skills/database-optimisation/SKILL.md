---
id: database-optimisation
name: Database optimisation
description: Find and fix database performance problems — slow queries, missing indexes, N+1 access patterns — with safe, reversible migrations.
version: 1.0.0
category: database
author: Aqlynt
tags: [database, performance, sql, migrations]
objective: >-
  Identify the database access patterns that most affect performance or reliability,
  explain their cost with evidence (query plans, query counts, data volumes), and propose
  targeted improvements — query rewrites, indexes, batching, schema changes — delivered
  through safe, reversible migrations.
requiredContext:
  - The database engine and version, the ORM or query layer, and where schema and migrations live.
  - The symptom or goal - slow endpoint, high load, timeouts, lock contention, growth planning.
  - Query plans, slow-query logs or metrics if the user can provide them (Aqlynt does not connect to databases in this version).
tools:
  - knowledge_query
  - project_metadata
  - list_files
  - search_text
  - read_file
  - find_symbols
  - find_references
  - git_log
  - list_command_targets
  - run_tests
  - propose_change
  - record_finding
steps:
  - Identify the engine, ORM, schema definitions and migration framework from manifests and code.
  - Clarify the symptom and the workload - which operations are slow, data volumes, read/write mix.
  - Locate the queries behind the slow operations, including ORM-generated ones (lazy loading, eager loading, scopes).
  - Look for N+1 patterns - queries inside loops or per-item lazy relation access.
  - Check filters, joins and sort columns against existing indexes; note missing, redundant or low-selectivity indexes.
  - Review query shapes - SELECT *, unbounded result sets, OFFSET pagination on large tables, functions on indexed columns, implicit casts.
  - Ask the user for EXPLAIN/EXPLAIN ANALYZE output or slow-query logs for the top candidates; never assume a plan.
  - Review transactions and locking - long transactions, lock ordering, isolation level, hot rows.
  - Rank improvements by expected impact and risk; propose the top ones with migrations and tests via propose_change.
  - Document how to measure the improvement and record findings.
outputs:
  - An inventory of the hot queries and access patterns, with code locations.
  - Diagnosis per issue - why it is slow (plan, cardinality, N+1 count), with the evidence used.
  - Ranked recommendations with expected impact, risk and rollout plan.
  - Proposed changes - query rewrites, batching or eager loading, indexes, and reversible migrations.
  - A measurement plan - what to compare before and after (latency percentiles, query count, plan cost, rows scanned).
verification:
  - Each performance claim is backed by a query plan, a measured query count, or explicitly labelled as a hypothesis pending measurement.
  - Every schema migration has a working down/rollback path or a documented reason why rollback is not possible.
  - Index migrations on large tables use the engine's online or concurrent method where available (e.g. CREATE INDEX CONCURRENTLY in PostgreSQL).
  - Tests covering the changed queries pass, and query results are unchanged for existing test data.
  - No destructive data change (drop, truncate, type narrowing) is proposed without explicit user approval and a backup plan.
---

# Database optimisation

Most database performance problems come from a handful of queries. Find them, prove why they are slow, fix them safely, and measure.

## Find the real hot spots

- Start from the symptom: which endpoint, job or screen is slow? Trace it to the queries it issues, including ORM-generated SQL. Look at repository/DAO layers, model scopes, serializers that touch relations, and background jobs.
- **N+1 queries** are the most common culprit: a query for a list, then one query per item (lazy-loaded relations inside a loop, a per-row lookup in a template or serializer). Fix with eager loading (`include`, `select_related`/`prefetch_related`, `JOIN FETCH`), batching (`WHERE id IN (…)`), or a dataloader.
- Large result sets: missing `LIMIT`, `SELECT *` on wide tables, loading entire tables into memory to filter in code.
- OFFSET pagination on large tables degrades linearly; consider keyset (cursor) pagination.

## Evidence, not folklore

Index advice depends on data distribution and the planner. Ask the user for `EXPLAIN` (or `EXPLAIN ANALYZE` on a non-production copy) for the top candidate queries, and for table sizes. Read plans for: sequential scans on large tables, nested loops over large inputs, sorts spilling to disk, misestimated row counts. If plans are unavailable, label recommendations as **hypotheses** and include the exact commands the user can run to confirm them. Aqlynt does not connect to databases in this version — say so rather than inventing measurements.

## Indexes

- Index columns used in selective `WHERE` filters, `JOIN` keys and `ORDER BY` of frequent queries; composite index column order follows equality-first, then range/sort.
- Watch for patterns that defeat indexes: functions on the column (`lower(email)` without a functional index), implicit type casts, leading-wildcard `LIKE`.
- Every index slows writes and costs storage. Flag redundant indexes (a prefix of another) and unused ones if usage stats are available.

## Safe migrations

Schema changes in production are where optimisation becomes an outage. Every proposed migration must:

- Be **reversible** (a down migration) or explicitly justified if not.
- Avoid long locks: use concurrent/online index creation where supported; split "add column + backfill + add constraint" into separate steps; backfill in batches.
- Keep old and new code compatible during deploys (expand → migrate → contract).
- Never drop columns, tables or data, or narrow types, without explicit user approval and a backup plan.

Propose migrations, query changes and accompanying tests through `propose_change`, one logical change per proposal. Run the project's tests that touch the changed queries.

## Transactions and locking

Look for long transactions that hold locks while doing network calls, inconsistent lock ordering (deadlocks), counters updated on a single hot row, and isolation levels stronger or weaker than the code assumes.

## Report

For each issue: location, diagnosis, evidence (or the commands needed to obtain it), fix, risk, and how to measure the effect. Record durable observations ("`orders` lacks an index on `(customer_id, created_at)`; used by `OrderRepo.recent`") with `record_finding`.

## When to stop and ask

- A fix requires a destructive or long-locking migration on a large table.
- You need production statistics, plans or slow-query logs to choose between options.
- The change affects data semantics (rounding, time zones, uniqueness) rather than only performance.
