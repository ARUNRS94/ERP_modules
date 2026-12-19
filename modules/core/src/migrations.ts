import type { Migration } from "./migrate";

export const migrations: Migration[] = [
  {
    name: "001_init",
    sql: `
-- Shared by every module. Tables are prefixed erp_ so they can live in a host app's database.

-- Document number counters: one row per document type and period (financial year, month…).
create table erp_counters (
  workspace_id text not null,
  key text not null,
  period text not null default '',
  value bigint not null default 0,
  primary key (workspace_id, key, period)
);

-- A workspace's own number patterns, e.g. sales.order = "SO/{fy}/{seq:4}".
create table erp_number_formats (
  workspace_id text not null,
  key text not null,
  pattern text not null,
  primary key (workspace_id, key)
);

-- Who changed what, written in the same transaction as the change.
create table erp_audit (
  id bigint generated always as identity primary key,
  workspace_id text not null,
  at timestamptz not null default now(),
  actor text,
  module text not null,
  entity text not null,
  entity_id text,
  ref text,
  action text not null,
  details jsonb
);
create index erp_audit_entity_idx on erp_audit (workspace_id, entity, entity_id);
create index erp_audit_recent_idx on erp_audit (workspace_id, id desc);
`,
  },
];
