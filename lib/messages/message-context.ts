/**
 * A message filed by the giving assistant carries its context inside the body, after a
 * "— Context" line: the donation it is about and the chat that led to it. Shown raw, the inbox
 * card opened with "Donation 6931…" instead of what the visitor asked (dashboard review, 2026-12-07).
 * Dependency-free, so the list route, the single-message route and the tests share one definition.
 */
export function splitMessageContext(body: string): { body: string; context: string | null } {
  const text = String(body ?? "");
  const at = text.search(/\n\s*\n— Context[^\n]*\n/);
  if (at < 0) return { body: text, context: null };
  const context = text.slice(at).replace(/^\s*— Context[^\n]*\n/, "").trim();
  return { body: text.slice(0, at).trim(), context: context || null };
}
