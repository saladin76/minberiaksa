import { dt } from "@/lib/dashboard/i18n";
import type { MessageReason, MessageState } from "@/lib/dashboard/donor-file-messages";

/** The donor file's words for a message row. Getters, so the dashboard language is read when shown. */
export const CHANNEL_LABEL: Record<string, string> = {
  get WHATSAPP() { return dt("واتساب"); },
  get EMAIL() { return dt("البريد"); },
  SMS: "SMS",
};

export const STATE_LABEL: Record<MessageState, string> = {
  get arrived() { return dt("وصلت"); },
  get sent() { return dt("أُرسلت ولم يتأكد الوصول"); },
  get failed() { return dt("لم تصل"); },
  get skipped() { return dt("لم تُرسل"); },
  get pending() { return dt("قيد الإرسال"); },
};

export const STATE_TONE: Record<MessageState, string> = {
  arrived: "bg-emerald-50 text-emerald-800 border-emerald-200",
  sent: "bg-sky-50 text-sky-800 border-sky-200",
  failed: "bg-red-50 text-red-800 border-red-200",
  skipped: "bg-amber-50 text-amber-900 border-amber-200",
  pending: "bg-slate-50 text-slate-700 border-slate-200",
};

/** The finer status inside "arrived", when the provider told us more. */
export const STATUS_DETAIL: Record<string, string> = {
  get READ() { return dt("قُرئت"); },
  get OPENED() { return dt("فُتحت"); },
  get CLICKED() { return dt("ضغط الرابط"); },
  get REPLIED() { return dt("ردّ عليها"); },
};

export const REASON_LABEL: Record<MessageReason, string> = {
  get marketingLimit() { return dt("واتساب حدّ من الرسائل التسويقية لهذا الرقم"); },
  get noWhatsapp() { return dt("الرقم لا يستقبل واتساب"); },
  get outsideWindow() { return dt("خارج نافذة 24 ساعة ويحتاج قالبًا معتمدًا"); },
  get cooldown() { return dt("فترة تهدئة بين الرسائل التسويقية"); },
  get optInRequired() { return dt("لم يوافق المتبرع على رسائل واتساب التسويقية"); },
  get optedOut() { return dt("المتبرع أوقف هذه الرسائل"); },
  get doNotContact() { return dt("المتبرع طلب عدم التواصل"); },
  get bounced() { return dt("البريد مرتجع"); },
  get templateProblem() { return dt("مشكلة في قالب الرسالة"); },
  get other() { return dt("سبب آخر"); },
};

export const EVENT_LABEL: Record<string, string> = {
  get DONATION_PAID() { return dt("إشعار نجاح التبرع"); },
  get DONATION_FAILED() { return dt("إشعار تعثّر الدفع"); },
  get FIRST_DONATION() { return dt("ترحيب أول تبرع"); },
  get USER_REGISTERED() { return dt("ترحيب التسجيل"); },
  get SUBSCRIPTION_CREATED() { return dt("تأكيد الاشتراك"); },
  get SUBSCRIPTION_PAYMENT() { return dt("إشعار دفعة الاشتراك"); },
  get SUBSCRIPTION_CANCELLED() { return dt("إشعار إلغاء الاشتراك"); },
  get DONATION_LAPSED() { return dt("تذكير بالتبرع"); },
};

/** Dates in the donor file: Latin digits, Istanbul time, the same everywhere on the page. */
export function fileDate(value: string | Date | null | undefined, withTime = false): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  const text = date.toLocaleString("en-GB", {
    day: "2-digit", month: "short", year: "numeric", timeZone: "Europe/Istanbul",
    ...(withTime ? { hour: "2-digit", minute: "2-digit", hour12: false } : {}),
  });
  // Held left-to-right wherever it lands: inside Arabic text "07 Dec 2026" was drawn as "Dec 2026 07".
  return `\u2066${text}\u2069`;
}
