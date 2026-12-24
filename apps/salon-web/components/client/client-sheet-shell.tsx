"use client";

import type { ComponentProps, ReactNode } from "react";

import { Sheet, SheetContent } from "@/components/ui/sheet";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";

/** The sheet around a client: from the right on desktop, from below on small screens. */
export function ClientSheetShell({
  isOpen,
  onClose,
  aside,
  children,
  ...contentProps
}: {
  isOpen: boolean;
  onClose: () => void;
  /** Panel next to the client, desktop only. */
  aside?: ReactNode;
  children: ReactNode;
} & Pick<
  ComponentProps<typeof SheetContent>,
  "onEscapeKeyDown" | "onInteractOutside" | "onOpenAutoFocus"
>) {
  const isMobile = useIsMobile();

  return (
    <Sheet open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side={isMobile ? "bottom" : "right"}
        aria-describedby={undefined}
        className={cn(
          "!gap-0 overflow-hidden !p-0 [&>button]:hidden",
          isMobile
            ? "h-[92dvh] w-full max-w-full rounded-t-2xl"
            : cn(
                "w-full transition-[width,max-width] duration-300 ease-out",
                aside
                  ? "sm:w-[864px] sm:max-w-[864px]"
                  : "sm:w-[480px] sm:max-w-[480px]",
              ),
        )}
        {...contentProps}
      >
        <div className="flex h-full min-h-0">
          <div
            className={cn(
              "flex h-full min-h-0 w-full shrink-0 flex-col",
              !isMobile && "sm:w-[480px]",
            )}
          >
            {children}
          </div>
          {aside}
        </div>
      </SheetContent>
    </Sheet>
  );
}
