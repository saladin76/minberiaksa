import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { expectedRamadanStart, ramadanStartDriftDays } from "../../lib/minbar/ramadan-expected-start";

const read = (p: string) => readFileSync(p, "utf8");
const claims = read("lib/donations/bank-transfer-claims.ts");
const route = read("app/api/admin/transfer-receipts/[id]/route.ts");

test("a Ramadan date weeks away from the calendar is flagged before it charges anyone", () => {
  assert.equal(expectedRamadanStart(1447), "2026-02-18");
  assert.equal(expectedRamadanStart(1448), "2027-02-08");
  assert.equal(expectedRamadanStart(1449), "2028-01-28");
  assert.equal(expectedRamadanStart(12), null);
  assert.equal(ramadanStartDriftDays("2027-02-08", 1448), 0);
  assert.equal(ramadanStartDriftDays("2027-02-09", 1448), 1, "a sighting moves it by a day: no warning");
  assert.equal(ramadanStartDriftDays("2026-12-07", 1448), -63, "the test value found live");
  assert.equal(ramadanStartDriftDays("", 1448), null);
  assert.match(read("app/(dashboard)/dashboard/ramadan/settings/page.tsx"), /Math\.abs\(drift\) > 3 \? <p role="alert" data-ramadan-date-warning/);
});

test("finance can correct a transfer's amount and currency, only before it is confirmed", () => {
  const body = claims.slice(claims.indexOf("export async function correctBankTransferClaimAmount"), claims.indexOf("export async function rejectBankTransferClaim"));
  assert.match(body, /if \(claim\.status === "CONFIRMED" \|\| claim\.donation\.paidAt\) return \{ ok: false, reason: "ALREADY_CONFIRMED" \};/);
  assert.match(body, /if \(!fresh \|\| fresh\.paidAt != null\) return false;/, "checked again inside the transaction");
  // A waiting transfer already has status PAID; only paidAt says it is settled. Testing the status blocked every correction.
  assert.doesNotMatch(body, /fresh\.status === "PAID"/);
  const confirm = claims.slice(claims.indexOf("export async function confirmBankTransferClaim"), claims.indexOf("export function scaleTransferAmounts"));
  assert.match(confirm, /if \(!fresh \|\| fresh\.paidAt != null\) return false;/, "the same rule confirming uses");
  assert.match(body, /SUPPORTED_CURRENCY_OPTIONS\.some\(\(o\) => o\.code === currency\)/);
  assert.match(body, /action: "BANK_TRANSFER_AMOUNT_CORRECTED"/);
  assert.match(body, /oldTotal: before\.total, oldCurrency: before\.currency, newTotal: total, newCurrency: currency/, "both figures are kept in the log");
  assert.doesNotMatch(body, /status: "PAID"|paidAt: now|currentAmount/, "correcting never settles the donation or touches project totals");
  assert.match(route, /if \(body\.action === "correct"\)/);
  assert.match(read("app/(dashboard)/dashboard/transfer-receipts/_components/TransferReceiptDialog.tsx"), /\{!decided && !claim\.donation\.paidAt && \(fixOpen \?/);
});

test("the corrected parts always add up to what was transferred", () => {
  const src = claims.slice(claims.indexOf("export function scaleTransferAmounts"), claims.indexOf("/**", claims.indexOf("export function scaleTransferAmounts")));
  const js = src.replace("export function scaleTransferAmounts(old: { amount: number; teamSupport: number; fees: number; totalAmount: number }, newTotal: number)", "function scaleTransferAmounts(old, newTotal)").replace(/\(n: number\)/g, "(n)");
  const scale = new Function(`${js}; return scaleTransferAmounts;`)() as (o: { amount: number; teamSupport: number; fees: number; totalAmount: number }, t: number) => { amount: number; teamSupport: number; fees: number; totalAmount: number };
  for (const [old, t] of [[{ amount: 500, teamSupport: 0, fees: 0, totalAmount: 500 }, 50], [{ amount: 100, teamSupport: 12, fees: 3.36, totalAmount: 115.36 }, 33.33], [{ amount: 1, teamSupport: 0.1, fees: 0.03, totalAmount: 1.13 }, 999.99]] as const) {
    const n = scale(old, t);
    assert.equal(Math.round((n.amount + n.teamSupport + n.fees) * 100) / 100, t);
    assert.equal(n.totalAmount, t);
    assert.ok(n.amount > 0);
  }
  assert.deepEqual(scale({ amount: 100, teamSupport: 12, fees: 0, totalAmount: 112 }, 56), { factor: 0.5, teamSupport: 6, fees: 0, amount: 50, totalAmount: 56 });
});

test("a Ramadan schedule is named as one, and a donor who never gave is not called a donor", () => {
  assert.match(read("components/minbar/account/DonationManagementRequests.tsx"), /plan\.frequency === "RAMADAN" \? ramadan\("title"\)/);
  assert.equal((read("app/[locale]/profile/page.tsx").match(/frequency === "RAMADAN" \? tRamadan\("title"\)/g) ?? []).length, 2);
  assert.match(read("app/(dashboard)/dashboard/users/_components/UsersManagement.tsx"), /scope === "donors" && !u\.totalDonationsCount \? dt\("لم يتبرع بعد"\) : dt\("متبرع"\)/);
});

test("on a phone Enter starts a new line in the conversation box; it sends only with a keyboard", () => {
  const ui = read("app/(dashboard)/dashboard/communication/conversations/_components/ConversationsWorkspace.tsx");
  assert.match(ui, /if \(e\.key !== "Enter" \|\| e\.shiftKey \|\| e\.nativeEvent\.isComposing \|\| window\.matchMedia\?\.\("\(pointer: coarse\)"\)\.matches\) return;\s*\n\s*e\.preventDefault\(\); void send\(\);/);
});
