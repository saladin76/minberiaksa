import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import ts from "typescript";

import {
  FEATURE_KEYS,
  defaultSwitches,
  normalizeSwitches,
  refusedBy,
} from "../../lib/site-security/feature-switches-policy";

/**
 * The per-channel switches decide whether a real donation is taken, so these
 * tests are written around the two ways they can fail the charity:
 *
 *   - a switch that is ON but does not actually close its channel (a lie to the
 *     admin who flipped it), and
 *   - a switch that closes a channel nobody asked it to (a lost donation).
 *
 * The second is the dangerous one, so most of what follows is about the paths
 * that must stay open: unknown values, missing documents, a database that will
 * not answer.
 */

type Gate = {
  donationChannelRefusal: (
    request: unknown,
    order: { paymentMethod: string; recurring: boolean; signedIn: boolean },
  ) => Promise<{ status: number; body: Record<string, unknown> } | null>;
  readFeatureSwitches: () => Promise<Record<string, { enabled: boolean }>>;
};

/** Runs the real server module with the database replaced by `stored`. */
function load(stored: Record<string, unknown> | null, options: { fail?: "throw" | "hang"; attack?: boolean; onAttackCheck?: () => void } = {}): Gate {
  const loaded = { exports: {} as Gate };
  const code = ts.transpileModule(readFileSync("lib/site-security/feature-switches.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const runCommandRaw = async (cmd: Record<string, unknown>) => {
    if (options.fail === "throw") throw new Error("MONGO_DOWN");
    if (options.fail === "hang") await new Promise((resolve) => setTimeout(resolve, 5000));
    if (cmd.find === "SiteFeatureSwitches") {
      return { cursor: { firstBatch: stored ? [{ _id: "site", ...stored }] : [] } };
    }
    return { ok: 1 };
  };

  const dependencies: Record<string, unknown> = {
    "server-only": {},
    "next/server": {
      NextResponse: {
        json: (body: Record<string, unknown>, init?: { status?: number }) => ({
          status: init?.status ?? 200,
          body,
        }),
      },
    },
    "@prisma/client": {},
    "@/lib/prisma": { prisma: { $runCommandRaw: runCommandRaw } },
    "./feature-switches-policy": require("../../lib/site-security/feature-switches-policy"),
    "./feature-switches-texts": require("../../lib/site-security/feature-switches-texts"),
    "./emergency-texts": require("../../lib/site-security/emergency-texts"),
    "./card-attack": { cardAttackActive: async () => { options.onAttackCheck?.(); return options.attack === true; } },
  };

  new vm.Script(code).runInNewContext({
    module: loaded,
    exports: loaded.exports,
    console: { error: () => {} },
    process: { env: {} },
    require: (name: string) => {
      if (!(name in dependencies)) throw Error("Unexpected import " + name);
      return dependencies[name];
    },
    setTimeout,
    clearTimeout,
    Promise,
    Date,
    Math,
  });
  return loaded.exports;
}

const request = { cookies: { get: () => undefined }, headers: { get: () => null } };
const guestCard = { paymentMethod: "CARD", recurring: false, signedIn: false };

/* ── the shape stored in the database ─────────────────────────────────────── */

test("an untouched installation has every channel open", () => {
  const switches = defaultSwitches();
  for (const key of FEATURE_KEYS) assert.equal(switches[key].enabled, true, key);
  assert.equal(refusedBy(switches, guestCard), null);
});

test("only an explicit false closes a channel; nothing else does", () => {
  for (const value of [undefined, null, 0, "", "false", "no", NaN, [], "0"]) {
    const switches = normalizeSwitches({ paypal: { enabled: value } });
    assert.equal(switches.paypal.enabled, true, `${JSON.stringify(value)} must not close PayPal`);
  }
  assert.equal(normalizeSwitches({ paypal: { enabled: false } }).paypal.enabled, false);
});

test("a document that is not an object, or holds junk, leaves everything open", () => {
  for (const raw of [null, undefined, "site", 42, [], { paypal: "off" }, { paypal: [] }]) {
    const switches = normalizeSwitches(raw);
    for (const key of FEATURE_KEYS) assert.equal(switches[key].enabled, true, `${JSON.stringify(raw)} / ${key}`);
  }
});

test("a key the code does not know is ignored rather than obeyed", () => {
  const switches = normalizeSwitches({ savedCards: { enabled: false }, paypal: { enabled: false } });
  assert.equal(switches.paypal.enabled, false);
  assert.equal(Object.keys(switches).sort().join(","), [...FEATURE_KEYS].sort().join(","));
});

/* ── which switch refuses which order ─────────────────────────────────────── */

test("each channel is closed by its own switch and by no other", () => {
  const cases: Array<[string, { paymentMethod: string; recurring: boolean; signedIn: boolean }]> = [
    ["recurringDonations", { paymentMethod: "CARD", recurring: true, signedIn: true }],
    ["bankTransfer", { paymentMethod: "BANK_TRANSFER", recurring: false, signedIn: false }],
    ["paypal", { paymentMethod: "PAYPAL", recurring: false, signedIn: false }],
    ["guestCardDonations", guestCard],
  ];
  for (const [key, order] of cases) {
    const only = defaultSwitches();
    only[key as keyof typeof only].enabled = false;
    assert.equal(refusedBy(only, order), key, `${key} must refuse its own order`);
    for (const [otherKey, otherOrder] of cases) {
      if (otherKey === key) continue;
      assert.equal(refusedBy(only, otherOrder), null, `${key} must not refuse a ${otherKey} order`);
    }
  }
});

test("closing guest card giving leaves a signed-in donor alone", () => {
  const switches = defaultSwitches();
  switches.guestCardDonations.enabled = false;
  assert.equal(refusedBy(switches, { paymentMethod: "CARD", recurring: false, signedIn: true }), null);
  assert.equal(refusedBy(switches, guestCard), "guestCardDonations");
});

test("closing recurring giving leaves one-time giving alone, signed in or not", () => {
  const switches = defaultSwitches();
  switches.recurringDonations.enabled = false;
  for (const signedIn of [true, false]) {
    assert.equal(refusedBy(switches, { paymentMethod: "CARD", recurring: false, signedIn }), null);
  }
  assert.equal(refusedBy(switches, { paymentMethod: "CARD", recurring: true, signedIn: true }), "recurringDonations");
});

test("the payment method is matched however it is cased", () => {
  const switches = defaultSwitches();
  switches.bankTransfer.enabled = false;
  for (const method of ["BANK_TRANSFER", "bank_transfer", "Bank_Transfer"]) {
    assert.equal(refusedBy(switches, { paymentMethod: method, recurring: false, signedIn: false }), "bankTransfer");
  }
});

/* ── the gate the routes actually call ────────────────────────────────────── */

test("a closed channel answers 503 with its own code, not a generic 400", async () => {
  const { donationChannelRefusal } = load({ paypal: { enabled: false, reason: "gateway outage" } });
  const refusal = await donationChannelRefusal(request, {
    paymentMethod: "PAYPAL",
    recurring: false,
    signedIn: false,
  });
  assert.ok(refusal, "the donation is refused");
  assert.equal(refusal.status, 503, "the order is fine, the channel is closed for now");
  assert.equal(refusal.body.code, "PAYPAL_DISABLED");
  assert.match(String(refusal.body.error), /card/i, "the donor is told what still works");
});

test("the refusal is written in the donor's own language", async () => {
  const { donationChannelRefusal } = load({ bankTransfer: { enabled: false } });
  const arabic = {
    cookies: { get: (name: string) => (name === "NEXT_LOCALE" ? { value: "ar" } : undefined) },
    headers: { get: () => null },
  };
  const refusal = await donationChannelRefusal(arabic, {
    paymentMethod: "BANK_TRANSFER",
    recurring: false,
    signedIn: false,
  });
  assert.ok(refusal);
  assert.match(String(refusal.body.error), /[\u0600-\u06FF]/, "Arabic for an Arabic donor");
});

test("an open channel is not refused and costs no response", async () => {
  const { donationChannelRefusal } = load({ paypal: { enabled: false } });
  assert.equal(await donationChannelRefusal(request, guestCard), null);
});

test("a database that throws leaves every channel open", async () => {
  const { donationChannelRefusal } = load({ paypal: { enabled: false } }, { fail: "throw" });
  for (const order of [
    guestCard,
    { paymentMethod: "PAYPAL", recurring: false, signedIn: false },
    { paymentMethod: "CARD", recurring: true, signedIn: true },
  ]) {
    assert.equal(await donationChannelRefusal(request, order), null, JSON.stringify(order));
  }
});

test("a database that never answers leaves every channel open, and does not hang the donation", async () => {
  const { donationChannelRefusal } = load({ paypal: { enabled: false } }, { fail: "hang" });
  const started = Date.now();
  const refusal = await donationChannelRefusal(request, {
    paymentMethod: "PAYPAL",
    recurring: false,
    signedIn: false,
  });
  assert.equal(refusal, null, "an unanswered read must never refuse a donation");
  assert.ok(Date.now() - started < 3000, "the read gives up long before the donor does");
});

/* ── the switches are enforced everywhere a plan or a donation is created ─── */

test("every path that creates a donation or a plan consults the switches", () => {
  /* A path missing from this list is a hole: the admin closes a channel in the
     dashboard and that one route keeps taking donations through it. Each entry
     is a file that calls prisma's create for a Donation or a Subscription. */
  const paths = [
    "app/api/cart/payment/route.ts",
    "app/api/donations/route.ts",
    "app/api/ramadan/plans/route.ts",
    "app/api/stripe/intent/route.ts",
    /* The retry route clones a failed order into a fresh donation row, so it
       creates donations as surely as the checkout does. Missed on the first
       pass: without it a blocked donor keeps one door per failed order they
       ever made (vercel[bot] on PR #436). */
    "app/api/donations/[id]/retry/route.ts",
  ];
  for (const path of paths) {
    const source = readFileSync(path, "utf8");
    assert.match(source, /donationChannelRefusal/, `${path} does not check the channel switches`);
    assert.match(source, /donorBlockRefusal/, `${path} does not check the blocked donors`);
  }
});

test("every route that creates a recurring plan passes recurring, and none hard-codes false", () => {
  const recurringRoutes: Array<[string, RegExp]> = [
    // The basket: a plan cadence, or a mixed basket holding a recurring line.
    ["app/api/cart/payment/route.ts", /recurring: Boolean\(frequency\) \|\| cadences\.length > 0/],
    // Ramadan plans are always recurring.
    ["app/api/ramadan/plans/route.ts", /recurring: true/],
    // Stripe's own monthly rail.
    ["app/api/stripe/intent/route.ts", /recurring: type === "MONTHLY"/],
  ];
  for (const [path, expected] of recurringRoutes) {
    assert.match(readFileSync(path, "utf8"), expected, `${path} must report its own cadence`);
  }
});

test("the gate is loaded lazily and fails open at every call site", () => {
  for (const path of [
    "app/api/cart/payment/route.ts",
    "app/api/donations/route.ts",
    "app/api/ramadan/plans/route.ts",
    "app/api/stripe/intent/route.ts",
    "app/api/donations/[id]/retry/route.ts",
  ]) {
    const source = readFileSync(path, "utf8");
    /* Both gates are reached through a dynamic import, never a top-level one:
       they must not be on the cold-start path of a payment route. */
    for (const gate of ["feature-switches", "donor-block"]) {
      assert.match(source, new RegExp(`import\\("@/lib/site-security/${gate}"\\)`), `${path} should load ${gate} lazily`);
      assert.doesNotMatch(
        source,
        new RegExp(`^import[^\\n]*@/lib/site-security/${gate}"`, "m"),
        `${path} should not import ${gate} at the top level`,
      );
    }
    /* Both blocks must end in a catch that yields null, so a fault in this
       code can never cost a donation. */
    const guarded = source.match(/donationChannelRefusal[\s\S]{0,320}?\.catch\(\(\) => null\)/);
    const blocked = source.match(/donorBlockRefusal[\s\S]{0,320}?\.catch\(\(\) => null\)/);
    assert.ok(guarded, `${path}: the channel gate must fail open`);
    assert.ok(blocked, `${path}: the block gate must fail open`);
  }
});

test("the admin API refuses to close a channel without a reason, and is admin-only", () => {
  const source = readFileSync("app/api/admin/site-security/feature-switches/route.ts", "utf8");
  assert.equal((source.match(/requireAdminSession\(session\)/g) ?? []).length, 2, "GET and POST both");
  assert.match(source, /REASON_REQUIRED/);
  assert.match(source, /reason\.length < 3/);
  assert.match(source, /SITE_FEATURE_DISABLED/, "closing a channel is audited");
  assert.match(source, /SITE_FEATURE_ENABLED/, "re-opening one is audited too");
});

test("a card-testing run closes new recurring plans to guests, and to nobody else", async () => {
  const { donationChannelRefusal } = load(null, { attack: true });
  const refusal = await donationChannelRefusal(request, { paymentMethod: "CARD", recurring: true, signedIn: false });
  assert.equal(refusal?.status, 503);
  assert.equal(refusal?.body.code, "RECURRING_DISABLED");
  for (const order of [
    { paymentMethod: "CARD", recurring: true, signedIn: true },
    { paymentMethod: "CARD", recurring: false, signedIn: false },
    { paymentMethod: "PAYPAL", recurring: false, signedIn: false },
  ]) assert.equal(await donationChannelRefusal(request, order), null, JSON.stringify(order));
});

test("every guest card order runs the attack check, so a one-time-only run still raises the alert", async () => {
  let checks = 0;
  const { donationChannelRefusal } = load(null, { attack: true, onAttackCheck: () => { checks++; } });
  assert.equal(await donationChannelRefusal(request, { paymentMethod: "CARD", recurring: false, signedIn: false }), null);
  assert.equal(checks, 1);
  await donationChannelRefusal(request, { paymentMethod: "CARD", recurring: false, signedIn: true });
  await donationChannelRefusal(request, { paymentMethod: "BANK_TRANSFER", recurring: false, signedIn: false });
  assert.equal(checks, 1);
});
