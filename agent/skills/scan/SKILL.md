---
name: scan
description: Pre-ship security sweep. Secrets, static analysis, lint and types, dependency audit of a diff or working tree; findings by severity, and secrets or criticals block the ship.
triggers: (?:^|\s)/scan\b|\b(?:security scan|scan (?:the |my |this )?(?:diff|code|repo|changes?|tree) |scan before (?:commit|push|shipping)|(?:is|are) (?:this|these changes|it) safe to (?:ship|commit|merge|push)|secret scan|check for (?:leaked )?secrets|dependency audit|npm audit|pip-audit|semgrep|gitleaks)
tools: bash, grep, read_file
needs: bash
priority: 29
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill scan (Dec 2026)
---
# Scan: ship-safety sweep

AI-written code reliably brings a known class of problems: leaked secrets, injection, weak auth, vulnerable or made-up dependencies. Catch
them before they land. Run it on the diff about to ship (`git diff`, or `git diff --staged`), or the whole tree when asked.

## What it runs
Use what is installed and say what was not. A skipped scanner is not a pass.
1. **Secrets.** `gitleaks detect` (or `gitleaks protect --staged`) or `trufflehog`, plus a grep of the diff for key shapes: `sk-`, `ghp_`,
   `AKIA`, `xox`, `Bearer`, private-key headers, and any `.env` file in the diff. A leaked secret is an automatic block, and the key must be
   rotated, not just removed: it is in the history.
2. **Static analysis.** `semgrep --config auto` on the changed files: SQL, command and path injection, SSRF, unsafe deserialisation,
   missing authorisation checks, XSS.
3. **Lint and types.** JS or TS: `biome check` or `eslint`, plus `tsc --noEmit` (or the project's own typecheck script, which may use
   `tsc -b`). Python: `ruff` and the project's type checker. The cheap, reliable class first.
4. **Dependencies.** `npm audit` or `pip-audit` on changed manifests. Flag known-vulnerable packages and suspicious new ones: names one
   letter off a popular package, brand-new packages, or packages that do not exist (an AI-invented import).
5. **House rules.** No hard-coded production credentials; no `--no-verify`; no force-push to main; workflow changes use official
   integrations where they exist; anything that changes production infrastructure is flagged for the user's approval.

## Output
Findings grouped by severity (CRITICAL, HIGH, MEDIUM, LOW), each with file:line, what it is, and the fix. Then a verdict:
- **BLOCK**: a secret or a CRITICAL is present. Do not commit. Fix it, and rotate any secret first.
- **REVIEW**: HIGH findings. Fix them or get an explicit waiver from the user.
- **CLEAR**: safe to ship.

End with which scanners ran and which were unavailable.

## Notes
- Report false positives as such, with the reason, rather than silently dropping them.
- Fix what is clearly yours to fix in the same branch; anything in a dependency becomes an upgrade proposal or an upstream report.
- Called by ship (step 6), feature, update and debug. Safe to run on its own at any time.

Related: ship, ship-pr-safely, dependency-audit, review.
