"use client";

import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const HOURS = Array.from({ length: 24 }, (_, index) =>
  String(index).padStart(2, "0"),
);
const MINUTES = Array.from({ length: 60 }, (_, index) =>
  String(index).padStart(2, "0"),
);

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

function splitTime(value: string): { hour: string; minute: string } {
  const match = value.match(/^(\d{2}):(\d{2})$/);
  if (!match) return { hour: "", minute: "" };
  return { hour: match[1], minute: match[2] };
}

export function TimeField({
  id,
  value,
  onChange,
  disabled,
  invalid,
  describedBy,
  allowManual = true,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
  allowManual?: boolean;
}) {
  const { hour, minute } = splitTime(value);

  return (
    <div className="space-y-1.5">
      {allowManual ? (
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
      ) : null}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1">
        <Select
          value={hour || undefined}
          onValueChange={(nextHour) => onChange(`${nextHour}:${minute || "00"}`)}
          disabled={disabled}
        >
          <SelectTrigger className="h-9" aria-label="Hour">
            <SelectValue placeholder="--" />
          </SelectTrigger>
          <SelectContent>
            {HOURS.map((option) => (
              <SelectItem key={option} value={option}>
                {option}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="text-sm text-muted-foreground">:</span>
        <Select
          value={minute || undefined}
          onValueChange={(nextMinute) => onChange(`${hour || "00"}:${nextMinute}`)}
          disabled={disabled}
        >
          <SelectTrigger className="h-9" aria-label="Minute">
            <SelectValue placeholder="--" />
          </SelectTrigger>
          <SelectContent>
            {MINUTES.map((option) => (
              <SelectItem key={option} value={option}>
                {option}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}
