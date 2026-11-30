---
id: architecture-analysis
name: Architecture analysis
description: Describe the actual architecture of a codebase, its dependency structure and its risks, with evidence.
version: 1.0.0
category: architecture
author: Aqlynt
tags: [architecture, dependencies, design, read-only]
objective: >-
  Reconstruct the as-built architecture — components, layers, dependencies, data flows and
  runtime topology — compare it with any intended architecture, and identify structural
  risks and improvement opportunities, each backed by evidence.
requiredContext:
  - The project is indexed; an orientation (understand-project) is helpful but not required.
  - Any architecture documents or ADRs present in the repository.
  - The user's concern, if any (scalability, modularity, coupling, migration, onboarding).
tools:
  - project_overview
  - project_metadata
  - list_files
  - read_file
  - search_text
  - find_symbols
  - find_references
  - git_log
  - knowledge_query
  - record_finding
steps:
  - Load existing knowledge with knowledge_query, especially architecture, module, decision and dependency facts.
  - Read architecture documents and ADRs if present; note the intended architecture.
  - Identify components (deployable units, packages, layers) from manifests, build files and directory structure.
  - Build a dependency map by sampling imports and references between components; note direction and cycles.
  - Trace the main data flows and the boundaries to external systems.
  - Identify cross-cutting concerns (configuration, authentication, logging, error handling) and where they live.
  - Use git_log to find hotspots — files that change often or together — as indicators of hidden coupling.
  - Compare the as-built structure with the intended architecture and list divergences.
  - Assess structural risks and rank improvement opportunities by impact and effort.
  - Record key structural observations with record_finding and write the report.
outputs:
  - A component diagram in Mermaid showing components and dependency direction.
  - A table of components with responsibility, key files and inbound/outbound dependencies.
  - Data-flow descriptions for the two or three most important flows.
  - A list of divergences between intended and actual architecture.
  - Ranked structural risks (coupling, cycles, god modules, leaky boundaries, single points of failure) with evidence.
  - Ranked improvement options with impact, effort and migration approach.
verification:
  - Every dependency edge in the diagram is supported by at least one cited import or reference.
  - Every risk cites concrete files or symbols; none relies on naming alone.
  - Hotspot claims cite git_log evidence.
  - The report separates observed facts from recommendations and from hypotheses.
  - No files were modified.
---

# Architecture analysis

Architecture is what the code *does*, not what the folder names *say*. Your job is to recover the real structure, explain it simply, and point at the structural decisions that most affect the project's future.

## Principles

- **Describe before judging.** First produce an accurate map; only then evaluate it. A wrong map leads to wrong recommendations.
- **Edges need evidence.** A dependency from A to B exists when code in A imports, calls, or is configured to use B. Cite an example for each edge you draw. Sample enough files to be confident; state your sampling ("checked 12 of 40 files in `services/`").
- **Prefer a few strong findings over many weak ones.** Three well-supported structural risks are worth more than twenty speculative ones.
- **No provider, framework or style is assumed superior.** Judge the architecture against the project's own goals and constraints.

## What to look for

- **Layering violations:** UI code reaching into persistence, domain code importing framework or transport types.
- **Cycles:** packages that import each other directly or through a chain. These block independent testing and deployment.
- **God modules:** files or packages with a very high number of inbound references or a mix of unrelated responsibilities.
- **Leaky boundaries:** external SDK types spreading through the codebase instead of being wrapped by an adapter.
- **Configuration sprawl:** environment lookups scattered across modules rather than read once and injected.
- **Hidden coupling:** files that always change together in `git_log` but live in different components.
- **Single points of failure:** a component whose failure takes everything down, with no isolation or fallback.

## Reporting

Start with a five-sentence summary a senior engineer could read in one minute. Then the Mermaid component diagram, the component table, data flows, divergences, risks, and recommendations. For each recommendation give: the problem it solves, the change, an incremental migration path (no big-bang rewrites unless justified), the effort (S/M/L) and the risk of doing it.

Record durable observations ("`billing` depends on `web` through `web/types.ts` — a layering inversion") with `record_finding`, citing the files. These are stored as hypotheses until the user verifies them.

## Boundaries

This is an analysis skill. Do not propose code changes. If the user wants to act on a recommendation, the refactoring skill is the right next step.

## When to stop and ask

- The repository holds several systems and the scope is unclear.
- Intended architecture documents contradict each other.
- The analysis depends on runtime topology (deployment, infrastructure) that is not in the repository.
