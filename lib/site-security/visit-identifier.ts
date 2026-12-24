/**
 * Whether an order carries the visit identifier our own pages always send
 * (`getOrCreateSessionId` in lib/attribution/client-payload.ts).
 *
 * The bot of 2026-12-24 posted straight to the API and sent none in 38 attempts
 * out of 38; of the 404 card payments that had settled before it, 403 had one.
 * It is not proof of a person, since a bot can invent a value. It is a cheap first
 * filter, and it also hands the donation guard a device to count.
 */
export function hasVisitIdentifier(attribution: unknown): boolean {
  if (!attribution || typeof attribution !== "object" || Array.isArray(attribution)) return false;
  const id = (attribution as Record<string, unknown>).session_id;
  return typeof id === "string" && id.trim().length >= 8;
}
