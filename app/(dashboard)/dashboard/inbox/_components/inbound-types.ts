import type { MessageSubject } from "@/lib/messages/subjects";
import type { MessageReplyChannel } from "@/lib/messages/inbox-status";
import { dashIntl, dt } from "@/lib/dashboard/i18n";

/** One row from `GET /api/admin/messages`, after the route decodes the legacy `[SUBJECT:…]` prefix. */
export interface InboundMessage {
  id: string;
  body: string;
  subject: MessageSubject;
  locale: string;
  userId: string | null;
  guestName: string | null;
  guestEmail: string | null;
  /** "AI_CHAT" when the donation concierge filed it; null for the contact form. */
  source?: string | null;
  /** The donation the sender picked in the concierge, if any. */
  donationId?: string | null;
  /** What the giving assistant attached (donation line, chat), split off the body by the route. */
  context?: string | null;
  /** Set when the team filed the message away; such rows are only listed in the archive view. */
  archivedAt?: string | null;
  createdAt: string;

  /** Triage state  see lib/messages/inbox-status.ts. Null means "not yet". */
  readAt: string | null;
  repliedAt: string | null;
  repliedVia: MessageReplyChannel | null;
  repliedByName: string | null;

  /**
   * Resolved server-side from the message's own number, the legacy "Phone: …" body trailer, or
   * the sender's account. `phone` is what to show; `whatsapp` is E.164 digits and is null when
   * no dependable wa.me link could be built from it.
   */
  phone: string | null;
  whatsapp: string | null;

  user?: {
    id: string;
    name: string | null;
    email: string | null;
    image: string | null;
  } | null;
}

/** Counts for the status tabs, taken against the other active filters. */
export interface InboxCounts {
  all: number;
  unread: number;
  pending: number;
  replied: number;
  archived: number;
}

/** Who wrote it, resolved once so the card and the dialog cannot disagree. */
export function senderOf(m: InboundMessage) {
  const name = m.user?.name ?? m.guestName ?? null;
  const email = m.user?.email ?? m.guestEmail ?? null;
  return {
    name,
    email,
    image: m.user?.image ?? null,
    isRegistered: !!m.user,
    /** Falls back through name → email → a neutral glyph, never an empty circle. */
    initial: (name ?? email ?? dt("؟")).trim().charAt(0).toUpperCase() || dt("؟"),
    displayName: name ?? email ?? dt("زائر"),
  };
}

/* Built per call: the interface language is only known once a request renders. */
const rtf = () => new Intl.RelativeTimeFormat(dashIntl("ar"), { numeric: "auto" });
const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 24 * 3600],
  ["month", 30 * 24 * 3600],
  ["day", 24 * 3600],
  ["hour", 3600],
  ["minute", 60],
];

/**
 * "منذ ٣ أيام" instead of a bare date.
 *
 * An inbox is read by recency  whether a message arrived today or in March is the first thing
 * you want, and a formatted date makes you compute that yourself. The absolute date is still
 * available on hover and in the dialog, so nothing is lost.
 *
 * Client-only by construction (the list is fetched in the browser), so there is no
 * server/client clock mismatch to hydrate around.
 */
export function relativeTime(iso: string): string {
  const diff = (Date.parse(iso) - Date.now()) / 1000;
  const abs = Math.abs(diff);
  for (const [unit, secs] of UNITS) {
    if (abs >= secs) return rtf().format(Math.round(diff / secs), unit);
  }
  return dt("الآن");
}

export function absoluteDate(iso: string, style: "medium" | "long" = "medium"): string {
  return new Date(iso).toLocaleString(dashIntl("ar-EG"), { dateStyle: style, timeStyle: "short" });
}
