import { z } from "zod";
import { readDashboardToken } from "@get-mcp-ads/data/crypto";
import {
  requireAlertAccess,
  type AlertConfig,
  type AnyAlertResult,
} from "@get-mcp-ads/data/alerts";
import {
  dashboardPrincipal,
  requireAdmin,
  requireUserWrite,
} from "@get-mcp-ads/data/keys";
import { requireAccounts } from "@get-mcp-ads/data";
import { workspaceRecipients, type WorkspaceSql } from "@get-mcp-ads/db/workspaces";
import { dataSql } from "@/lib/data-api";
import { alertEmailContent } from "@/lib/alert-email";
import { emailConfigured, emailDomain, sendEmail } from "@/lib/email";

export const runtime = "nodejs";
export const maxDuration = 30;

const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  const secret = process.env.DATA_INTERNAL_SECRET;
  const identity = secret
    ? await readDashboardToken(
        request.headers.get("authorization")?.replace(/^Bearer /i, "") || "",
        secret,
      )
    : null;
  if (!identity) return reply({ error: "Unauthorized" }, 401);
  if (!emailConfigured())
    return reply(
      {
        error:
          "Email delivery is not configured. Set SMTP_URL, or SMTP_HOST with SMTP_USER and SMTP_PASSWORD, and EMAIL_FROM on the dashboard.",
      },
      503,
    );
  if (Number(request.headers.get("content-length")) > 1024)
    return reply({ error: "Invalid request" }, 413);
  let content: ReturnType<typeof alertEmailContent>;
  let recipients: string[];
  let id: string;
  try {
    const text = await request.text();
    if (text.length > 1024) return reply({ error: "Invalid request" }, 413);
    const input = z
      .object({ id: z.string().guid(), lease_token: z.string().guid() })
      .strict()
      .parse(JSON.parse(text));
    id = input.id;
    await requireAlertAccess(dataSql, identity.userId, identity.orgId);
    const p = await dashboardPrincipal(
      dataSql,
      identity.orgId,
      identity.userId,
      identity.workspaceId,
    );
    requireAdmin(p);
    requireUserWrite(p);
    const [incident] = await dataSql<{
      rule_id: string;
      kind: "triggered" | "resolved";
      evidence: { config: AlertConfig; result: AnyAlertResult };
      email: string;
      workspace_name: string;
    }>`SELECT i.rule_id,i.kind,i.evidence,u.email,w.name AS workspace_name
      FROM alert_incidents i JOIN alert_rules a ON a.id=i.rule_id JOIN users u ON u.id=a.user_id
      JOIN workspaces w ON w.id=a.workspace_id AND w.org_id=a.org_id
      WHERE i.id=${input.id} AND i.email_state='sending' AND i.email_lease_token=${input.lease_token} AND i.email_lease_until>now()
      AND i.created_at>now()-interval '23 hours' AND a.state='active'
      AND (a.revision=(i.evidence->>'revision')::integer OR a.config-'name'=(i.evidence->'config')-'name')
      AND a.org_id=${p.orgId} AND a.workspace_id=${p.workspaceId} AND a.user_id=${p.userId}`;
    if (!incident)
      return reply({ error: "Delivery is no longer authorized" }, 409);
    requireAccounts(p, [
      {
        source: incident.evidence.config.source ?? "meta_ads",
        account_id: incident.evidence.config.account_id,
      },
    ]);
    if (!incident.email) return reply({ error: "No recipient address" }, 503);
    const named = incident.evidence.config.recipients ?? [];
    const members = named.length
      ? new Set((await workspaceRecipients(dataSql as unknown as WorkspaceSql, p.orgId, p.workspaceId)).map((m) => m.email))
      : new Set<string>();
    recipients = [...new Set([incident.email.toLowerCase(), ...named.filter((email) => members.has(email))])];
    content = alertEmailContent({
      kind: incident.kind,
      config: incident.evidence.config,
      result: incident.evidence.result,
      ruleId: incident.rule_id,
      workspaceName: incident.workspace_name,
    });
  } catch {
    return reply({ error: "Email delivery unavailable" }, 403);
  }
  try {
    const receipt = await sendEmail({
      to: recipients,
      ...content,
      messageId: `<alert-${id}@${emailDomain()}>`,
    });
    return reply({ id: receipt.id });
  } catch (error) {
    console.error("Alert email was not accepted by the SMTP server", {
      incidentId: id,
      reason: error instanceof Error ? error.message.slice(0, 160) : "unknown",
    });
    return reply({ error: "The SMTP server did not accept the email" }, 502);
  }
}
