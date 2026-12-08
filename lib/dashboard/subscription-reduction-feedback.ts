import { dt } from "./i18n";
import type { ReductionBlockReason } from "../donations/subscription-reduction-policy";

export function reductionBlockMessage(reason: ReductionBlockReason | null): string {
  switch (reason) {
    case "RETRY_PENDING": return dt("الخاصية تعمل، لكن على هذا الاشتراك محاولة خصم لم تنجح بعد. يصبح التخفيض متاحًا بعد نجاح الخصم أو انتهاء المحاولات؛ طلب المتبرع محفوظ إلى ذلك الحين.");
    case "BILLING_IN_PROGRESS": return dt("تجري معالجة تحصيل لهذا الاشتراك. انتظر ظهور نتيجته ثم حدّث الحالة؛ لم يُنفّذ التخفيض.");
    case "RECONCILIATION_REQUIRED": return dt("يوجد تغيير يحتاج مطابقة مع مزوّد الدفع. راجع نتيجته قبل أي محاولة جديدة؛ لا تُكرر التخفيض قبل التحقق.");
    case "SCHEDULE_MISSING": return dt("موعد التحصيل غير محدد أو غير صالح. راجع جدولة الاشتراك قبل التخفيض؛ لم يُنفّذ التخفيض.");
    case "PLAN_INACTIVE": return dt("يمكن تخفيض الاشتراكات النشطة أو المتوقفة مؤقتًا فقط. حدّث الحالة لمراجعة الاشتراك.");
    default: return dt("الخاصية تعمل، لكن موعد الخصم قريب جدًا الآن (أقل من 24 ساعة، أو ساعة للاشتراك اليومي). نفّذ التخفيض بعد مرور الخصم القادم؛ طلب المتبرع محفوظ إلى ذلك الحين.");
  }
}

/** Unknown server prose must not leak as untranslated instructions or imply success. */
export function reductionErrorMessage(code: unknown, reason?: ReductionBlockReason | null): string {
  switch (code) {
    case "RAMADAN_SCHEDULE": return dt("هذه جدولة رمضان: مبالغها هي أيامها المختارة، ولا تُخفَّض من هنا. يمكن إيقافها أو إلغاؤها.");
    case "BILLING_WINDOW_LOCKED": return reductionBlockMessage(reason ?? null);
    case "RECONCILE_REQUIRED": return reductionBlockMessage("RECONCILIATION_REQUIRED");
    case "DONOR_REQUEST_MISMATCH": return dt("طلب المتبرع غير صالح لهذا الاشتراك أو لهذا المبلغ.");
    case "PLAN_CHANGED_CONCURRENTLY": return dt("تغيّر الاشتراك أثناء المراجعة. حدّث حالته وراجع المبلغ والطلب قبل التأكيد مجددًا.");
    default: return dt("تعذّر التخفيض. لم يُؤكّد تنفيذ التغيير؛ حدّث حالة الاشتراك وراجع النتيجة قبل إعادة المحاولة.");
  }
}
