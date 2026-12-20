/**
 * What a donor is told when a channel is closed. No imports, like
 * emergency-texts.ts: the server check and the checkout banner share it.
 *
 * Every message names a way the donor can still give. A refusal that only says
 * "no" turns a switch meant to protect the site into a lost donation.
 */
import type { FeatureKey } from "./feature-switches-policy";

type Lang = "ar" | "tr" | "en" | "fr";

const TEXTS: Record<Lang, Record<FeatureKey, string>> = {
  ar: {
    recurringDonations: "التبرع الدوري متوقف مؤقتاً لإجراء تحسينات. يمكنك التبرع لمرة واحدة الآن، وتبرعاتك الدورية القائمة مستمرة كما هي.",
    guestCardDonations: "للتبرع بالبطاقة يرجى تسجيل الدخول أو إنشاء حساب أولاً. يمكنك أيضاً التبرع عبر التحويل البنكي.",
    bankTransfer: "التحويل البنكي متوقف مؤقتاً. يمكنك التبرع بالبطاقة الآن.",
    paypal: "الدفع عبر PayPal متوقف مؤقتاً. يمكنك التبرع بالبطاقة الآن.",
  },
  tr: {
    recurringDonations: "Düzenli bağış iyileştirmeler nedeniyle geçici olarak durduruldu. Şimdi tek seferlik bağış yapabilirsiniz; mevcut düzenli bağışlarınız aynen devam ediyor.",
    guestCardDonations: "Kartla bağış için lütfen önce giriş yapın veya hesap oluşturun. Dilerseniz banka havalesiyle de bağış yapabilirsiniz.",
    bankTransfer: "Banka havalesi geçici olarak kapalı. Şimdi kartla bağış yapabilirsiniz.",
    paypal: "PayPal ile ödeme geçici olarak kapalı. Şimdi kartla bağış yapabilirsiniz.",
  },
  en: {
    recurringDonations: "Recurring giving is paused for improvements. You can give once now, and your existing recurring donations continue unchanged.",
    guestCardDonations: "Please sign in or create an account to give by card. You can also give by bank transfer.",
    bankTransfer: "Bank transfer is temporarily unavailable. You can give by card now.",
    paypal: "PayPal is temporarily unavailable. You can give by card now.",
  },
  fr: {
    recurringDonations: "Les dons réguliers sont suspendus pour des améliorations. Vous pouvez faire un don ponctuel maintenant ; vos dons réguliers en cours se poursuivent normalement.",
    guestCardDonations: "Veuillez vous connecter ou créer un compte pour donner par carte. Vous pouvez aussi donner par virement bancaire.",
    bankTransfer: "Le virement bancaire est temporairement indisponible. Vous pouvez donner par carte maintenant.",
    paypal: "PayPal est temporairement indisponible. Vous pouvez donner par carte maintenant.",
  },
};

/** Arabic, Turkish, English, French; every other locale reads the English text. */
export function featureRefusalText(key: FeatureKey, locale: string | null | undefined): string {
  const l = String(locale ?? "").slice(0, 2).toLowerCase();
  const lang: Lang = l === "ar" || l === "tr" || l === "fr" ? l : "en";
  return TEXTS[lang][key];
}
