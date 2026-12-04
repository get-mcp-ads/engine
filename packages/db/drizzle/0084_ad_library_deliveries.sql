CREATE TABLE IF NOT EXISTS ad_library_deliveries (
    id uuid PRIMARY KEY,
    org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
    workspace_id uuid NOT NULL,
    created_by text NOT NULL,
    request_id uuid NOT NULL,
    name text NOT NULL,
    connection_id uuid NOT NULL,
    account_label text NOT NULL,
    brand_keys jsonb,
    platforms jsonb,
    content text NOT NULL CHECK (content IN ('originals','thumbnails')),
    start_from date NOT NULL,
    frequency text NOT NULL CHECK (frequency IN ('daily','weekly')),
    weekday smallint CHECK (weekday BETWEEN 0 AND 6),
    hour smallint NOT NULL CHECK (hour BETWEEN 0 AND 23),
    timezone text NOT NULL,
    state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','paused')),
    pause_reason text,
    next_run_at timestamptz NOT NULL,
    lease_until timestamptz,
    attempts integer NOT NULL DEFAULT 0,
    run jsonb,
    last_run jsonb,
    folder_id text,
    month text,
    month_bytes bigint NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    deleted_at timestamptz
  );
CREATE UNIQUE INDEX IF NOT EXISTS ad_library_deliveries_request_idx ON ad_library_deliveries (org_id, workspace_id, request_id);
CREATE INDEX IF NOT EXISTS ad_library_deliveries_due_idx ON ad_library_deliveries (next_run_at) WHERE state = 'active' AND deleted_at IS NULL;
CREATE TABLE IF NOT EXISTS ad_library_delivery_items (
    delivery_id uuid NOT NULL REFERENCES ad_library_deliveries(id) ON DELETE CASCADE,
    creative text NOT NULL,
    run_id uuid NOT NULL,
    files integer NOT NULL DEFAULT 0,
    bytes bigint NOT NULL DEFAULT 0,
    row jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (delivery_id, creative)
  );
CREATE INDEX IF NOT EXISTS ad_library_delivery_items_run_idx ON ad_library_delivery_items (run_id, created_at);
