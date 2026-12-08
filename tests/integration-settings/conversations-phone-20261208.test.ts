import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { whatsappRichText } from "../../lib/communication/whatsapp-rich-text";

const read = (p: string) => readFileSync(p, "utf8");
const ui = read("app/(dashboard)/dashboard/communication/conversations/_components/ConversationsWorkspace.tsx");
const service = read("lib/communication/conversation-service.ts");
const route = read("app/api/dashboard/communication/inbox/[id]/route.ts");

test("message text is read as WhatsApp shows it, and only web links become links", () => {
  assert.deepEqual(whatsappRichText("⚠️ *لم تكتمل عملية تبرعك*\nشكرًا"), [{ text: "⚠️ " }, { text: "لم تكتمل عملية تبرعك", bold: true }, { text: "\nشكرًا" }]);
  assert.deepEqual(whatsappRichText("_مائل_ و ~مشطوب~ و ```كود```"), [{ text: "مائل", italic: true }, { text: " و " }, { text: "مشطوب", strike: true }, { text: " و " }, { text: "كود", mono: true }]);
  // Arithmetic, file names and stray markers are not formatting.
  for (const plain of ["2*3*4", "snake_case_name", "a * b * c", "*", "قيمة*غير*منسقة"]) assert.deepEqual(whatsappRichText(plain), [{ text: plain }], plain);
  // The sentence's full stop is not part of the address; a query string is.
  assert.deepEqual(whatsappRichText("حاول من https://minberiaksa.org/ar/donation-failed."), [{ text: "حاول من " }, { text: "https://minberiaksa.org/ar/donation-failed", href: "https://minberiaksa.org/ar/donation-failed" }, { text: "." }]);
  assert.equal(whatsappRichText("http://example.test/a?b=1&c=2")[0].href, "http://example.test/a?b=1&c=2");
  // Nothing but http(s) is ever made into a link.
  for (const unsafe of ["javascript:alert(1)", "data:text/html,x", "ftp://host/file", "https://", "www.example.com"]) assert.equal(whatsappRichText(unsafe).some((part) => part.href), false, unsafe);
  assert.deepEqual(whatsappRichText(null), []);
  assert.match(ui, /href=\{part\.href\} target="_blank" rel="noopener noreferrer"/);
});

test("an outgoing message says who sent it and, when it did not go out, why", () => {
  assert.match(service, /origin: true, createdBy: true, templateName: true, errorMessage: true, retriedAt: true, retryOfDeliveryId: true/);
  assert.match(service, /if \(value === "CAMPAIGN" \|\| value === "REACTIVATION"\) return \{ kind: "campaign", name: null \};\s*if \(value === "MANUAL" \|\| value === "TEST"\) return \{ kind: "staff", name: staffName\?\.trim\(\) \|\| null \};\s*return \{ kind: "auto", name: null \};/);
  assert.match(service, /sender: \{ kind: "app", name: null \}/, "typed in the phone app: no delivery row of ours");
  assert.match(service, /return \(status === "FAILED" \|\| status === "SKIPPED"\) && !row\.retriedAt && !row\.retryOfDeliveryId;/);
  // Names only, one lookup per page, and only when a team member wrote something.
  assert.match(service, /authorIds\.length\s*\? await prisma\.user\.findMany\(\{ where: \{ id: \{ in: authorIds \} \}, select: \{ id: true, name: true \} \}\)/);
  // A message that never left is not drawn with the "sent" tick.
  assert.match(ui, /if \(messageState\(s\) === "skipped"\) return <span className="text-amber-700"/);
  assert.match(ui, /data-send-failure/);
});

test("sending again is confirmed, belongs to this conversation, and keeps the first send's rules", () => {
  assert.match(route, /z\.object\(\{ action: z\.literal\("retry"\), itemId: z\.string\(\)\.regex\(\/\^delivery:\[a-f0-9\]\{24\}\$\/i\) \}\)/);
  assert.match(route, /if \(!row \|\| row\.channel !== "WHATSAPP" \|\| !row\.recipientPhone \|\| !phoneMatchVariants\(parseConversationId\(conversationId\)\.phone\)\.includes\(row\.recipientPhone\)\) \{\s*return NextResponse\.json\(\{ error: "NOT_FOUND" \}, \{ status: 404 \}\);/);
  assert.match(route, /retryDelivery\(deliveryId, \{ actorId: actor\.actorId, config: await resolveTriggerSendConfig\(\) \}\)/);
  assert.match(route, /action: "communication\.conversation\.retry"/);
  assert.ok(route.indexOf('requireAdminOrDashboardPermission(session, "messages")', route.indexOf("export async function POST")) > 0);
  assert.match(ui, /if \(!window\.confirm\(dt\("إعادة إرسال هذه الرسالة إلى المتبرع الآن؟"\)\)\) return;/);
  assert.match(ui, /\{m\.canRetry \? <button type="button" data-retry/);
});

test("the text box grows, drafts are kept, and a filter change leaves the open conversation alone", () => {
  assert.match(ui, /box\.style\.height = "auto";\s*box\.style\.height = `\$\{Math\.min\(box\.scrollHeight, 128\)\}px`;/);
  assert.match(ui, /setDraft\(drafts\.current\.get\(activeId\) \?\? ""\)/);
  assert.match(ui, /if \(draftRef\.current\.trim\(\)\) kept\.set\(activeId, draftRef\.current\); else kept\.delete\(activeId\);/);
  assert.match(ui, /\}, \[activeId, loadDetail\]\);/, "not the list loader, which changes with every filter and search");
  assert.match(ui, /if \(res\.ok\) \{ setDraft\(""\); drafts\.current\.delete\(activeId\);/);
  assert.match(ui, /data-detail-error/);
  assert.match(ui, /max-w-\[88%\] rounded-lg px-3 py-1\.5 text-sm shadow-sm md:max-w-\[75%\]/);
});
