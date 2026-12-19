/** Bucket that `uploadAppointmentImage()` writes to. It is public (see baseline migration). */
export const APPOINTMENT_IMAGE_BUCKET = "company";

/**
 * Public URL for a client reference image stored at `appointment.image_path`.
 * Same shape as supabase-js `getPublicUrl`, kept pure so it is testable without Deno.
 */
export function appointmentImagePublicUrl(
  supabaseUrl: string,
  imagePath: string | null | undefined,
): string | null {
  if (!imagePath) return null;
  const base = supabaseUrl.replace(/\/+$/, "");
  const encodedPath = imagePath.split("/").map(encodeURIComponent).join("/");
  return `${base}/storage/v1/object/public/${APPOINTMENT_IMAGE_BUCKET}/${encodedPath}`;
}
