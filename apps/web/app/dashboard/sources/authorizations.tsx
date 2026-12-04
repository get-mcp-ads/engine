import { workspaceSql } from "@/lib/workspace-db";
import { connectionHref, type PlatformId } from "@/lib/platforms";
import { REVOCATION_PAGE } from "@/lib/connections";
import { StatusLine } from "@/components/app/shell";
import { Button } from "@/components/ui/button";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { SourceActions } from "./source-actions";

export async function Authorizations({ orgId, platform, name, owner }: {
  orgId: string;
  platform: PlatformId;
  name: string;
  owner?: string;
}) {
  const rows = await workspaceSql<{ id: string; label: string | null; status: string; names: string[] }>`
    SELECT id,label,status,ARRAY(SELECT coalesce(a->>'label',a->>'name',a->>'id') FROM jsonb_array_elements(coalesce(metadata->'available','[]')) a LIMIT 2) names
    FROM ad_connections WHERE org_id=${orgId}::uuid AND platform=${platform}::platform AND (${owner ?? null}::uuid IS NULL OR created_by=${owner ?? null}::uuid) ORDER BY created_at,id`;

  return (
    <Accordion type="single" collapsible className="shrink-0 border-b border-border px-5 sm:px-7">
      <AccordionItem value="connections">
        <div className="flex min-h-12 items-center justify-between gap-2">
          <AccordionTrigger
            className="text-note items-center gap-2 py-3 font-medium text-muted-foreground"
            aria-label={`Manage ${name} connections (${rows.length})`}
          >
            Connections ({rows.length})
          </AccordionTrigger>
          {platform === "shopify" ? null : <Button asChild variant="ghost" size="sm" className="-mr-2 shrink-0 px-2.5">
            <a href={connectionHref(platform)}>Add another account</a>
          </Button>}
        </div>
        <AccordionContent className="max-h-40 overflow-y-auto pb-2">
          {rows.map((row, index) => {
            const label = row.label || [...new Set(row.names)].join(", ") || `Connection ${index + 1}`;
            return (
              <div key={row.id} className="flex min-h-10 items-center justify-between gap-2 py-1">
                <div className="min-w-0">
                  <p className="text-body truncate text-foreground" title={label}>{label}</p>
                  {row.status !== "active" ? <p className="mt-0.5"><StatusLine state="off">Reconnect required</StatusLine></p> : null}
                </div>
                <SourceActions
                  platform={platform}
                  name={label}
                  connectionId={row.id}
                  connected
                  mayConnect
                  referenceHref={undefined}
                  revocationHref={REVOCATION_PAGE[platform]}
                />
              </div>
            );
          })}
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}
