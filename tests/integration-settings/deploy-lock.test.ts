import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const script = () => readFileSync("scripts/deploy-vps.sh", "utf8");

/**
 * On 2026-12-22 the deploy command was pasted three times and all three ran at
 * once. Each had its own staging worktree, but all three built into the same
 * .next-build, and all three would have swapped it into .next and reloaded pm2.
 * The site was never affected — the builds were killed before any finished —
 * but only because somebody happened to be watching.
 *
 * The lock is exercised here rather than only read, because a lock nobody has
 * run is a comment. The probe is the real script cut off just after the lock,
 * so the code under test is the shipped code.
 */

/** The real script, truncated to the lock, so a probe cannot build or deploy anything. */
function probeIn(dir: string): string {
  const src = script();
  const cut = src.indexOf("# SSH commands usually start a non-interactive shell");
  assert.ok(cut > 0, "the lock block is no longer at the top of the deploy script");
  mkdirSync(join(dir, "scripts"), { recursive: true });
  const path = join(dir, "scripts", "probe.sh");
  writeFileSync(path, `${src.slice(0, cut)}\necho "HELD"\nsleep "\${HOLD:-0}"\n`);
  return path;
}

/** Holds the lock in its own process group, so the test can take the whole thing down. */
function startHolder(path: string): string {
  return execFileSync("bash", ["-c", `HOLD=5 setsid bash ${JSON.stringify(path)} >/dev/null 2>&1 & echo $!`], { encoding: "utf8" }).trim();
}

function stopGroup(pid: string) {
  // The group, not the process: the build and install run as children and
  // inherit the lock, which is the whole reason a half-killed deploy keeps it.
  execFileSync("bash", ["-c", `kill -9 -${pid} 2>/dev/null; kill -9 ${pid} 2>/dev/null; sleep 1; true`]);
}

const run = (path: string, env: NodeJS.ProcessEnv = {}) => {
  try {
    return { code: 0, out: execFileSync("bash", [path], { encoding: "utf8", stdio: "pipe", env: { ...process.env, ...env } }) };
  } catch (error) {
    const e = error as { status?: number; stderr?: string; stdout?: string };
    return { code: e.status ?? 1, out: `${e.stdout ?? ""}${e.stderr ?? ""}` };
  }
};

test("a second deploy in the same folder is refused while the first runs", () => {
  const dir = mkdtempSync(join(tmpdir(), "deploy-lock-"));
  try {
    const path = probeIn(dir);
    const group = startHolder(path);
    try {
      execFileSync("bash", ["-c", "sleep 1"]);
      const second = run(path);
      assert.equal(second.code, 1, "the second deploy was allowed to start");
      assert.match(second.out, /already running/);
      // Named, so the reader knows which one to wait for.
      assert.match(second.out, /pid \d+, started /);
      assert.match(second.out, /fuser|lsof/);
    } finally {
      stopGroup(group);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a killed deploy leaves nothing to clear by hand", () => {
  const dir = mkdtempSync(join(tmpdir(), "deploy-lock-"));
  try {
    const path = probeIn(dir);
    const group = startHolder(path);
    execFileSync("bash", ["-c", "sleep 1"]);
    stopGroup(group);
    /* The kernel drops the lock when the last holder exits, however it exits,
       so there is no stale lock file to delete and no documented recovery step
       for an owner to remember at the wrong moment. */
    const after = run(path);
    assert.equal(after.code, 0, after.out);
    assert.match(after.out, /HELD/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the note naming the holder is cleared on the way out", () => {
  const dir = mkdtempSync(join(tmpdir(), "deploy-lock-"));
  try {
    const src = script();
    mkdirSync(join(dir, "scripts"), { recursive: true });
    const path = join(dir, "scripts", "probe.sh");
    const head = src.slice(0, src.indexOf("# SSH commands usually start a non-interactive shell"));
    const trap = src.indexOf("trap cleanup EXIT") + "trap cleanup EXIT".length;
    writeFileSync(path, `${head}${src.slice(src.indexOf('STAGE_ROOT=""'), trap)}\necho "RUNNING"\n`);
    const result = run(path);
    assert.equal(result.code, 0, result.out);
    // One EXIT trap does both jobs. A second would have replaced the first and
    // left the note behind, which is the mistake this guards.
    assert.equal((src.match(/^trap .* EXIT$/gm) || []).length, 1);
    assert.equal(existsSync(join(dir, ".deploy-vps.pid")), false, "the holder note outlived the deploy");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the lock files are not committed", () => {
  const ignored = readFileSync(".gitignore", "utf8");
  assert.match(ignored, /^\.deploy-vps\.lock$/m);
  assert.match(ignored, /^\.deploy-vps\.pid$/m);
});

test("a missing flock is said out loud, not pretended away", () => {
  const src = script();
  // Deploying matters more than the guard, but a guard that silently does
  // nothing is worse than none: the owner would trust a lock that is not there.
  assert.match(src, /command -v flock >\/dev\/null 2>&1/);
  assert.match(src, /flock not found: cannot hold the single-deploy lock/);
});
