"use client";

import { Suspense } from "react";

import { AppSidebar } from "@/components/app-sidebar";
import { SidebarInset } from "@/components/ui/sidebar";
import BigCalendar from "@/components/calendar/big-calendar";
import { CalendarShellSkeleton } from "@/components/calendar/calendar-skeleton";
import { ProtectedRoute } from "@/components/protected-route";
import { CalendarProvider } from "@/components/event-calendar/calendar-context";
import { useUrlDateSelection } from "@/hooks/use-url-date-selection";

function CalendarPageContent() {
  const { selectedDate, setSelectedDate } = useUrlDateSelection();

  return (
    <ProtectedRoute fallback={<CalendarShellSkeleton />}>
      <CalendarProvider
        currentDate={selectedDate}
        onCurrentDateChange={setSelectedDate}
      >
        <AppSidebar />
        <SidebarInset className="h-svh overflow-hidden md:h-[calc(100svh-1rem)]">
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <BigCalendar />
          </div>
        </SidebarInset>
      </CalendarProvider>
    </ProtectedRoute>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<CalendarShellSkeleton />}>
      <CalendarPageContent />
    </Suspense>
  );
}
