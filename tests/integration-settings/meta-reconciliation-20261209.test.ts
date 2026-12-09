import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { countsAsCreditable, isMetaAttributed, metaCreditability, metaGap } from "../../lib/attribution/meta-creditability";
import { donationCountFromActions, donationValueFromActions } from "../../lib/marketing/sync/meta-donation-actions";
import { conversionsUnsent, metaAttributionGap } from "../../lib/alerts/team-alert-rules";

const read = (p: string) => fs.readFileSync(p, "utf8");
const PAID = new Date(Date.UTC(2026, 11, 9, 12));
const DAY = 86_400_000;
const fbc = (daysBefore: number) => `fb.1.${PAID.getTime() - daysBefore * DAY}.IwY2xjawN1aBcDeFgHiJkLmNoPq`;

test("each donation is placed where Meta's own rules put it", () => {
  // A click inside the 7-day window: Meta can credit the ad.
  assert.deepEqual(metaCreditability({ utm_source: "fb", fbclid: "x", fbc: fbc(2) }, PAID), { status: "creditable", clickAgeDays: 2 });
  assert.equal(metaCreditability({ fbc: fbc(7) }, PAID).status, "creditable");
  // Older than 7 days: the dashboard says "from the ad", Ads Manager never will.
  assert.deepEqual(metaCreditability({ utm_source: "ig", fbc: fbc(12) }, PAID), { status: "click_too_old", clickAgeDays: 12 });
  // An automatic renewal carries the plan's sign-up attribution; it wins over a fresh-looking click.
  assert.equal(metaCreditability({ utm_source: "fb", fbc: fbc(1), attribution_origin: "subscription_signup" }, PAID).status, "plan_renewal");
  // A shared ad link: Meta source, no click id.
  assert.equal(metaCreditability({ utm_source: "facebook", utm_campaign: "GCC" }, PAID).status, "no_click_id");
  // A click id with no readable time, or no payment time: not guessed.
  assert.equal(metaCreditability({ fbclid: "abc" }, PAID).status, "unknown_time");
  assert.equal(metaCreditability({ fbc: fbc(2) }, null).status, "unknown_time");
  // Seconds-precision fbc and an ISO string date are both read.
  assert.equal(metaCreditability({ fbc: `fb.1.${Math.floor((PAID.getTime() - 3 * DAY) / 1000)}.abc` }, PAID.toISOString()).status, "creditable");
  // Not Meta at all.
  for (const other of [null, {}, { utm_source: "google", gclid: "x" }, { utm_source: "newsletter" }]) assert.equal(metaCreditability(other, PAID).status, "not_meta");
  assert.equal(isMetaAttributed({ utm_source: "IG" }), true);
  assert.equal(countsAsCreditable("creditable"), true);
  assert.equal(countsAsCreditable("unknown_time"), true);
  for (const no of ["click_too_old", "plan_renewal", "no_click_id", "not_meta"] as const) assert.equal(countsAsCreditable(no), false);
});

test("a gap is 'explained' only when Meta covers what it could credit", () => {
  // The site says 24, Meta could credit 15, Meta recorded 14: the difference is the window, not a fault.
  assert.equal(metaGap(14, 24, 15), "explained");
  // Meta could credit 22 and recorded 5: that is the alarm.
  assert.equal(metaGap(5, 24, 22), "unexplained");
  // Meta at or above the site's count: no gap at all.
  assert.equal(metaGap(30, 24, 22), "none");
  // Too few at stake to call it unexplained.
  assert.equal(metaGap(1, 4, 4), "none");
  const engine = read("lib/marketing/reconcile.ts");
  assert.match(engine, /metaCredit: metaCreditability\(d\.attribution as Record<string, unknown> \| null, d\.paidAt\)\.status,/);
  assert.match(engine, /gap === "unexplained" \? "unexplained_meta_gap" : gap === "explained" \? "attribution_window_difference" : reason/);
  assert.match(engine, /siteMetaCreditable: g\.metaSite > 0 \? g\.metaCreditable : null,/);
  // The dashboard shows the count and names the reasons.
  const tab = read("app/(dashboard)/dashboard/ads/_components/ReconciliationTab.tsx");
  assert.match(tab, /\{dt\("تستطيع ميتا نسبته"\)\}/);
  assert.match(tab, /r\.siteMetaCreditable == null \? "—" : fmt\(r\.siteMetaCreditable\)/);
  const dialog = read("components/dashboard/DonationDetailsDialog.tsx");
  assert.match(dialog, /<MetaCreditNote attribution=\{donation\.attribution as Record<string, unknown> \| null \| undefined\} paidAt=\{donation\.paidAt \?\? donation\.createdAt \?\? null\} \/>/);
  assert.match(dialog, /if \(credit\.status === "not_meta" \|\| credit\.status === "unknown_time"\) return null;/);
});

