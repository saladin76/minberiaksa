/**
 * A WhatsApp message as the recipient sees it: *bold*, _italic_, ~strike~, ```mono``` and links that can be pressed.
 * Pure: text in, segments out; the dashboard draws them, and nothing here builds HTML.
 */
export type RichSegment = { text: string; bold?: true; italic?: true; strike?: true; mono?: true; href?: string };

const URL = /https?:\/\/[^\s<>"'`]+/g;
// A marker opens after a start, a space or punctuation and closes before an end, a space or punctuation, as WhatsApp reads it.
const MARK = /(^|[\s([{'"«،؛:.!؟?-])(```[\s\S]+?```|\*[^\s*](?:[^*\n]*[^\s*])?\*|_[^\s_](?:[^_\n]*[^\s_])?_|~[^\s~](?:[^~\n]*[^\s~])?~)(?=$|[\s)\]}'"»،؛:.,!؟?-])/g;

function marks(text: string): RichSegment[] {
  const out: RichSegment[] = [];
  let last = 0;
  for (const m of text.matchAll(MARK)) {
    const start = (m.index ?? 0) + m[1].length, token = m[2];
    if (start > last) out.push({ text: text.slice(last, start) });
    if (token.startsWith("```")) out.push({ text: token.slice(3, -3), mono: true });
    else if (token[0] === "*") out.push({ text: token.slice(1, -1), bold: true });
    else if (token[0] === "_") out.push({ text: token.slice(1, -1), italic: true });
    else out.push({ text: token.slice(1, -1), strike: true });
    last = start + token.length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

export function whatsappRichText(text: string | null | undefined): RichSegment[] {
  const source = String(text ?? "");
  const out: RichSegment[] = [];
  let last = 0;
  for (const m of source.matchAll(URL)) {
    const at = m.index ?? 0;
    // A full stop or bracket that ends the sentence is not part of the address.
    const url = m[0].replace(/[.,!?؟،؛:)\]}»*_~]+$/u, "");
    if (!url || !/^https?:\/\/[^/]+\.[^/]/.test(url)) continue;
    if (at > last) out.push(...marks(source.slice(last, at)));
    out.push({ text: url, href: url });
    last = at + url.length;
  }
  if (last < source.length) out.push(...marks(source.slice(last)));
  return out;
}
