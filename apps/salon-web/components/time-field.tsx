"use client";

import { Input } from "@/components/ui/input";

export function formatManualTimeInput(raw: string): string {
  let value = raw.replace(/[^\d]/g, "");

  if (value.length >= 2) {
    const hours = value.slice(0, 2);
    const minutes = value.slice(2, 4);

    if (Number.parseInt(hours, 10) > 23) {
      value = `23${minutes}`;
    }

    if (minutes && Number.parseInt(minutes, 10) > 59) {
      value = `${hours}59`;
    }

    if (value.length > 2) {
      value = `${value.slice(0, 2)}:${value.slice(2, 4)}`;
    }
  }

  return value.slice(0, 5);
}

export function TimeField({
  id,
  value,
  onChange,
  disabled,
  invalid,
  describedBy,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
}) {
  return (
    <Input
      id={id}
      type="text"
      inputMode="numeric"
      placeholder="HH:MM"
      value={value}
      disabled={disabled}
      maxLength={5}
      aria-invalid={invalid}
      aria-describedby={describedBy}
      className="font-mono text-base"
      onChange={(event) => onChange(formatManualTimeInput(event.target.value))}
    />
  );
}
