import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { channelHealth, groupMessagesByDonation, messageReason, messageState } from "../../lib/dashboard/donor-file-messages";
import { summarizeDonorFile } from "../../lib/dashboard/donor-file-summary";
import { DONOR_NOTE_MAX, cleanDonorNote } from "../../lib/dashboard/donor-file-notes";

const read = (p: string) => readFileSync(p, "utf8");

test("a number whose recent messages all failed is not reported as receiving", () => {
  // The donor found on 2026-12-08: six failures (Meta 131049), three skips of our own, nothing delivered, and a green tick.
  const rows = [
    ...Array.from({ length: 6 }, () => ({ status: "FAILED", errorMessage: "Meta 131049 · This message was not delivered to maintain healthy ecosystem engagement" })),
    { status: "SKIPPED", errorMessage: "WHATSAPP_MARKETING_COOLDOWN" }, { status: "SKIPPED", errorMessage: "WHATSAPP_OPT_IN_REQUIRED" }, { status: "SKIPPED", errorMessage: "WHATSAPP_MARKETING_COOLDOWN" },
  ];
  assert.deepEqual(channelHealth(rows), { state: "blocked", arrived: 0, failed: 6, skipped: 3, reason: "marketingLimit" });
  assert.equal(channelHealth([{ status: "READ" }, { status: "FAILED", errorMessage: "131026" }]).state, "partial");
  assert.equal(channelHealth([{ status: "DELIVERED" }, { status: "SENT" }]).state, "ok");
  // Skips are our own decision, not a delivery failure; with nothing sent there is nothing to judge.
  assert.equal(channelHealth([{ status: "SKIPPED", errorMessage: "WHATSAPP_MARKETING_COOLDOWN" }]).state, "unknown");
  assert.equal(channelHealth([]).state, "unknown");
  const status = read("app/api/users/[id]/contact-status/route.ts");
  assert.match(status, /recent: channelHealth\(recentWhatsapp\)/);
  assert.match(status, /recent: channelHealth\(recentEmail\)/);
  assert.match(read("components/dashboard/DonorContactStatus.tsx"), /undeliverable === 0 && !waHealth/);
});

test("message rows read as a state and a cause the team can act on", () => {
  assert.deepEqual(["READ", "OPENED", "DELIVERED", "SENT", "SENT_TO_PROVIDER", "FAILED", "BOUNCED", "SKIPPED", "QUEUED", ""].map(messageState),
    ["arrived", "arrived", "arrived", "sent", "sent", "failed", "failed", "skipped", "pending", "pending"]);
  assert.equal(messageReason("Meta 131049 · not delivered to maintain healthy ecosystem engagement"), "marketingLimit");
  assert.equal(messageReason("(#131026) Message undeliverable"), "noWhatsapp");
  assert.equal(messageReason("131047 Re-engagement message"), "outsideWindow");
  assert.equal(messageReason("WHATSAPP_MARKETING_COOLDOWN"), "cooldown");
  assert.equal(messageReason("WHATSAPP_OPT_IN_REQUIRED"), "optInRequired");
  assert.equal(messageReason("something new"), "other");
  assert.equal(messageReason(null), null);
});

test("messages are grouped under their donation, the same send counted once", () => {
  const grouped = groupMessagesByDonation(
    [{ id: "d1", channel: "WHATSAPP", status: "READ", providerMessageId: "wamid.1", createdAt: "2026-12-07T10:00:05Z", donationId: "don1", event: "DONATION_PAID" },
     { id: "d2", channel: "EMAIL", status: "FAILED", errorMessage: "bounce", createdAt: "2026-12-07T10:00:00Z", donationId: "don1", event: "DONATION_PAID" },
     { id: "d3", channel: "EMAIL", status: "SENT", createdAt: "2026-12-07T10:00:00Z", donationId: null }],
    [{ id: "l1", channel: "WHATSAPP", status: "SENT", providerMessageId: "wamid.1", createdAt: "2026-12-07T10:00:05Z", donationId: "don1" },
     { id: "l2", channel: "EMAIL", status: "SENT", createdAt: "2026-11-01T10:00:00Z", donationId: "don2", event: "SUBSCRIPTION_PAYMENT" }],
  );
  assert.deepEqual([...grouped.keys()].sort(), ["don1", "don2"]);
  assert.deepEqual(grouped.get("don1")!.map((m) => [m.id, m.state, m.reason]), [["d2", "failed", "bounced"], ["d1", "arrived", null]]);
  assert.equal(grouped.get("don2")![0].event, "SUBSCRIPTION_PAYMENT");
  const loader = read("lib/dashboard/donor-file-deliveries.ts");
  assert.match(loader, /"variables\.trigger\.donationId": \{ \$exists: true, \$ne: null \}/);
  assert.match(loader, /projection: \{[^}]*"variables\.trigger": 1/);
  // Message rows are read for the full page only, and only for someone allowed to see messages.
  assert.match(read("app/api/users/[id]/donations/route.ts"), /searchParams\.get\("deliveries"\) === "1" && userHasDashboardPermission\(session\.user, "messages"\)/);
});

