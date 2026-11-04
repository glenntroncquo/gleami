import { redirect } from "next/navigation";
import { loadAccountSnapshot } from "@/lib/auth/account-resolver";
import { WorkspaceChooser } from "./workspace-chooser";

export default async function WorkspacesPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const snapshot = await loadAccountSnapshot();
  if (!snapshot.ok) redirect(`/${locale}/account-unavailable`);
  if (!snapshot.emailConfirmed) redirect(`/${locale}/login?error=confirm_email`);

  return (
    <WorkspaceChooser
      locale={locale}
      companies={snapshot.companies}
      drafts={snapshot.drafts}
    />
  );
}
