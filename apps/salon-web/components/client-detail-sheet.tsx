"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { RiCloseLine } from "@remixicon/react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { ClientForm, ClientFormFooter } from "@/components/client/client-form";
import { ClientHeader, HeaderButton, type ClientPreview } from "@/components/client/client-header";
import { ClientHistory } from "@/components/client/client-history";
import { ClientNotes } from "@/components/client/client-notes";
import { ClientSheetShell } from "@/components/client/client-sheet-shell";
import { ClientTotals } from "@/components/client/client-totals";
import { useClientProfile } from "@/components/client/use-client-profile";
import { FichePanel } from "@/components/fiche/fiche-panel";
import { EmbeddedPosPanel, useEmbeddedPos } from "@/components/embedded-pos";
import { Button } from "@/components/ui/button";
import { SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { ficheTargetKey, useFiche, type FicheTarget } from "@/hooks/use-fiche-session";
import { useIsMobile } from "@/hooks/use-mobile";
import { isDuplicateClientEmail } from "@/lib/api/client/client-errors";
import {
  clientFormValues,
  clientRow,
  missingClientFields,
  type ClientFormField,
} from "@/lib/api/client/client-form";
import type { ClientHistoryClient } from "@/lib/api/client/queries";
import { arrangeTimeline } from "@/lib/client-history/client-profile";
import { useLocationId } from "@/lib/company-util";
import { createClient } from "@/lib/supabase/client";

export type ClientDetailSheetProps = {
  /** The row that was clicked. Shown until the full client is loaded. */
  client: ClientPreview | null;
  companyId: string | null;
  isOpen: boolean;
  onClose: () => void;
  onUpdated?: () => void;
};

export function ClientDetailSheet({
  client: preview,
  companyId,
  isOpen,
  onClose,
  onUpdated,
}: ClientDetailSheetProps) {
  const t = useTranslations();
  const isMobile = useIsMobile();
  const locationId = useLocationId();
  const clientId = preview?.id ?? null;
  const [isEditing, setIsEditing] = useState(false);
  const [ficheTarget, setFicheTarget] = useState<FicheTarget | null>(null);
  const ficheSession = useFiche(ficheTarget);

  const { profile, failed, isLoadingMore, reload, loadMore, setNotes } = useClientProfile({
    clientId,
    companyId,
    locationId,
    isOpen,
  });
  const client = profile?.history.client ?? preview;
  const timeline = useMemo(
    () => profile && 
      arrangeTimeline(profile.history.timeline, new Date(), {
        loose: profile.fiches.loose,
        hasMore: profile.hasMore,
      }),
    [profile],
  );

  const pos = useEmbeddedPos({
    companyId,
    clientId: clientId ?? undefined,
    clientEmail: client?.email ?? "",
    onSaleComplete: () => {
      void reload();
      onUpdated?.();
    },
    onHistoryRefresh: reload,
    clientDisplayName:
      client?.first_name && client.last_name
        ? { first_name: client.first_name, last_name: client.last_name }
        : null,
  });
  const isPosOpen = pos.isPanelOpen && !isMobile;
  const ficheKey = ficheTarget && ficheTargetKey(ficheTarget);

  // The history next to the fiche shows what was saved.
  useEffect(() => {
    if (!ficheSession) return;
    let last = ficheSession.getSnapshot().save;
    return ficheSession.subscribe(() => {
      const { save } = ficheSession.getSnapshot();
      if (save === "saved" && last !== "saved") void reload();
      last = save;
    });
  }, [ficheSession, reload]);

  const handleClose = () => {
    onClose();
    setIsEditing(false);
    setFicheTarget(null);
    pos.closePanel();
  };

  const closeFiche = () => {
    setFicheTarget(null);
    // The fiche saves itself; the history has to show what was saved.
    void ficheSession?.flush().then(reload);
  };

  const openFiche = (target: FicheTarget) => {
    // Opening it again would load it over what is being typed.
    if (ficheTargetKey(target) === ficheKey) return;
    pos.closePanel();
    closeFiche();
    setFicheTarget(target);
  };

  const openLooseFiche = (ficheId: string) => {
    if (!clientId || !companyId) return;
    openFiche({ ficheId, clientId, companyId, locationId });
  };

  const stopEditing = useCallback(() => setIsEditing(false), []);

  return (
    <ClientSheetShell
      isOpen={isOpen}
      onClose={handleClose}
      aside={
        ficheTarget && !isMobile ? (
          <aside
            key={ficheKey}
            aria-label={t("fiche.title")}
            className="fiche-surface bg-muted flex h-full w-96 shrink-0 flex-col border-l"
          >
            <FichePanel isColumn session={ficheSession} />
          </aside>
        ) : isPosOpen ? (
          <EmbeddedPosPanel pos={pos} />
        ) : null
      }
      onOpenAutoFocus={(event) => {
        // Without this the first button gets the focus ring.
        event.preventDefault();
        (event.currentTarget as HTMLElement).focus();
      }}
      onEscapeKeyDown={(event) => {
        if (isEditing) {
          event.preventDefault();
          stopEditing();
        } else if (ficheTarget) {
          event.preventDefault();
          // Inside the fiche's product search, Escape closes the search only.
          if (!(event.target as Element | null)?.closest?.("[data-fiche-search]")) closeFiche();
        } else if (document.activeElement instanceof HTMLTextAreaElement) {
          // Someone is writing a note.
          event.preventDefault();
        }
      }}
      onInteractOutside={(event) => {
        const target = event.target as Element | null;
        // A stray click must not throw away an edit, and a toast is not "outside".
        // An open fiche saves itself when the sheet closes.
        if (isEditing || target?.closest("[data-sonner-toaster]")) event.preventDefault();
      }}
    >
      {isEditing && profile ? (
        <EditClient
          client={profile.history.client}
          onCancel={stopEditing}
          onSaved={() => {
            stopEditing();
            void reload();
            onUpdated?.();
          }}
        />
      ) : ficheTarget && isMobile ? (
        <div key={ficheKey} className="fiche-surface flex h-full min-h-0 flex-col">
          <SheetTitle className="sr-only">{t("fiche.title")}</SheetTitle>
          <FichePanel isColumn session={ficheSession} />
          <footer className="border-t px-6 py-4">
            <Button type="button" size="lg" className="w-full" onClick={closeFiche}>
              {t("fiche.done")}
            </Button>
          </footer>
        </div>
      ) : (
        <>
          <ClientHeader
            client={client}
            onEdit={profile && !isPosOpen && !ficheTarget ? () => setIsEditing(true) : undefined}
            onClose={handleClose}
          />
          <div className="relative min-h-0 flex-1 space-y-7 overflow-y-auto overscroll-contain px-6 pt-1 pb-6">
            {profile && timeline && companyId ? (
              <>
                <ClientTotals totals={profile.totals} lastVisit={timeline.lastVisit} />
                {profile.notes ? (
                  <ClientNotes
                    clientId={profile.clientId}
                    companyId={companyId}
                    notes={profile.notes}
                    onChange={setNotes}
                  />
                ) : null}
                <ClientHistory
                  client={profile.history.client}
                  timeline={timeline}
                  fiches={profile.fiches.byAppointment}
                  hasMore={profile.hasMore}
                  isLoadingMore={isLoadingMore}
                  onLoadMore={() => void loadMore()}
                  onAddFiche={() => openLooseFiche(crypto.randomUUID())}
                  onOpenVisitFiche={(appointmentId) => openFiche({ appointmentId })}
                  onOpenLooseFiche={openLooseFiche}
                  onCheckout={
                    isMobile
                      ? undefined
                      : (appointment) => {
                          closeFiche();
                          void pos.openAppointmentCheckout(appointment.id, appointment.services);
                        }
                  }
                  onOpenOrder={
                    isMobile
                      ? undefined
                      : (order) => {
                          closeFiche();
                          void pos.openOrderDetailPanel(order);
                        }
                  }
                />
              </>
            ) : failed ? (
              <div className="flex flex-col items-center gap-3 py-16 text-sm">
                <p>{t("clients.clientLoadFailed")}</p>
                <Button type="button" variant="outline" size="sm" onClick={() => void reload()}>
                  {t("clients.retry")}
                </Button>
              </div>
            ) : (
              <ProfileSkeleton label={t("common.loading")} />
            )}
          </div>
          {/* An open order has its own close button. */}
          {profile && !isMobile && !(isPosOpen && pos.rightPanelMode === "order") ? (
            <footer className="border-t px-6 py-4">
              {ficheTarget ? (
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  className="w-full"
                  onClick={closeFiche}
                >
                  {t("fiche.done")}
                </Button>
              ) : isPosOpen ? (
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  className="w-full"
                  onClick={pos.closePanel}
                >
                  {t("common.cancel")}
                </Button>
              ) : (
                <Button
                  type="button"
                  size="lg"
                  className="w-full"
                  onClick={pos.openGeneralCheckout}
                >
                  {t("clients.checkout")}
                </Button>
              )}
            </footer>
          ) : null}
        </>
      )}
    </ClientSheetShell>
  );
}

function EditClient({
  client,
  onCancel,
  onSaved,
}: {
  client: ClientHistoryClient;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations();
  const [values, setValues] = useState(() => clientFormValues(client));
  const [invalid, setInvalid] = useState<ClientFormField[]>([]);
  const [isSaving, setIsSaving] = useState(false);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const missing = missingClientFields(values, { emailOptional: !client.email });
    setInvalid(missing);
    if (missing.length > 0) {
      toast.error(t("clients.error.missingFields"));
      return;
    }

    setIsSaving(true);
    const { error } = await createClient()
      .from("client")
      .update(clientRow(values))
      .eq("id", client.id)
      .select("id")
      // An update that row security blocks changes nothing and is not an error by itself.
      .single();
    setIsSaving(false);
    if (error) {
      console.error("Error updating client:", error);
      const isDuplicate = isDuplicateClientEmail(error);
      if (isDuplicate) setInvalid(["email"]);
      toast.error(
        t(isDuplicate ? "clients.error.emailExists" : "clients.error.updateFailed"),
      );
      return;
    }
    toast.success(t("clients.success.updated"));
    onSaved();
  };

  return (
    <form noValidate className="flex h-full min-h-0 flex-col" onSubmit={(event) => void save(event)}>
      <header className="flex items-center justify-between px-6 pt-5 pb-4">
        <SheetTitle className="text-xl tracking-tight">{t("clients.edit")}</SheetTitle>
        <div className="-mr-2">
          <HeaderButton icon={RiCloseLine} label={t("common.cancel")} onClick={onCancel} />
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-1 pb-6">
        <ClientForm autoFocus values={values} invalid={invalid} onChange={setValues} />
      </div>
      <ClientFormFooter isSaving={isSaving} onCancel={onCancel} />
    </form>
  );
}

function ProfileSkeleton({ label }: { label: string }) {
  return (
    <div className="space-y-7" role="status" aria-busy="true" aria-label={label}>
      <Skeleton className="h-[68px] rounded-xl" />
      <Skeleton className="h-4 w-20" />
      <div className="space-y-6">
        <Skeleton className="h-4 w-20" />
        {[0, 1, 2].map((row) => (
          <div key={row} className="flex gap-4">
            <Skeleton className="size-9 shrink-0" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-3 w-1/3" />
            </div>
            <Skeleton className="h-4 w-14" />
          </div>
        ))}
      </div>
    </div>
  );
}
