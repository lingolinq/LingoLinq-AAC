#!/usr/bin/env bash
# Tests the deploy health gate in two parts:
#   A. bin/deploy-health-probe against a real local HTTP server that answers a scripted list of status codes.
#   B. The REAL "Verify candidate revision health" run block from .github/workflows/deploy-cloudrun.yml, run the
#      way GitHub runs it (`bash -e`, no `shell:` on the step), with a fake gcloud and a fake curl on PATH. The fake curl
#      always fails to connect, which is what a GitHub runner sees once the web service only accepts internal and
#      load balancer traffic. So the gate passes here only if it does not depend on the runner reaching run.app.
# Run: bash scripts/tests/deploy-health-probe-test.sh   (DEPLOY_YML=<file> to test another copy of the workflow)
set -u
deploy_yml=""
if [ -n "${DEPLOY_YML:-}" ]; then case "$DEPLOY_YML" in /*) deploy_yml=$DEPLOY_YML ;; *) deploy_yml="$(pwd)/$DEPLOY_YML" ;; esac; fi
cd "$(dirname "$0")/../.." || exit 2
[ -n "$deploy_yml" ] || deploy_yml="$(pwd)/.github/workflows/deploy-cloudrun.yml"
probe="$(pwd)/bin/deploy-health-probe"
tmp=$(mktemp -d)
server_pid=""
cleanup() { [ -z "$server_pid" ] || kill "$server_pid" 2>/dev/null; rm -rf "$tmp"; }
trap cleanup EXIT
fails=0; passes=0
check() { if [ "$2" -eq 0 ]; then passes=$((passes + 1)); echo "ok   $1"; else fails=$((fails + 1)); echo "FAIL $1"; fi; }
has() { grep -qF -- "$2" "$1"; }

# ---- A. the probe script -------------------------------------------------------------------------------------
cat > "$tmp/server.py" <<'PY'
import http.server, sys
codes, seen = [int(c) for c in sys.argv[2].split(',')], open(sys.argv[3], 'a')
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        code = codes.pop(0) if codes else 503
        seen.write(self.path + '\n'); seen.flush()
        self.send_response(code); self.send_header('Content-Length', '0'); self.end_headers()
    def log_message(self, *a): pass
s = http.server.HTTPServer(('127.0.0.1', 0), H)
open(sys.argv[1], 'w').write(str(s.server_port))
s.serve_forever()
PY
# $1 = codes the server returns in order (503 after that), $2 = attempts. Sets rc; output in $tmp/out, paths in $tmp/seen.
run_probe() {
  rm -f "$tmp/port" "$tmp/seen"; : > "$tmp/seen"
  python3 "$tmp/server.py" "$tmp/port" "$1" "$tmp/seen" & server_pid=$!
  for _ in $(seq 1 100); do [ -s "$tmp/port" ] && break; sleep 0.05; done
  PROBE_URL="http://127.0.0.1:$(cat "$tmp/port")/api/v1/health" PROBE_ATTEMPTS="$2" PROBE_INTERVAL_SEC=0 \
    bash "$probe" > "$tmp/out" 2>&1; rc=$?
  kill "$server_pid" 2>/dev/null; wait "$server_pid" 2>/dev/null; server_pid=""
}
run_probe 200,200 12;             [ "$rc" -eq 0 ]; check "two 200s in a row pass" $?
[ "$(wc -l < "$tmp/seen")" -eq 2 ] && [ "$(sort -u "$tmp/seen")" = /api/v1/health ]; check "it stops after the second 200 and asks only for the health path" $?
run_probe 503,503,200,200 12;     [ "$rc" -eq 0 ]; check "a slow start that then answers 200 twice passes" $?
run_probe 200,503,200,503 4;      [ "$rc" -ne 0 ]; check "200s that are never consecutive fail" $?
run_probe 503 3;                  [ "$rc" -ne 0 ] && [ "$(wc -l < "$tmp/seen")" -eq 3 ]; check "an unhealthy revision fails after the allowed attempts" $?
run_probe 200 1;                  [ "$rc" -ne 0 ]; check "a single 200 is not enough" $?
run_probe 302,302 2;              [ "$rc" -ne 0 ]; check "a redirect is not healthy" $?
PROBE_URL="http://127.0.0.1:1/api/v1/health" PROBE_ATTEMPTS=2 PROBE_INTERVAL_SEC=0 bash "$probe" > "$tmp/out" 2>&1
[ "$?" -ne 0 ] && has "$tmp/out" 'HTTP 000'; check "a refused connection fails and is logged as 000" $?
env -u PROBE_URL bash "$probe" > "$tmp/out" 2>&1; [ "$?" -ne 0 ]; check "a missing PROBE_URL fails" $?

[ "$(git ls-files -s bin/deploy-health-probe | cut -c1-6)" = 100755 ]; check "the script is committed executable (the Job starts it directly)" $?

# ---- B. the workflow step ------------------------------------------------------------------------------------
ruby -ryaml -e '
  steps = YAML.load_file(ARGV[0]).fetch("jobs").fetch("deploy").fetch("steps")
  step = steps.find { |s| s["name"] == "Verify candidate revision health" } or abort "step not found"
  abort "step declares a shell; update this test" if step["shell"]
  File.write(ARGV[1], step["run"])
' "$deploy_yml" "$tmp/step.sh" || { echo "FAIL could not read the step from $deploy_yml"; exit 1; }

mkdir "$tmp/bin"
cat > "$tmp/bin/curl" <<'SH'
#!/bin/sh
echo "curl $*" >> "$STUB_LOG"; printf 000; exit 7
SH
printf '#!/bin/sh\nexit 0\n' > "$tmp/bin/sleep"
cat > "$tmp/bin/gcloud" <<'SH'
#!/bin/sh
echo "gcloud $*" >> "$STUB_LOG"
case "$*" in
  "run services describe"*)
    if [ -n "${STUB_NO_TAG:-}" ]; then echo '{"status":{"traffic":[{"revisionName":"web-old","percent":100}]}}'
    else echo '{"status":{"traffic":[{"revisionName":"web-old","percent":100},{"revisionName":"web-new","tag":"candidate","url":"https://candidate---web.example.com"}]}}'; fi ;;
  "run jobs deploy"*)  exit "${STUB_JOB_DEPLOY_RC:-0}" ;;
  "run jobs execute"*) exit "${STUB_JOB_EXECUTE_RC:-0}" ;;
  "run services update-traffic"*) exit 0 ;;
  *) echo "fake gcloud: unexpected call: $*" >&2; exit 97 ;;
esac
SH
chmod +x "$tmp/bin/"*
# Sets rc; the calls made are in $tmp/log, what the step exported is in $tmp/env.
run_step() {
  : > "$tmp/log"; : > "$tmp/env"
  env "$@" PATH="$tmp/bin:$PATH" STUB_LOG="$tmp/log" GITHUB_ENV="$tmp/env" ENV_NAME=dev \
    WEB_SERVICE=lingolinq-web-dev PROBE_JOB=lingolinq-probe-dev GCP_PROJECT_ID=test-project GCP_REGION=us-central1 \
    GCP_VPC_NETWORK=test-vpc GCP_VPC_SUBNET=test-subnet RUNTIME_SA=run@test.example.com IMAGE=registry.example.com/web:abc \
    PREV_REVISION=web-old bash -e "$tmp/step.sh" > "$tmp/out" 2>&1; rc=$?
}
tag_removed() { has "$tmp/log" 'run services update-traffic lingolinq-web-dev --region us-central1 --remove-tags candidate'; }

run_step A=1
[ "$rc" -eq 0 ]; check "gate passes when the in-network probe passes, though the runner cannot reach run.app" $?
[ "$rc" -eq 0 ] && has "$tmp/env" 'CANDIDATE_REV=web-new'; check "it pins the revision that was probed" $?
grep 'run jobs deploy lingolinq-probe-dev ' "$tmp/log" > "$tmp/deploy"
has "$tmp/deploy" '--vpc-egress all-traffic' && has "$tmp/deploy" '--network test-vpc' && has "$tmp/deploy" '--subnet test-subnet'; check "the probe job sends all its traffic through our network" $?
has "$tmp/deploy" 'PROBE_URL=https://candidate---web.example.com/api/v1/health'; check "it probes the candidate's own address, not the main one" $?
[ -s "$tmp/deploy" ] && ! grep -q -e '--set-secrets' -e '--set-cloudsql-instances' "$tmp/deploy"; check "the probe job gets no secrets and no database" $?
[ -s "$tmp/deploy" ] && has "$tmp/deploy" '--max-retries 0'; check "a failed probe is not retried by the job" $?
has "$tmp/deploy" '--command bin/deploy-health-probe '; check "the probe job runs the probe script" $?
grep 'run jobs execute lingolinq-probe-dev ' "$tmp/log" > "$tmp/execute"
grep -qE -- ' --wait( |$)' "$tmp/execute"; check "the gate waits for the probe to finish (without --wait, gcloud succeeds once it has started)" $?
! tag_removed; check "a pass leaves the tag for the traffic step to remove" $?
run_step STUB_JOB_EXECUTE_RC=1
[ "$rc" -ne 0 ] && tag_removed; check "an unhealthy candidate fails the gate and loses its public tag" $?
run_step STUB_JOB_DEPLOY_RC=1
[ "$rc" -ne 0 ] && tag_removed && ! has "$tmp/log" 'run jobs execute'; check "a probe job that cannot be set up fails the gate and loses the tag" $?
run_step STUB_NO_TAG=1
[ "$rc" -ne 0 ] && ! has "$tmp/log" 'run jobs'; check "no candidate revision fails before any probe" $?

echo "deploy-health-probe-test: $passes passed, $fails failed"
[ "$fails" -eq 0 ]
