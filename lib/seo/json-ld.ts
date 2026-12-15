/**
 * Serialise structured data for a `<script type="application/ld+json">` element.
 *
 * `JSON.stringify` leaves `<` alone, so a value containing `</script><script>…` (a blog title, a
 * FAQ answer, a project name typed in the dashboard) would end the element and run. Escaping `<`,
 * `>` and `&` keeps the JSON identical for crawlers, and U+2028/2029 are escaped for old parsers.
 */
export function jsonLdString(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}
