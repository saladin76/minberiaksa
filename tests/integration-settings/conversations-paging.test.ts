import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const ui = readFileSync("app/(dashboard)/dashboard/communication/conversations/_components/ConversationsWorkspace.tsx", "utf8");
const service = readFileSync("lib/communication/conversation-service.ts", "utf8");
const templates = readFileSync("lib/communication/conversation-template-service.ts", "utf8");

test("a slow answer for a conversation that was left never replaces the open one", () => {
  assert.match(ui, /if \(activeIdRef\.current !== id\) return;\s*\n\s*setDetail\(/);
  assert.match(ui, /activeIdRef\.current = activeId; seen\.current = new Map\(\)/);
});

test("older conversations and earlier messages can be loaded on request", () => {
  assert.match(ui, /data-load-more-conversations/);
  assert.match(ui, /before: last\.lastMessageAt/);
  assert.match(ui, /data-load-earlier/);
  assert.match(ui, /limit=60&before=\$\{encodeURIComponent\(earlierBefore\)\}/);
  // The live refresh keeps what was loaded, and reading earlier messages does not jump to the bottom.
  assert.match(ui, /timeline: keep\(seen\.current, d\.conversation\.timeline\)/);
  assert.match(ui, /\}, \[newestId\]\);/);
});

test("a page cut on one side holds no gap: it is complete back to the later cut", () => {
  assert.match(service, /export function pageFloor\(/);
  assert.match(service, /const page = floor \? timeline\.filter\(item => !item\.at \|\| item\.at >= floor\) : timeline;/);
  assert.match(service, /oldestAt: floor \?\? \(page\.length \? page\[0\]\.at : null\)/);
});

test("a change that was not saved is reported, and the list shows no invented delivery tick", () => {
  assert.match(ui, /if \(!saved\) \{ setNotice\(dt\("تعذّر حفظ التغيير على المحادثة\. حاول مرة أخرى\."\)\); return; \}/);
  assert.doesNotMatch(ui, /<Ticks status="SENT" \/>/);
});

test("only templates that can actually be sent from a conversation are offered", () => {
  assert.match(templates, /if \(!sendable\.ok\) \{ if \(opener\) openerBlocked = "NEEDS_NAME"; continue; \}/);
});

test("the greeting is the one-press way to write to a donor at any time", () => {
  assert.match(templates, /export const isOpenerTemplate = \(name: string \| null \| undefined\) => \/\^mia_greeting_\//);
  assert.match(templates, /out\.sort\(\(a, b\) => Number\(b\.opener\) - Number\(a\.opener\)/, "listed first");
  assert.match(templates, /if \(mapping\.category === "MARKETING" && optedOut && opener\) openerBlocked = "MARKETING_OPTED_OUT";/);
  assert.match(ui, /data-opener/);
  assert.match(ui, /if \(closedFor && tplLanguage\) void openTemplates\(\);/, "loaded as soon as the window is found closed");
  assert.match(ui, /tplBlocked === "NEEDS_NAME"/);
});

test("the team can write first: a number with no conversation gets one when the template leaves", () => {
  const inbox = readFileSync("lib/communication/inbox-conversations.ts", "utf8");
  const list = readFileSync("app/api/dashboard/communication/inbox/conversations/route.ts", "utf8");
  assert.match(list, /return reply\(\{ conversations, counts, senderId \}\);/);
  assert.match(ui, /id: `\$\{senderId\}:\+\$\{newPhone\}`/);
  assert.match(ui, /digits\.length < 10 \|\| digits\.length > 15/, "a full international number only");
  assert.match(templates, /open: \{ language: locale, name \}/);
  assert.match(inbox, /if \(!input\.open\) \{ await raw\(\{ update: COLLECTION, updates: \[\{ q: \{ _id: `\$\{sid\}:\$\{input\.phone\}` \}, u: \{ \$set \} \}\] \}\); return; \}/, "a plain reply never creates a conversation");
  assert.match(inbox, /upsert: true, u: \{\s*\$setOnInsert: \{ senderId: sid, phone: input\.phone, donorUserId: donor\.userId/);
});
