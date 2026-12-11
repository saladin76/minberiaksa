import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (p: string) => fs.readFileSync(p, "utf8");

// 2026-12-11 incident: a production deploy reported "✓ deployed" and reloaded pm2, but the
// live site crash-looped with "Could not find a production build in the '.next' directory".
// Reproduced locally: Next.js 16.4.3's `experimental.agentUpgrade` (default "security") can
// let `next build` exit 0 and print a normal build summary while never writing BUILD_ID, when
// its upgrade-nudge retry path fires. deploy-vps.sh only checked the build command's exit
// code, so it swapped this incomplete output into the live `.next` directory. Pins both the
// root-cause fix (the nudge disabled) and the safety net (BUILD_ID checked before swap).

test("the agent-upgrade nudge is disabled, so `next build` can't silently skip writing output", () => {
  const config = read("next.config.ts");
  assert.match(config, /agentUpgrade:\s*false/);
});

test("deploy-vps.sh refuses to swap in a build that has no BUILD_ID", () => {
  const script = read("scripts/deploy-vps.sh");
  const buildIndex = script.indexOf("npm run \"$BUILD_SCRIPT\"");
  const swapIndex = script.indexOf("echo \"▶ swapping builds\"");
  assert.ok(buildIndex > -1 && swapIndex > -1 && buildIndex < swapIndex, "build step must run before the swap step");
  const between = script.slice(buildIndex, swapIndex);
  assert.match(between, /if \[\[ ! -f "\$BUILD_ROOT\/\.next-build\/BUILD_ID" \]\]; then/);
  assert.match(between, /not swapping/);
  assert.match(between, /exit 1/);
});
