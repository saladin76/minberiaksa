import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import vm from "node:vm";

/**
 * Business decision (2026-12-10): a donor who triggered a provider-reported
 * email complaint or hard bounce (NOT an explicit unsubscribe, which stays
 * permanent) becomes marketing-eligible again automatically the next time
 * they are confirmed PAID  upsertProfileForUser runs on every such donation
 * (see lib/events/dispatch.ts dispatchDonationPaid), so that is the natural,
 * donor-initiated signal to re-include them rather than an arbitrary timer.
 *
 * This both clears the DonorCommunicationProfile marker that
 * recipientExclusionReason checks for campaign audiences, and clears the
 * separate global EmailSuppression row that is the real gate at actual send
 * time (lib/communication/email-suppression-store.ts), so the two stay in
 * sync. An explicit unsubscribe, or an admin-set doNotContact from the
 * dashboard (which always stamps its own consentSource, "dashboard" by
 * default  see setProfileConsent), is never touched by this reset.
 */

function load<T>(file: string, dependencies: Record<string, unknown>) {
  const loaded = { exports: {} as T };
  const code = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new vm.Script(code).runInNewContext({
    module: loaded, exports: loaded.exports, Date, Map, Set, console: { ...console, error() {} },
    process: { env: { DATABASE_URL: "fixture" } },
    require: (name: string) => {
      if (!(name in dependencies)) throw new Error("Unexpected dependency: " + name);
      return dependencies[name];
    },
  });
  return loaded.exports;
}

type ProfileRow = {
  id: string;
  userId: string;
  emailOptIn?: boolean;
  doNotContact?: boolean;
  consentSource?: string | null;
};

function fixture(existingProfile: ProfileRow | null, user: Partial<{ email: string | null; emailNotifications: boolean }> = {}) {
  const updates: Record<string, unknown>[] = [];
  const suppressionDeletes: unknown[] = [];
  let profile: ProfileRow | null = existingProfile;
  const prisma = {
    user: {
      findUnique: async () => ({
        id: "donor-1", email: "email" in user ? user.email : "donor@example.test", phone: null, countryCode: "TR",
        preferredLang: "ar", emailNotifications: user.emailNotifications ?? true, smsNotifications: true,
      }),
    },
    donation: {
      count: async () => 2,
      findFirst: async () => ({ paidAt: new Date("2026-12-10T00:00:00.000Z") }),
    },
    donorCommunicationProfile: {
      findUnique: async () => existingProfile,
      update: async ({ data }: { data: Record<string, unknown> }) => {
        updates.push(data);
        profile = { ...(profile as ProfileRow), ...data } as ProfileRow;
        return profile;
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        updates.push(data);
        profile = data as ProfileRow;
        return profile;
      },
    },
    emailSuppression: {
      deleteMany: async (args: unknown) => {
        suppressionDeletes.push(args);
        return { count: 1 };
      },
    },
  };
  const service = load<{
    upsertProfileForUser: (userId: string, opts?: { donationLocale?: string | null; confirmedPaidDonation?: boolean }) => Promise<{ ok: boolean; data?: ProfileRow }>;
  }>("lib/communication/donor-communication-profile-service.ts", {
    "@/lib/prisma": { prisma },
    "@/lib/audit-log": { writeAuditLog: async () => {} },
    // The real module (it has no dependencies of its own), not a stub: it decides what consentSource is stored.
    "@/lib/communication/consent-source": load("lib/communication/consent-source.ts", {}),
    "@/lib/locales": { DEFAULT_LOCALE: "ar", isValidLocale: (v: unknown) => typeof v === "string" && ["ar", "en", "tr"].includes(v) },
    "@/lib/geo/country-to-locale": { localeForCountry: () => null },
    "@prisma/client": {},
  });
  return { service, updates, suppressionDeletes };
}

