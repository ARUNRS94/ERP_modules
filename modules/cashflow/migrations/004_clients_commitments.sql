-- A company (tenant) holds many clients; each client has its own cash flow.
-- Existing cash flows join the "default" company.
alter table cf_workspaces add column tenant_id text not null default 'default';
alter table cf_workspaces add column name text not null default 'My business';
alter table cf_workspaces add column archived boolean not null default false;
alter table cf_workspaces alter column tenant_id drop default;
alter table cf_workspaces alter column name drop default;
create index cf_workspaces_by_tenant on cf_workspaces (tenant_id, lower(name));

-- Figures for the client list, so it doesn't recalculate hundreds of cash flows on every visit.
-- A row is out of date when the client has a newer audit record or it was made on another day.
create table cf_client_summaries (
  workspace_id text primary key references cf_workspaces(id) on delete cascade,
  as_of date not null,
  audit_id bigint not null,
  data jsonb not null
);

-- A specific payment or receipt someone expects, such as "PO 123". It counts towards the plan
-- on its due date, and keeps the date it was first planned for so the two can be compared.
create table cf_commitments (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  item_id uuid not null,
  reference text not null,
  party text not null default '',
  amount bigint not null check (amount > 0),
  original_date date not null,
  due_date date not null,
  cancelled boolean not null default false,
  note text not null default '',
  created_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, item_id) references cf_items(workspace_id, id) on delete cascade
);
create index cf_commitments_by_due on cf_commitments (workspace_id, due_date);
create index cf_commitments_by_original on cf_commitments (workspace_id, original_date);

-- Every change of due date, with the reason given.
create table cf_commitment_moves (
  id bigint generated always as identity primary key,
  workspace_id text not null,
  commitment_id uuid not null,
  at timestamptz not null default now(),
  actor text,
  from_date date not null,
  to_date date not null,
  reason text not null default '',
  foreign key (workspace_id, commitment_id) references cf_commitments(workspace_id, id) on delete cascade
);
create index cf_commitment_moves_by_commitment on cf_commitment_moves (commitment_id);

-- Entries that pay or receive a commitment.
alter table cf_entries add column commitment_id uuid;
alter table cf_entries add constraint cf_entries_commitment foreign key (workspace_id, commitment_id)
  references cf_commitments(workspace_id, id) on delete set null (commitment_id);
create index cf_entries_by_commitment on cf_entries (commitment_id) where commitment_id is not null;
