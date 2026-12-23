#!/usr/bin/env bash
# Deploy on the VPS without changing the live build or dependencies while it builds.
#
#   bash scripts/deploy-vps.sh            (from the app folder, e.g. /root/minberiaksa)
#
# Next builds into `.next-build`; only a successful build is swapped into `.next`.
# If the installed direct dependencies differ from package-lock.json, a detached
# worktree gets a clean `npm ci` so the running app's node_modules stay untouched
# until the build is ready to activate.
#
# Env: PM2_APP (default: minberiaksa), BRANCH (default: main).
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$PWD"

# One deploy at a time. On 2026-12-22 the command was pasted three times and all
# three ran together: each had its own staging worktree, but all three built into
# the same .next-build and all three would have swapped it into .next and
# reloaded pm2. The builds were killed and the directory removed before any of
# them finished, so the site was never affected — but only because somebody was
# watching. The kernel drops this lock when the holder exits, however it exits,
# so a killed deploy leaves nothing behind to clear by hand.
LOCK_FILE="$ROOT/.deploy-vps.lock"
if command -v flock >/dev/null 2>&1; then
  exec 9>"$LOCK_FILE"
  if ! flock -n 9; then
    holder="$(cat "$ROOT/.deploy-vps.pid" 2>/dev/null || true)"
    holder_pid="${holder#pid }"; holder_pid="${holder_pid%%,*}"
    echo "✗ a deploy is already running here${holder:+ ($holder)}." >&2
    if [[ -n "$holder_pid" ]] && ! kill -0 "$holder_pid" 2>/dev/null; then
      # The build and install run as children and inherit this lock, so a
      # half-killed deploy still holds it — correctly, because that build is
      # still writing into .next-build and a second deploy would race it.
      echo "  That process has exited, but part of its deploy has not:" >&2
      echo "  a build or install it started is still running and still holds the lock." >&2
    fi
    echo "  See what holds it:  fuser -v '$LOCK_FILE'   (or: lsof '$LOCK_FILE')" >&2
    echo "  Then wait for it, or stop those processes, before starting another." >&2
    exit 1
  fi
  # Only so the next caller can be told who holds it. The lock itself is the fd
  # above, never this file, so a stale one cannot block a deploy.
  printf 'pid %s, started %s\n' "$$" "$(date -Is)" >"$ROOT/.deploy-vps.pid"
else
  # Deploying is more important than the guard; say so rather than pretend.
  echo "⚠ flock not found: cannot hold the single-deploy lock. Make sure no other deploy is running." >&2
fi

# SSH commands usually start a non-interactive shell, so NVM is not loaded and
# `node` may be visible while the matching `npm` is not. Select an installed
# NVM version that matches package.json, installing the required major if needed.
ensure_node_toolchain() {
  local nvm_home candidate version required_engine required_major active_version

  # First load any usable NVM runtime so this still works when a non-interactive
  # SSH shell exposes neither node nor npm. The loaded version may not match the
  # project yet; it is only used to read package.json and bootstrap the switch.
  if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
    for candidate in "${NVM_DIR:-}" /root/.nvm; do
      [[ -n "$candidate" && -s "$candidate/nvm.sh" ]] || continue
      NVM_DIR="$candidate"
      export NVM_DIR
      # shellcheck disable=SC1090
      . "$NVM_DIR/nvm.sh"
      if nvm use --silent default >/dev/null 2>&1; then
        hash -r
        if command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1; then break; fi
      fi

      version="$(find "$NVM_DIR/versions/node" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' 2>/dev/null | sort -V | tail -n 1)"
      if [[ -n "$version" ]] && nvm use --silent "$version" >/dev/null 2>&1; then
        hash -r
        if command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1; then break; fi
      fi
    done
  fi

  required_engine="$(node -e 'process.stdout.write(require("./package.json").engines?.node ?? "")' 2>/dev/null || true)"
  if [[ "$required_engine" =~ ^([0-9]+)\.x$ ]]; then
    required_major="${BASH_REMATCH[1]}"
  else
    echo "✗ Cannot verify the project's Node.js engine requirement: ${required_engine:-missing} (expected an exact major such as 24.x)." >&2
    return 1
  fi

  toolchain_matches_project() {
    command -v node >/dev/null 2>&1 \
      && command -v npm >/dev/null 2>&1 \
      && [[ "$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || true)" == "$required_major" ]]
  }

  if toolchain_matches_project; then return 0; fi

  for candidate in "${NVM_DIR:-}" /root/.nvm; do
    [[ -n "$candidate" && -s "$candidate/nvm.sh" ]] || continue
    nvm_home="$candidate"
    export NVM_DIR="$nvm_home"
    # shellcheck disable=SC1090
    . "$NVM_DIR/nvm.sh"
    if nvm use --silent default >/dev/null 2>&1; then
      hash -r
      if toolchain_matches_project; then return 0; fi
    fi

    version="$(find "$NVM_DIR/versions/node" -mindepth 1 -maxdepth 1 -type d -name "v${required_major}.*" -printf '%f\n' 2>/dev/null | sort -V | tail -n 1)"
    if [[ -z "$version" ]]; then
      echo "▶ Node.js ${required_engine} is not installed in NVM; installing the required runtime"
      if nvm install "$required_major" >/dev/null 2>&1; then
        version="$(nvm version "$required_major" 2>/dev/null || true)"
        [[ "$version" == "N/A" ]] && version=""
      fi
    fi
    if [[ -n "$version" ]] && nvm use --silent "$version" >/dev/null 2>&1; then
      hash -r
      if toolchain_matches_project; then return 0; fi
    fi
  done

  active_version="$(node -v 2>/dev/null || printf 'not installed')"
  echo "✗ This project requires Node.js ${required_engine} with npm; the active version is ${active_version}. Install Node.js ${required_major} (for NVM: nvm install ${required_major}) and rerun the deploy." >&2
  return 1
}

