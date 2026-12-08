/**
 * How the donor file reads a message row: did it arrive, and if not, why — in words the team can act on.
 * Pure (no database, no aliases) so the same reading serves the contact status, the donation rows and the tests.
 */
export type MessageState = "arrived" | "sent" | "failed" | "skipped" | "pending";

const ARRIVED = new Set(["DELIVERED", "READ", "OPENED", "CLICKED", "REPLIED"]);
const SENT = new Set(["SENT", "SENT_TO_PROVIDER"]);
const FAILED = new Set(["FAILED", "BOUNCED"]);
const SKIPPED = new Set(["SKIPPED", "CANCELLED", "UNSUBSCRIBED"]);

export function messageState(status: string | null | undefined): MessageState {
  const value = String(status ?? "").toUpperCase();
  if (ARRIVED.has(value)) return "arrived";
  if (SENT.has(value)) return "sent";
  if (FAILED.has(value)) return "failed";
  if (SKIPPED.has(value)) return "skipped";
  return "pending";
}

export type MessageReason =
  | "marketingLimit" | "noWhatsapp" | "outsideWindow" | "cooldown" | "optInRequired" | "optedOut"
  | "doNotContact" | "bounced" | "templateProblem" | "other";

/** The provider's code or our own skip marker, read as one of a few causes; `other` keeps the raw text beside it. */
export function messageReason(error: string | null | undefined): MessageReason | null {
  const text = String(error ?? "").trim();
  if (!text) return null;
  if (/131049|healthy ecosystem/i.test(text)) return "marketingLimit";
  if (/131026|not a valid whatsapp|undeliverable/i.test(text)) return "noWhatsapp";
  if (/131047|re-?engagement|24.?hour/i.test(text)) return "outsideWindow";
  if (/COOLDOWN/i.test(text)) return "cooldown";
  if (/OPT_IN_REQUIRED/i.test(text)) return "optInRequired";
  if (/DO_NOT_CONTACT/i.test(text)) return "doNotContact";
  if (/UNSUBSCRIB|OPTED_OUT|OPT_OUT|SUPPRESS/i.test(text)) return "optedOut";
  if (/bounce/i.test(text)) return "bounced";
  if (/13200\d|template/i.test(text)) return "templateProblem";
  return "other";
}

export type RecentMessage = { status: string; errorMessage?: string | null };

/**
 * One channel's recent record as the file states it: reaching the donor, partly, or not at all.
 * Skipped rows are our own decision (cooldown, no consent), not a delivery failure, so they are counted apart.
 */
export function channelHealth(rows: readonly RecentMessage[]): {
  state: "ok" | "partial" | "blocked" | "unknown"; arrived: number; failed: number; skipped: number; reason: MessageReason | null;
} {
  let arrived = 0, failed = 0, skipped = 0, sent = 0;
  let reason: MessageReason | null = null;
  for (const row of rows) {
    const state = messageState(row.status);
    if (state === "arrived") arrived += 1;
    else if (state === "sent") sent += 1;
    else if (state === "skipped") skipped += 1;
    else if (state === "failed") { failed += 1; reason ??= messageReason(row.errorMessage); }
  }
  const state = failed === 0 ? (arrived + sent > 0 ? "ok" : "unknown") : arrived > 0 ? "partial" : "blocked";
  return { state, arrived, failed, skipped, reason };
}

export type DonationMessage = {
  id: string; channel: string; status: string; state: MessageState; event: string | null;
  templateName: string | null; at: string | null; error: string | null; reason: MessageReason | null;
};

type RawRow = {
  id: string; channel: string; status: string; templateName?: string | null; errorMessage?: string | null;
  providerMessageId?: string | null; createdAt?: string | null; donationId?: string | null; event?: string | null;
};

/**
 * Message rows grouped by the donation they were about. The older log and the delivery log can both hold
 * the same send (same provider id); the delivery row wins because it carries the delivery receipts.
 */
export function groupMessagesByDonation(deliveries: readonly RawRow[], legacy: readonly RawRow[]): Map<string, DonationMessage[]> {
  const seen = new Set(deliveries.map((row) => row.providerMessageId).filter((value): value is string => Boolean(value)));
  const out = new Map<string, DonationMessage[]>();
  for (const row of [...deliveries, ...legacy.filter((item) => !item.providerMessageId || !seen.has(item.providerMessageId))]) {
    if (!row.donationId) continue;
    const state = messageState(row.status);
    const entry: DonationMessage = {
      id: row.id, channel: row.channel, status: row.status, state, event: row.event ?? null,
      templateName: row.templateName ?? null, at: row.createdAt ?? null,
      error: state === "failed" || state === "skipped" ? row.errorMessage ?? null : null,
      reason: state === "failed" || state === "skipped" ? messageReason(row.errorMessage) : null,
    };
    out.set(row.donationId, [...(out.get(row.donationId) ?? []), entry]);
  }
  for (const list of out.values()) list.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  return out;
}
