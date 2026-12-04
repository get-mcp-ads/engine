import { KeyRoundIcon } from "lucide-react";
import { formatDay, formatDays } from "@/components/app/format";
import { Empty, Page, PageHeader, Row, Rows, Section, StatusLine } from "@/components/app/shell";
import { Figures } from "@/components/figures";
import { listRelayKeys, relayKeyEndpoint, type RelayKey } from "@/lib/relay-keys";
import { workspaceSql } from "@/lib/workspace-db";
import { requireWorkspace } from "@/lib/workspace";
import { RelaySetup, RevokeRelayKey } from "./relay-parts";

export const metadata = { title: "Connect through Get MCP Ads Cloud" };

const CLOUD_MCP_URL = "https://mcp.getmcpads.com/mcp";

function sentence(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export default async function CloudRelayPage() {
  const workspace = await requireWorkspace();
  const keys = await listRelayKeys(workspaceSql, { orgId: workspace.orgId, userId: workspace.userId });
  const endpoint = relayKeyEndpoint();

  return (
    <Page>
      <PageHeader
        eyebrow="Gateway"
        title="Connect through Get MCP Ads Cloud"
        lede="The official Get MCP Ads connector in ChatGPT, Claude and other AI clients can reach this instance. Get MCP Ads Cloud relays each request to it with a key you create here."
      />

      <Section
        title="Connect an AI client"
        description="A relay key reaches every workspace you can access and never expires. You can revoke it below at any time."
        footnote="This instance must be reachable from the internet over https."
      >
        <RelaySetup endpoint={endpoint} cloudUrl={CLOUD_MCP_URL} />
      </Section>

      <Section title="Relay keys" description="Revoking a key disconnects every AI client that uses it.">
        {keys.length === 0 ? (
          <Rows>
            <Empty icon={<KeyRoundIcon />} title="No relay key yet">
              Keys you create above are listed here.
            </Empty>
          </Rows>
        ) : (
          <RelayKeyRows keys={keys} />
        )}
      </Section>
    </Page>
  );
}

function RelayKeyRows({ keys }: { keys: RelayKey[] }) {
  return (
    <Rows>
      <div
        aria-hidden="true"
        className="hidden items-center gap-x-4 border-b border-border px-5 pt-3 pb-2.5 sm:flex"
      >
        <span className="min-w-[13rem] flex-1" />
        <span className="flex shrink-0 gap-6">
          <span className="type-label w-28 text-faint">Created</span>
          <span className="type-label w-28 text-faint">Last used</span>
        </span>
        <span className="w-[5.75rem] shrink-0" />
      </div>

      {keys.map((key) => {
        const revoked = key.revokedAt !== null;
        return (
          <Row
            key={key.id}
            title={key.label}
            note={
              <StatusLine state={revoked ? "off" : "on"} detail={revoked ? formatDay(new Date(key.revokedAt as string)) : undefined}>
                {revoked ? "Revoked" : "Active"}
              </StatusLine>
            }
            contentClassName="sm:min-w-[13rem]"
          >
            <dl className="flex shrink-0 gap-4 sm:gap-6">
              <div className="w-[5.5rem] sm:w-28">
                <dt className="type-label text-muted-foreground sm:sr-only">Created</dt>
                <dd className="text-note mt-1.5 truncate sm:mt-0">
                  <Figures value={formatDay(new Date(key.createdAt))} />
                </dd>
              </div>
              <div className="w-[5.5rem] sm:w-28">
                <dt className="type-label text-muted-foreground sm:sr-only">Last used</dt>
                <dd className="text-note mt-1.5 truncate sm:mt-0">
                  {key.lastUsedAt ? (
                    <Figures value={sentence(formatDays(new Date(key.lastUsedAt)))} />
                  ) : (
                    <span className="text-muted-foreground">Never</span>
                  )}
                </dd>
              </div>
            </dl>
            <div className="ml-auto flex w-[5.75rem] shrink-0 justify-end">
              {revoked ? null : <RevokeRelayKey id={key.id} label={key.label} created={formatDay(new Date(key.createdAt))} />}
            </div>
          </Row>
        );
      })}
    </Rows>
  );
}
