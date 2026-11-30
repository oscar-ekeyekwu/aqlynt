# Engineering skills

Skills are reusable, provider-independent playbooks: they tell any agent how to approach a kind of engineering task with Aqlynt's tools. A skill is a folder containing a `SKILL.md` file. Running a skill renders its playbook, plus the project context it asks for, into the prompt of the agent you choose.

## Built-in skills

| ID | Category | Purpose |
|---|---|---|
| `understand-project` | understand | Evidence-backed orientation in an unfamiliar codebase (read-only). |
| `architecture-analysis` | architecture | As-built architecture, dependency map, structural risks (read-only). |
| `feature-implementation` | implement | Small, tested, reviewable increments following project conventions. |
| `bug-investigation` | debug | Reproduce, find the root cause, fix with a regression test. |
| `refactoring` | refactor | Behaviour-preserving restructuring in small, test-verified steps. |
| `code-review` | review | Prioritised, evidence-based findings on a change (read-only). |
| `security-assessment` | security | Attack surface, injection, secrets, authN/authZ, dependencies, with a severity rubric (read-only). |
| `database-optimisation` | database | Hot queries, N+1, indexes, safe reversible migrations. |
| `test-generation` | test | Deterministic tests that catch regressions. |
| `production-readiness` | readiness | Go / no-go assessment across operations, reliability and security. |

## File format

```markdown
---
id: my-skill                 # kebab-case; must equal the folder name
name: My skill               # display name
description: One sentence.   # shown in lists
version: 1.0.0               # semver
category: review             # understand | architecture | implement | debug | refactor |
                             # review | security | database | test | readiness | general
objective: >-
  What a successful run achieves.
requiredContext:             # what must be known or available before starting
  - ...
tools:                       # Aqlynt MCP tool names the skill relies on (see docs/mcp-tools.md)
  - read_file
  - search_text
steps:                       # ordered execution steps
  - ...
outputs:                     # what the run must produce
  - ...
verification:                # concrete, checkable criteria for "done"
  - ...
author: Your name            # optional
license: MIT                 # optional
tags: [optional, list]       # optional
---

# Body (Markdown, at most 8,000 characters)

The playbook: how to work, what to avoid, how to report, when to stop and ask.
```

Validation rules (applied when skills are loaded; invalid skills are listed with an error and not offered):

- The file must start with YAML frontmatter between `---` lines.
- Required string fields: `id`, `name`, `description`, `version`, `category`, `objective`.
- Required non-empty string lists: `requiredContext`, `tools`, `steps`, `outputs`, `verification`.
- `id` must be kebab-case and match the folder name; `version` must be semver; `category` must be one of the listed values.
- Every entry in `tools` must be a known Aqlynt tool. Skills whose tools are currently unavailable (for example Git not installed) are still listed, with the missing tools shown.
- The Markdown body must not exceed 8,000 characters.

Good skills are explicit about evidence: claims must cite files or tool results; agent observations are recorded with `record_finding` (stored as hypotheses); changes are made only through `propose_change`.

## Locations and precedence

| Source | Location | Notes |
|---|---|---|
| Built-in | Inside the application (`resources/skills`) | Updated with Aqlynt. |
| User | `<userData>/skills/<id>/SKILL.md` | Your own skills. |
| Community | `<userData>/skills-community/<id>/SKILL.md` | Imported from shared folders. |

`<userData>` is `%APPDATA%\Aqlynt` on Windows, `~/Library/Application Support/Aqlynt` on macOS and `~/.config/Aqlynt` on Linux.

Precedence when IDs collide: **user** overrides **community**, which overrides **built-in**. Overridden skills are marked in the skill list so it is clear which version runs.

## Importing community skills

Skills → Import lets you choose a folder containing a `SKILL.md` (or a folder of skill folders). Aqlynt validates each skill before copying it into `skills-community/` (or `skills/` if you import as a user skill). Imported skills are plain text playbooks; they cannot execute code by themselves and can only use tools through the same permission policy as any agent. Review a community skill before running it, as you would any prompt.

Skills → Reload re-reads all locations after you edit files by hand.

## Running a skill

Choose a skill and an agent (or let routing recommend one). Aqlynt records `skill.started` and `skill.completed` in the ledger, checks the skill's `verification` list against the run's evidence where it can (for example, whether tests were run), and leaves the rest as a checklist for you.
