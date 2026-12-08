#!/usr/bin/env node
/**
 * Has GitHub already run the release gates on exactly this source?
 *
 * The deploy used to repeat, on the production server, every typecheck, the lint ratchet and both
 * test suites that the "Release gates" workflow had just passed for the same change: about thirty
 * minutes a deploy, most of it repetition (measured 2026-12-08). This answers one question so the
 * deploy can build without repeating them, and it answers "no" whenever it cannot be sure:
 *
 *   1. the source is a merge commit (main-before, pull-request head);
 *   2. main had not moved since the branch was cut, so what GitHub tested (head merged into main)
 *      is byte for byte what is being deployed;
 *   3. a completed, successful "Release gates" run exists on GitHub for that pull-request head.
 *
 * Exit 0: verified. Any other exit: not verified, and the deploy runs the full build as before.
 * Read-only; it never changes the repository or anything on GitHub.
 */
import { execFileSync } from "node:child_process";

const sha = process.argv[2] ?? "";
const run = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 30_000 }).trim();
const no = (why) => { console.log(`release gates not verified for this source: ${why}`); process.exit(1); };

/** Pure decision (the tests read it from this file): which workflow runs count as "the gates passed". */
function gatesPassed(runs, headSha) {
  const gates = (Array.isArray(runs) ? runs : []).filter((r) => r && r.name === "Release gates" && r.head_sha === headSha && r.event === "pull_request");
  if (!gates.length) return false;
  // The newest run for that head decides: a later failed or cancelled re-run overrules an earlier pass.
  const newest = gates.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
  return newest.status === "completed" && newest.conclusion === "success";
}

// Always runs: there is no path through this file that ends 0 without the three proofs below.
try {
  if (!/^[a-f0-9]{40}$/.test(sha)) no("no source id given");
  const [, mainBefore, head, extra] = run("git", ["rev-list", "--parents", "-n", "1", sha]).split(" ");
  if (!mainBefore || !head || extra) no("the source is not a two-parent merge commit");
  if (run("git", ["merge-base", mainBefore, head]) !== mainBefore) no("main moved after the branch was cut, so GitHub tested a different tree");
  const slug = run("git", ["remote", "get-url", "origin"]).replace(/\.git$/, "").match(/github\.com[:/]([^/]+\/[^/]+)$/)?.[1];
  if (!slug) no("the origin is not a GitHub repository");
  const answer = JSON.parse(run("gh", ["api", `repos/${slug}/actions/runs?head_sha=${head}&per_page=100`]));
  if (!gatesPassed(answer.workflow_runs, head)) no("no successful Release gates run for the pull-request head");
  console.log(`release gates passed on GitHub for ${head.slice(0, 8)}, the pull-request head of ${sha.slice(0, 8)}`);
} catch (error) {
  no(error instanceof Error ? error.message.split("\n")[0] : "check failed");
}
