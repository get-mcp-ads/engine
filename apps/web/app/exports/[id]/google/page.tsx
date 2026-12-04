import { notFound } from "next/navigation";
import { AppSurface } from "@/components/app/app-surface";
import { requireWorkspace } from "@/lib/workspace";
import { dataAuthorization, dataOrigin } from "@/lib/data-api";
import { GoogleHandoff } from "./picker";
export const metadata = {
  title: "Connect Google Sheets",
  robots: { index: false, follow: false },
};
export default async function GoogleExport({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ google?: string }>;
}) {
  const w = await requireWorkspace();
  const { id } = await params;
  const status = (await searchParams).google;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  if (w.permission !== "write")
    return (
      <AppSurface>
        <main className="mx-auto min-h-dvh max-w-lg bg-background px-6 py-12 text-body text-muted-foreground">
          Read + Write access is required to connect Google Sheets.
        </main>
      </AppSurface>
    );
  const response = await fetch(`${dataOrigin()}/v1/sheet-exports/${id}`, {
    headers: { Authorization: await dataAuthorization() },
    cache: "no-store",
    signal: AbortSignal.timeout(20000),
  });
  if (response.status === 404) notFound();
  if (!response.ok)
    return (
      <AppSurface>
        <main className="mx-auto min-h-dvh max-w-lg bg-background px-6 py-12 text-body text-muted-foreground">
          The export is temporarily unavailable. Reload this page shortly.
        </main>
      </AppSurface>
    );
  const value = await response.json();
  return (
    <AppSurface>
      <GoogleHandoff
        id={id}
        revision={value.export.revision}
        name={value.export.config.name}
        existing={value.export.config.target.type === "existing"}
        connections={value.connections}
        selected={value.export.config.google_connection_id}
        apiKey={process.env.GOOGLE_PICKER_API_KEY || ""}
        appId={process.env.DATA_GOOGLE_CLIENT_ID?.split("-")[0] || ""}
        status={status}
      />
    </AppSurface>
  );
}
