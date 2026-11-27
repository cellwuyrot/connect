import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { redirect } from "next/navigation";
import { isAdminRole } from "@/lib/roles";

/** Server-side guard for administrator-only sections. */
export default async function AdminOnlySection({ children }: { children: React.ReactNode }) {
  const session = await getServerSession(authOptions);
  if (!session?.user) redirect("/auth/signin?callbackUrl=/admin");
  if (!isAdminRole(session.user.role)) redirect("/admin");
  return <>{children}</>;
}
