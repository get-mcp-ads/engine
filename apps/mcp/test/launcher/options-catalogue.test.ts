import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { ALERT_TOOLS } from '../../src/alert-tools';
import { HOST_TOOL_BUDGET, hostToolBytes, listTools, modelVisibleNames, withinHostBudget } from '../../src/gateway';
import { PLATFORM_SPECS } from '../../src/registry';
import type { Sql } from '../../src/db';
import type { BoundAccount } from '../../src/types';

const sources = { meta: ['meta_ads'], tiktok: ['tiktok_ads'], meta_tiktok: ['meta_ads', 'tiktok_ads'], all: Object.keys(PLATFORM_SPECS) };
const env = { ADS_BING_MCP_ENABLED: 'true', ADS_REDDIT_MCP_ENABLED: 'true', ADS_AMAZON_MCP_ENABLED: 'true', ADS_OPENAI_ENABLED: 'true', ADS_OPENAI_WRITES_ENABLED: 'true', ADS_OPENAI_ACTIVATION_ENABLED: 'true' };
const baseline = JSON.parse(readFileSync(new URL('../fixtures/launcher-options-catalogue.json', import.meta.url), 'utf8')) as { plan: BoundAccount['plan']; scope: keyof typeof sources; alerts: boolean; names: string }[];

describe('targeted schema discovery preserves the existing Codex catalogue', () => {
  it.each(baseline)('$plan / $scope / alerts=$alerts keeps every model-visible tool and fits the budget', async ({ plan, scope, alerts, names }) => {
    const account: BoundAccount = { orgId: 'org', clerkUserId: 'user', plan, orgCreatedAt: '2026-01-01', dev: true };
    const sql = vi.fn(async () => sources[scope].map(platform => ({ platform, account_ids: ['123'], metadata: null }))) as unknown as Sql;
    const complete = await listTools(sql, account, undefined, env, { catalog: 'complete' });
    const additions = alerts ? ALERT_TOOLS.map(tool => ({ ...tool, inputSchema: { ...tool.inputSchema,
      properties: { ...(tool.inputSchema as { properties?: Record<string, unknown> }).properties, workspace_id: { type: 'string', description: 'Authorized workspace ID from list_accounts.' } } } })) : [];
    const tools = withinHostBudget([...complete, ...additions] as typeof complete);
    const visible = modelVisibleNames(tools), shown = tools.filter(tool => visible.has(tool.name));
    expect([...visible].sort()).toEqual(names.split(' '));
    expect(shown.reduce((bytes, tool) => bytes + hostToolBytes(tool), 0)).toBeLessThanOrEqual(HOST_TOOL_BUDGET);
    expect(shown.every(tool => hostToolBytes(tool) <= 8_000)).toBe(true);
    expect(tools.map(tool => tool.name)).toEqual([...complete, ...additions].map(tool => tool.name));
    expect(shown.find(tool => tool.name === 'get_launcher_options')?.inputSchema).toHaveProperty('properties.toolName.type', 'string');
    for (const workflow of [
      ['get_launcher_options', 'prepare_campaign_launch', 'publish_campaign_launch'],
      ['continue_campaign_launch', 'retry_campaign_launch_step'],
      ['get_launcher_media_selection', 'import_launcher_media', 'get_launcher_media_import'],
      ['get_sheet_export_options', 'prepare_sheet_export'],
    ]) expect([0, workflow.length]).toContain(workflow.filter(name => visible.has(name)).length);
  });
});
