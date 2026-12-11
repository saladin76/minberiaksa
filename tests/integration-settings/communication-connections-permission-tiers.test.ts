import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * Regression test for fix #4 of the تواصل (Communications) permissions review:
 * the sender / routing-rule / Meta-asset API routes used to gate their
 * mutating and inventory-reading actions behind the broad "messages"
 * permission (also granted to ordinary WhatsApp-inbox/support staff), while
 * the dashboard PAGE that drives the same screen already required the
 * tiered "platformConnections"/"platformConnectionsManage" permissions.
 * That let support staff call the APIs directly to read or change senders,
 * routing rules and Meta Business Portfolio assets even though the UI hid
 * those actions from them.
 *
 * These are plain source-pattern checks (no mocked request execution) so
 * the test fails loudly, and legibly, if a route's permission check ever
 * regresses back to "messages" or is removed outright.
 */

const read = (path: string) => readFileSync(path, "utf8");

/** Every call to requireAdminOrDashboardPermission(session, "<key>") in a file, in source order. */
function permissionChecks(source: string): string[] {
  const matches = [...source.matchAll(/requireAdminOrDashboardPermission\(\s*session\s*,\s*"([^"]+)"\s*\)/g)];
  return matches.map((m) => m[1]);
}

test("senders/route.ts: GET reads at platformConnections, POST creates at platformConnectionsManage", () => {
  const checks = permissionChecks(read("app/api/dashboard/communication/senders/route.ts"));
  assert.deepEqual(checks, ["platformConnections", "platformConnectionsManage"]);
  assert.doesNotMatch(read("app/api/dashboard/communication/senders/route.ts"), /requireAdminOrDashboardPermission\(session, "messages"\)/);
});

test("senders/[id]/route.ts: PATCH and DELETE both require platformConnectionsManage", () => {
  const source = read("app/api/dashboard/communication/senders/[id]/route.ts");
  const checks = permissionChecks(source);
  assert.deepEqual(checks, ["platformConnectionsManage", "platformConnectionsManage"]);
  assert.doesNotMatch(source, /requireAdminOrDashboardPermission\(session, "messages"\)/);
});

test("senders/[id]/verify/route.ts: POST requires platformConnectionsManage", () => {
  const source = read("app/api/dashboard/communication/senders/[id]/verify/route.ts");
  assert.deepEqual(permissionChecks(source), ["platformConnectionsManage"]);
  assert.doesNotMatch(source, /requireAdminOrDashboardPermission\(session, "messages"\)/);
});

test("routing-rules/route.ts: GET (routing preview) reads at platformConnections, POST (create rule) requires platformConnectionsManage", () => {
  const source = read("app/api/dashboard/communication/routing-rules/route.ts");
  const checks = permissionChecks(source);
  assert.deepEqual(checks, ["platformConnectionsManage", "platformConnections"]);
  assert.doesNotMatch(source, /requireAdminOrDashboardPermission\(session, "messages"\)/);
});

test("routing-rules/[id]/route.ts: PATCH and DELETE both require platformConnectionsManage", () => {
  const source = read("app/api/dashboard/communication/routing-rules/[id]/route.ts");
  const checks = permissionChecks(source);
  assert.deepEqual(checks, ["platformConnectionsManage", "platformConnectionsManage"]);
  assert.doesNotMatch(source, /requireAdminOrDashboardPermission\(session, "messages"\)/);
});

test("meta-assets/route.ts: GET (Business Portfolio/WABA inventory) reads at platformConnections", () => {
  const source = read("app/api/dashboard/communication/meta-assets/route.ts");
  assert.deepEqual(permissionChecks(source), ["platformConnections"]);
  assert.doesNotMatch(source, /requireAdminOrDashboardPermission\(session, "messages"\)/);
});

/**
 * Fix #5 of the same review: /api/communication/audience-candidates returns full
 * donor PII (name, email, phone, donation history) to any staff member holding
 * the "messages" permission  the same broad tier as inbox/support staff, with
 * no narrower permission for this specific search/export surface. The owner
 * confirmed (2026-12-10) reusing the existing "donors" permission already
 * gating donor records elsewhere (bulk-import, donor notes) rather than
 * inventing a new one.
 */
test("audience-candidates/route.ts: GET and POST both require the \"donors\" permission, not \"messages\"", () => {
  const source = read("app/api/communication/audience-candidates/route.ts");
  const checks = permissionChecks(source);
  assert.deepEqual(checks, ["donors", "donors"]);
  assert.doesNotMatch(source, /requireAdminOrDashboardPermission\(session, "messages"\)/);
});

test("none of the seven fixed routes still gate an action behind the plain \"messages\" permission", () => {
  const files = [
    "app/api/dashboard/communication/senders/route.ts",
    "app/api/dashboard/communication/senders/[id]/route.ts",
    "app/api/dashboard/communication/senders/[id]/verify/route.ts",
    "app/api/dashboard/communication/routing-rules/route.ts",
    "app/api/dashboard/communication/routing-rules/[id]/route.ts",
    "app/api/dashboard/communication/meta-assets/route.ts",
    "app/api/communication/audience-candidates/route.ts",
  ];
  for (const file of files) {
    assert.ok(!permissionChecks(read(file)).includes("messages"), file);
  }
});
