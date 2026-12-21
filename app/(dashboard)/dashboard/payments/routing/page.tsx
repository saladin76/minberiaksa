import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { Route } from "lucide-react";
import Link from "next/link";
import { authOptions } from "@/app/api/auth/[...nextauth]/options";
import { PageHeader } from "@/components/dashboard/PageHeader";
import { dt } from "@/lib/dashboard/i18n";
import { DonorGatewayOverrides, SaudiPayforReport } from "./ClientOnly";

export const dynamic = "force-dynamic";

/**
 * Payment routing — which gateway a given donor is sent to.
 *
 * The per-donor and per-country rules used to be buried under site security,
 * on a page that was not about routing. They were gathered here, and a toggle
 * called "route Saudi donors to PayFor" came with them.
 *
 * That toggle is gone (2026-12-21). A migration on 2026-11-17 moved its
 * setting into the country-rules list and `payment-routing-server.ts` has
 * ignored it ever since — `saudiEnabled` is `saudiSetting && !saudiMigrated`,
 * and the migration marker makes that permanently false. So the switch wrote a
 * value nothing read: it showed "off" while Saudi donors were being routed by
 * the country rule beneath it, and turning it on would have done nothing. A
 * control that lies in both directions is worse than no control.
 *
 * The setting is still read as a fallback when the routing-preferences lookup
 * itself fails, which is the one case the country rules are unreachable too.
 * That path is deliberate and stays; it just has no switch, because an admin
 * cannot usefully steer a database outage.
 *
 * The order below is the order the rules are applied in, which is also the
 * order of the header text: donor, then country, then the main gateway.
 */
export default async function PaymentRoutingPage() {
  const session = await getServerSession(authOptions);
  if (session?.user?.role !== "ADMIN") redirect("/dashboard");

  return (
    <div className="space-y-6">
      <PageHeader
        title={dt("توجيه المدفوعات")}
        description={dt("إلى أي بوابة يذهب كل متبرع. القواعد تُطبَّق بالترتيب: استثناء متبرع بعينه يسبق قاعدة الدولة، وقاعدة الدولة تسبق البوابة الرئيسية.")}
        icon={Route}
      />
      <p className="text-sm leading-7 text-slate-600">
        {dt("البوابة الرئيسية نفسها، وتشغيل PayFor أو إيقافه، في")}{" "}
        <Link href="/dashboard/general/payment-gateways" className="font-semibold text-brand hover:underline">
          {dt("إعدادات بوابات الدفع")}
        </Link>
        {dt(". إيقاف PayFor هناك يمنع كل التوجيه إليه من هنا.")}
      </p>
      <DonorGatewayOverrides />
      <SaudiPayforReport />
    </div>
  );
}
