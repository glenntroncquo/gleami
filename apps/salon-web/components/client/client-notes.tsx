"use client";

import { useState } from "react";
import { RiAddLine, RiDeleteBinLine } from "@remixicon/react";
import { format } from "date-fns";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { addClientNote, deleteClientNote, type ClientNote } from "@/lib/api/client/client-notes";
import { useDateFnsLocale } from "@/lib/date-utils";

export function ClientNotes({
  clientId,
  companyId,
  notes,
  onChange,
}: {
  clientId: string;
  companyId: string;
  notes: ClientNote[];
  onChange: (update: (notes: ClientNote[]) => ClientNote[]) => void;
}) {
  const t = useTranslations();
  const locale = useDateFnsLocale();
  const [draft, setDraft] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const insert = (note: ClientNote) =>
    onChange((current) =>
      [...current, note].sort((a, b) => b.created_at.localeCompare(a.created_at)),
    );

  const save = async () => {
    const note = draft?.trim();
    if (!note || isSaving) return;
    setIsSaving(true);
    try {
      insert(await addClientNote({ clientId, companyId, note }));
      setDraft(null);
    } catch (error) {
      console.error("Error adding client note:", error);
      toast.error(t("clients.error.noteFailed"));
    } finally {
      setIsSaving(false);
    }
  };

  const restore = async (note: ClientNote) => {
    try {
      insert(
        await addClientNote({
          clientId,
          companyId,
          note: note.note ?? "",
          createdAt: note.created_at,
        }),
      );
    } catch (error) {
      console.error("Error restoring client note:", error);
      toast.error(t("clients.error.noteFailed"));
    }
  };

  const remove = async (note: ClientNote) => {
    onChange((current) => current.filter((item) => item.id !== note.id));
    try {
      await deleteClientNote(note.id);
      toast(t("clients.success.noteDeleted"), {
        // The open sheet turns off clicks everywhere outside it.
        className: "pointer-events-auto",
        action: { label: t("fiche.bottle.undo"), onClick: () => void restore(note) },
      });
    } catch (error) {
      console.error("Error deleting client note:", error);
      insert(note);
      toast.error(t("clients.error.noteFailed"));
    }
  };

  return (
    <section>
      <div className="flex h-8 items-center justify-between">
        <h3 className="text-sm font-semibold">{t("clients.notes")}</h3>
        {draft === null ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="text-muted-foreground -mr-2 size-8"
            aria-label={t("appointments.sheet.addNote")}
            title={t("appointments.sheet.addNote")}
            onClick={() => setDraft("")}
          >
            <RiAddLine className="size-[18px]" />
          </Button>
        ) : null}
      </div>

      {draft !== null ? (
        <form
          className="mt-2 mb-3"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <Textarea
            autoFocus
            rows={3}
            aria-label={t("appointments.sheet.addNote")}
            className="field-sizing-content max-h-60 resize-none"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && !draft.trim()) setDraft(null);
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                void save();
              }
            }}
          />
          <div className="mt-2 flex justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isSaving}
              onClick={() => setDraft(null)}
            >
              {t("common.cancel")}
            </Button>
            <Button type="submit" size="sm" disabled={isSaving || !draft.trim()}>
              {t("common.save")}
            </Button>
          </div>
        </form>
      ) : null}

      {notes.length > 0 ? (
        <ul className="mt-1 space-y-3">
          {notes.map((note) => (
            <li key={note.id} className="group flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">
                  {note.note}
                </p>
                <time dateTime={note.created_at} className="text-muted-foreground text-xs">
                  {format(new Date(note.created_at), "d MMM yyyy", { locale })}
                </time>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="text-muted-foreground -mt-1 -mr-2 size-8 transition-opacity focus-visible:opacity-100 pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:focus-visible:opacity-100"
                aria-label={t("clients.deleteNote")}
                title={t("clients.deleteNote")}
                onClick={() => void remove(note)}
              >
                <RiDeleteBinLine />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
