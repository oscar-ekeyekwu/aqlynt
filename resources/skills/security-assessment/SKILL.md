---
id: security-assessment
name: Security assessment
description: Assess a codebase's attack surface and weaknesses, rating each finding by severity with evidence and remediation.
version: 1.0.0
category: security
author: Aqlynt
tags: [security, appsec, threat-model, read-only]
objective: >-
  Identify realistic security weaknesses in the project — across its attack surface,
  secrets handling, injection points, authentication and authorisation, data protection
  and dependencies — and report them with severity, evidence, exploit scenario and
  remediation, without exploiting anything or changing code unless asked.
requiredContext:
  - The scope - whole repository or specific components, and the deployment context if known (internet-facing, internal, desktop, library).
  - Any existing threat model, security policy or prior findings.
tools:
  - knowledge_query
  - project_overview
  - project_metadata
  - list_files
  - search_text
  - read_file
  - find_symbols
  - find_references
  - git_log
  - list_command_targets
  - run_analysis
  - get_diagnostics
  - record_finding
steps:
  - Confirm scope and deployment context; load prior findings and decisions with knowledge_query.
  - Enumerate the attack surface - network endpoints, CLI arguments, file inputs, message consumers, IPC, webhooks, plugins.
  - Identify assets and trust boundaries - credentials, personal data, payment data, admin functions, tenant isolation.
  - Search for hard-coded secrets and unsafe secret handling (logging, error messages, client bundles, committed config).
  - Trace untrusted input to dangerous sinks - SQL/NoSQL queries, shell commands, file paths, templates, deserialisers, redirects, outbound requests (SSRF).
  - Review authentication and session handling, and authorisation checks on every sensitive operation.
  - Review cryptography usage, transport security, CORS/CSRF settings and security headers where applicable.
  - Review dependency manifests and lock files for risky, unmaintained or unpinned dependencies; run available static analysis or audit targets.
  - Rate each finding using the severity rubric and write remediation guidance.
  - Record confirmed weaknesses with record_finding and produce the report.
outputs:
  - An attack-surface and trust-boundary summary (a Mermaid diagram is encouraged).
  - Findings, each with ID, title, severity, affected locations, evidence, exploit scenario, remediation and references (e.g. CWE).
  - A list of areas reviewed and areas not reviewed (coverage statement).
  - Prioritised remediation plan.
verification:
  - Every finding cites the exact file and line or symbol and shows the data path from source to sink where relevant.
  - Severity follows the documented rubric, considering both likelihood and impact in the stated deployment context.
  - No secrets are reproduced in the report; secret findings show location and type only, with values masked.
  - Nothing was exploited against live systems, and no code was changed unless the user requested fixes.
  - The coverage statement lists what was not assessed, so the report does not imply completeness it lacks.
---

# Security assessment

Think like an attacker, report like an engineer. The value of this assessment is in findings that are **real, reachable and fixable** — each with enough evidence that the team can act without redoing your work.

## Rules of engagement

- **Static, read-only assessment.** Do not run exploits, fuzz live services, or contact external systems. Use code reading, `search_text`, `find_references` and the project's own analysis targets (`run_analysis`, when policy allows).
- **Never reproduce secrets.** If you find a credential, report its location and type and mask the value (`sk-…a1b2`). Recommend rotation — a committed secret must be considered compromised even if it is later deleted (check `git_log`).
- **Sensitive files stay protected.** Aqlynt blocks reading `.env`, keys and similar files unless the user approves; ask rather than work around it.

## Method

1. **Attack surface.** List every way data enters the system: HTTP routes, GraphQL resolvers, RPC handlers, queue consumers, CLI arguments, uploaded files, environment variables, IPC channels, plugin interfaces, webhooks.
2. **Assets and boundaries.** What would an attacker want? Credentials, tokens, personal data, money movement, admin capabilities, other tenants' data. Where does trust change (browser → server, service → database, tenant A → tenant B)?
3. **Source-to-sink tracing.** For each input, follow it to dangerous sinks:
   - Injection: string-built SQL/NoSQL queries, shell execution, `eval`, template rendering, LDAP/XPath, log injection.
   - Path traversal: user-controlled paths in file reads/writes, archive extraction ("zip slip").
   - SSRF and open redirects: user-controlled URLs fetched server-side or used in redirects.
   - Unsafe deserialisation: pickle, Java serialisation, YAML `load`, `JSON.parse` into prototypes.
   - XSS: unescaped output, `dangerouslySetInnerHTML`, `innerHTML`, unsafe Markdown rendering.
4. **AuthN/AuthZ.** Is every sensitive operation authorised server-side? Look for missing checks on new endpoints, object-level authorisation (IDOR), role checks done only in the UI, weak session handling, missing rate limits on login or password reset.
5. **Data protection.** Encryption in transit and at rest, password hashing (bcrypt/scrypt/argon2, not fast hashes), randomness for tokens, PII in logs.
6. **Configuration.** Debug modes, permissive CORS, missing CSRF protection, verbose error pages, default credentials, insecure cookies.
7. **Dependencies.** Unpinned versions, abandoned packages, packages with install scripts, known-vulnerable versions (use audit targets if detected; otherwise flag for follow-up rather than guessing CVEs).

## Severity rubric

| Severity | Meaning |
|---|---|
| **Critical** | Remotely exploitable without authentication, leading to code execution, full data compromise or account takeover at scale. |
| **High** | Exploitable with low privileges or plausible user interaction; significant data exposure or privilege escalation. |
| **Medium** | Requires specific conditions or elevated access; limited impact; or a missing defence-in-depth control on a sensitive path. |
| **Low** | Hardening opportunities and best-practice gaps with minimal direct impact. |
| **Info** | Observations useful for context; no direct risk. |

Adjust for deployment context: an injection in an internal batch tool is less urgent than the same flaw on a public endpoint. State your assumptions.

## Reporting

For each finding: ID, title, severity, CWE (when clear), affected locations, evidence (the code path), exploit scenario in one or two sentences, remediation (specific: "use parameterised query via `db.query(sql, params)`"), and verification advice (how to test the fix). Record confirmed weaknesses with `record_finding`; Aqlynt stores them as hypotheses until a person verifies them.

Finish with a **coverage statement**: what you assessed, what you did not (e.g. infrastructure, runtime configuration, third-party services), and recommended next steps (dynamic testing, dependency scanning with a dedicated scanner, penetration test).

## When to stop and ask

- You find evidence of an active compromise or a live credential — report immediately and stop.
- Assessment requires access to sensitive files, production configuration or external systems.
- The user asks for fixes — switch to proposing minimal changes via `propose_change`, one finding per proposal, each with a test where possible.
