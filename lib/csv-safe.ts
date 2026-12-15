/**
 * Spreadsheet-safe CSV cells (pure; usable on the server and in the browser).
 *
 * A text cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return is run as a formula by
 * Excel/Sheets, so a donor name, chat message or ad-campaign name such as `=HYPERLINK(...)` becomes
 * an attack on whoever opens the export. Those cells get a leading apostrophe. Real numbers, and
 * strings that are plain numbers (`-12.5`), are left alone so numeric columns stay numeric.
 */
const PLAIN_NUMBER = /^-?\d+(?:\.\d+)?$/;

export function neutraliseFormula(text: string): string {
  if (!/^[=+\-@\t\r]/.test(text) || PLAIN_NUMBER.test(text)) return text;
  return `'${text}`;
}

/** One always-quoted cell (what the dashboard's marketing exports used). */
export function csvCell(value: unknown): string {
  const text = value == null ? "" : typeof value === "number" ? String(value) : neutraliseFormula(String(value));
  return `"${text.replace(/"/g, '""')}"`;
}

/** One cell quoted only when it needs to be (commas, quotes, line breaks). */
export function csvCellMinimal(value: unknown): string {
  const text = value == null ? "" : typeof value === "number" ? String(value) : neutraliseFormula(String(value));
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
