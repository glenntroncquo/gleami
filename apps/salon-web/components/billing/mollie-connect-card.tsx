"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useCompanyId } from "@/lib/company-util";
import { createClient } from "@/lib/supabase/client";

export function MollieConnectCard() {
  const t = useTranslations("settings.mollie");
  const companyId = useCompanyId();
  const [busy, setBusy] = useState(false);

  const connect = async () => {
    if (!companyId) return;
    setBusy(true);
    try {
      const supabase = createClient();
      const { data, error } = await supabase.functions.invoke("mollie-connect", {
        body: { company_id: companyId },
      });
      if (error || !data?.url) {
        toast.error(error?.message || t("failed"));
        return;
      }
      window.location.href = data.url as string;
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-lg border p-4 space-y-3">
      <div>
        <h3 className="font-semibold">{t("title")}</h3>
        <p className="text-sm text-muted-foreground">{t("description")}</p>
      </div>
      <Button onClick={() => void connect()} disabled={busy}>
        {t("connect")}
      </Button>
    </div>
  );
}
