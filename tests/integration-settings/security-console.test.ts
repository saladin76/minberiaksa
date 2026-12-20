import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

/**
 * The security console.
 *
 * Four separate mechanisms can refuse a donation and a fifth can refuse a
 * visit, so the risk this page carries is not a broken control — it is an
 * admin who cannot find one, or who reads the screen and believes something
 * that is not true. These assertions are about that: the break-glass control
 * within reach, the guard's real state said plainly, and every panel actually
 * reachable.
 */

const DIR = "app/(dashboard)/dashboard/security";
const read = (name: string) => fs.readFileSync(`${DIR}/${name}`, "utf8");

test("the page is admin-only and hands everything to the console", () => {
  const page = read("page.tsx");
  assert.match(page, /role !== "ADMIN"\) redirect\("\/dashboard"\)/, "a staff account must not reach it");
  assert.match(page, /<SecurityConsole \/>/);
  assert.match(page, /PageHeader/, "one page title, from the shared header");
});

test("the section is gated on the server too, not only in the browser", () => {
  /* The dashboard shell redirects client-side; without this a signed-in donor
     could still have the page rendered and its queries run. */
  assert.match(read("layout.tsx"), /requireDashboardPagePermission\("logs"\)/);
});

test("the emergency switch stays outside the tabs", () => {
  const console_ = read("SecurityConsole.tsx");
  const beforeTabs = console_.slice(0, console_.indexOf("<Tabs"));
  assert.match(beforeTabs, /<EmergencySwitch \/>/, "break-glass must never be a tab away");
});

test("every panel is reachable from the console", () => {
  const console_ = read("SecurityConsole.tsx");
  for (const panel of ["ChannelSwitches", "DonationGuardPanel", "BlockedDonors", "SiteSecurityManager"]) {
    assert.match(console_, new RegExp(`<${panel}[ /]`), `${panel} is not rendered`);
  }
  for (const value of ["switches", "guard", "blocked", "access"]) {
    assert.match(console_, new RegExp(`<TabsTrigger value="${value}"`), `no tab for ${value}`);
    assert.match(console_, new RegExp(`<TabsContent value="${value}"`), `no panel for ${value}`);
  }
});

test("the donation guard finally has a screen, with all three modes on it", () => {
  /* It shipped able to enforce but stored as MONITOR, and with no UI the only
     way to turn enforcement on was a hand-written database update. */
  const panel = read("DonationGuardPanel.tsx");
  for (const mode of ["ENFORCE", "MONITOR", "OFF"]) {
    assert.match(panel, new RegExp(`value: "${mode}"`), `${mode} cannot be chosen`);
  }
  assert.match(panel, /action: "mode"/, "the mode is actually written");
  assert.match(panel, /action: "release"/, "a frozen donor can be let through");
});

test("a guard that is not enforcing says so, rather than looking fine", () => {
  const panel = read("DonationGuardPanel.tsx");
  assert.match(panel, /mode !== "ENFORCE" &&/, "there is a warning for every non-enforcing mode");
  assert.match(panel, /هيسجّله ومش هيوقفه/, "MONITOR says plainly that nothing is being stopped");
});

test("the console reads the guard's mode uncached, so it cannot show the wrong one", () => {
  /* The settings are cached five seconds per worker and the site runs two of
     them, so a cached read right after a change is a coin toss between the new
     mode and the old. A screen that says "protecting" when the site is not is
     worse than no screen (vercel[bot] on PR #436). */
  const route = fs.readFileSync("app/api/admin/site-security/donation-guard/route.ts", "utf8");
  assert.equal((route.match(/readGuardSettings\(\{ fresh: true \}\)/g) ?? []).length, 2, "the overview and the pre-write read");
  assert.doesNotMatch(route, /readGuardSettings\(\)/, "no cached read on the admin path");
  assert.match(route, /clearGuardSettingsCache\(\)/, "and the writing worker starts enforcing at once");
});

test("leaving ENFORCE asks first; entering it does not", () => {
  /* Turning protection on is safe and should be one click. Turning it off
     during an attack is the mistake worth a confirmation. */
  const panel = read("DonationGuardPanel.tsx");
  assert.match(panel, /mode !== "ENFORCE" && data\.settings\.mode === "ENFORCE"/);
  assert.match(panel, /window\.confirm/);
});

test("closing a channel takes a reason, and the reason is shown afterwards", () => {
  const switches = read("ChannelSwitches.tsx");
  assert.match(switches, /reason\.trim\(\)\.length < 3/, "no bare click closes a channel");
  assert.match(switches, /state\.reason \|\| dt\("بدون سبب مسجَّل"\)/, "the reason is on screen while it is closed");
  assert.match(switches, /state\.changedBy/, "and who closed it");
});

test("each switch says what closing it does, and the drastic one says it is drastic", () => {
  const switches = read("ChannelSwitches.tsx");
  for (const key of ["recurringDonations", "guestCardDonations", "bankTransfer", "paypal"]) {
    assert.match(switches, new RegExp(`key: "${key}"`), `${key} has no row`);
  }
  assert.match(switches, /يقلّل التبرعات بشكل ملحوظ/, "requiring sign-in costs donations and must say so");
  assert.match(switches, /التبرعات الدورية القائمة تكمل خصمها/, "closing new plans must not read as cancelling old ones");
});

test("the blocked list explains the limits of a block in the same words as the donor card", () => {
  const blocked = read("BlockedDonors.tsx");
  assert.match(blocked, /يقدر يسجّل دخوله/, "sign-in is untouched");
  assert.match(blocked, /تبرعاته الدورية القائمة تكمل/, "existing plans keep running");
  assert.match(blocked, /كزائر بنفس البريد أو الهاتف/, "a guest checkout is caught too");
});

test("the access panel no longer draws a second page title inside the tab", () => {
  const manager = read("SiteSecurityManager.tsx");
  assert.doesNotMatch(manager, /<h1/, "the console's header is the only title");
  assert.doesNotMatch(manager, /<main /, "a tab panel is not a page");
});

test("the navigation calls it security and still finds the old access log", () => {
  const nav = fs.readFileSync("lib/dashboard/nav-config.ts", "utf8");
  const entry = nav.split("\n").find((line) => line.includes('href: "/dashboard/security"')) ?? "";
  assert.match(entry, /dt\("الأمان"\)/);
  assert.match(entry, /سجل الوصول/, "the old name still finds the page in search");
  assert.match(entry, /حارس/, "and so do the new parts");
  assert.match(entry, /adminOnly: true/);
});

test("every word on the console is translated into English and Turkish", () => {
  const sources = fs.readdirSync(DIR).filter((name) => name.endsWith(".tsx"));
  for (const lang of ["en", "tr"]) {
    const catalog = JSON.parse(fs.readFileSync(`lib/dashboard/i18n/catalog/${lang}.json`, "utf8")) as Record<string, string>;
    for (const name of sources) {
      for (const match of read(name).matchAll(/dt\("([^"]+)"/g)) {
        assert.ok(catalog[match[1]], `${lang}: ${name}: ${match[1]}`);
      }
    }
  }
});
