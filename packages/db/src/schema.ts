import { sql } from "drizzle-orm";
import {
  boolean,
  bigint,
  type AnyPgColumn,
  check,
  primaryKey,
  foreignKey,
  index,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  unique,
  integer,
  uuid,
} from "drizzle-orm/pg-core";

export const planEnum = pgEnum("plan", ["free", "starter", "pro", "team", "enterprise"]);

export const membershipRoleEnum = pgEnum("membership_role", [
  "owner",
  "admin",
  "member",
]);

export const platformEnum = pgEnum("platform", [
  "openai_ads",
  "amazon_ads",
  "apple_ads",
  "x_ads",
  "rtb_house",
  "adjust",
  "appsflyer",
  "shopify",
  "google_ads",
  "meta_ads",
  "tiktok_ads",
  "bing_ads",
  "pinterest_ads",
  "snapchat_ads",
  "reddit_ads",
  "linkedin_ads",
  "ga4",
  "search_console",
]);

export const connectionStatusEnum = pgEnum("connection_status", [
  "pending",
  "active",
  "expired",
  "revoked",
]);

export const orgs = pgTable("orgs", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  plan: planEnum("plan").notNull().default("enterprise"),
  enterpriseSeatLimit: integer("enterprise_seat_limit"),
  billingCurrency: text("billing_currency").notNull().default("usd"),
  billingCadence: text("billing_cadence").notNull().default("monthly"),
  legacyProSeats: integer("legacy_pro_seats").notNull().default(0),
  referredByOrgId: uuid("referred_by_org_id"),
  stripeCustomerId: text("stripe_customer_id"),
  stripeSubscriptionId: text("stripe_subscription_id"),
  extraAccounts: integer("extra_accounts").notNull().default(0),
  extraSeats: integer("extra_seats").notNull().default(0),
  billingStatus: text("billing_status"),
  trialUsedAt: timestamp("trial_used_at", { withTimezone: true }),
  currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
  cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
  planUntil: timestamp("plan_until", { withTimezone: true }),
  stripeScheduleId: text("stripe_schedule_id"),
  pendingPlan: planEnum("pending_plan"),
  pendingPlanAt: timestamp("pending_plan_at", { withTimezone: true }),
  pendingCadence: text("pending_cadence"),
  onboardingDismissedAt: timestamp("onboarding_dismissed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const billingCheckoutAttempts = pgTable("billing_checkout_attempts", {
  orgId: uuid("org_id").primaryKey().references(() => orgs.id, { onDelete: "cascade" }),
  attemptId: uuid("attempt_id").notNull(),
  params: jsonb("params").notNull(),
  sessionId: text("session_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});
export const billingLocks = pgTable("billing_locks", {
  orgId: uuid("org_id").primaryKey().references(() => orgs.id, { onDelete: "cascade" }),
  owner: uuid("owner").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

export const billingEvents = pgTable("billing_events", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  orgId: uuid("org_id").references(() => orgs.id, { onDelete: "set null" }),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
});

export const creativeViews = pgTable("creative_views", {
  workspaceId: uuid("workspace_id").notNull(),
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
  clerkUserId: text("clerk_user_id").notNull(),
  name: text("name").notNull(),
  clientLabel: text("client_label"),
  config: jsonb("config").notNull(),
  revision: integer("revision").notNull().default(1),
  createdAt: timestamp("created_at", {withTimezone:true}).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", {withTimezone:true}).notNull().defaultNow(),
  deletedAt: timestamp("deleted_at", {withTimezone:true}),
}, table => [
  index("creative_views_owner_idx").on(table.orgId, table.clerkUserId),
  uniqueIndex("creative_views_name_idx").on(table.orgId,table.workspaceId,table.clerkUserId,sql`lower(${table.name})`,sql`lower(coalesce(${table.clientLabel},''))`,sql`(${table.config}->>'platform')`,sql`(${table.config}->>'account_id')`).where(sql`${table.deletedAt} IS NULL`),
]);

export const creativeBriefs = pgTable("creative_briefs", {
  workspaceId: uuid("workspace_id").notNull(),
  id:uuid("id").primaryKey().defaultRandom(),
  orgId:uuid("org_id").notNull().references(()=>orgs.id,{onDelete:"cascade"}),
  clerkUserId:text("clerk_user_id").notNull(),platform:text("platform").notNull(),accountId:text("account_id").notNull(),
  profile:jsonb("profile").notNull(),revision:integer("revision").notNull().default(1),
  updatedAt:timestamp("updated_at",{withTimezone:true}).notNull().defaultNow(),deletedAt:timestamp("deleted_at",{withTimezone:true}),
},t=>[uniqueIndex("creative_briefs_account_idx").on(t.orgId,t.workspaceId,t.clerkUserId,t.platform,t.accountId)]);

export const creativeReviews = pgTable("creative_reviews", {
  workspaceId: uuid("workspace_id").notNull(),
  id:uuid("id").primaryKey().defaultRandom(),
  orgId:uuid("org_id").notNull().references(()=>orgs.id,{onDelete:"cascade"}),
  clerkUserId:text("clerk_user_id").notNull(),platform:text("platform").notNull(),accountId:text("account_id").notNull(),
  requestId:uuid("request_id").notNull(),requestConfig:jsonb("request_config").notNull(),report:jsonb("report").notNull(),
  createdAt:timestamp("created_at",{withTimezone:true}).notNull().defaultNow(),deletedAt:timestamp("deleted_at",{withTimezone:true}),
  shareTokenHash:text("share_token_hash"),shareExpiresAt:timestamp("share_expires_at",{withTimezone:true}),
},t=>[
  uniqueIndex("creative_reviews_request_idx").on(t.orgId,t.clerkUserId,t.requestId),
  index("creative_reviews_owner_idx").on(t.orgId,t.clerkUserId,t.platform,t.accountId,t.createdAt),
  uniqueIndex("creative_reviews_share_idx").on(t.shareTokenHash).where(sql`${t.shareTokenHash} IS NOT NULL`),
]);

export const campaignLaunches = pgTable("campaign_launches", {
  id: uuid("id").primaryKey(),
  orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
  workspaceId: uuid("workspace_id").notNull(),
  clerkUserId: text("clerk_user_id").notNull(),
  requestId: uuid("request_id").notNull(),
  inputHash: text("input_hash").notNull(),
  revision: integer("revision").notNull().default(1),
  planHash: text("plan_hash").notNull(),
  plan: jsonb("plan").notNull(),
  steps: jsonb("steps").notNull().default({}),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  uniqueIndex("campaign_launches_request_idx").on(t.orgId, t.clerkUserId, t.requestId),
  index("campaign_launches_owner_idx").on(t.orgId, t.clerkUserId, t.createdAt.desc()),
  check("campaign_launches_revision_check", sql`${t.revision} > 0`),
  foreignKey({name:'campaign_launches_workspace_fk',columns:[t.orgId,t.workspaceId],foreignColumns:[workspaces.orgId,workspaces.id]}),
]);

export const users = pgTable("users", {
  qualifiedSignupAt: timestamp("qualified_signup_at", {withTimezone:true}),
  signupSource: text("signup_source").notNull().default("web"),
  utmSource: text("utm_source").notNull().default("unattributed"),
  utmMedium: text("utm_medium"),
  utmCampaign: text("utm_campaign"),
  utmContent: text("utm_content"),
  utmTerm: text("utm_term"),
  referrer: text("referrer"),
  landingPage: text("landing_page"),
  fbclid: text("fbclid"),
  fbp: text("fbp"),
  fbc: text("fbc"),
  gclid: text("gclid"),
  rdtCid: text("rdt_cid"),
  twclid: text("twclid"),
  signupIp: text("signup_ip"),
  signupUserAgent: text("signup_user_agent"),
  posthogAnonId: uuid("posthog_anon_id"),
  signupSessionId: uuid("signup_session_id"),
  firstSeenAt: timestamp("first_seen_at", { withTimezone: true }),
  attributionRecordedAt: timestamp("attribution_recorded_at", { withTimezone: true }),

  id: uuid("id").primaryKey().defaultRandom(),
  clerkUserId: text("clerk_user_id").notNull(),
  email: text("email"),
  name: text("name"),
  welcomedAt: timestamp("welcomed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("users_clerk_user_id_idx").on(table.clerkUserId),
]);

export const lifecycleEmails = pgTable("lifecycle_emails", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("lifecycle_emails_org_kind_idx").on(t.orgId, t.kind),
]);

export const memberships = pgTable("memberships", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id")
    .notNull()
    .references(() => orgs.id, { onDelete: "cascade" }),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  role: membershipRoleEnum("role").notNull().default("member"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("memberships_org_user_idx").on(table.orgId, table.userId),
  uniqueIndex("memberships_single_owner_idx")
    .on(table.userId)
    .where(sql`${table.role} = 'owner'`),
]);

export const adConnections = pgTable("ad_connections", {
  label: text("label"),
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id")
    .notNull()
    .references(() => orgs.id, { onDelete: "cascade" }),
  platform: platformEnum("platform").notNull(),
  encryptedAccessToken: text("encrypted_access_token"),
  encryptedRefreshToken: text("encrypted_refresh_token"),
  accountIds: jsonb("account_ids").$type<string[]>().notNull().default([]),
  status: connectionStatusEnum("status").notNull().default("pending"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("ad_connections_org_platform_idx").on(table.orgId, table.platform),
]);

export const usageMonthly = pgTable("usage_monthly", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id")
    .notNull()
    .references(() => orgs.id, { onDelete: "cascade" }),
  periodStart: integer("period_start").notNull(),
  calls: integer("calls").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("usage_monthly_org_period_idx").on(table.orgId, table.periodStart),
]);

export const invitations = pgTable("invitations", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id")
    .notNull()
    .references(() => orgs.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  role: membershipRoleEnum("role").notNull().default("member"),
  workspaceGrants: jsonb("workspace_grants").$type<{ workspaceId: string; permission: "read" | "write" }[]>(),
  tokenHash: text("token_hash").notNull(),
  invitedByUserId: uuid("invited_by_user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("invitations_token_hash_idx").on(table.tokenHash),
  uniqueIndex("invitations_org_email_live_idx")
    .on(table.orgId, table.email)
    .where(sql`${table.acceptedAt} is null and ${table.revokedAt} is null`),
]);

export const rateWindows = pgTable("rate_windows", {
  id: uuid("id").primaryKey().defaultRandom(),
  scope: text("scope").notNull(),
  windowStart: integer("window_start").notNull(),
  units: integer("units").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("rate_windows_scope_start_idx").on(table.scope, table.windowStart),
]);

export const mcpTokens = pgTable("mcp_tokens", {
  oauthScope: text("oauth_scope").notNull().default("mcp"),
  oidcIdentity: jsonb("oidc_identity").$type<import("./oauth").OidcIdentity>(),
  workspaceIds: uuid("workspace_ids").array(),
  allWorkspaces: boolean("all_workspaces").notNull().default(false),
  workspaceId: uuid("workspace_id").notNull(),
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id")
    .notNull()
    .references(() => orgs.id, { onDelete: "cascade" }),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull(),
  refreshTokenHash: text("refresh_token_hash"),
  clientId: text("client_id"),
  label: text("label").notNull().default("Client MCP"),
  toolsVersion: text("tools_version"),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("mcp_tokens_hash_idx").on(table.tokenHash),
]);

export const mcpClients = pgTable("mcp_clients", {
  tokenEndpointAuthMethod: text("token_endpoint_auth_method").notNull().default("none"),
  clientSecretHash: text("client_secret_hash"),
  id: uuid("id").primaryKey().defaultRandom(),
  clientId: text("client_id").notNull(),
  clientName: text("client_name"),
  redirectUris: jsonb("redirect_uris").$type<string[]>().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("mcp_clients_client_id_idx").on(table.clientId),
]);

export const mcpAuthCodes = pgTable("mcp_auth_codes", {
  oauthScope: text("oauth_scope").notNull().default("mcp"),
  oidcNonce: text("oidc_nonce"),
  oidcIdentity: jsonb("oidc_identity").$type<import("./oauth").OidcIdentity>(),
  workspaceIds: uuid("workspace_ids").array(),
  allWorkspaces: boolean("all_workspaces").notNull().default(false),
  workspaceId: uuid("workspace_id").notNull(),
  id: uuid("id").primaryKey().defaultRandom(),
  codeHash: text("code_hash").notNull(),
  clientId: text("client_id").notNull(),
  orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  redirectUri: text("redirect_uri").notNull(),
  codeChallenge: text("code_challenge").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  consumedAt: timestamp("consumed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("mcp_auth_codes_hash_idx").on(table.codeHash),
]);

export type Plan = (typeof planEnum.enumValues)[number];
export type Platform = (typeof platformEnum.enumValues)[number];
export type Org = typeof orgs.$inferSelect;
export type User = typeof users.$inferSelect;
export type Membership = typeof memberships.$inferSelect;
export type AdConnection = typeof adConnections.$inferSelect;
export type UsageMonthly = typeof usageMonthly.$inferSelect;
export type Reward = typeof rewards.$inferSelect;
export type RateWindow = typeof rateWindows.$inferSelect;
export type Invitation = typeof invitations.$inferSelect;
export type MembershipRole = (typeof membershipRoleEnum.enumValues)[number];
export type McpToken = typeof mcpTokens.$inferSelect;
export type McpClient = typeof mcpClients.$inferSelect;
export type McpAuthCode = typeof mcpAuthCodes.$inferSelect;

export const skillEvents = pgTable(
  "skill_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    skillSlug: text("skill_slug").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("skill_events_org_time_idx").on(t.orgId, t.createdAt)],
);

export const rewards = pgTable(
  "rewards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    action: text("action").notNull(),
    calls: integer("calls").notNull(),
    verifiedAt: timestamp("verified_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("rewards_org_action_idx").on(t.orgId, t.action)],
);

export const toolEvents = pgTable(
  "tool_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    tool: text("tool").notNull(),
    ok: boolean("ok").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("tool_events_org_time_idx").on(t.orgId, t.createdAt)],
);

export const workspaces = pgTable("workspaces", {
 id: uuid("id").primaryKey().defaultRandom(), orgId: uuid("org_id").notNull().references(() => orgs.id),
 name: text("name").notNull(), isDefault: boolean("is_default").notNull().default(false),
 createdAt: timestamp("created_at", {withTimezone:true}).notNull().defaultNow(), archivedAt: timestamp("archived_at", {withTimezone:true}),
},t=>[uniqueIndex("workspaces_org_id_idx").on(t.orgId,t.id),uniqueIndex("workspaces_default_idx").on(t.orgId).where(sql`${t.isDefault}`)]);
export const workspaceMemberships = pgTable("workspace_memberships", {
 orgId: uuid("org_id").notNull(), workspaceId: uuid("workspace_id").notNull(), userId: uuid("user_id").notNull(), permission: text("permission").notNull(),
},t=>[primaryKey({columns:[t.workspaceId,t.userId]}),foreignKey({columns:[t.orgId,t.workspaceId],foreignColumns:[workspaces.orgId,workspaces.id]}),foreignKey({columns:[t.orgId,t.userId],foreignColumns:[memberships.orgId,memberships.userId]})]);
export const workspaceAccounts = pgTable("workspace_accounts", {
 orgId: uuid("org_id").notNull(), workspaceId: uuid("workspace_id").notNull(), platform: text("platform").notNull(), accountId: text("account_id").notNull(),
},t=>[primaryKey({columns:[t.orgId,t.workspaceId,t.platform,t.accountId]}),index("workspace_accounts_account_idx").on(t.orgId,t.platform,t.accountId),foreignKey({columns:[t.orgId,t.workspaceId],foreignColumns:[workspaces.orgId,workspaces.id]})]);

const launcherOwnership=()=>({orgId:uuid('org_id').notNull().references(()=>orgs.id,{onDelete:'cascade'}),workspaceId:uuid('workspace_id').notNull()});
const launcherWorkspaceFk=(name:string,t:{orgId:AnyPgColumn;workspaceId:AnyPgColumn})=>foreignKey({name:name+'_workspace_fk',columns:[t.orgId,t.workspaceId],foreignColumns:[workspaces.orgId,workspaces.id]});
export const launcherFigmaGrants=pgTable('launcher_figma_grants',{
  id:uuid('id').primaryKey().defaultRandom(),clientId:text('client_id').notNull(),providerAccountId:text('provider_account_id').notNull(),
  encryptedCredentials:text('encrypted_credentials').notNull(),refreshLease:uuid('refresh_lease'),refreshUntil:timestamp('refresh_until',{withTimezone:true}),
  refreshRequired:boolean('refresh_required').notNull().default(false),revision:bigint('revision',{mode:'number'}).notNull().default(1),
  updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow(),
},t=>[unique('launcher_figma_grants_client_id_provider_account_id_key').on(t.clientId,t.providerAccountId)]);
export const launcherConnections=pgTable('launcher_connections',{
  providerAccountId:text('provider_account_id'),canonicalConnectionId:uuid('canonical_connection_id').references(():AnyPgColumn=>launcherConnections.id),
  figmaGrantId:uuid('figma_grant_id').references(()=>launcherFigmaGrants.id,{onDelete:'set null'}),
  id:uuid('id').primaryKey().defaultRandom(),...launcherOwnership(),provider:text('provider').notNull(),label:text('label').notNull(),
  encryptedCredentials:text('encrypted_credentials').notNull(),scopes:jsonb('scopes').notNull(),connectedBy:text('connected_by').notNull(),
  refreshLease:uuid('refresh_lease'),refreshUntil:timestamp('refresh_until',{withTimezone:true}),revokedAt:timestamp('revoked_at',{withTimezone:true}),
  createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow(),
},t=>[uniqueIndex('launcher_connection_identity').on(t.orgId,t.workspaceId,t.provider,t.providerAccountId).where(sql`${t.canonicalConnectionId} IS NULL AND ${t.providerAccountId} IS NOT NULL`),launcherWorkspaceFk('launcher_connections',t),index('launcher_connections_owner').on(t.orgId,t.provider),index('launcher_connections_figma_grant').on(t.figmaGrantId).where(sql`${t.figmaGrantId} IS NOT NULL`),check('launcher_connections_provider_check',sql`${t.provider} IN ('google_drive','dropbox','figma','frameio','keepeek')`)]);
export const launcherOauthStates=pgTable('launcher_oauth_states',{
  tokenHash:text('token_hash').primaryKey(),...launcherOwnership(),userId:text('user_id').notNull(),provider:text('provider').notNull(),verifier:text('verifier').notNull(),expiresAt:timestamp('expires_at',{withTimezone:true}).notNull(),
},t=>[launcherWorkspaceFk('launcher_oauth_states',t)]);
export const launcherImports=pgTable('launcher_imports',{
  id:uuid('id').primaryKey(),...launcherOwnership(),userId:text('user_id').notNull(),requestId:uuid('request_id').notNull(),inputHash:text('input_hash').notNull(),
  periodStart:timestamp('period_start',{withTimezone:true}).notNull(),reservedBytes:bigint('reserved_bytes',{mode:'number'}).notNull(),consumedBytes:bigint('consumed_bytes',{mode:'number'}).notNull().default(0),
  state:text('state').notNull().default('queued'),expiresAt:timestamp('expires_at',{withTimezone:true}).notNull().default(sql`now()+interval '48 hours'`),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
},t=>[launcherWorkspaceFk('launcher_imports',t),unique('launcher_imports_org_id_user_id_request_id_key').on(t.orgId,t.userId,t.requestId),check('launcher_imports_reserved_bytes_check',sql`${t.reservedBytes}>=0`),check('launcher_imports_consumed_bytes_check',sql`${t.consumedBytes}>=0`),check('launcher_imports_state_check',sql`${t.state} IN ('queued','running','ready','failed','cancelled','expired')`)]);
export const launcherMedia=pgTable('launcher_media',{
  id:uuid('id').primaryKey(),importId:uuid('import_id').notNull().references(()=>launcherImports.id,{onDelete:'cascade'}),...launcherOwnership(),userId:text('user_id').notNull(),
  name:text('name').notNull(),mimeType:text('mime_type').notNull(),byteLength:bigint('byte_length',{mode:'number'}).notNull(),source:jsonb('source').notNull(),state:text('state').notNull().default('queued'),
  objectKey:text('object_key'),sha256:text('sha256'),uploadedBytes:bigint('uploaded_bytes',{mode:'number'}).notNull().default(0),multipartId:text('multipart_id'),parts:jsonb('parts').notNull().default([]),
  leaseId:uuid('lease_id'),leaseUntil:timestamp('lease_until',{withTimezone:true}),attempts:integer('attempts').notNull().default(0),error:text('error'),
  expiresAt:timestamp('expires_at',{withTimezone:true}).notNull(),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
  replacementId:uuid('replacement_id').references(():AnyPgColumn=>launcherMedia.id,{onDelete:'set null'}),
  receivedBytes:bigint('received_bytes',{mode:'number'}).notNull().default(0),receivedParts:jsonb('received_parts').notNull().default({}),transportBytes:bigint('transport_bytes',{mode:'number'}).notNull().default(0),
},t=>[launcherWorkspaceFk('launcher_media',t),check('launcher_media_byte_length_check',sql`${t.byteLength}>0`),index('launcher_media_pending').on(t.state,t.leaseUntil),index('launcher_media_expiry').on(t.expiresAt).where(sql`${t.state}<>'purged'`)]);
export const launcherRuns=pgTable('launcher_runs',{
  launchId:uuid('launch_id').primaryKey().references(()=>campaignLaunches.id,{onDelete:'cascade'}),...launcherOwnership(),userId:text('user_id').notNull(),
  revision:integer('revision').notNull(),planHash:text('plan_hash').notNull(),periodStart:timestamp('period_start',{withTimezone:true}).notNull(),reservedAds:integer('reserved_ads').notNull(),confirmedAds:integer('confirmed_ads').notNull().default(0),
  state:text('state').notNull().default('queued'),leaseId:uuid('lease_id'),leaseUntil:timestamp('lease_until',{withTimezone:true}),attempts:integer('attempts').notNull().default(0),
  nextAt:timestamp('next_at',{withTimezone:true}).notNull().defaultNow(),error:text('error'),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
},t=>[launcherWorkspaceFk('launcher_runs',t),check('launcher_runs_reserved_ads_check',sql`${t.reservedAds}>=0`),check('launcher_runs_confirmed_ads_check',sql`${t.confirmedAds}>=0`),index('launcher_runs_pending').on(t.state,t.nextAt)]);
export const launcherClientSettings=pgTable('launcher_client_settings',{
  ...launcherOwnership(),clientKey:text('client_key').notNull(),revision:integer('revision').notNull().default(1),settings:jsonb('settings').notNull(),updatedBy:text('updated_by').notNull(),updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().defaultNow(),
},t=>[launcherWorkspaceFk('launcher_client_settings',t),primaryKey({columns:[t.orgId,t.workspaceId,t.clientKey]})]);
export const launcherCostWindows=pgTable('launcher_cost_windows',{
  key:text('key').notNull(),windowStart:timestamp('window_start',{withTimezone:true}).notNull(),expiresAt:timestamp('expires_at',{withTimezone:true}).notNull(),units:bigint('units',{mode:'number'}).notNull(),
},t=>[primaryKey({columns:[t.key,t.windowStart]}),check('launcher_cost_windows_units_check',sql`${t.units}>=0`),index('launcher_cost_expiry').on(t.expiresAt)]);
export const launcherMediaPickers=pgTable('launcher_media_pickers',{
  id:uuid('id').primaryKey(),...launcherOwnership(),userId:text('user_id').notNull(),requestId:uuid('request_id').notNull(),inputHash:text('input_hash').notNull(),folders:jsonb('folders').notNull(),importRequestId:uuid('import_request_id').notNull(),
  expiresAt:timestamp('expires_at',{withTimezone:true}).notNull().default(sql`now()+interval '48 hours'`),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
},t=>[launcherWorkspaceFk('launcher_media_pickers',t),unique('launcher_media_pickers_org_id_workspace_id_user_id_request_id_key').on(t.orgId,t.workspaceId,t.userId,t.requestId),index('launcher_media_pickers_expiry').on(t.expiresAt)]);

export const redditVisitors = pgTable('reddit_visitors', {
  attribution: jsonb('attribution').notNull().default({}),
  id: uuid('id').primaryKey(),
  consentAt: timestamp('consent_at', { withTimezone: true }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
  orgId: uuid('org_id').references(() => orgs.id, { onDelete: 'cascade' }),
  matchData: jsonb('match_data').notNull().default({}),
  clickId: text('click_id'),
  clickAt: timestamp('click_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [index('reddit_visitors_user').on(t.userId)]);
export const redditConversions = pgTable('reddit_conversions', {
  id: text('id').primaryKey(),
  visitorId: uuid('visitor_id').notNull().references(() => redditVisitors.id, { onDelete: 'cascade' }),
  event: jsonb('event').notNull(),
  eventAt: timestamp('event_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  attempts: integer('attempts').notNull().default(0),
  nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
  deliveredAt: timestamp('delivered_at', { withTimezone: true }),
  discardedAt: timestamp('discarded_at', { withTimezone: true }),
  lastStatus: integer('last_status'),
}, t => [index('reddit_conversions_pending').on(t.nextAttemptAt).where(sql`${t.deliveredAt} IS NULL AND ${t.discardedAt} IS NULL`), index('reddit_conversions_visitor').on(t.visitorId,t.createdAt)]);

export const enterpriseLeads = pgTable("enterprise_leads", {
  id: uuid("id").primaryKey(), tokenHash: text("token_hash").notNull(), email: text("email").notNull(), ipHash: text("ip_hash").notNull(),
  attribution: jsonb("attribution").notNull().default({}), context: jsonb("context").notNull().default({}), details: jsonb("details").notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(), updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp("completed_at", { withTimezone: true }), notifiedAt: timestamp("notified_at", { withTimezone: true }),
  notificationAttempts: integer("notification_attempts").notNull().default(0), nextNotificationAt: timestamp("next_notification_at", { withTimezone: true }).notNull().defaultNow(),
});