test("a complaint-suppressed donor is reactivated for marketing on their next confirmed donation", async () => {
  const f = fixture({ id: "p1", userId: "donor-1", emailOptIn: false, doNotContact: true, consentSource: "elastic-email:complaint" });
  const result = await f.service.upsertProfileForUser("donor-1", { confirmedPaidDonation: true });
  assert.equal(result.ok, true);
  assert.equal(result.data?.emailOptIn, true);
  assert.equal(result.data?.doNotContact, false);
  assert.equal(result.data?.consentSource, "donation-reactivated");
  assert.equal(f.suppressionDeletes.length, 1);
  // Cross-realm (the service module runs inside its own vm context, so its array
  // is not reference-equal to one built here) -- compare the JSON shape instead.
  assert.equal(
    JSON.stringify(f.suppressionDeletes[0]),
    JSON.stringify({ where: { email: "donor@example.test", reason: { in: ["HARD_BOUNCE", "COMPLAINT"] } } }),
  );
});

test("a hard-bounce-suppressed donor is reactivated the same way", async () => {
  const f = fixture({ id: "p1", userId: "donor-1", emailOptIn: false, doNotContact: false, consentSource: "elastic-email:hard-bounce" });
  const result = await f.service.upsertProfileForUser("donor-1", { confirmedPaidDonation: true });
  assert.equal(result.data?.emailOptIn, true);
  assert.equal(result.data?.consentSource, "donation-reactivated");
  assert.equal(f.suppressionDeletes.length, 1);
});

test("an explicit unsubscribe is never reactivated by a new donation", async () => {
  const f = fixture({ id: "p1", userId: "donor-1", emailOptIn: false, doNotContact: false, consentSource: "elastic-email:unsubscribe" });
  const result = await f.service.upsertProfileForUser("donor-1", { confirmedPaidDonation: true });
  assert.equal(result.data?.emailOptIn, false);
  assert.equal(result.data?.consentSource, "elastic-email:unsubscribe");
  assert.equal(f.suppressionDeletes.length, 0);
});

test("an admin-set doNotContact (consentSource \"dashboard\") is never lifted by a new donation", async () => {
  const f = fixture({ id: "p1", userId: "donor-1", emailOptIn: false, doNotContact: true, consentSource: "dashboard" });
  const result = await f.service.upsertProfileForUser("donor-1", { confirmedPaidDonation: true });
  assert.equal(result.data?.doNotContact, true);
  assert.equal(result.data?.emailOptIn, false);
  assert.equal(result.data?.consentSource, "dashboard");
  assert.equal(f.suppressionDeletes.length, 0);
});

test("a donor with no prior suppression marker is untouched by the reactivation branch", async () => {
  const f = fixture({ id: "p1", userId: "donor-1", emailOptIn: true, doNotContact: false, consentSource: "legacy-profile-bootstrap" });
  const result = await f.service.upsertProfileForUser("donor-1");
  assert.equal(result.data?.consentSource, "legacy-profile-bootstrap");
  assert.equal(f.suppressionDeletes.length, 0);
});

test("a brand-new profile (no prior row) is created without touching the reactivation branch", async () => {
  const f = fixture(null);
  const result = await f.service.upsertProfileForUser("donor-1");
  assert.equal(result.ok, true);
  assert.equal(f.suppressionDeletes.length, 0);
  assert.equal(f.updates.length, 1);
});

test("a complaint-suppressed donor with no email on file is reactivated in the profile without a suppression-list call", async () => {
  const f = fixture({ id: "p1", userId: "donor-1", emailOptIn: false, doNotContact: true, consentSource: "elastic-email:complaint" }, { email: null });
  const result = await f.service.upsertProfileForUser("donor-1", { confirmedPaidDonation: true });
  assert.equal(result.data?.emailOptIn, true);
  assert.equal(f.suppressionDeletes.length, 0);
});

test("a routine, non-donation sync (admin profile edit, smart-send) never reactivates a suppressed donor", async () => {
  // This is the call upsertProfileForUser gets from app/api/users/[id]/route.ts
  // (an admin editing a donor's own profile fields) and from the WhatsApp
  // smart-send route  neither represents a confirmed paid donation, so neither
  // may pass confirmedPaidDonation, and the suppression must survive untouched.
  const f = fixture({ id: "p1", userId: "donor-1", emailOptIn: false, doNotContact: true, consentSource: "elastic-email:complaint" });
  const result = await f.service.upsertProfileForUser("donor-1");
  assert.equal(result.data?.emailOptIn, false);
  assert.equal(result.data?.doNotContact, true);
  assert.equal(result.data?.consentSource, "elastic-email:complaint");
  assert.equal(f.suppressionDeletes.length, 0);
});
