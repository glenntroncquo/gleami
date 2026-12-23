"use client";

import { useEffect, useState, type FormEvent } from "react";
import { RiCloseLine } from "@remixicon/react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { isDuplicateClientEmail } from "@/lib/api/client/client-errors";
import { useCompanyId, useLocationId } from "@/lib/company-util";
import {
  asLocationClient,
  fetchCompanyLocations,
  linkClientToLocation,
  primaryOrSoleLocationId,
} from "@/lib/location";
import {
  clientFormValues,
  clientRow,
  missingClientFields,
  type ClientFormField,
} from "@/lib/api/client/client-form";
import { ClientForm, ClientFormFooter } from "@/components/client/client-form";
import { HeaderButton } from "@/components/client/client-header";
import { ClientSheetShell } from "@/components/client/client-sheet-shell";
import { SheetTitle } from "@/components/ui/sheet";

interface ClientSheetProps {
  isOpen: boolean;
  onClose: () => void;
  onRefresh: () => void;
}

export function ClientSheet({ isOpen, onClose, onRefresh }: ClientSheetProps) {
  const t = useTranslations();
  const companyId = useCompanyId();
  const locationId = useLocationId();

  const [values, setValues] = useState(() => clientFormValues());
  const [invalid, setInvalid] = useState<ClientFormField[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setValues(clientFormValues());
    setInvalid([]);
  }, [isOpen]);

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    const missing = missingClientFields(values);
    setInvalid(missing);
    if (missing.length > 0) {
      toast.error(t("clients.error.missingFields"));
      return;
    }

    if (!companyId) {
      toast.error(t("clients.error.createFailed"));
      return;
    }

    try {
      setIsLoading(true);
      const supabase = createClient();

      const { data: createdClient, error: clientError } = await supabase
        .from("client")
        .insert({ company_id: companyId, ...clientRow(values) })
        .select("id")
        .single();

      if (clientError || !createdClient) {
        console.error("Error creating client:", clientError);
        if (isDuplicateClientEmail(clientError)) setInvalid(["email"]);
        toast.error(
          isDuplicateClientEmail(clientError)
            ? t("clients.error.emailExists")
            : t("clients.error.createFailed"),
        );
        return;
      }

      const locClient = asLocationClient(supabase);
      let targetLocationId = locationId;
      if (!targetLocationId && companyId) {
        const locations = await fetchCompanyLocations(locClient, companyId);
        targetLocationId = primaryOrSoleLocationId(locations);
      }

      const { error: locationError } = await linkClientToLocation(
        locClient,
        createdClient.id,
        targetLocationId,
      );
      if (locationError) {
        console.error("Error linking client to location:", locationError);
      }

      toast.success(t("clients.success.created"));
      onRefresh();
      onClose();
    } catch (error) {
      console.error("Error saving client:", error);
      toast.error(t("clients.error.createFailed"));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <ClientSheetShell isOpen={isOpen} onClose={onClose}>
      <form
        noValidate
        className="flex h-full min-h-0 flex-col"
        onSubmit={(event) => void handleSave(event)}
      >
        <header className="flex items-center justify-between px-6 pt-5 pb-4">
          <SheetTitle className="text-xl tracking-tight">{t("clients.create")}</SheetTitle>
          <div className="-mr-2">
            <HeaderButton
              icon={RiCloseLine}
              label={t("appointments.sheet.actions.close")}
              onClick={onClose}
            />
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-1 pb-6">
          <ClientForm autoFocus values={values} invalid={invalid} onChange={setValues} />
        </div>
        <ClientFormFooter isSaving={isLoading} onCancel={onClose} />
      </form>
    </ClientSheetShell>
  );
}
