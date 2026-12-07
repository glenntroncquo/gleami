/** Each salon has at most one client per email (client_company_email_key). */
export function isDuplicateClientEmail(
  error: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  return (
    error?.code === "23505" &&
    (error.message ?? "").includes("client_company_email_key")
  );
}
