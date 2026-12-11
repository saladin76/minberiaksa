import test from "node:test";
import assert from "node:assert/strict";
import { hit, clientKey } from "../../lib/ai/concierge/rate-limit";

/**
 * `POST /api/campaigns/[id]/comments` had no limiter at all (any signed-in
 * account  free and instant to create  could flood a campaign's public
 * comments). The route now calls the same `hit`/`clientKey` primitives every
 * other rate-limited endpoint in this codebase uses (e.g.
 * `app/api/ramadan/plans/route.ts`), keyed per authenticated user, not per IP.
 * These tests exercise the real limiter with the route's own constants
 * (COMMENT_LIMIT=8, COMMENT_WINDOW_MS=10 minutes) rather than mocking it, since
 * the behavior under test IS the limiter; a second test confirms the route
 * file is actually wired to call it, so this regression can't silently
 * reappear if the import gets dropped later.
 */
const COMMENT_LIMIT = 8;
const COMMENT_WINDOW_MS = 10 * 60_000;
const headersFor = (ip: string) => new Headers({ "x-forwarded-for": ip });

test("a signed-in user is cut off after the Nth comment within the window", () => {
  const key = clientKey(headersFor("203.0.113.5"), "campaign-comment:user-1");
  for (let i = 0; i < COMMENT_LIMIT; i++) {
    const r = hit(key, COMMENT_LIMIT, COMMENT_WINDOW_MS);
    assert.equal(r.ok, true, `comment ${i + 1} should be allowed`);
  }
  const blocked = hit(key, COMMENT_LIMIT, COMMENT_WINDOW_MS);
  assert.equal(blocked.ok, false);
  assert.ok(blocked.retryAfterSeconds > 0 && blocked.retryAfterSeconds <= COMMENT_WINDOW_MS / 1000);
});

test("the limit is per account, not shared across users on the same connection", () => {
  const sameIp = headersFor("203.0.113.9");
  const keyA = clientKey(sameIp, "campaign-comment:user-a");
  const keyB = clientKey(sameIp, "campaign-comment:user-b");
  for (let i = 0; i < COMMENT_LIMIT; i++) assert.equal(hit(keyA, COMMENT_LIMIT, COMMENT_WINDOW_MS).ok, true);
  assert.equal(hit(keyA, COMMENT_LIMIT, COMMENT_WINDOW_MS).ok, false, "user-a is now blocked");
  assert.equal(hit(keyB, COMMENT_LIMIT, COMMENT_WINDOW_MS).ok, true, "user-b has their own, untouched bucket");
});

test("two different campaign scopes for the same user never cross-contaminate with an unrelated limiter scope", () => {
  // Regression against accidentally reusing a bare user id as the whole key
  // (which would make this limiter shared with any other feature that also
  // keys by user id alone).
  const commentKey = clientKey(headersFor("198.51.100.1"), "campaign-comment:user-9");
  const otherFeatureKey = clientKey(headersFor("198.51.100.1"), "ramadan-plan:user-9");
  assert.notEqual(commentKey, otherFeatureKey);
});

test("route: POST is actually wired to the rate limiter, keyed by session.user.id, returning 429 + Retry-After", async () => {
  const fs = await import("node:fs");
  const route = fs.readFileSync("app/api/campaigns/[id]/comments/route.ts", "utf8");
  assert.match(route, /import \{ hit, clientKey \} from "@\/lib\/ai\/concierge\/rate-limit"/);
  assert.match(route, /clientKey\(request\.headers, `campaign-comment:\$\{session\.user\.id\}`\)/);
  assert.match(route, /status: 429, headers: \{ "Retry-After": String\(limit\.retryAfterSeconds\) \}/);
  // The check must run before any comment is created (right after the auth
  // check, before resolveCampaignId/prisma.comment.create), not after.
  const authIdx = route.indexOf('{ error: "Unauthorized" }');
  const limitIdx = route.indexOf("const limit = hit(");
  const createIdx = route.indexOf("prisma.comment.create(");
  assert.ok(authIdx > -1 && limitIdx > authIdx && createIdx > limitIdx, "limiter must run after auth, before the write");
});
