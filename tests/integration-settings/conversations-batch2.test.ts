import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const ui = readFileSync("app/(dashboard)/dashboard/communication/conversations/_components/ConversationsWorkspace.tsx", "utf8");
const inbox = readFileSync("lib/communication/inbox-conversations.ts", "utf8");
const list = readFileSync("app/api/dashboard/communication/inbox/conversations/route.ts", "utf8");
const messages = readFileSync("app/api/admin/messages/route.ts", "utf8");

test("a conversation opens its donor's file", () => {
  assert.match(ui, /data-open-donor onClick=\{\(\) => void openUserProfile\(detail\.donor!\.userId!\)\}/);
});

test("spam is hidden from the open list, kept in its own view, and can be brought back", () => {
  assert.match(inbox, /status: f\.view === "done" \? "DONE" : f\.view === "spam" \? "SPAM" : "OPEN" \}/);
  assert.match(inbox, /patch\.status !== "OPEN" && patch\.status !== "DONE" && patch\.status !== "SPAM"/);
  assert.match(inbox, /\$match: \{ senderId: sid, status: "OPEN", unreadCount/, "hidden conversations are not counted as unread");
  assert.match(list, /view === "done" \|\| view === "spam" \? view : "all"/);
  assert.match(ui, /patch\(\{ status: active\.status === "SPAM" \? "OPEN" : "SPAM" \}\)/);
  assert.doesNotMatch(inbox, /doNotContact: true[^\n]*SPAM/, "hiding never blocks the number");
});

test("the contact inbox finds a message by its sender, not only by its text", () => {
  for (const field of ["guestName", "guestEmail", "contactPhone"]) assert.match(messages, new RegExp(`\\{ ${field}: \\{ contains:`));
  assert.match(messages, /userId: \{ in: users\.map\(\(u\) => u\.id\) \}/);
});
