/**
 * Splits a WhatsApp template body into plain-text runs and variable placeholders, resolving each
 * placeholder against the template's own saved sample values (the same catalog the live editor
 * preview substitutes from via /api/templates/whatsapp/preview) when one is on file.
 *
 * Pulled out of the WhatsappTemplatePreview component so the substitution logic itself — which
 * placeholder maps to which sample value, and what shows when there is no sample yet — can be unit
 * tested without a React/DOM environment; the component only has to map these tokens to markup.
 */
export type PreviewVariableLike = { key: string; exampleValue?: string | null };

export type PreviewBodyToken =
  | { kind: "text"; value: string }
  | { kind: "variable"; token: string; key: string; sample: string | null };

export function tokenizePreviewBody(body: string, variables?: PreviewVariableLike[] | null): PreviewBodyToken[] {
  const byKey = new Map((variables ?? []).map((v) => [v.key, v]));
  const tokens: PreviewBodyToken[] = [];
  const regex = /\{\{\s*([\w._-]+)\s*\}\}/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(body))) {
    if (match.index > last) tokens.push({ kind: "text", value: body.slice(last, match.index) });
    const token = match[0];
    const key = match[1];
    const sample = byKey.get(key)?.exampleValue?.trim() || null;
    tokens.push({ kind: "variable", token, key, sample });
    last = match.index + token.length;
  }
  if (last < body.length) tokens.push({ kind: "text", value: body.slice(last) });
  return tokens;
}