test("the summary counts a Ramadan schedule apart from recurring plans", () => {
  const row = { outcome: "SUCCESS" as const, campaigns: [{ title: "A" }], categories: [], certificates: [{}] };
  const summary = summarizeDonorFile(
    [row, row, { ...row, campaigns: [], categories: [{ name: "Zakat" }], certificates: [] },
     { ...row, outcome: "FAILED" as const }, { ...row, outcome: "FAILED" as const, recoveredLater: true },
     { ...row, outcome: "PENDING" as const, paymentMethod: "BANK_TRANSFER" }],
    [{ kind: "RECURRING", lifecycle: "ACTIVE" }, { kind: "RECURRING", lifecycle: "PAYMENT_FAILED" }, { kind: "RAMADAN", lifecycle: "ACTIVE" }, { lifecycle: "CANCELLED" }],
  );
  assert.deepEqual(summary, { failed: 1, certificates: 2, pendingTransfers: 1, activeRecurring: 1, troubledRecurring: 1, ramadan: 1, ramadanActive: 1,
    topProjects: [{ name: "A", count: 2 }, { name: "Zakat", count: 1 }] });
});

test("the donor's rows say which are Ramadan and what a waqf purchase bought", () => {
  const route = read("app/api/users/[id]/donations/route.ts");
  assert.match(route, /kind: plan\.frequency === "RAMADAN" \? "RAMADAN" as const : "RECURRING" as const/);
  assert.match(route, /ramadan: Boolean\(d\.subscriptionId && ramadanPlans\.has\(d\.subscriptionId\)\)/);
  assert.match(route, /waqfItems: \{ select: \{ unit: true, count: true \} \}/);
  assert.match(route, /select: \{ id: true, donationId: true, serial: true/);
  const table = read("components/dashboard/UserDonationsTable.tsx");
  assert.match(table, /subscriptions\.filter\(\(plan\) => plan\.kind !== "RAMADAN"\)/);
  assert.match(table, /data-ramadan-schedules/);
  assert.match(table, /kind === "recurring" \? Boolean\(row\.subscriptionId\) && !row\.ramadan/);
  // Phones get cards, wider screens the table; long histories come in pages.
  assert.match(table, /className="divide-y divide-slate-100 sm:hidden" data-donation-cards/);
  assert.match(table, /className="hidden w-full text-xs text-start leading-snug sm:table"/);
  assert.match(table, /visible\.slice\(\(current - 1\) \* pageSize, current \* pageSize\)/);
});

test("the file's header loads the light answer, and a team member's file is not open to the donors desk", () => {
  const route = read("app/api/users/[id]/route.ts");
  assert.match(route, /request\.nextUrl\?\.searchParams\.get\('summary'\) === '1'/);
  assert.match(route, /if \(target\.role === 'DONOR' \|\| viewer\.id === target\.id \|\| viewer\.role === 'ADMIN'\) return true;\s*return userCanViewTeamProfilesInDashboard\(viewer\);/);
  assert.equal(route.match(/if \(!canViewTarget\(session, (person|user)\)\) return NextResponse\.json\(\{ error: 'Forbidden' \}, \{ status: 403 \}\);/g)?.length, 2);
  // The password hash never leaves, in either answer.
  assert.match(route, /const \{ password: summaryPassword, \.\.\.person \} = found;/);
  assert.match(read("lib/dashboard/permissions.ts"), /export function userCanViewTeamProfilesInDashboard\(user: UserLike \| undefined\): boolean \{\s*return userHasDashboardPermission\(user, "team"\) \|\| hasLegacyUsersPermission\(user\);/);
  assert.match(read("context/ViewUserProfileContext.tsx"), /axios\.get\(`\/api\/users\/\$\{userId\}\?summary=1`\)/);
  assert.match(read("components/dashboard/donor-file/DonorFilePage.tsx"), /fetch\(`\/api\/users\/\$\{userId\}\?summary=1`/);
  assert.match(read("app/(dashboard)/dashboard/users/donors/[id]/page.tsx"), /requireDashboardPagePermission\("donors"\)/);
  assert.match(read("components/dashboard/ViewUserProfileDialog.tsx"), /href=\{`\/dashboard\/users\/donors\/\$\{user\.id\}`\} data-open-full-file/);
});

test("team notes are plain text, for the donors desk, removed only by their author or an admin", () => {
  assert.equal(cleanDonorNote("  line one  \r\n\r\n\r\n\r\nline two \n"), "line one\n\nline two");
  assert.equal(cleanDonorNote("   \n "), null);
  assert.equal(cleanDonorNote(42), null);
  assert.equal(cleanDonorNote("x".repeat(DONOR_NOTE_MAX + 50))!.length, DONOR_NOTE_MAX);
  const route = read("app/api/dashboard/donors/[id]/notes/route.ts");
  assert.equal(route.match(/requireAdminOrDashboardPermission\(session, "donors"\)/g)?.length, 3);
  assert.match(route, /\.\.\.\(viewer\.role === "ADMIN" \? \{\} : \{ authorId: viewer\.id \}\)/);
  assert.match(route, /if \(!donor \|\| donor\.role !== "DONOR"\) return NextResponse\.json\(\{ error: "Not found" \}, \{ status: 404 \}\);/);
  assert.match(route, /action: "DONOR_NOTE_ADDED"/);
  assert.match(read("prisma/schema.prisma"), /model DonorNote \{[\s\S]*?deletedAt\s+DateTime\?[\s\S]*?@@index\(\[userId, createdAt\(sort: Desc\)\]\)/);
});
