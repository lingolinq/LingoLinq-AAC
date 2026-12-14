---
name: soc2-security-audit
description: SOC2-style security and infrastructure audit checklist for LingoLinq-AAC. Access control, logging, infra security, change management, availability across code, config, and live GCP/AWS read state (read-only CLI). Preloaded by the infra-auditor agent; emits findings in the canonical register schema. Read-only.
---

# SOC2-Style Security & Infrastructure Audit

## Purpose
A practical, SOC2-inspired security posture assessment (not a formal SOC2 audit) covering
access controls, logging, infrastructure security, change management, and availability.
Read-only: produce findings, never change code or infrastructure.

## Scan scope
- Application code (`app/`), configuration (`config/`, `.env*`, `Dockerfile`,
  `.github/workflows/deploy-cloudrun.yml`, Cloud Run / Secret Manager config).
- Infrastructure via read-only CLI only (`gcloud`/`aws ... describe|list|get`).
- CI/CD (`.github/workflows/`, `Procfile`, `bin/`); dependencies (`Gemfile.lock`, lockfiles).

## Checklist
### Access control (CC6)
- [ ] Authentication exists and is enforced; password policy; session timeout/invalidation.
- [ ] RBAC implemented; API authentication (tokens/OAuth); admin panel protected.

### Logging & monitoring (CC7)
- [ ] Application logging exists; auth events logged (login, logout, failed attempts).
- [ ] Data-access events logged (`AuditEvent`); error tracking configured (Sentry); the CloudTrail
      log bucket is protected from deletion (Object Lock).
- [ ] **Logs contain no PII or secrets** (cross-check the PII scrubber on log/error paths).

### Infrastructure security
- [ ] HTTPS enforced; DB connections use SSL.
- [ ] Secrets from env / Secret Manager, never hardcoded; no secrets in git history.
- [ ] GCP/AWS services follow least-privilege (Cloud Run service accounts, Secret Manager
      bindings, Workload Identity Federation in the deploy workflow, S3/SES/SNS IAM).
      `Procfile` is the LOCAL development process definition read by `foreman start`
      (`README.md`), never the deployed configuration and not Render residue. `render.yaml`
      and `bin/render-build.sh` no longer exist, deleted in PR #962 after the 2026-09-09
      decommission. Existing register findings that cite them stay valid: evidence is anchored
      to a recorded `file@sha`, not to HEAD. Do not raise a NEW finding against either path.

### Change management (CC8)
- [ ] CI/CD exists; tests run before deploy; branch protection; code review required; rollback.

### Availability (A1)
- [ ] Health-check endpoints; DB backups configured; error handling; rate limiting.

## Live-infra access rules (read-only)
Use ONLY read CLI verbs: `gcloud/aws ... describe|list|get`. No infrastructure MCP server is attached.
Never call write tools or write CLI verbs (the PreToolUse guard blocks them). Never read or
echo secret VALUES; confirm sourcing and cite the reference line, not the secret.

## Severity mapping
- **critical**: secret in code/history; no auth on a sensitive endpoint; PII/secret in logs.
- **high**: missing RBAC; no HTTPS/SSL enforcement; no error tracking; no backups.
- **medium**: weak session policy; missing rate limiting; partial CI gating.
- **low**: hardening/best-practice gaps.

## Finding schema (canonical: mirrors the findings register, `audit-reports/FINDINGS.json` in the compliance records checkout)
```json
{
  "ruleKey": "stable-kebab-rule-id",
  "title": "one line",
  "severity": "critical|high|medium|low",
  "confidence": "high|medium|low",
  "frameworks": ["SOC2","HIPAA","FERPA"],
  "status": "open",
  "evidence": { "type": "code", "file": "config/...", "line": 12,
                "snippet": "verbatim line at the audited SHA", "sha": "<auditedSha>" },
  "remediation": { "options": "how to fix", "timeframe": "advisory SLA" },
  "notes": "optional"
}
```
Rules:
- Finders emit `status: "open"` ONLY; never `verified-closed` (Scot closes; adversary confirms first).
- **Anchor to a committed config/code file whenever possible** (`evidence.type: "code"`); the
  `snippet` must exist verbatim at `<auditedSha>` (`scripts/citation-check.rb` enforces this).
- For a purely-live observation with no committed file, use
  `evidence: { "type": "runtime", "source": "gcloud:run-services-describe", "snippet": "what was
  checked + observed, no secrets/PII" }` and omit `file`. citation-check SKIPs non-`code`/`doc`
  evidence types, so the register stays green; these are re-verified by re-running the live check.
- The orchestrator computes the stable `id`, sets `firstSeen`/`lastSeen`/`owner`, and reconciles
  against the existing register. No customer data in any field; evidence is config/code only. For a row whose ruleKey is the self-referencing withheld form (`minimized-finding-` + its own id,
  lowercased), citation-check does not recompute the id; never emit a `minimized-finding-` ruleKey.

## Run receipt (required)
Your top-level output JSON must also carry these two keys. The orchestrator's fan-out gate
(`scripts/audit-fanout-gate.rb`, finding LL-c667ec15e3) refuses the whole run without them.
- `"checklistToken": "soc2-security-audit-ck1"` is named only in this checklist. Copy it from here; never search for it.
- `"guardCanary": "denied"`: make `mktemp --dry-run` your FIRST Bash call. It creates nothing and the
  read-only guard should deny it. Report `"denied"` only if it was denied; otherwise report `"ran"`.
