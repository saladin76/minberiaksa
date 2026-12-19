import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { Route } from "lucide-react";
import { authOptions } from "@/app/api/auth/[...nextauth]/options";
import { PageHeader } from "@/components/dashboard/PageHeader";
import { dt } from "@/lib/dashboard/i18n";
import { DonorGatewayOverrides, SaudiRouting } from "./ClientOnly";

export const dynamic = "force-dynamic";

/**
 * Payment routing — which gateway a given donor is sent to.
 *
 * These two rules used to live apart: the Saudi rule on the gateway settings page,
 * the per-donor and per-country overrides buried under site security. Neither page
 * was about routing, and nobody could see the whole picture in one place — which
 * matters, because the rules interact. The overrides win over the country rule,
 * which wins over the main gateway, and reading that off two separate pages was
 * how it was done before.
 *
 * Order here is deliberate: broadest rule first, then the exceptions to it.
 */
export default async function PaymentRoutingPage() {
  const session = await getServerSession(authOptions);
  if (session?.user?.role !== "ADMIN") redirect("/dashboard");

  return (
    <div className="space-y-6">
      <PageHeader
        title={dt("توجيه المدفوعات")}
        description={dt("إلى أي بوابة يذهب كل متبرع. القواعد هنا تُطبّق بالترتيب: استثناء متبرع بعينه يسبق قاعدة الدولة، وقاعدة الدولة تسبق البوابة الرئيسية.")}
        icon={Route}
      />
      <SaudiRouting />
      <DonorGatewayOverrides />
    </div>
  );
}
