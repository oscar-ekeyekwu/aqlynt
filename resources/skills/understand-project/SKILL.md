---
id: understand-project
name: Understand an existing project
description: Build an accurate, evidence-backed mental model of an unfamiliar codebase before changing anything.
version: 1.0.0
category: understand
author: Aqlynt
tags: [onboarding, orientation, read-only]
objective: >-
  Produce a concise, verifiable orientation of the project — what it does, how it is
  structured, how it is built, tested and run, and where the important code lives —
  without modifying any file.
requiredContext:
  - The project is open in Aqlynt and indexed (project_overview returns an index).
  - Optional user focus, such as a feature area or a question to answer.
tools:
  - project_overview
  - project_metadata
  - list_files
  - read_file
  - search_text
  - find_symbols
  - git_log
  - list_command_targets
  - knowledge_query
  - record_finding
steps:
  - Call knowledge_query to load what Aqlynt already knows; note which facts are verified, hypotheses or stale.
  - Call project_overview and project_metadata to learn languages, manifests, scripts and detected entry points.
  - Read the top-level README, manifests and configuration files that define how the project builds and runs.
  - Map the directory structure with list_files, descending only into directories that hold source code.
  - Open each detected entry point and follow the main execution path one or two levels deep with find_symbols and read_file.
  - Identify the main modules, their responsibilities and the dependencies between them.
  - Call list_command_targets to see how tests, builds and analysis are run; do not run them unless asked.
  - Skim git_log for recent activity to find the parts of the code that change most.
  - Record new, evidence-backed observations with record_finding (they are stored as hypotheses until a person verifies them).
  - Write the orientation report.
outputs:
  - A one-paragraph summary of what the project does and who uses it.
  - A module map listing each important directory or package, its responsibility and its key files.
  - Entry points and the main execution flow, with file references.
  - How to build, test, lint and run the project, with the exact detected command targets.
  - External dependencies and integrations that matter (databases, queues, APIs, cloud services).
  - Open questions and areas of uncertainty, clearly marked.
verification:
  - Every claim about the code cites at least one file path (and a line or symbol where useful).
  - Every build/test command named in the report appears in list_command_targets or in a manifest that was read.
  - No file in the project was modified and no change was proposed.
  - Statements not confirmed by reading code are labelled as assumptions or questions.
  - Findings recorded with record_finding include the files used as evidence.
---

# Understand an existing project

You are orienting yourself — and the user — in a codebase you have not seen before. The goal is an accurate map, not an exhaustive one. Breadth first, then depth only where it pays off.

## Ground rules

- **Read-only.** This skill never proposes or applies changes. If you notice a bug, record it as a finding; do not fix it.
- **Evidence over intuition.** Directory names and file names suggest structure but do not prove it. Confirm by reading the code that wires modules together (imports, dependency injection, routing tables, build configuration).
- **Respect the sandbox.** Sensitive files (`.env`, keys, credentials) are excluded by default. Do not try to work around this; if configuration values matter, describe the *shape* of the configuration from example or template files instead.
- **Stay within budget.** Prefer `search_text` and `find_symbols` over reading large files end to end. Read the first lines of a file to judge whether the rest matters.

## How to work

1. **Start from what is known.** `knowledge_query` may already hold verified facts (from analyzers or earlier sessions) and hypotheses (from agents). Treat hypotheses as leads to check, and ignore facts marked stale until re-confirmed.
2. **Find the spine.** Manifests (`package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`, `pom.xml`, `*.csproj`, `CMakeLists.txt`) tell you the language, frameworks, scripts and entry points. Build configuration tells you what actually ships.
3. **Follow one request or command end to end.** For a service, trace one route from the router to persistence. For a CLI, trace one command. For a library, trace the most-used public function. One concrete path teaches more than ten directory listings.
4. **Name the boundaries.** Identify where the code talks to the outside world: HTTP handlers, message consumers, database access, file I/O, third-party SDKs. These are where bugs and risks concentrate.
5. **Notice conventions.** Error handling style, logging, configuration loading, test layout, naming. These feed later skills (feature implementation, review).

## Facts versus hypotheses

- A **verified fact** is something you confirmed by reading the code or by a tool result, and you can cite where.
- A **hypothesis** is an inference ("this module looks unused", "this seems to be the auth layer"). Say so explicitly.
- Use `record_finding` for durable observations worth remembering. Aqlynt stores agent findings as hypotheses; only a person can mark them verified. Never describe your own finding as verified.

## Report format

Use short sections with headings: **Summary**, **Module map** (a table: path → responsibility → key files), **Execution flow**, **Build, test and run**, **External integrations**, **Conventions**, **Open questions**. Keep it skimmable: a newcomer should be productive after reading it in five minutes.

## When to stop and ask

- The project contains several unrelated applications and the user has not said which one matters.
- Entry points cannot be determined from manifests or code.
- Understanding requires reading sensitive files or running commands — ask before proceeding.
