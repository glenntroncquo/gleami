"use client";

import { useState } from "react";
import { RiAddLine, RiCloseLargeLine } from "@remixicon/react";
import { useTranslations } from "next-intl";

import {
  StaffSelectAvatar,
  staffFullName,
} from "@/components/appointment/staff-select-avatar";
import { TreatmentPicker } from "@/components/appointment/treatment-picker";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  staffForLine,
  staffForLines,
  type FollowUpLine,
  type VisitCatalog,
} from "@/lib/api/calendar/follow-up-placement";
import { cn } from "@/lib/utils";

type VisitLinesProps = {
  id: string;
  lines: FollowUpLine[];
  catalog: VisitCatalog;
  onChange: (lines: FollowUpLine[]) => void;
};

export function formatPrice(price: number) {
  return `€${Number.isInteger(price) ? price : price.toFixed(2)}`;
}

/** The treatments of a visit: click one to change it, or add another. */
export function VisitTreatments({
  id,
  lines,
  catalog,
  dropdownClassName,
  isOpenWhenEmpty = false,
  onChange,
}: VisitLinesProps & {
  dropdownClassName?: string;
  /** With no treatments yet, show the list to choose from straight away. */
  isOpenWhenEmpty?: boolean;
}) {
  const t = useTranslations("appointments");
  // The line whose treatment is being chosen, or "new".
  const [editingKey, setEditingKey] = useState<string | null>(
    isOpenWhenEmpty && lines.length === 0 ? "new" : null,
  );

  const choose = (
    editing: FollowUpLine | undefined,
    serviceId: string,
    variantId: string,
  ) => {
    setEditingKey(null);
    const service = catalog.services.find((item) => item.id === serviceId);
    const variant = service?.service_variant.find((item) => item.id === variantId);
    if (!service || !variant) return;
    const eligible = staffForLine(catalog, serviceId, variantId);
    const assigned = lines.map((line) => line.staffId);
    const preferred = editing ? [editing.staffId, ...assigned] : assigned;
    const line = {
      key: editing?.key ?? `${variant.id}-${Date.now()}`,
      service,
      variant,
      staffId:
        preferred.find((staffId) => eligible.some((staff) => staff.id === staffId)) ??
        eligible[0]?.id ??
        "",
    };
    onChange(
      editing
        ? lines.map((item) => (item.key === editing.key ? line : item))
        : [...lines, line],
    );
  };

  const picker = (editing?: FollowUpLine) => (
    <TreatmentPicker
      key={editing?.key ?? "new"}
      inputId={id}
      treatments={catalog.services}
      selectedTreatmentId={editing?.service.id}
      defaultOpen={editingKey !== null}
      isInvalid={false}
      dropdownClassName={dropdownClassName}
      onSelect={(serviceId, variantId) => choose(editing, serviceId, variantId)}
      onClose={() => setEditingKey(null)}
    />
  );

  return (
    <div data-treatments className="space-y-2">
      {lines.map((line) =>
        line.key === editingKey ? (
          picker(line)
        ) : (
          <div
            key={line.key}
            className="flex min-w-0 items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 py-1.5 pr-1 pl-3"
          >
            <button
              type="button"
              className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-3 text-left"
              onClick={() => setEditingKey(line.key)}
            >
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-gray-900">
                  {line.service.name}
                </span>
                <span className="block truncate text-xs text-gray-500">
                  {line.variant.name} · {line.variant.duration_in_minutes} min
                </span>
              </span>
              <span className="shrink-0 text-sm text-gray-700">
                {formatPrice(line.variant.price)}
              </span>
            </button>
            <Button
              variant="ghost"
              size="icon"
              className="size-8 shrink-0 text-gray-400 hover:text-red-600"
              onClick={() => onChange(lines.filter((item) => item.key !== line.key))}
              aria-label={`${t("form.removeTreatment")}: ${line.service.name}`}
            >
              <RiCloseLargeLine size={14} aria-hidden="true" />
            </Button>
          </div>
        ),
      )}
      {lines.length === 0 || editingKey === "new" ? (
        picker()
      ) : editingKey === null ? (
        <Button
          data-add-treatment
          variant="ghost"
          size="sm"
          className="-ml-2.5 text-gray-600"
          onClick={() => setEditingKey("new")}
        >
          <RiAddLine size={16} aria-hidden="true" />
          {t("sheet.actions.addTreatment")}
        </Button>
      ) : null}
    </div>
  );
}

/** Puts one staff member on every treatment of the visit. */
export function VisitStaffSelect({
  id,
  lines,
  catalog,
  className,
  onChange,
}: VisitLinesProps & { className?: string }) {
  const t = useTranslations("appointments");
  const assigned = [...new Set(lines.map((line) => line.staffId))];
  const options = staffForLines(catalog, lines);
  const names = assigned
    .flatMap((staffId) => catalog.staffList.find((staff) => staff.id === staffId) ?? [])
    .map(staffFullName)
    .join(", ");

  return (
    <Select
      value={assigned.length === 1 ? assigned[0] : ""}
      onValueChange={(staffId) => {
        if (staffId) onChange(lines.map((line) => ({ ...line, staffId })));
      }}
      disabled={lines.length === 0 || options.length === 0}
    >
      <SelectTrigger
        id={id}
        aria-label={t("form.staff")}
        className={cn("*:data-[slot=select-value]:overflow-visible", className)}
      >
        <SelectValue
          placeholder={names && !assigned.includes("") ? names : t("form.selectStaff")}
        />
      </SelectTrigger>
      <SelectContent>
        {options.map((staff) => (
          <SelectItem key={staff.id} value={staff.id} className="py-2">
            <span className="flex min-w-0 items-center gap-2">
              <StaffSelectAvatar staff={staff} />
              <span className="truncate">{staffFullName(staff)}</span>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