ensure_node_toolchain

APP="${PM2_APP:-minberiaksa}"
BRANCH="${BRANCH:-main}"
export GIT_TERMINAL_PROMPT=0 GCM_INTERACTIVE=never

lock_before="$(sha1sum package-lock.json | cut -d' ' -f1)"
if [[ -n "${MINBER_REVIEWED_SOURCE_SHA:-}" ]]; then
  if [[ ! "$MINBER_REVIEWED_SOURCE_SHA" =~ ^[a-f0-9]{40}$ ]] || [[ "$(git rev-parse HEAD)" != "$MINBER_REVIEWED_SOURCE_SHA" ]]; then
    echo "Reviewed source does not match HEAD; nothing built or activated." >&2
    exit 1
  fi
else
  if timeout --kill-after=5s 120s git -c credential.interactive=false pull --ff-only origin "$BRANCH"; then :; else
    FETCH_STATUS=$?
    echo "GIT_SOURCE_UNAVAILABLE: source fetch failed or timed out. Configure read-only GitHub access on this VPS and retry; nothing built or activated." >&2
    exit "$FETCH_STATUS"
  fi
fi
lock_after="$(sha1sum package-lock.json | cut -d' ' -f1)"
DEPLOY_SHA="$(git rev-parse HEAD)"

if [[ -f scripts/ensure-inbox-media-tools.sh ]]; then bash scripts/ensure-inbox-media-tools.sh; fi

# A local npm install can rewrite package-lock.json on the VPS. Comparing the
# installed modules only to that working-tree lock would then bless the drift.
# The deploy must use the package manifest and lockfile committed at DEPLOY_SHA.
PACKAGE_FILES_DIRTY=0
if ! git diff --quiet "$DEPLOY_SHA" -- package.json package-lock.json; then
  PACKAGE_FILES_DIRTY=1
  echo "⚠ package.json or package-lock.json differs from the release commit; the build will use the committed dependency set"
fi

dependencies_match_lock() {
  node <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
const manifest = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const lock = JSON.parse(fs.readFileSync('package-lock.json', 'utf8'));
const names = [...Object.keys(manifest.dependencies || {}), ...Object.keys(manifest.devDependencies || {})];
let mismatches = 0;
for (const name of names) {
  const expected = lock.packages?.[`node_modules/${name}`]?.version;
  let actual = '<missing>';
  try {
    actual = JSON.parse(fs.readFileSync(path.join('node_modules', name, 'package.json'), 'utf8')).version;
  } catch {}
  if (!expected || actual !== expected) {
    console.error(`  ${name}: installed ${actual}, lockfile ${expected || '<missing>'}`);
    mismatches++;
  }
}
process.exitCode = mismatches ? 1 : 0;
NODE
}

STAGE_ROOT=""
STAGE_APP=""
cleanup() {
  # Set only while this process holds the deploy lock (top of the file). The
  # single EXIT trap below is the one place that runs on the way out, so the
  # note about who is deploying is removed here rather than by a second trap,
  # which would have replaced this one and left the file behind.
  rm -f "$ROOT/.deploy-vps.pid"
  if [[ -n "$STAGE_APP" && -d "$STAGE_APP" ]]; then
    git -C "$ROOT" worktree remove --force "$STAGE_APP" >/dev/null 2>&1 || true
  fi
  if [[ -n "$STAGE_ROOT" && -d "$STAGE_ROOT" ]]; then
    rm -rf "$STAGE_ROOT"
  fi
}
trap cleanup EXIT

BUILD_ROOT="$ROOT"
STAGED_DEPENDENCIES=0
if [[ "$lock_before" != "$lock_after" || ! -d "$ROOT/node_modules" || "$PACKAGE_FILES_DIRTY" == "1" ]] || ! (cd "$ROOT" && dependencies_match_lock); then
  STAGED_DEPENDENCIES=1
  STAGE_ROOT="$(mktemp -d "$(dirname "$ROOT")/.$(basename "$ROOT").deploy.XXXXXX")"
  STAGE_APP="$STAGE_ROOT/app"
  echo "▶ dependency versions differ from package-lock.json; preparing an isolated clean install"
  git worktree add --detach "$STAGE_APP" "$DEPLOY_SHA"
  for env_file in .env .env.local .env.production .env.production.local; do
    if [[ -f "$ROOT/$env_file" ]]; then cp -p "$ROOT/$env_file" "$STAGE_APP/$env_file"; fi
  done
  echo "▶ npm ci in the isolated release worktree"
  (cd "$STAGE_APP" && npm ci)
  BUILD_ROOT="$STAGE_APP"