test("Meta's reported donations are counted once, not once per overlapping action type", () => {
  // What Insights really returns for 9 donations: the same 9 under several names, plus unrelated actions.
  const actions = [
    { action_type: "link_click", value: "410" },
    { action_type: "purchase", value: "9" },
    { action_type: "omni_purchase", value: "9" },
    { action_type: "offsite_conversion.fb_pixel_purchase", value: "9" },
    { action_type: "onsite_web_purchase", value: "9" },
    { action_type: "donate_total", value: "9" },
    { action_type: "donate_website", value: "9" },
    { action_type: "landing_page_view", value: "300" },
  ];
  const values = [
    { action_type: "purchase", value: "640.5" },
    { action_type: "omni_purchase", value: "640.5" },
    { action_type: "offsite_conversion.fb_pixel_purchase", value: "640.5" },
    { action_type: "donate_total", value: "640.5" },
  ];
  assert.equal(donationCountFromActions(actions), 9); // was 54
  assert.equal(donationValueFromActions(actions, values), 640.5); // was 2562
  // Only Donate reported (a campaign optimised for it, no purchase rows): still counted, once.
  assert.equal(donationCountFromActions([{ action_type: "donate_website", value: "4" }, { action_type: "donate_total", value: "4" }]), 4);
  // A custom donation event is the only signal: one type, never a sum.
  assert.equal(donationCountFromActions([{ action_type: "offsite_conversion.custom.123_donation", value: "3" }, { action_type: "link_click", value: "50" }]), 3);
  // Nothing donation-like, or a malformed list.
  assert.equal(donationCountFromActions([{ action_type: "link_click", value: "50" }]), 0);
  assert.equal(donationCountFromActions(undefined), 0);
  assert.equal(donationValueFromActions(actions, undefined), 0);
  const sync = read("lib/marketing/sync/meta.ts");
  assert.match(sync, /function reportedConversions\(row: MetaInsightRow\): number \{ return donationCountFromActions\(row\.actions\); \}/);
  assert.doesNotMatch(sync, /total \+= asNumber\(record\.value\)/);
});

test("the team is told when Meta is far short, or when conversions were never sent", () => {
  assert.equal(metaAttributionGap(300, 120), "open");
  assert.equal(metaAttributionGap(300, 180), "hold"); // between half and 70%: neither opens nor closes
  assert.equal(metaAttributionGap(300, 240), "ok");
  assert.equal(metaAttributionGap(12, 0), "ok"); // too few to judge
  assert.equal(conversionsUnsent(2), false);
  assert.equal(conversionsUnsent(3), true);
  const cron = read("app/api/cron/team-alerts/route.ts");
  // Once a day, over seven full days, and a failure here cannot silence the gateway alerts.
  assert.match(cron, /if \(hm >= "10:00" && hm < "10:10"\) \{/);
  assert.match(cron, /reconcile\(\{ dateFrom: day\(7\), dateTo: day\(1\), groupBy: "platform" \}\)\)\.rows\.find\(\(row\) => row\.platform === "meta"\)/);
  assert.match(cron, /\} catch \(error\) \{ console\.error\("\[cron\/team-alerts\] ad reporting check failed:", error\); events\.push\("meta checks failed"\); \}/);
  assert.match(cron, /donationFieldEmpty\("conversionEventsSentAt"\)/);
});

