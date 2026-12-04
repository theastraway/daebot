---
name: dependency-audit
description: Audit a repo's dependencies and security: known vulnerabilities, outdated and unmaintained packages, licenses, lockfile health and committed secrets, ending in a prioritized upgrade plan.
group: dependency-audit
triggers: \b(?:dependency (?:audit|check|review|upgrade)|audit (?:my |the |our )?(?:deps|dependencies|packages)|npm audit|pip[- ]audit|vulnerab\w+|cves? in|security (?:audit|scan|review) of (?:the |my )?(?:repo|code|project|deps)|outdated (?:packages|deps|dependencies)|upgrade (?:the |all |our )?(?:deps|dependencies|packages)|license (?:audit|check)|supply[- ]chain|secret scan)\b
tools: bash
needs: bash
priority: 31
license: FSL-1.1-ALv2
source: daebot (own text)
---
# Dependency audit

Know what you ship. Find the dependencies that are vulnerable, abandoned, or legally risky, check nothing secret is committed, and turn it
into a short plan ordered by real risk.

## Gather (MIND first, at most one question)
1. `mind_query` the repo: earlier audits, accepted risks ("we pin X because Y"), license policy, deploy targets.
2. Detect the ecosystems from the files: `package.json` and its lockfile, `requirements*.txt` / `pyproject.toml` / `poetry.lock`,
   `go.mod`, `Cargo.toml`, `Gemfile.lock`, `composer.json`, Dockerfiles. A repo can have several.
3. Ask one question only if scope is unclear (whole monorepo or one package). Default: everything tracked.

## Method
1. **Vulnerabilities** with `bash`, using what the ecosystem offers: `npm audit --json` (or `pnpm audit`, `yarn npm audit`), `pip-audit`,
   `govulncheck ./...`, `cargo audit`, `bundle audit`; `osv-scanner -r .` covers most lockfiles in one pass. Use `web_search` /
   `web_fetch` on the advisory for anything critical. For each finding: package, installed version, fixed version, severity, whether it is
   a direct or transitive dependency, and whether the vulnerable code path is actually reachable in this app (runtime vs dev-only).
2. **Outdated**: `npm outdated`, `pip list --outdated`, `go list -u -m all`, `cargo outdated`. Separate patch, minor and major; majors need
   the changelog read for breaking changes.
3. **Maintenance**: for direct dependencies, last release date and repository activity; flag anything with no release in two years,
   archived, deprecated, or with a single maintainer and high blast radius.
4. **Licenses**: list licenses of direct and transitive dependencies (`npx license-checker --summary`, `pip-licenses`); flag copyleft
   (GPL, AGPL) or unknown licenses against the project's own license and policy.
5. **Lockfile sanity**: lockfile present and committed, in sync with the manifest (`npm ci` / `pip install --dry-run` succeeds), no
   duplicate major versions of heavy packages, no dependencies fetched from git URLs or unknown registries without reason.
6. **Secrets**: `gitleaks detect` or `trufflehog git file://.` when installed; otherwise `git grep` for key shapes and committed `.env` files.
   Report the file and line, never the secret value. A real leaked secret means rotate first, then remove from history.
7. **Plan**: order fixes by exploitability and exposure: reachable critical or high in production code first, then leaked secrets, then
   high in dev tooling, then majors that block security patches, then the rest.

## Quality bar
- Every finding names the tool output it came from; no severity is guessed.
- Distinguish runtime from dev-only and reachable from not. A critical in a test-only tool is not a production emergency.
- Never print a secret, token or key, even partially beyond a short prefix.
- No blanket `npm audit fix --force` or mass major upgrades: upgrades are done on a branch, in small groups, with the test suite run after
  each group.

## Output
```
Audit of <repo> @ <commit>, <date>
Critical/high reachable: <n>  Secrets: <n>  Outdated majors: <n>  License flags: <n>
| Priority | Package | Issue | Fix | Effort |
Plan: 1. ... 2. ... 3. ...
Accepted risks (from MIND): ...
```
Long reports go on the canvas (`canvas_show`, kind html, id `audit-<repo>`) with the full tables.

## Save to MIND
Save the audit summary and plan as a MIND document (`mind_remember`, type document, "<repo> dependency audit <date>") and any risk the
user chooses to accept, with the reason, so the next audit does not raise it again.

## Gates
Upgrades go on their own branch with tests and follow ship-pr-safely. Rotating credentials, rewriting git history, or merging needs the
user's explicit yes.