fi

# The typechecks, the lint ratchet and both test suites already ran on GitHub for a reviewed change.
# When that is proven for exactly this source they are not repeated here (they were most of a
# thirty-minute deploy); when it is not, or MINBER_FULL_BUILD=1, the full build runs as before.
BUILD_SCRIPT="build"
if [[ -n "${MINBER_REVIEWED_SOURCE_SHA:-}" && "${MINBER_FULL_BUILD:-0}" != "1" ]] \
  && (cd "$ROOT" && node scripts/release-gates-passed.mjs "$MINBER_REVIEWED_SOURCE_SHA"); then
  BUILD_SCRIPT="build:verified"
  echo "▶ release gates already passed on GitHub for this exact source; building without repeating them"
fi
echo "▶ building into .next-build"
rm -rf "$BUILD_ROOT/.next-build"
(
  cd "$BUILD_ROOT"
  NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--max-old-space-size=6144" NEXT_DIST_DIR=.next-build npm run "$BUILD_SCRIPT"
)

# `npm run build` can exit 0 without a usable build: Next 16.4's "security"
# upgrade nudge (experimental.agentUpgrade, on by default) has a retry path
# that prints a normal-looking build summary and returns success while never
# writing BUILD_ID. We now set agentUpgrade: false in next.config.ts, but
# this check stays as a second line of defence against any build that
# reports success without finishing — never swap one in.
if [[ ! -f "$BUILD_ROOT/.next-build/BUILD_ID" ]]; then
  echo "✗ build reported success but $BUILD_ROOT/.next-build/BUILD_ID is missing; not swapping"
  rm -rf "$BUILD_ROOT/.next-build"
  if [[ "$STAGED_DEPENDENCIES" == "1" && -d "$STAGE_APP" ]]; then
    rm -rf "$STAGE_APP"
  fi
  exit 1
fi

if [[ "$STAGED_DEPENDENCIES" == "1" ]]; then
  echo "▶ activating lockfile-matched dependencies"
  rm -rf "$ROOT/.node_modules-previous"
  if [[ -d "$ROOT/node_modules" ]]; then mv "$ROOT/node_modules" "$ROOT/.node_modules-previous"; fi
  if ! mv "$STAGE_APP/node_modules" "$ROOT/node_modules"; then
    if [[ -d "$ROOT/.node_modules-previous" ]]; then mv "$ROOT/.node_modules-previous" "$ROOT/node_modules"; fi
    exit 1
  fi
fi

echo "▶ swapping builds"
rm -rf "$ROOT/.next-previous"
if [[ -d "$ROOT/.next" ]]; then mv "$ROOT/.next" "$ROOT/.next-previous"; fi
if ! mv "$BUILD_ROOT/.next-build" "$ROOT/.next"; then
  if [[ -d "$ROOT/.next-previous" ]]; then mv "$ROOT/.next-previous" "$ROOT/.next"; fi
  if [[ "$STAGED_DEPENDENCIES" == "1" && -d "$ROOT/.node_modules-previous" ]]; then
    rm -rf "$ROOT/node_modules"
    mv "$ROOT/.node_modules-previous" "$ROOT/node_modules"
  fi
  exit 1
fi

NODE_INTERPRETER="$(command -v node)"
echo "▶ reloading pm2 app '$APP' with $NODE_INTERPRETER"
if ! pm2 reload "$APP" --interpreter "$NODE_INTERPRETER" --update-env && ! pm2 restart "$APP" --interpreter "$NODE_INTERPRETER" --update-env; then
  echo "✗ PM2 reload failed; restoring the previous build and dependencies"
  rm -rf "$ROOT/.next"
  if [[ -d "$ROOT/.next-previous" ]]; then mv "$ROOT/.next-previous" "$ROOT/.next"; fi
  if [[ "$STAGED_DEPENDENCIES" == "1" && -d "$ROOT/.node_modules-previous" ]]; then
    rm -rf "$ROOT/node_modules"
    mv "$ROOT/.node_modules-previous" "$ROOT/node_modules"
  fi
  pm2 restart "$APP" --interpreter "$NODE_INTERPRETER" --update-env || true
  exit 1
fi

# vercel.json crons never fire off Vercel; schedule them in this crontab.
bash "$ROOT/scripts/vps-cron-install.sh"

if [[ "$STAGED_DEPENDENCIES" == "1" ]]; then
  echo "✓ deployed ${DEPLOY_SHA:0:7}. Previous dependencies: .node_modules-previous; previous build: .next-previous"
else
  echo "✓ deployed ${DEPLOY_SHA:0:7}. Previous build: .next-previous"
fi
