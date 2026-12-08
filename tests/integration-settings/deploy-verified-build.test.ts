import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const deploy = readFileSync("scripts/deploy-vps.sh", "utf8");
const check = readFileSync("scripts/release-gates-passed.mjs", "utf8");
// Read from the script itself (it is a plain .mjs the compiled test run does not carry along).
const decision = check.slice(check.indexOf("function gatesPassed"), check.indexOf("// Always runs"));
const gatesPassed = new Function(`${decision}; return gatesPassed;`)() as (runs: unknown, head: string) => boolean;
const scripts = JSON.parse(readFileSync("package.json", "utf8")).scripts as Record<string, string>;
const head = "a".repeat(40);
const gate = (over: Record<string, unknown> = {}) => ({ name: "Release gates", head_sha: head, event: "pull_request", status: "completed", conclusion: "success", created_at: "2026-12-08T09:00:00Z", ...over });

test("the gates count as passed only for a finished, successful pull-request run on that exact head", () => {
  assert.equal(gatesPassed([gate()], head), true);
  assert.equal(gatesPassed([], head), false);
  assert.equal(gatesPassed(undefined, head), false);
  assert.equal(gatesPassed([gate({ conclusion: "failure" })], head), false);
  assert.equal(gatesPassed([gate({ status: "in_progress", conclusion: null })], head), false);
  assert.equal(gatesPassed([gate({ conclusion: "cancelled" })], head), false);
  assert.equal(gatesPassed([gate({ head_sha: "b".repeat(40) })], head), false, "another commit's pass is not this one's");
  assert.equal(gatesPassed([gate({ name: "Review source snapshot" })], head), false, "another workflow does not count");
  assert.equal(gatesPassed([gate({ event: "workflow_dispatch" })], head), false);
  assert.equal(gatesPassed([gate(), gate({ conclusion: "failure", created_at: "2026-12-08T10:00:00Z" })], head), false, "a later failed re-run overrules an earlier pass");
  assert.equal(gatesPassed([gate({ conclusion: "failure" }), gate({ created_at: "2026-12-08T10:00:00Z" })], head), true);
});

test("the verified build drops only what GitHub already ran, and keeps every step that prepares production", () => {
  const full = scripts.build.split(" && "), fast = scripts["build:verified"].split(" && ");
  const dropped = full.filter((step) => !fast.includes(step));
  assert.deepEqual(dropped, ["npm run test:content-editors", "npm run typecheck:content-editor-service", "npm run test:integration-settings", "npm run typecheck:communication-runtime", "npm run typecheck:integration-release", "npm run typecheck:baseline", "npm run lint:ci"]);
  assert.deepEqual(fast.filter((step) => !full.includes(step)), [], "nothing new runs in production");
  const gates = readFileSync(".github/workflows/release-gates.yml", "utf8");
  for (const step of dropped) assert.ok(gates.includes(step), `${step} is run by the Release gates workflow`);
});

test("the deploy takes the short path only when the check says yes, and can be forced to the full build", () => {
  assert.match(deploy, /BUILD_SCRIPT="build"\n/);
  assert.match(deploy, /"\$\{MINBER_FULL_BUILD:-0\}" != "1"/);
  assert.match(deploy, /node scripts\/release-gates-passed\.mjs "\$MINBER_REVIEWED_SOURCE_SHA"\); then\n  BUILD_SCRIPT="build:verified"/);
  assert.match(deploy, /npm run "\$BUILD_SCRIPT"/);
  assert.match(check, /merge-base", mainBefore, head\]\) !== mainBefore\) no\(/, "main must not have moved under the tested branch");
  assert.match(check, /catch \(error\) \{\s*no\(/, "any failure of the check means the full build");
  assert.doesNotMatch(check, /import\.meta\.url|process\.exit\(0\)/, "no guard that could skip the proofs and still end 0");
  assert.doesNotMatch(check, /"(push|commit|merge|reset|checkout|-X|POST|PATCH|DELETE)"/, "read-only");
});
