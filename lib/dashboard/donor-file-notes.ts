/** A note is plain text: trimmed, runs of blank lines collapsed, capped so one paste cannot swamp the file. */
export const DONOR_NOTE_MAX = 2000;
export function cleanDonorNote(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return text ? text.slice(0, DONOR_NOTE_MAX) : null;
}
