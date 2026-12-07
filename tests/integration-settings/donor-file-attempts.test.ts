import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { resolvePaymentError } from "../../lib/donations/payment-error-catalog";

const table = fs.readFileSync("components/dashboard/UserDonationsTable.tsx", "utf8");
const route = fs.readFileSync("app/api/users/[id]/donations/route.ts", "utf8");

test("the donor's file opens on every attempt", () => {
  assert.match(table, /const \[showAll, setShowAll\] = useState\(true\);/);
});

test("a failed attempt carries the bank's code and wording and the catalogue's reading", () => {
  for (const field of ["providerErrorMessage", "providerProcReturnCode", "providerTxnResult"]) assert.match(route, new RegExp(`${field}: true`), field);
  assert.match(route, /failure: outcome === 'FAILED' \? \{\s*key: resolvePaymentError\(d\)\.key,/);
  assert.match(route, /recoveredLater: outcome === 'FAILED' && Boolean\(d\.overviewRecoveredByDonationId\)/);
  assert.match(table, /r\.outcome === "FAILED" \? \(/);
  assert.match(table, /r\.failure\.message/);
  assert.match(table, /r\.failure\?\.code/);
});

test("every catalogue key has a dashboard label", () => {
  const catalogue = fs.readFileSync("lib/donations/payment-error-catalog.ts", "utf8");
  const union = catalogue.slice(catalogue.indexOf("export type PaymentErrorKey ="), catalogue.indexOf("export interface ResolvedPaymentError"));
  const keys = [...union.matchAll(/\| "([a-zA-Z]+)"/g)].map((m) => m[1]);
  assert.ok(keys.length >= 15);
  for (const key of keys) assert.match(table, new RegExp(`get ${key}\\(\\) \\{ return dt\\(`), key);
  assert.equal(resolvePaymentError({ providerProcReturnCode: "51" }).key, "insufficientFunds");
  assert.equal(resolvePaymentError({ providerErrorMessage: "Confirmation timeout" }).key.length > 0, true);
});
