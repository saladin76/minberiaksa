import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { WHATSAPP_STOP_CONSENT_SOURCE, nextConsentSource, smsUnsubscribePatch } from "../../lib/communication/consent-source";
import { mergeSuppression } from "../../lib/communication/email-suppression-merge";
import { adSnapshotAddsToBucket, snapshotUsdConverter } from "../../lib/marketing/snapshot-usd";
import { escapeHtmlValue, mergeDocument, type TemplateContext } from "../../lib/templates/variables";

test("a WhatsApp STOP survives an e-mail or SMS preference change and a manual revocation", () => {
  const stop = WHATSAPP_STOP_CONSENT_SOURCE;
  assert.equal(nextConsentSource(stop, { emailOptIn: true, consentSource: "donor-profile" } as never), stop);
  assert.equal(nextConsentSource(stop, { whatsappOptIn: false, consentSource: "dashboard-manual-whatsapp-revocation" }), stop);
  assert.equal(nextConsentSource(stop, {}), stop);
});

test("only an explicit WhatsApp re-opt-in lifts a STOP; without a STOP the supplied source is stored", () => {
  assert.equal(nextConsentSource(WHATSAPP_STOP_CONSENT_SOURCE, { whatsappOptIn: true, consentSource: "dashboard-whatsapp-opt-in:x:y" }), "dashboard-whatsapp-opt-in:x:y");
  assert.equal(nextConsentSource("donor-profile", { consentSource: "admin-user-profile" }), "admin-user-profile");
  assert.equal(nextConsentSource(null, {}), "dashboard");
});

test("an SMS unsubscribe switches SMS off and never overwrites a WhatsApp STOP", () => {
  assert.deepEqual(smsUnsubscribePatch(null), { smsOptIn: false, consentSource: "brevo-sms:unsubscribed" });
  assert.deepEqual(smsUnsubscribePatch(WHATSAPP_STOP_CONSENT_SOURCE), { smsOptIn: false, consentSource: WHATSAPP_STOP_CONSENT_SOURCE });
});

test("a later unsubscribe never loosens an earlier complaint or hard bounce", () => {
  assert.deepEqual(mergeSuppression({ reason: "COMPLAINT", scope: "ALL" }, { reason: "UNSUBSCRIBE", scope: "MARKETING" }), { reason: "COMPLAINT", scope: "ALL" });
  assert.deepEqual(mergeSuppression({ reason: "HARD_BOUNCE", scope: "ALL" }, { reason: "UNSUBSCRIBE", scope: "MARKETING" }), { reason: "HARD_BOUNCE", scope: "ALL" });
  assert.deepEqual(mergeSuppression({ reason: "UNSUBSCRIBE", scope: "MARKETING" }, { reason: "COMPLAINT", scope: "ALL" }), { reason: "COMPLAINT", scope: "ALL" });
  assert.deepEqual(mergeSuppression(null, { reason: "UNSUBSCRIBE", scope: "MARKETING" }), { reason: "UNSUBSCRIBE", scope: "MARKETING" });
  assert.deepEqual(mergeSuppression({ reason: "UNSUBSCRIBE", scope: "MARKETING" }, { reason: "UNSUBSCRIBE", scope: "MARKETING" }), { reason: "UNSUBSCRIBE", scope: "MARKETING" });
});

test("ad-platform spend and value are converted to USD and an unknown currency is reported, not hidden", () => {
  const { toUsd, unconverted } = snapshotUsdConverter({ TRY: 40, EUR: 0.9 });
  assert.equal(toUsd(400, "TRY"), 10);
  assert.equal(toUsd(90, "EUR"), 100);
  assert.equal(toUsd(50, "USD"), 50);
  assert.equal(toUsd(50, null), 50);
  assert.equal(toUsd(0, "TRY"), 0);
  assert.equal(unconverted.size, 0);
  assert.equal(toUsd(70, "AED"), 70);
  assert.deepEqual([...unconverted], ["AED"]);
  const none = snapshotUsdConverter(null);
  none.toUsd(10, "TRY");
  assert.deepEqual([...none.unconverted], ["TRY"]);
});

test("an ad snapshot does not add a second time to a campaign bucket that already has the campaign's spend", () => {
  const covered = new Set(["c1"]);
  assert.equal(adSnapshotAddsToBucket("campaign:c1", "c1", covered), false);
  assert.equal(adSnapshotAddsToBucket("utm:spring", "c1", covered), false);
  assert.equal(adSnapshotAddsToBucket("ad:a9", "c1", covered), true);
  assert.equal(adSnapshotAddsToBucket("campaign:c2", "c2", covered), true, "a campaign with no campaign snapshot keeps its ad figures");
  assert.equal(adSnapshotAddsToBucket("campaign:x", null, covered), true);
});

test("a raw HTML block escapes the merged values but leaves the template's own markup", () => {
  assert.equal(escapeHtmlValue(`<a href="x">&'`), "&lt;a href=&quot;x&quot;&gt;&amp;&#39;");
  const ctx = { user: { name: `<img src=x onerror=alert(1)>` } } as unknown as TemplateContext;
  const doc = {
    a: { type: "Html", data: { props: { contents: "<p>مرحبا {{user.name}}</p>" } } },
    b: { type: "Text", data: { props: { text: "مرحبا {{user.name}}" } } },
  };
  const merged = mergeDocument(doc, ctx) as typeof doc;
  assert.equal(merged.a.data.props.contents, "<p>مرحبا &lt;img src=x onerror=alert(1)&gt;</p>");
  assert.equal(merged.b.data.props.text, "مرحبا <img src=x onerror=alert(1)>", "Text blocks are escaped when rendered, not here");
});

test("the wiring: profile consent, the Brevo webhook, suppression, the e-mail client and the reconciliation use the helpers", () => {
  const read = (p: string) => fs.readFileSync(p, "utf8");
  assert.match(read("lib/communication/donor-communication-profile-service.ts"), /consentSource: nextConsentSource\(existing\.consentSource, patch\)/);
  const brevo = read("app/api/webhooks/brevo/transactional/route.ts");
  assert.match(brevo, /smsUnsubscribePatch\(profile\.consentSource\)/);
  assert.equal(brevo.indexOf("smsUnsubscribePatch") < brevo.indexOf("shouldApplyDeliveryStatus(delivery.status"), true, "the opt-out is applied before the out-of-order check");
  assert.match(read("lib/communication/email-suppression-store.ts"), /mergeSuppression\(existing,/);
  assert.match(read("lib/communication/email-webhook-service.ts"), /if \(event\.suppression !== "none"\) await suppressEmailRecipient\(event\.recipient, event\.suppression\)\.catch/);
  assert.match(read("lib/communication/providers/email/client.ts"), /reason: "UNSUBSCRIBE_URL_UNAVAILABLE"/);
  const rec = read("lib/marketing/reconciliation-stable.ts");
  assert.match(rec, /toUsd\(snap\.spend, snap\.currency\)/);
  assert.match(rec, /adSnapshotAddsToBucket\(bucket\.key, snap\.campaignId, campaignsWithSnapshot\)/);
});
