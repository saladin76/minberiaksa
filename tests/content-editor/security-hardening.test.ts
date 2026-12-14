import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { validateOrderAmounts } from "../../lib/donations/order-amounts";
import { canManageSiteMedia, canUploadAvatar, sniffRasterImage } from "../../lib/uploads/upload-access";
import { pathToDashboardPermission } from "../../lib/dashboard/permissions";

test("a one-time order with a negative team support, a string line or NaN is refused before any total is computed", () => {
  assert.equal(validateOrderAmounts({ items: [{ amount: 1000 }], teamSupport: -990 }) !== null, true);
  assert.equal(validateOrderAmounts({ items: [{ amount: "10" }] }) !== null, true);
  assert.equal(validateOrderAmounts({ items: [{ amount: Number.NaN }] }) !== null, true);
  assert.equal(validateOrderAmounts({ items: [{ amount: 0 }] }) !== null, true);
  assert.equal(validateOrderAmounts({ items: [{ amount: -5 }] }) !== null, true);
  assert.equal(validateOrderAmounts({ items: "10" }) !== null, true);
  assert.equal(validateOrderAmounts({ categoryItems: [null] }) !== null, true);
  assert.equal(validateOrderAmounts({ items: [{ amount: 5 }], teamSupport: Number.POSITIVE_INFINITY }) !== null, true);
});

test("ordinary orders still pass, including a missing or zero team support", () => {
  assert.equal(validateOrderAmounts({ items: [{ amount: 25 }] }), null);
  assert.equal(validateOrderAmounts({ items: [{ amount: 25.5 }], categoryItems: [{ amount: 10 }], teamSupport: 0 }), null);
  assert.equal(validateOrderAmounts({ categoryItems: [{ amount: 1 }], teamSupport: 3 }), null);
  assert.equal(validateOrderAmounts({ items: [{ amount: 25 }], teamSupport: null }), null);
});

test("only the team may upload or delete site media; a donor may only upload a profile photo", () => {
  const donor = { id: "u1", role: "DONOR" } as never;
  const staffNone = { id: "u2", role: "STAFF", dashboardPermissions: [] } as never;
  const staffBlog = { id: "u3", role: "STAFF", dashboardPermissions: ["blog"] } as never;
  const admin = { id: "u4", role: "ADMIN" } as never;
  assert.equal(canManageSiteMedia(donor), false);
  assert.equal(canManageSiteMedia(staffNone), false);
  assert.equal(canManageSiteMedia(staffBlog), true);
  assert.equal(canManageSiteMedia(admin), true);
  assert.equal(canManageSiteMedia(undefined as never), false);
  assert.equal(canUploadAvatar(donor), true);
  assert.equal(canUploadAvatar({ role: "DONOR" } as never), false);
});

test("an avatar must really be a raster image by its bytes: SVG and disguised files are refused", () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
  const gif = Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
  const webp = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  const html = new TextEncoder().encode("<html><script>alert(1)</script></html>");
  assert.equal(sniffRasterImage(png), "png");
  assert.equal(sniffRasterImage(jpeg), "jpeg");
  assert.equal(sniffRasterImage(gif), "gif");
  assert.equal(sniffRasterImage(webp), "webp");
  assert.equal(sniffRasterImage(svg), null);
  assert.equal(sniffRasterImage(html), null);
  assert.equal(sniffRasterImage(new Uint8Array()), null);
});

test("the upload route and the avatar uploader agree on the avatar purpose, and the route gates every verb", () => {
  const route = fs.readFileSync("app/api/upload/route.ts", "utf8");
  const uploader = fs.readFileSync("app/[locale]/profile/_components/AvatarUploader.tsx", "utf8");
  assert.match(uploader, /form\.append\("purpose", "avatar"\)/);
  assert.match(route, /formData\.get\('purpose'\) === 'avatar'/);
  assert.match(route, /canManageSiteMedia\(session\.user\)/);
  assert.equal((route.match(/canManageSiteMedia\(/g) ?? []).length >= 2, true, "POST (non-avatar) and DELETE both require the team");
});

test("changing a plan through the donation route needs the monthly permission before anything is read", () => {
  const src = fs.readFileSync("app/api/donations/[id]/route.ts", "utf8");
  const put = src.slice(src.indexOf("export async function PUT("), src.indexOf("export async function PATCH("));
  const gate = put.indexOf("requireAdminOrDashboardPermission(session, 'monthly')");
  assert.notEqual(gate, -1);
  assert.equal(gate < put.indexOf("prisma.donation.findUnique"), true, "the permission is checked before the donation is loaded");
});

test("donation comments are limited to the donor who owns the donation or the revenue desk", () => {
  const src = fs.readFileSync("app/api/donations/[id]/comments/route.ts", "utf8");
  assert.match(src, /authorizeDonationComments\(id, session\)/);
  assert.equal((src.match(/authorizeDonationComments\(id, session\)/g) ?? []).length, 2, "GET and POST both authorize");
  assert.match(src, /donation\.donorId !== session\.user\.id/);
});

test("every dashboard section that maps to one permission has a server-side layout guard for that permission", () => {
  const root = "app/(dashboard)/dashboard";
  const expected: Record<string, string> = {
    "system-overview": "revenue", executive: "revenue", brand: "revenue", templates: "templates",
    "platform-connections": "platformConnections", donations: "revenue", monthly: "monthly", referrals: "referrals",
    "bank-transfers": "bankTransfers", communication: "messages", logs: "logs", general: "generalSettings",
  };
  for (const [dir, key] of Object.entries(expected)) {
    assert.equal(pathToDashboardPermission(`/dashboard/${dir}`), key, `${dir} maps to ${key}`);
    const layout = fs.readFileSync(path.join(root, dir, "layout.tsx"), "utf8");
    assert.match(layout, new RegExp(`requireDashboardPagePermission\\("${key}"\\)`), `${dir} layout guards ${key}`);
  }
});

test("the one-time donation route validates amounts before computing the total", () => {
  const src = fs.readFileSync("app/api/donations/route.ts", "utf8");
  const validate = src.indexOf("validateOrderAmounts({ items, categoryItems, teamSupport })");
  const total = src.indexOf("const campaignTotal =");
  assert.notEqual(validate, -1);
  assert.equal(validate < total, true);
});

test("a guest's create-donation response never echoes the matched donor's name and email", () => {
  const src = fs.readFileSync("app/api/donations/route.ts", "utf8");
  const tail = src.slice(src.indexOf("recordDonationGuardAttempt(donationGuard, [donation.id])"));
  assert.match(tail, /if \(!session\?\.user\?\.id\) \{\s*const \{ donor: _donor, \.\.\.forGuest \} = donation;/);
  assert.match(tail, /donation: forGuest/);
});
