import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import ts from "typescript";

/**
 * Blocking a donor by hand.
 *
 * The block exists because blocking the account alone is theatre — the same
 * person checks out as a guest with the same e-mail and nothing stops them. So
 * the tests that matter here are the guest ones: a block that only catches the
 * signed-in case has not done its job.
 *
 * The other half is restraint. A block must not catch anyone else, must not
 * fire when the list cannot be read, and must not tell the person which of
 * their details was recognised.
 */

type Module = {
  isDonorBlocked: (who: { userId?: string | null; email?: unknown; phone?: unknown }) => Promise<boolean>;
  donorBlockRefusal: (
    request: unknown,
    who: { userId?: string | null; email?: unknown; phone?: unknown },
  ) => Promise<{ status: number; body: Record<string, unknown> } | null>;
  blockDonor: (input: Record<string, unknown>) => Promise<Record<string, unknown>>;
  clearDonorBlockCache: () => void;
};

const SECRET = "y".repeat(32);
const hash = (type: "email" | "phone", value: string) =>
  createHmac("sha256", SECRET).update(`mdb:${type}:${value}`).digest("hex").slice(0, 40);

const written: Record<string, unknown>[] = [];
const reads: Record<string, unknown>[] = [];

function load(rows: Record<string, unknown>[], options: { fail?: "throw" | "hang" } = {}): Module {
  written.length = 0;
  reads.length = 0;
  const loaded = { exports: {} as Module };
  const code = ts.transpileModule(readFileSync("lib/site-security/donor-block.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const runCommandRaw = async (cmd: Record<string, unknown>) => {
    if (cmd.find === "DonorBlock") {
      reads.push(cmd);
      if (options.fail === "throw") throw new Error("MONGO_DOWN");
      if (options.fail === "hang") await new Promise((resolve) => setTimeout(resolve, 5000));
      return { cursor: { firstBatch: rows } };
    }
    written.push(cmd);
    return { ok: 1 };
  };

  const dependencies: Record<string, unknown> = {
    "server-only": {},
    "node:crypto": require("node:crypto"),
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
    "@/lib/site-security/donation-guard-policy": require("../../lib/site-security/donation-guard-policy"),
    "./donor-block-texts": require("../../lib/site-security/donor-block-texts"),
    "./emergency-texts": require("../../lib/site-security/emergency-texts"),
  };

  new vm.Script(code).runInNewContext({
    module: loaded,
    exports: loaded.exports,
    console: { error: () => {} },
    process: { env: { DONATION_ABUSE_HASH_SECRET: SECRET } },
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

const USER = "a".repeat(24);
const OTHER = "b".repeat(24);
const request = { cookies: { get: () => undefined }, headers: { get: () => null } };

/** One blocked donor: the account, their e-mail and their phone. */
const blockedRow = {
  _id: `u:${USER}`,
  userId: USER,
  emailHash: hash("email", "abuser@example.org"),
  phoneHash: hash("phone", "905551112233"),
  emailHint: "…ple.org",
  phoneHint: "…2233",
  reason: "card testing",
  blockedBy: "admin@example.org",
  blockedAt: new Date().toISOString(),
};

/* ── who is caught ────────────────────────────────────────────────────────── */

test("the blocked donor is caught while signed in", async () => {
  const { isDonorBlocked } = load([blockedRow]);
  assert.equal(await isDonorBlocked({ userId: USER }), true);
});

test("the same person is caught checking out as a guest on the same e-mail", async () => {
  const { isDonorBlocked } = load([blockedRow]);
  assert.equal(await isDonorBlocked({ userId: null, email: "abuser@example.org" }), true);
});

test("and on the same phone, however the number is typed", async () => {
  const { isDonorBlocked } = load([blockedRow]);
  for (const typed of ["905551112233", "+90 555 111 22 33", "0090-555-111-2233"]) {
    assert.equal(await isDonorBlocked({ userId: null, phone: typed }), true, typed);
  }
});

test("the e-mail matches whatever the casing and spacing", async () => {
  const { isDonorBlocked } = load([blockedRow]);
  for (const typed of ["ABUSER@Example.ORG", "  abuser@example.org  "]) {
    assert.equal(await isDonorBlocked({ userId: null, email: typed }), true, typed);
  }
});

/* ── who is not ───────────────────────────────────────────────────────────── */

test("everybody else gives normally", async () => {
  const { isDonorBlocked } = load([blockedRow]);
  assert.equal(await isDonorBlocked({ userId: OTHER }), false);
  assert.equal(await isDonorBlocked({ userId: null, email: "someone@example.org" }), false);
  assert.equal(await isDonorBlocked({ userId: null, phone: "905559998877" }), false);
  assert.equal(await isDonorBlocked({ userId: null }), false);
});

test("an empty list blocks nobody", async () => {
  const { isDonorBlocked } = load([]);
  assert.equal(await isDonorBlocked({ userId: USER, email: "abuser@example.org" }), false);
});

test("a database that throws blocks nobody", async () => {
  const { isDonorBlocked } = load([blockedRow], { fail: "throw" });
  assert.equal(await isDonorBlocked({ userId: USER }), false, "an unreadable list must not refuse donations");
});

test("a database that never answers blocks nobody, and does not hang the donation", async () => {
  const { isDonorBlocked } = load([blockedRow], { fail: "hang" });
  const started = Date.now();
  assert.equal(await isDonorBlocked({ userId: USER }), false);
  assert.ok(Date.now() - started < 3000, "the read gives up long before the donor does");
});

test("a row with no hashes at all catches nobody by accident", async () => {
  const { isDonorBlocked } = load([{ _id: "u:x", userId: null, emailHash: null, phoneHash: null, reason: "", blockedBy: "", blockedAt: "" }]);
  assert.equal(await isDonorBlocked({ userId: USER, email: "abuser@example.org", phone: "905551112233" }), false);
});

test("the whole list is read, not MongoDB's first 101 documents", async () => {
  /* `find` hands back a cursor whose first batch is 101 documents by default,
     and this code reads that batch and never asks for more. Without the two
     options below, block number 102 would be stored, reported as saved, and
     silently never enforced. */
  const { isDonorBlocked } = load([blockedRow]);
  await isDonorBlocked({ userId: USER });
  const find = reads[0];
  assert.equal(find.singleBatch, true, "one batch, and the cursor closed");
  assert.ok(Number(find.batchSize) >= Number(find.limit), "the batch must be able to hold the whole limit");
});

test("a list far past one batch is all enforced", async () => {
  const many = Array.from({ length: 300 }, (_, i) => ({
    ...blockedRow,
    _id: `u:${String(i).padStart(24, "0")}`,
    userId: String(i).padStart(24, "0"),
    emailHash: hash("email", `abuser${i}@example.org`),
    phoneHash: null,
  }));
  const { isDonorBlocked } = load(many);
  for (const i of [0, 100, 101, 150, 299]) {
    assert.equal(await isDonorBlocked({ userId: String(i).padStart(24, "0") }), true, `block #${i}`);
    assert.equal(await isDonorBlocked({ email: `abuser${i}@example.org` }), true, `block #${i} as a guest`);
  }
});

/* ── what the donor is told ───────────────────────────────────────────────── */

test("a blocked donor gets 403 and a way to reach a person, not a lecture", async () => {
  const { donorBlockRefusal } = load([blockedRow]);
  const refusal = await donorBlockRefusal(request, { userId: USER });
  assert.ok(refusal);
  assert.equal(refusal.status, 403);
  assert.equal(refusal.body.code, "DONOR_BLOCKED");
  const text = String(refusal.body.error);
  assert.match(text, /contact us/i, "a donor blocked by mistake is told how to reach us");
  assert.doesNotMatch(text, /block/i, "never tells them they are blocked");
  assert.doesNotMatch(text, /e-?mail|phone/i, "never says which detail was recognised");
});

test("the refusal is written in the donor's own language", async () => {
  const { donorBlockRefusal } = load([blockedRow]);
  const arabic = {
    cookies: { get: (name: string) => (name === "NEXT_LOCALE" ? { value: "ar" } : undefined) },
    headers: { get: () => null },
  };
  const refusal = await donorBlockRefusal(arabic, { userId: USER });
  assert.ok(refusal);
  assert.match(String(refusal.body.error), /[\u0600-\u06FF]/);
});

test("an unblocked donor passes without a response", async () => {
  const { donorBlockRefusal } = load([blockedRow]);
  assert.equal(await donorBlockRefusal(request, { userId: OTHER }), null);
});

/* ── writing a block ──────────────────────────────────────────────────────── */

test("a block stores hashes and a short hint, never the address itself", async () => {
  const { blockDonor } = load([]);
  const row = await blockDonor({
    userId: USER,
    email: "abuser@example.org",
    phone: "+90 555 111 22 33",
    reason: "card testing",
    blockedBy: "admin@example.org",
  });
  const update = written.find((cmd) => cmd.update === "DonorBlock");
  assert.ok(update, "the block is written");
  const stored = JSON.stringify(update);
  assert.doesNotMatch(stored, /abuser@example\.org/, "the raw e-mail is never stored");
  assert.doesNotMatch(stored, /5551112233/, "nor the raw number");
  assert.match(stored, new RegExp(hash("email", "abuser@example.org")));
  assert.match(stored, new RegExp(hash("phone", "905551112233")));
  assert.equal(row.emailHint, "…mple.org", "enough to recognise the row, not a second copy of the address");
  assert.equal(row.phoneHint, "…2233");
});

test("a block needs a reason and something to block", async () => {
  const { blockDonor } = load([]);
  await assert.rejects(
    () => blockDonor({ userId: USER, reason: "x", blockedBy: "admin" }),
    /REASON_REQUIRED/,
  );
  await assert.rejects(
    () => blockDonor({ userId: null, reason: "a good reason", blockedBy: "admin" }),
    /NOTHING_TO_BLOCK/,
  );
});

/* ── the wiring around it ─────────────────────────────────────────────────── */

test("the admin API is admin-only, needs a reason, audits both acts, and spares staff", () => {
  const source = readFileSync("app/api/admin/site-security/donor-block/route.ts", "utf8");
  assert.equal((source.match(/requireAdminSession\(session\)/g) ?? []).length, 3, "GET, POST and DELETE");
  assert.match(source, /REASON_REQUIRED/);
  assert.match(source, /DONOR_BLOCKED/, "blocking is audited");
  assert.match(source, /DONOR_UNBLOCKED/, "unblocking is audited");
  assert.match(source, /role !== "DONOR"/, "an admin or staff account cannot be blocked from a donor card");
});

test("the e-mail and phone that get blocked are read from the record, not taken from the request", () => {
  /* Otherwise the dashboard would be a way to block any address somebody typed,
     whether or not it belongs to the donor whose card is open. */
  const source = readFileSync("app/api/admin/site-security/donor-block/route.ts", "utf8");
  assert.match(source, /email = donor\.email/);
  assert.match(source, /phone = donor\.phone/);
});

test("the donor card offers the block, and only to an admin looking at a donor", () => {
  const source = readFileSync("components/dashboard/ViewUserProfileDialog.tsx", "utf8");
  assert.match(source, /viewerIsAdmin && user\?\.role === "DONOR"/, "staff must not see it, and nor must a staff card");
  assert.match(source, /DonorBlockPopover/);
  assert.match(source, /site-security\/donor-block\?userId=/, "the card asks about one donor, not the whole list");
});

test("the block's limits are spelled out where it is used", () => {
  /* An admin who thinks a block cancels a recurring plan would stop watching a
     plan that is still charging. The copy has to say so. */
  const source = readFileSync("components/dashboard/ViewUserProfileDialog.tsx", "utf8");
  const copy = source.match(/dt\("يمنع أي تبرع جديد[^"]+"\)/)?.[0] ?? "";
  assert.match(copy, /كزائر/, "says a guest checkout is caught too");
  assert.match(copy, /لا يمنع تسجيل الدخول/, "says sign-in is untouched");
  assert.match(copy, /لا يلغي التبرعات الدورية/, "says existing plans keep running");
});

test("the dashboard texts are translated into English and Turkish", () => {
  const source = readFileSync("components/dashboard/ViewUserProfileDialog.tsx", "utf8");
  for (const lang of ["en", "tr"]) {
    const catalog = JSON.parse(readFileSync(`lib/dashboard/i18n/catalog/${lang}.json`, "utf8")) as Record<string, string>;
    for (const match of source.matchAll(/dt\("([^"]+)"/g)) {
      assert.ok(catalog[match[1]], `${lang}: ${match[1]}`);
    }
  }
});
