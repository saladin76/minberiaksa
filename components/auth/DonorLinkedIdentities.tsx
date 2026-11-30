"use client";
import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { localeDirection } from "@/lib/locales";
import DonorCodeLogin from "./DonorCodeLogin";

type Identity = { id: string; channel: string; contact: string };
export default function DonorLinkedIdentities() {
  const dir = localeDirection(useLocale());
  const t = useTranslations("Navbar.donorLogin");
  const [data, setData] = useState<{ identities: Identity[]; primaryEmail: string | null }>({ identities: [], primaryEmail: null });
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/users/me/login-identities", { cache: "no-store" });
      if (!response.ok) throw new Error();
      setData(await response.json()); setError("");
    } catch { setError(t("loadFailed")); }
  }, [t]);
  useEffect(() => { void load(); }, [load]);
  async function primary(identityId: string) {
    try {
      const response = await fetch("/api/users/me/login-identities", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ identityId }) });
      if (!response.ok) throw new Error();
      await load();
      window.location.reload();
    } catch { setError(t("primaryFailed")); }
  }
  return <section id="linked-login-identities" className="mx-auto my-6 w-full max-w-5xl rounded-2xl border bg-white p-5" dir={dir}>
    <h2 className="mb-3 text-lg font-bold">{t("linkedTitle")}</h2>
    {data.identities.map(item => <div key={item.id} className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-gray-50 p-3">
      <span dir="ltr">{item.channel === "WHATSAPP" ? "WhatsApp: " : ""}{item.contact}</span>
      {item.channel === "EMAIL" && (item.contact === data.primaryEmail ? <span>{t("primaryEmail")}</span> : <button type="button" onClick={() => void primary(item.id)} className="text-sm underline">{t("setPrimary")}</button>)}
    </div>)}
    <p role="status">{error}</p>
    <DonorCodeLogin link onDone={() => window.location.reload()} />
  </section>;
}
