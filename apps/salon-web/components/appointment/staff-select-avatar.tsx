import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";

type AvatarStaff = {
  first_name: string | null;
  last_name: string | null;
  image_path: string | null;
};

export function staffFullName(
  staff: Pick<AvatarStaff, "first_name" | "last_name">,
) {
  return `${staff.first_name || ""} ${staff.last_name || ""}`.trim();
}

function staffInitials(staff: Pick<AvatarStaff, "first_name" | "last_name">) {
  return `${staff.first_name?.[0] ?? ""}${staff.last_name?.[0] ?? ""}`.toUpperCase();
}

function staffPhotoUrl(imagePath: string | null) {
  if (!imagePath) return undefined;
  return `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/company/${imagePath}`;
}

export function StaffSelectAvatar({ staff }: { staff: AvatarStaff }) {
  const name = staffFullName(staff);
  return (
    <Avatar className="size-6 shrink-0 ring-1 ring-border">
      {staff.image_path ? (
        <AvatarImage
          src={staffPhotoUrl(staff.image_path)}
          alt=""
          className="outline outline-1 outline-black/10 dark:outline-white/10"
        />
      ) : null}
      <AvatarFallback className="bg-accent text-[10px] font-semibold text-foreground">
        {staffInitials(staff) || name.slice(0, 1).toUpperCase()}
      </AvatarFallback>
    </Avatar>
  );
}
