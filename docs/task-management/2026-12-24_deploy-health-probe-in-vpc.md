# 2026-12-24: the deploy health probe runs inside the VPC

Issue #1001, Jira KAN-236. Surface: `.github/workflows/deploy-cloudrun.yml` ("Verify candidate
revision health"), `bin/deploy-health-probe`.

## Problem

The deploy gate curled the new revision's `candidate---*` run.app URL from a GitHub-hosted runner.
Cloud Run ingress limits cover tag URLs, so closing public ingress (#1001) would make every deploy
fail after its migration ran, with traffic left on the old revision.

## Facts

- CONFIRMED: the probe is made in one place, the "Verify candidate revision health" step. The traffic
  step after it uses only the `CANDIDATE_REV` that step exports.
- CONFIRMED (Google docs, read 2026-12-24,
  https://docs.cloud.google.com/run/docs/securing/private-networking#from-other-services): a call
  from one Cloud Run resource to another's run.app URL is internal when the caller sends all traffic
  through the VPC and its subnet has Private Google Access.
- CONFIRMED (live read, 2026-12-24): `lingolinq-subnet` has Private Google Access on in both
  projects, the firewall rule listing for the VPC came back empty in both, and each deploy service
  account holds `roles/run.admin`.
- CONFIRMED: the image installs curl (`Dockerfile`, runtime stage), and the worker pool already starts
  from a relative `bin/` path (`--command bin/docker-worker-entrypoint`).
- ASSUMED until a deploy runs it: the job's request arrives as internal. Ingress is still open, so a
  green deploy alone does not prove it. The check is remoteIp 0.0.0.0 in the web service's request
  log (command in `scripts/gcp/phase5-frontend-lb.sh`, LOCKDOWN GATE).

## Options

1. **A Cloud Run job in the VPC (chosen).** No new load balancer parts, and it does not pass through
   Cloud Armor, so a firewall rule cannot fail a deploy.
2. A tag-targeted serverless NEG behind the load balancer. Needs a second backend, a host rule and a
   certificate name, and puts Cloud Armor in the path of every deploy.
3. A self-hosted runner in the VPC. A machine to patch and secure for one curl.

## Behaviour kept

Two consecutive 200s, 12 attempts 15 seconds apart, 20 second timeout, the exact revision pinned by
name, the candidate tag stripped on failure, and fail-closed. New: a probe job that cannot be deployed
or run also fails the gate. The status codes move from the Actions log to the job's Cloud Logging
entries; the failure message prints the command to read them.

## Tests

`scripts/tests/deploy-health-probe-test.sh`, run in CI by the `codex-review-tests` job. Before the
change: 7 passed, 12 failed, including the case where the runner cannot reach run.app. After: 19
passed, plus a later case for the executable bit, which git had recorded as off here (20 in all). Five deliberate breaks each turned it red: egress back to `private-ranges-only`, the probe
result ignored, secrets mounted on the job, the main address probed, and one 200 accepted.

Added 2026-12-28 after the dual review: the job must run `bin/deploy-health-probe`, and the execute call
must carry `--wait`. Without `--wait`, gcloud succeeds once the job has started, so the gate would pass
before the probe finished. 22 passed; removing `--wait`, using `--async`, or changing the command each
turned it red.

## Not verified

No live run. The first real one is the dev deploy after this merges to `develop`.