test("the comparison is reachable from the current marketing menu, and the dialog gets the dates it needs", () => {
  // It lived only on the legacy /dashboard/ads page, which is not in the sidebar.
  const workspace = read("app/(dashboard)/dashboard/marketing/attribution/_components/AttributionWorkspace.tsx");
  assert.match(workspace, /import \{ ReconciliationTab \} from "\.\.\/\.\.\/\.\.\/ads\/_components\/ReconciliationTab";/);
  assert.match(workspace, /\.\.\.\(canReconcile \? \[\{ id: "meta", label: dt\("مطابقة منصات الإعلان"\), Icon: Scale \}\] : \[\]\)/);
  assert.match(workspace, /<MetaAdAccountsPanel canManage=\{canManageConnections\} onSynced=\{\(\) => setSyncedAt\(Date\.now\(\)\)\} \/><ReconciliationTab key=\{syncedAt\} period="week" dateFrom="" dateTo="" \/>/);
  // Offered only to those the reconcile API answers (ads or platformConnections).
  assert.match(read("app/(dashboard)/dashboard/marketing/attribution/page.tsx"), /canReconcile=\{userHasDashboardPermission\(access\.session\.user, "ads"\) \|\| userHasDashboardPermission\(access\.session\.user, "platformConnections"\)\}/);
  assert.match(read("app/api/admin/marketing-platform-sync/reconcile/route.ts"), /requireAdminOrDashboardPermission\(session, "platformConnections"\) &&\s*requireAdminOrDashboardPermission\(session, "ads"\)/);
  // Without a payment date the note cannot place the click in Meta's window and stays hidden; these three
  // screens build the dialog's donation by hand and used to leave the dates out.
  for (const page of ["app/(dashboard)/dashboard/page.tsx", "app/(dashboard)/dashboard/monthly/page.tsx", "app/(dashboard)/dashboard/referrals/[id]/page.tsx"]) {
    const source = read(page);
    const open = source.slice(source.indexOf("const openDonationDetails = "), source.indexOf("const openDonationDetails = ") + 1600);
    assert.match(open, /paidAt: d\.paidAt \?\? null,\s*createdAt: d\.createdAt \?\? null,/, page);
  }
});

test("a Meta ad account can be connected from the dashboard, which no screen allowed before", () => {
  const panel = read("app/(dashboard)/dashboard/marketing/attribution/_components/MetaAdAccountsPanel.tsx");
  // The fields the sync and its readiness check require (lib/marketing/platform-connection-requirements.ts).
  assert.match(panel, /category: "ADS", platform: "META",/);
  assert.match(panel, /accountId: `act_\$\{accountId\}`,/);
  assert.match(panel, /accessToken: form\.accessToken\.trim\(\),/);
  assert.match(read("lib/marketing/platform-connection-requirements.ts"), /field: "pixelId\|datasetId"/);
  // The token is typed into a password field, sent once, and only its masked preview ever comes back.
  assert.match(panel, /id="meta-acct-token" dir="ltr" type="password" autoComplete="off"/);
  assert.match(panel, /row\.accessTokenMasked/);
  assert.doesNotMatch(panel, /row\.accessToken\b(?!Masked)/);
  assert.match(read("lib/marketing/connection-serializer.ts"), /accessTokenMasked: masked\.accessTokenMasked,/);
  // A first sync runs straight after saving: the only real test that the token can read the account.
  assert.match(panel, /await sync\(json\.connection\.id\);/);
  // Offered only to those the connections API answers.
  assert.match(panel, /if \(!canManage\) return null;/);
  assert.match(read("app/(dashboard)/dashboard/marketing/attribution/page.tsx"), /canManageConnections=\{userHasDashboardPermission\(access\.session\.user, "platformConnections"\)\}/);
  assert.match(read("app/api/admin/marketing-platform-connections/route.ts"), /requireAdminOrDashboardPermission\(session, "platformConnections"\)/);
});
