"use client";

import { useDroppable } from "@dnd-kit/core";

import { cn } from "@/lib/utils";
import { ENABLE_APPOINTMENT_DRAG, useCalendarDnd } from "@/components/event-calendar";

interface DroppableCellProps {
  id: string;
  date: Date;
  time?: number; // For week/day views, represents hours (e.g., 9.25 for 9:15)
  children?: React.ReactNode;
  className?: string;
  onClick?: () => void;
}

/** 9.25 is "09:15". */
function clockTime(time: number) {
  const hours = Math.floor(time);
  const minutes = Math.round((time - hours) * 60);
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function cellProps({ time, className, onClick }: DroppableCellProps) {
  return {
    onClick,
    className: cn(
      "data-dragging:bg-accent flex h-full flex-col px-0.5 py-1 sm:px-1",
      time !== undefined && "calendar-quarter cursor-pointer",
      className,
    ),
    "data-time": time === undefined ? undefined : clockTime(time),
  };
}

/**
 * A week holds over a thousand cells, and registering each as a drop target is
 * slow. While dragging is off they are plain cells.
 */
export function DroppableCell(props: DroppableCellProps) {
  if (ENABLE_APPOINTMENT_DRAG) return <DropTargetCell {...props} />;
  return <div {...cellProps(props)}>{props.children}</div>;
}

function DropTargetCell(props: DroppableCellProps) {
  const { id, date, time, children } = props;
  const { activeEvent } = useCalendarDnd();

  const { setNodeRef, isOver } = useDroppable({
    id,
    data: {
      date,
      time,
    },
  });

  return (
    <div
      ref={setNodeRef}
      {...cellProps(props)}
      data-dragging={isOver && activeEvent ? true : undefined}
    >
      {children}
    </div>
  );
}
