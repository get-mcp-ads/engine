import { QUERY_LIMITS } from "@get-mcp-ads/data";
import { MAX_SEGMENT_ATTEMPTS } from "@get-mcp-ads/data/store";

export function openapi(origin = "") {
  const response = { description: "Successful response" },
    body = {
      required: true,
      content: { "application/json": { schema: { type: "object" } } },
    };
  const operation = (summary: string, write = false) => ({
    summary,
    ...(write ? { requestBody: body } : {}),
    responses: {
      "200": response,
      "201": { description: "Resource created" },
      "404": { description: "Resource not found" },
      "409": { description: "Resource state or idempotency conflict" },
      "410": { description: "Extraction expired" },
      "503": { description: "Temporary service failure" },
      "202": { description: "Extraction accepted; poll the Location URL" },
      "401": { description: "Invalid or expired credential" },
      "403": { description: "Account or scope not allowed" },
      "422": { description: "Invalid report or incompatible fields" },
      "429": { description: "Request or row allowance reached" },
    },
  });
  return {
    openapi: "3.1.0",
    info: {
      title: "Get MCP Ads Data API",
      version: "1.0.0",
      description:
        "Shared advertising reports, authenticated downloads and scheduled destinations. Create organization-scoped keys in the dashboard. Test keys return synthetic data. Source metrics retain their documented meanings. Polling and downloads are not additional request credits.",
    },
    servers: [{ url: origin }],
    security: [{ apiKey: [] }],
    components: {
      securitySchemes: {
        apiKey: {
          type: "http",
          scheme: "bearer",
          description: "gma_live_… or gma_test_… API key",
        },
      },
      schemas: {
        Synchronization: {
          type: "object",
          additionalProperties: false,
          required: ["name", "query", "destination_id", "interval_minutes"],
          properties: {
            name: { type: "string", minLength: 1, maxLength: 100 },
            query: { $ref: "#/components/schemas/ReportQuery" },
            destination_id: { type: "string", format: "uuid" },
            interval_minutes: { type: "integer", minimum: 60, maximum: 44640 },
            lookback_days: {
              type: "integer",
              minimum: 1,
              maximum: 366,
              default: 7,
            },
            timezone: { type: "string", default: "UTC" },
          },
        },
        Error: {
          type: "object",
          required: ["code", "message"],
          properties: {
            code: { type: "string" },
            message: { type: "string", description: "Stable, generic explanation." },
            provider_message: {
              type: "string",
              maxLength: 300,
              description: "The source's own reason, sanitized: no credentials, signed URLs or email addresses.",
            },
            fields: {
              type: "array",
              items: { type: "string" },
              description: "Requested fields named by the error, when known.",
            },
            invalid_fields: {
              type: "array",
              items: {
                type: "object",
                properties: { field: { type: "string" }, reason: { type: "string" } },
              },
              description: "Validation errors list every invalid field at once.",
            },
            request_id: { type: "string" },
          },
        },
        Export: {
          type: "object",
          properties: {
            id: { type: "string", format: "uuid" },
            state: {
              type: "string",
              enum: ["queued", "running", "succeeded", "failed", "blocked", "cancelled"],
              description: "failed, blocked and cancelled are final. A provider rejection (invalid field, permission, other 4xx) fails at once; transient errors (5xx, timeouts, rate limits) are retried while the export stays queued.",
            },
            progress: {
              type: "object",
              properties: { completed: { type: "integer" }, total: { type: "integer" } },
            },
            attempts: {
              type: ["integer", "null"],
              description: "Attempts for the current segment while queued or running; restarts after each completed segment. null once finished.",
            },
            max_attempts: {
              type: ["integer", "null"],
              description: `Attempts per segment before a transient error becomes final (${MAX_SEGMENT_ATTEMPTS}). null once finished.`,
            },
            next_attempt_at: {
              type: ["string", "null"],
              format: "date-time",
              description: "When a queued export is next attempted. null otherwise.",
            },
            row_count: { type: "integer" },
            delivery_state: { type: "string" },
            created_at: { type: "string", format: "date-time" },
            finished_at: { type: ["string", "null"], format: "date-time" },
            expires_at: { type: "string", format: "date-time" },
            source: { type: "string" },
            account_ids: { type: "array", items: { type: "string" } },
            error: {
              oneOf: [{ $ref: "#/components/schemas/Error" }, { type: "null" }],
              description: "Final error, only when state is failed or blocked.",
            },
            last_error: {
              oneOf: [{ $ref: "#/components/schemas/Error" }, { type: "null" }],
              description: "The last attempt's error while the export is queued or running and will be retried.",
            },
            links: { type: "object" },
          },
        },
        CatalogField: {
          type: "object",
          required: ["name", "kind", "levels"],
          properties: {
            name: { type: "string" },
            kind: { type: "string", enum: ["dimension", "metric"] },
            label: { type: "string" },
            category: { type: "string" },
            format: { type: "string" },
            type: { type: "string" },
            description: { type: "string" },
            levels: {
              type: "array",
              items: { type: "string", enum: ["account", "campaign", "ad_group", "ad"] },
              description: "Report levels that accept this field.",
            },
            compatible_resources: {
              type: "array",
              items: { type: "string" },
              description: "Google Ads: resources the field can be read from (query.resource).",
            },
            report_types: {
              type: "array",
              items: { type: "string" },
              description: "Microsoft Ads: native report types carrying the field (query.report_type).",
            },
          },
        },
        Catalog: {
          type: "object",
          properties: {
            name: { type: "string" },
            dimensions: { type: "array", items: { type: "string" } },
            metrics: { type: "array", items: { type: "string" } },
            levels: { type: "array", items: { type: "string" } },
            fields: { type: "array", items: { $ref: "#/components/schemas/CatalogField" } },
            limits: {
              type: "object",
              properties: {
                dimensions: { type: "integer" },
                metrics: { type: "integer" },
                account_ids: { type: "integer" },
                filters: { type: "integer" },
                filter_groups: { type: "integer" },
                filters_per_group: { type: "integer" },
              },
            },
          },
        },
        ReportQuery: {
          type: "object",
          required: [
            "source",
            "account_ids",
            "date_range",
            "dimensions",
            "metrics",
          ],
          properties: {
            source: { type: "string" },
            account_ids: {
              type: "array",
              items: { type: "string" },
              minItems: 1,
              maxItems: QUERY_LIMITS.account_ids,
              uniqueItems: true,
            },
            date_range: {
              type: "object",
              required: ["start", "end"],
              properties: {
                start: { type: "string", format: "date" },
                end: { type: "string", format: "date" },
              },
            },
            level: {
              type: "string",
              enum: ["account", "campaign", "ad_group", "ad"],
            },
            dimensions: {
              type: "array",
              items: { type: "string" },
              minItems: 1,
              maxItems: QUERY_LIMITS.dimensions,
              description: `Include date for daily rows; omit it for native totals over date_range, grouped by the selected dimensions. Filters apply to these report rows. At most ${QUERY_LIMITS.dimensions}; some sources allow fewer (GET /v1/catalog/{source} limits).`,
            },
            metrics: {
              type: "array",
              items: { type: "string" },
              minItems: 1,
              maxItems: QUERY_LIMITS.metrics,
              description: `At most ${QUERY_LIMITS.metrics}; some sources allow fewer (GET /v1/catalog/{source} limits). Dimensions and metrics must be distinct.`,
            },
            openai_ads_options: {
              type: "object", additionalProperties: false, description: "ChatGPT Ads report attribution, retained on exports and every refresh. Campaign goals are unchanged. Add one country/device/platform dimension for delivery breakdowns.",
              properties: {
                attribution_window_days: { type: "integer", enum: [7, 14, 30], default: 30 },
                view_through_attribution_window_days: { type: "integer", enum: [0, 1], default: 1 },
                attribution_time_basis: { type: "string", enum: ["ad_event_time", "conversion_time"], default: "ad_event_time" },
              },
            },
            appsflyer_options: {
              type: "object", additionalProperties: false, description: "AppsFlyer Master only. Saved currency, timezone and native filters are reused on each refresh. Each account is one selected app; date breakdowns separate activity-date and install-date metrics.",
              properties: {
                currency: { type: "string", enum: ["USD", "preferred"], default: "USD" },
                timezone: { type: "string", enum: ["UTC", "preferred"], default: "UTC" },
                native_filters: { type: "object", additionalProperties: false, properties: Object.fromEntries(["pid", "c", "af_prt", "af_channel", "af_siteid", "geo"].map(k => [k, { type: "array", minItems: 1, maxItems: 100, items: { type: "string", minLength: 1, maxLength: 500 } }])) },
              },
            },
            adjust_options: {
              type: "object", additionalProperties: false, description: "Adjust only. Saved measurement settings are reused on every export and refresh; reporting environment comes from the selected connection.",
              properties: {
                currency: { type: "string", pattern: "^[A-Z]{3}$", description: "Defaults to the application's native currency." },
                utc_offset: { type: "string", default: "+00:00" },
                attribution_source: { type: "string", enum: ["first", "dynamic"], default: "dynamic" },
                attribution_types: { type: "array", items: { type: "string", enum: ["click", "impression", "engaged_ad"] } },
                reattributed: { type: "string", enum: ["all", "true", "false"], default: "all" },
                ad_spend_mode: { type: "string", enum: ["adjust", "network", "mixed"], default: "network" },
                cohort_maturity: { type: "string", enum: ["mature", "immature"], default: "immature" },
                os_names: { type: "array", items: { type: "string" } },
                iap_revenue_mode: { type: "string", enum: ["GROSS_100", "GROSS_85", "GROSS_70", "GROSS_60"], default: "GROSS_100" },
              },
            },
            resource: { type: "string", description: "Google Ads resource from the source catalog." },
            report_type: { type: "string", description: "Microsoft, Amazon, Apple or Pinterest report type from catalog.query_options." },
            attribution_days: { type: "string", enum: ["1", "7", "14", "30"], description: "Amazon attribution window." },
            placement: { type: "string", enum: ["ALL_ON_TWITTER", "PUBLISHER_NETWORK"] },
            entity_ids: { type: "array", items: { type: "string" }, maxItems: QUERY_LIMITS.entity_ids, description: "Optional X entity IDs or Apple campaign parent IDs." },
            filters: {
              type: "array",
              maxItems: QUERY_LIMITS.filters,
              items: {
                type: "object",
                required: ["field", "operator", "value"],
                properties: {
                  field: { type: "string" },
                  operator: {
                    type: "string",
                    enum: ["eq", "ne", "in", "not_in", "contains", "not_contains", "gt", "gte", "lt", "lte"],
                  },
                  value: {},
                },
              },
            },
          },
        },
      },
    },
    paths: {
      "/v1/accounts": {
        get: operation("List accounts currently allowed by this key"),
      },
      "/v1/sources": {
        get: operation("List report sources and their capabilities"),
      },
      "/v1/catalog/{source}": {
        parameters: [
          {
            in: "path",
            name: "source",
            required: true,
            schema: { type: "string" },
          },
        ],
        get: {
          ...operation("Discover fields, their levels and the query limits"),
          responses: {
            ...operation("").responses,
            "200": {
              description: "Name lists, per-field metadata and limits",
              content: { "application/json": { schema: { $ref: "#/components/schemas/Catalog" } } },
            },
          },
        },
      },
      "/v1/reports/query": {
        post: {
          ...operation(
            "Query a report; larger requests return an asynchronous extraction",
            true,
          ),
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ReportQuery" },
              },
            },
          },
        },
      },
      "/v1/exports": {
        get: operation("List the workspace's extractions whose accounts this credential holds"),
        post: {
          ...operation(
            "Create an extraction (reports:read and exports:create)",
            true,
          ),
          parameters: [
            {
              in: "header",
              name: "Idempotency-Key",
              schema: { type: "string" },
            },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["query"],
                  properties: {
                    query: { $ref: "#/components/schemas/ReportQuery" },
                    destination_id: { type: "string", format: "uuid" },
                  },
                },
              },
            },
          },
        },
      },
      "/v1/exports/{id}": {
        parameters: [
          {
            in: "path",
            name: "id",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
        ],
        get: {
          ...operation("Get extraction status (exports:read); any key of the workspace holding its accounts"),
          responses: {
            ...operation("").responses,
            "200": {
              description: "Extraction status",
              content: { "application/json": { schema: { $ref: "#/components/schemas/Export" } } },
            },
          },
        },
        delete: operation("Cancel pending extraction (exports:create)"),
      },
      "/v1/exports/{id}/rows": {
        parameters: [
          {
            in: "path",
            name: "id",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
          { in: "query", name: "cursor", schema: { type: "string" } },
          {
            in: "query",
            name: "limit",
            schema: { type: "integer", minimum: 1, maximum: 1000 },
          },
        ],
        get: operation("Read an immutable result page"),
      },
      "/v1/exports/{id}/download": {
        parameters: [
          {
            in: "path",
            name: "id",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
          {
            in: "query",
            name: "format",
            schema: { type: "string", enum: ["json", "csv", "jsonl"] },
          },
        ],
        get: operation("Download a complete result with current authorization"),
      },
      "/v1/destinations": {
        get: operation("List the key's allowed destinations"),
      },
      "/v1/syncs": {
        get: operation("List synchronizations"),
        post: {
          ...operation("Create a paused synchronization (syncs:write)", true),
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/Synchronization" },
              },
            },
          },
        },
      },
      "/v1/reports": {
        get: operation(
          "List saved report definitions allowed by the current accounts (reports:read)",
        ),
      },
      "/v1/syncs/{id}/latest": {
        parameters: [
          {
            in: "path",
            name: "id",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
        ],
        get: operation(
          "Read the latest complete unexpired snapshot metadata (syncs:read and exports:read)",
        ),
      },
      ...Object.fromEntries(
        ["pause", "resume", "run", "archive"].map((action) => [
          `/v1/syncs/{id}/${action}`,
          {
            parameters: [
              {
                in: "path",
                name: "id",
                required: true,
                schema: { type: "string", format: "uuid" },
              },
            ],
            post: operation(`${action} a synchronization (syncs:write)`),
          },
        ]),
      ),
      "/v1/usage": {
        get: operation("Read usage and limits; overages are blocked"),
      },
    },
  };
}
