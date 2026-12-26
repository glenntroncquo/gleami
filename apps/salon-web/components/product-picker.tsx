"use client";

import type { ComponentProps, ReactNode, Ref } from "react";
import { RiAddLine } from "@remixicon/react";
import { ChevronDownIcon, SearchIcon, XIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** Search bar with the list dropping down below it, at the checkout and on the fiche. */
export function ProductPicker({
  ref,
  inputRef,
  inputProps,
  query,
  onQueryChange,
  placeholder,
  addLabel,
  isOpen,
  onToggle,
  onInputFocus,
  className,
  dropdownClassName,
  children,
  ...props
}: Omit<ComponentProps<"div">, "ref"> & {
  ref?: Ref<HTMLDivElement>;
  inputRef: Ref<HTMLInputElement>;
  inputProps?: ComponentProps<typeof Input>;
  query: string;
  /** Clearing gives the focus back to the input. */
  onQueryChange: (query: string, isCleared?: boolean) => void;
  placeholder: string;
  addLabel?: string;
  isOpen: boolean;
  /** Leave out for a search bar without the button next to it. */
  onToggle?: () => void;
  onInputFocus?: () => void;
  dropdownClassName?: string;
}) {
  const t = useTranslations("common");
  return (
    <div
      ref={ref}
      className={cn("relative z-10 flex flex-shrink-0 flex-col justify-center", className)}
      {...props}
    >
      <div className="flex w-full items-center justify-between gap-3">
        <div className="relative min-w-0 flex-1">
          <SearchIcon className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground size-4" />
          <Input
            {...inputProps}
            ref={inputRef}
            placeholder={placeholder}
            aria-label={placeholder}
            autoComplete="off"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            onFocus={onInputFocus}
            className={cn("pl-9", query.trim() && "pr-10")}
          />
          {query.trim() ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="absolute right-1 top-1/2 -translate-y-1/2 h-8 px-2"
              onClick={() => onQueryChange("", true)}
              aria-label={t("clear")}
            >
              <XIcon className="h-4 w-4" />
            </Button>
          ) : null}
        </div>
        {onToggle ? (
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={onToggle}
            title={addLabel}
            aria-label={addLabel}
            aria-expanded={isOpen}
          >
            <RiAddLine size={16} />
          </Button>
        ) : null}
      </div>

      <Collapsible open={isOpen}>
        <CollapsibleContent
          className={cn(
            "absolute left-0 right-0 top-full z-50 border-t bg-white shadow-lg max-h-[min(55vh,28rem)] flex flex-col overflow-hidden",
            dropdownClassName,
          )}
        >
          <div className="p-4 flex flex-col min-h-0 flex-1 overflow-hidden">
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain touch-pan-y -mx-1 px-1 pb-2">
              {children}
            </div>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}

export function PickerList({ children, ...props }: Omit<ComponentProps<"div">, "className">) {
  return (
    <div {...props} className="rounded-md border bg-muted/10 divide-y overflow-clip">
      {children}
    </div>
  );
}

/** For a list that is walked through from the search bar. */
type PickerRowProps = Omit<ComponentProps<"button">, "className" | "onClick" | "type">;

export function PickerSkeleton() {
  return (
    <div className="p-3 space-y-3 rounded-md border bg-muted/10">
      <Skeleton className="h-8 w-40" />
      <div className="space-y-2">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <Skeleton className="h-4 w-48" />
              <Skeleton className="h-3 w-24" />
            </div>
            <Skeleton className="h-4 w-14" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function PickerEmpty({ children }: { children: ReactNode }) {
  return (
    <div className="py-10 text-center text-sm text-muted-foreground rounded-md border bg-muted/10">
      {children}
    </div>
  );
}

/** Items that are always visible, under a small heading. */
export function PickerSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="bg-white">
      <div className="px-3 py-2 text-xs font-semibold text-muted-foreground">{title}</div>
      <div className="divide-y">{children}</div>
    </div>
  );
}

/** A product line or treatment that folds. */
export function PickerGroup({
  title,
  count,
  isOpen,
  onToggle,
  isActive = false,
  rowProps,
  children,
}: {
  title: string;
  count: number;
  isActive?: boolean;
  rowProps?: PickerRowProps;
  isOpen: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div>
      <button
        {...rowProps}
        type="button"
        aria-expanded={isOpen}
        className={cn(
          "w-full cursor-pointer flex items-center justify-between px-3 py-2 text-sm font-semibold",
          isActive ? "bg-gray-100" : "bg-muted/40 hover:bg-muted/60",
        )}
        onClick={onToggle}
      >
        <span className="flex items-center gap-2 min-w-0">
          <ChevronDownIcon
            className={cn("h-4 w-4 shrink-0 transition-transform", !isOpen && "-rotate-90")}
          />
          <span className="truncate">{title}</span>
        </span>
        <span className="text-xs font-medium text-muted-foreground tabular-nums">{count}</span>
      </button>
      {isOpen ? <div className="divide-y bg-white">{children}</div> : null}
    </div>
  );
}

export function PickerItem({
  title,
  subtitle,
  onSelect,
  isActive = false,
  rowProps,
  children,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  onSelect: () => void;
  isActive?: boolean;
  rowProps?: PickerRowProps;
  /** At the end of the row, such as the price. */
  children?: ReactNode;
}) {
  return (
    <button
      {...rowProps}
      type="button"
      className={cn(
        "w-full cursor-pointer px-3 py-2 text-left",
        isActive ? "bg-gray-100" : "bg-white hover:bg-muted/30",
      )}
      onClick={onSelect}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-medium truncate">{title}</div>
          {subtitle ? (
            <div className="text-xs text-muted-foreground truncate">{subtitle}</div>
          ) : null}
        </div>
        {children}
      </div>
    </button>
  );
}
