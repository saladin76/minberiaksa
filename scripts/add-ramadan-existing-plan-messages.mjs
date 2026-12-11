#!/usr/bin/env node
/**
 * Adds two keys to the `ramadan` namespace in every locale file, for the
 * screen a signed-in donor sees when they already have a confirmed Ramadan
 * plan: the page must show THEIR real total and day count, never the
 * calendar's default pre-filled amounts (owner, 2026-12-11  a donor whose
 * real plan is $800 was seeing a $2,000 default on the page).
 *
 * `existingPlanCta` is not added here: that screen reuses the existing
 * `successCta` key ("View my schedule" / profile subscriptions tab).
 *
 * Idempotent: re-running overwrites just these two keys.
 *   node scripts/add-ramadan-existing-plan-messages.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";

const MESSAGES = {
  ar: { existingPlanTitle: "لديك بالفعل جدولة رمضان نشطة", existingPlanBody: "جدولتك بقيمة {total} على مدى {days} يومًا. يمكنك مراجعتها وتعديلها من حسابك." },
  en: { existingPlanTitle: "You already have an active Ramadan schedule", existingPlanBody: "Your schedule is {total} over {days} days. You can review and change it from your account." },
  tr: { existingPlanTitle: "Zaten aktif bir Ramazan planınız var", existingPlanBody: "Planınız {days} gün süresince toplam {total}. Hesabınızdan inceleyip düzenleyebilirsiniz." },
  da: { existingPlanTitle: "Du har allerede en aktiv ramadan-plan", existingPlanBody: "Din plan er på {total} fordelt over {days} dage. Du kan se og ændre den fra din konto." },
  de: { existingPlanTitle: "Sie haben bereits einen aktiven Ramadan-Spendenplan", existingPlanBody: "Ihr Plan umfasst {total} über {days} Tage. Sie können ihn in Ihrem Konto ansehen und ändern." },
  es: { existingPlanTitle: "Ya tienes un plan de Ramadán activo", existingPlanBody: "Tu plan es de {total} repartido en {days} días. Puedes verlo y modificarlo desde tu cuenta." },
  fr: { existingPlanTitle: "Vous avez déjà un plan de Ramadan actif", existingPlanBody: "Votre plan est de {total} réparti sur {days} jours. Vous pouvez le consulter et le modifier depuis votre compte." },
  hi: { existingPlanTitle: "आपके पास पहले से एक सक्रिय रमज़ान योजना है", existingPlanBody: "आपकी योजना {days} दिनों में कुल {total} की है। आप इसे अपने खाते से देख और बदल सकते हैं।" },
  id: { existingPlanTitle: "Anda sudah memiliki jadwal Ramadan yang aktif", existingPlanBody: "Jadwal Anda senilai {total} selama {days} hari. Anda dapat melihat dan mengubahnya dari akun Anda." },
  it: { existingPlanTitle: "Hai già un piano per il Ramadan attivo", existingPlanBody: "Il tuo piano è di {total} distribuito su {days} giorni. Puoi vederlo e modificarlo dal tuo account." },
  ja: { existingPlanTitle: "すでに有効なラマダーンの予定があります", existingPlanBody: "{days}日間で合計{total}の予定です。アカウントから確認・変更できます。" },
  ms: { existingPlanTitle: "Anda sudah mempunyai jadual Ramadan yang aktif", existingPlanBody: "Jadual anda bernilai {total} sepanjang {days} hari. Anda boleh menyemak dan mengubahnya dari akaun anda." },
  nl: { existingPlanTitle: "U heeft al een actief Ramadan-schema", existingPlanBody: "Uw schema is {total} verspreid over {days} dagen. U kunt het bekijken en wijzigen via uw account." },
  no: { existingPlanTitle: "Du har allerede en aktiv Ramadan-plan", existingPlanBody: "Planen din er på {total} fordelt over {days} dager. Du kan se og endre den fra kontoen din." },
  pt: { existingPlanTitle: "Você já tem um plano de Ramadã ativo", existingPlanBody: "Seu plano é de {total} distribuído em {days} dias. Você pode ver e alterar pela sua conta." },
  sq: { existingPlanTitle: "Tashmë keni një plan aktiv për Ramazanin", existingPlanBody: "Plani juaj është {total} i shpërndarë në {days} ditë. Mund ta shikoni dhe ndryshoni nga llogaria juaj." },
  sv: { existingPlanTitle: "Du har redan en aktiv Ramadan-plan", existingPlanBody: "Din plan är på {total} fördelat över {days} dagar. Du kan se och ändra den från ditt konto." },
  ur: { existingPlanTitle: "آپ کے پاس پہلے سے ایک فعال رمضان شیڈول ہے", existingPlanBody: "آپ کا شیڈول {days} دنوں میں {total} کا ہے۔ آپ اسے اپنے اکاؤنٹ سے دیکھ اور تبدیل کر سکتے ہیں۔" },
  zh: { existingPlanTitle: "您已经有一个有效的斋月计划", existingPlanBody: "您的计划为{total}，分{days}天扣款。您可以在账户中查看和修改。" },
};

const DIR = "i18n/messages";
for (const [locale, keys] of Object.entries(MESSAGES)) {
  const path = `${DIR}/${locale}.json`;
  const data = JSON.parse(readFileSync(path, "utf8"));
  if (!data.ramadan) throw new Error(`${path}: no "ramadan" namespace found`);
  Object.assign(data.ramadan, keys);
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
  console.log(`[ramadan-i18n] ${locale}: existingPlanTitle, existingPlanBody`);
}
