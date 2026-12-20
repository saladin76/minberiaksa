/**
 * What a blocked donor is told. No imports, like the other texts in this folder.
 *
 * Deliberately says neither "you are blocked" nor which detail matched. An
 * abuser who learns that their e-mail is the recognised one simply uses another;
 * a donor blocked by mistake needs a way to reach a person, and gets one.
 */
type Lang = "ar" | "tr" | "en" | "fr";

const TEXTS: Record<Lang, string> = {
  ar: "تعذّر إتمام هذا التبرع. إذا كنت تعتقد أن هناك خطأ، يرجى التواصل معنا وسنساعدك.",
  tr: "Bu bağış tamamlanamadı. Bir hata olduğunu düşünüyorsanız lütfen bizimle iletişime geçin, yardımcı olalım.",
  en: "This donation could not be completed. If you think this is a mistake, please contact us and we will help.",
  fr: "Ce don n'a pas pu être finalisé. Si vous pensez qu'il s'agit d'une erreur, contactez-nous et nous vous aiderons.",
};

/** Arabic, Turkish, English, French; every other locale reads the English text. */
export function blockRefusalText(locale: string | null | undefined): string {
  const l = String(locale ?? "").slice(0, 2).toLowerCase();
  return TEXTS[l === "ar" || l === "tr" || l === "fr" ? (l as Lang) : "en"];
}
