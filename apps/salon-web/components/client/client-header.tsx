"use client";

import { useEffect, useState, type ComponentType } from "react";
import {
  RiBuilding2Line,
  RiCheckLine,
  RiCloseLine,
  RiFileCopyLine,
  RiMailLine,
  RiPencilLine,
  RiPhoneLine,
  type RemixiconComponentType,
} from "@remixicon/react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { SheetTitle } from "@/components/ui/sheet";
import type { ClientHistoryClient } from "@/lib/api/client/queries/fetch-client-history";

export type ClientPreview = Pick<
  ClientHistoryClient,
  "id" | "first_name" | "last_name" | "email" | "phone"
> &
  Partial<Pick<ClientHistoryClient, "is_business" | "company_name" | "vat_number">>;

export function ClientHeader({
  client,
  onEdit,
  onClose,
}: {
  client: ClientPreview | null;
  /** Left out while the client is still loading. */
  onEdit?: () => void;
  onClose: () => void;
}) {
  const t = useTranslations();
  const names = [client?.first_name, client?.last_name]
    .map((part) => part?.trim() ?? "")
    .filter(Boolean);
  const business = client?.is_business
    ? [client.company_name, client.vat_number].filter(Boolean).join(" · ")
    : "";

  return (
    <header className="flex items-start gap-4 px-6 pt-6 pb-5">
      <div
        aria-hidden="true"
        className="bg-accent text-accent-foreground flex size-14 shrink-0 items-center justify-center rounded-full text-lg font-semibold"
      >
        {names.map((name) => name[0].toUpperCase()).join("")}
      </div>
      <div className="min-w-0 flex-1 pt-0.5">
        <SheetTitle className="text-xl leading-7 font-semibold tracking-tight break-words">
          {names.join(" ") || client?.email || t("common.unknown")}
        </SheetTitle>
        <div className="mt-1 flex flex-col items-start gap-0.5">
          {client?.phone ? <CopyValue icon={RiPhoneLine} value={client.phone} /> : null}
          {client?.email ? <CopyValue icon={RiMailLine} value={client.email} /> : null}
          {business ? <CopyValue icon={RiBuilding2Line} value={business} /> : null}
        </div>
      </div>
      <div className="-mt-1.5 -mr-2 flex shrink-0">
        {onEdit ? (
          <HeaderButton icon={RiPencilLine} label={t("common.edit")} onClick={onEdit} />
        ) : null}
        <HeaderButton
          icon={RiCloseLine}
          label={t("appointments.sheet.actions.close")}
          onClick={onClose}
        />
      </div>
    </header>
  );
}

export function HeaderButton({
  icon: Icon,
  label,
  onClick,
}: {
  icon: ComponentType<{ className?: string }>;
  label: string;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="text-muted-foreground"
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <Icon className="size-[18px]" />
    </Button>
  );
}

function CopyValue({ icon: Icon, value }: { icon: RemixiconComponentType; value: string }) {
  const t = useTranslations();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const handle = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(handle);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch (error) {
      console.error("Failed to copy:", error);
      toast.error(t("common.errorOccurred"));
    }
  };

  return (
    <button
      type="button"
      onClick={() => void copy()}
      aria-label={t("appointments.sheet.actions.copyValue", { value })}
      className="group text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 flex max-w-full cursor-pointer items-center gap-2 rounded-sm py-0.5 text-sm transition-colors outline-none focus-visible:ring-[3px]"
    >
      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="truncate">{value}</span>
      {copied ? (
        <RiCheckLine
          className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
          aria-hidden="true"
        />
      ) : (
        <RiFileCopyLine
          className="hidden size-3.5 shrink-0 opacity-0 transition-opacity pointer-fine:block group-hover:opacity-100 group-focus-visible:opacity-100"
          aria-hidden="true"
        />
      )}
      <span className="sr-only" role="status">
        {copied ? t("common.copied") : ""}
      </span>
    </button>
  );
}
