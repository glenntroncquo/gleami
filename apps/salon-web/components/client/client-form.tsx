"use client";

import { useId, type HTMLInputTypeAttribute } from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { ClientFormField, ClientFormValues } from "@/lib/api/client/client-form";
import { cn } from "@/lib/utils";

type TextField = Exclude<ClientFormField, "isBusiness">;

export function ClientForm({
  values,
  invalid,
  autoFocus = false,
  onChange,
}: {
  values: ClientFormValues;
  invalid: ClientFormField[];
  autoFocus?: boolean;
  onChange: (values: ClientFormValues) => void;
}) {
  const t = useTranslations();
  const id = useId();

  const field = (
    name: TextField,
    label: string,
    input: {
      type?: HTMLInputTypeAttribute;
      autoFocus?: boolean;
      className?: string;
    } = {},
  ) => (
    <div className={cn("space-y-1.5", input.className)}>
      <Label htmlFor={`${id}-${name}`} className="text-muted-foreground text-xs">
        {label}
      </Label>
      <Input
        id={`${id}-${name}`}
        type={input.type ?? "text"}
        // These are someone else's details, so the browser must not fill in the user's own.
        autoComplete="off"
        autoFocus={input.autoFocus}
        value={values[name]}
        aria-invalid={invalid.includes(name) || undefined}
        onChange={(event) => onChange({ ...values, [name]: event.target.value })}
      />
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-x-3 gap-y-4">
        {field("firstName", t("staff.form.firstName"), { autoFocus })}
        {field("lastName", t("staff.form.lastName"))}
        {field("phone", t("common.phone"), { type: "tel", className: "col-span-2" })}
        {field("email", t("common.email"), { type: "email", className: "col-span-2" })}
      </div>

      <div className="border-t pt-5">
        <div className="flex items-center justify-between gap-4">
          <Label htmlFor={`${id}-business`} className="cursor-pointer">
            {t("clients.business")}
          </Label>
          <Switch
            id={`${id}-business`}
            checked={values.isBusiness}
            onCheckedChange={(isBusiness) => onChange({ ...values, isBusiness })}
          />
        </div>
        {values.isBusiness ? (
          <div className="mt-5 grid grid-cols-3 gap-x-3 gap-y-4">
            {field("companyName", t("clients.companyName"), { className: "col-span-3" })}
            {field("vatNumber", t("clients.vatNumber"), { className: "col-span-3" })}
            {field("billingStreet", t("clients.billingStreet"), { className: "col-span-3" })}
            {field("billingPostal", t("clients.billingPostal"))}
            {field("billingCity", t("clients.billingCity"), { className: "col-span-2" })}
            {field("peppolId", t("clients.peppolId"), { className: "col-span-3" })}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function ClientFormFooter({
  isSaving,
  onCancel,
}: {
  isSaving: boolean;
  onCancel: () => void;
}) {
  const t = useTranslations("common");
  return (
    <footer className="flex gap-2 border-t px-6 py-4">
      <Button
        type="button"
        variant="outline"
        size="lg"
        className="flex-1"
        disabled={isSaving}
        onClick={onCancel}
      >
        {t("cancel")}
      </Button>
      <Button type="submit" size="lg" className="flex-1" disabled={isSaving}>
        {t(isSaving ? "loading" : "save")}
      </Button>
    </footer>
  );
}
