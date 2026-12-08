import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { splitMessageContext } from "../../lib/messages/message-context";

const list = readFileSync("app/api/admin/messages/route.ts", "utf8");
const one = readFileSync("app/api/admin/messages/[id]/route.ts", "utf8");
const badge = readFileSync("app/api/admin/messages/unread-count/route.ts", "utf8");
const dialog = readFileSync("app/(dashboard)/dashboard/inbox/_components/InboundMessageDialog.tsx", "utf8");
const view = readFileSync("app/(dashboard)/dashboard/inbox/_components/InboundMessagesView.tsx", "utf8");

test("the assistant's context is split off the visitor's own words", () => {
  const filed = "أريد إيصال تبرعي\n\n— Context —\nDonation 6931aaaaaaaaaaaaaaaaaaaa · 2026-12-01 · 50 USD · CARD · PAID (confirmed)\n\n— Chat with the giving assistant —\nVisitor: hello";
  const parts = splitMessageContext(filed);
  assert.equal(parts.body, "أريد إيصال تبرعي");
  assert.match(parts.context ?? "", /^Donation 6931/);
  assert.match(parts.context ?? "", /Visitor: hello$/);
  assert.deepEqual(splitMessageContext("أريد إيصال تبرعي\n\n— Context \nDonation x").context, "Donation x");
  assert.deepEqual(splitMessageContext("رسالة عادية\n\nسطر ثان"), { body: "رسالة عادية\n\nسطر ثان", context: null });
  assert.deepEqual(splitMessageContext(""), { body: "", context: null });
});

test("the dialog links the donation and folds the chat away; both routes send the same shape", () => {
  assert.match(dialog, /href=\{`\/dashboard\?donationId=\$\{message\.donationId\}`\} data-open-donation/);
  assert.match(dialog, /<details[^>]*data-message-context/);
  for (const src of [list, one]) { assert.match(src, /splitMessageContext\(decoded\.body\)/); assert.match(src, /context: parts\.context,/); }
});

test("archiving files a message away without deleting it, out of the list, the counts and the badge", () => {
  assert.match(one, /const ACTIONS = \["read", "unread", "replied", "unreplied", "archive", "unarchive"\] as const;/);
  assert.match(one, /data\.archivedAt = now;\s*\n\s*if \(!existing\.readAt\) data\.readAt = now;/);
  assert.doesNotMatch(one, /message\.delete/);
  assert.match(list, /const pile = archivedView \? IS_ARCHIVED_WHERE : NOT_ARCHIVED_WHERE;/);
  assert.match(list, /AND: extra \? \[\.\.\.baseAnd, pile, extra\] : \[\.\.\.baseAnd, pile\]/);
  assert.equal((badge.match(/NOT_ARCHIVED_WHERE/g) ?? []).length, 3, "imported and applied to both badge counts");
  assert.match(view, /if \(statusFilter === "archived"\) params\.set\("archived", "1"\);/);
  assert.match(dialog, /message\.archivedAt \? "unarchive" : "archive"/);
});
