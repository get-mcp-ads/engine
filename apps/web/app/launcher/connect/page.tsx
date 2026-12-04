import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { requireWorkspace } from "@/lib/workspace";
export default async function MediaPage({
  searchParams,
}: {
  searchParams: Promise<{ connection?: string; status?: string }>;
}) {
  await auth.protect();
  await requireWorkspace();
  const params = await searchParams;
  const query = new URLSearchParams();
  if (params.connection) query.set("connection", params.connection);
  if (params.status) query.set("status", params.status);
  redirect("/dashboard/exports?" + query);
}
