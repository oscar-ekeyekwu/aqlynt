# ADR-0009: Routing without built-in provider bias

- Status: Accepted
- Date: 2026-11-29

## Context

Aqlynt can send a task to several ACP agents and native agents. Routing must use actual capabilities, task complexity, historical performance, cost, latency, context capacity, tool availability and privacy requirements, support automatic, manual and collaborative modes, and never assume one provider is universally superior.

## Decision

1. **Classify the task** into a category (understand, architecture, implement, debug, refactor, review, security, database, test, readiness, general), estimate complexity (low/medium/high) and the context tokens it is likely to need.
2. **Hard filters** exclude candidates, each with a recorded reason:
   - privacy: local-only mode (global or per request) excludes remote candidates;
   - availability: agent not installed, disabled or misconfigured; provider without credentials;
   - required capabilities: tasks that edit files need a candidate that can edit; tool requirements must be satisfiable;
   - context: candidate context window smaller than the estimate;
   - cost ceiling from routing preferences.
3. **Score** eligible candidates on weighted factors (0–1 each): declared capability match for the category, historical success (from ledger outcomes and evaluations, smoothed toward a neutral prior so new candidates are not penalised), cost, latency (median observed turn duration), context headroom. Weights are user preferences; defaults weight all factors comparably.
4. **Modes:**
   - automatic — highest score wins;
   - manual — the user's choice wins; Aqlynt warns if it failed a hard filter;
   - collaborative — a primary and a reviewer, preferring a reviewer from a different vendor.
5. Every decision is written to the ledger (`routing.decision`) with the per-factor breakdown and exclusions, so users can see *why*.

## Consequences

- No vendor ranking is hard-coded. Declared strengths are neutral defaults that users can edit; measured history dominates over time.
- Cold start relies on declared profiles and cost/context data; recommendations improve as evaluations accumulate.
- Routing is advisory in 0.1.0 — the user confirms the choice before a session starts.
