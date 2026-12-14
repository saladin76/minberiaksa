import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AUTH_LIMITS, checkBrake, checkIpBrake, clearBrake, headersFromAuthRequest } from "../../lib/security/auth-limits";

test("a login brake refuses the attempt after the limit and a success clears it", () => {
  const id = `t-${Math.random()}`;
  for (let i = 0; i < AUTH_LIMITS.loginPerEmail.limit; i++) assert.equal(checkBrake("login-email", id, AUTH_LIMITS.loginPerEmail).ok, true);
  const refused = checkBrake("login-email", id, AUTH_LIMITS.loginPerEmail);
  assert.equal(refused.ok, false);
  assert.ok(!refused.ok && refused.retryAfterSeconds > 0);
  clearBrake("login-email", id);
  assert.equal(checkBrake("login-email", id, AUTH_LIMITS.loginPerEmail).ok, true);
});

test("the address brake keys on the forwarded client address and separates callers", () => {
  const a = new Headers({ "x-forwarded-for": `203.0.113.${Math.floor(Math.random() * 200)}, 10.0.0.1` });
  const b = new Headers({ "x-forwarded-for": "198.51.100.77" });
  const brake = { limit: 2, windowMs: 60_000 };
  assert.equal(checkIpBrake(a, "unit-ip", brake).ok, true);
  assert.equal(checkIpBrake(a, "unit-ip", brake).ok, true);
  assert.equal(checkIpBrake(a, "unit-ip", brake).ok, false);
  assert.equal(checkIpBrake(b, "unit-ip", brake).ok, true);
});

test("NextAuth's plain-object request headers are readable", () => {
  const h = headersFromAuthRequest({ headers: { "x-forwarded-for": "192.0.2.9", skip: ["a"] } });
  assert.equal(h.get("x-forwarded-for"), "192.0.2.9");
  assert.equal(headersFromAuthRequest(undefined).get("x-forwarded-for"), null);
});

test("every public account and tracking route is wired to a brake", () => {
  const routes: Array<[string, RegExp]> = [
    ["app/api/auth/register/route.ts", /checkIpBrake\(req\.headers, "register-ip"/],
    ["app/api/auth/resend-otp/route.ts", /checkIpBrake\(req\.headers, "resend-ip"/],
    ["app/api/auth/verify-otp/route.ts", /checkBrake\("verify-otp"/],
    ["app/api/auth/[...nextauth]/options.ts", /checkBrake\("login-email"[\s\S]*clearBrake\("login-email"/],
    ["app/api/track/route.ts", /checkIpBrake\(req\.headers, "track-ip"/],
    ["app/api/tracking/facebook-capi/route.ts", /checkIpBrake\(request\.headers, "capi-ip"[\s\S]*AbortSignal\.timeout/],
    ["app/api/track-browser-conversion/route.ts", /checkIpBrake\(request\.headers, "browser-conversion-ip"/],
  ];
  for (const [file, pattern] of routes) assert.match(readFileSync(file, "utf8"), pattern, file);
});

test("the browser conversion relay only accepts well-formed ids and bounded payloads", () => {
  const src = readFileSync("app/api/track-browser-conversion/route.ts", "utf8");
  assert.match(src, /\[a-f0-9\]\{24\}/);
  assert.match(src, /MAX_RESPONSE_CHARS/);
});
