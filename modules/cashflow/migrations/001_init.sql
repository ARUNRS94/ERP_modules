-- Every table is prefixed cf_ and scoped by workspace_id, so the module can
-- live in a host app's database and serve many tenants.
-- Money is stored as integer hundredths.

create table cf_workspaces (
  id text primary key,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  week_start smallint not null default 1 check (week_start between 0 and 6),
  year_start_month smallint not null default 1 check (year_start_month between 1 and 12),
  opening_balance bigint not null default 0,
  opening_date date not null,
  created_at timestamptz not null default now()
);

create table cf_categories (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null references cf_workspaces(id) on delete cascade,
  name text not null,
  kind text not null check (kind in ('income', 'expense')),
  position bigint generated always as identity,
  archived boolean not null default false,
  unique (workspace_id, id)
);

create table cf_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  category_id uuid not null,
  name text not null,
  position bigint generated always as identity,
  archived boolean not null default false,
  unique (workspace_id, id),
  foreign key (workspace_id, category_id) references cf_categories(workspace_id, id) on delete cascade
);

-- A plan is an amount on a date. A week's or month's plan is the sum of the
-- dates inside it, so the two views can never disagree.
create table cf_plans (
  workspace_id text not null,
  item_id uuid not null,
  on_date date not null,
  amount bigint not null check (amount >= 0),
  primary key (item_id, on_date),
  foreign key (workspace_id, item_id) references cf_items(workspace_id, id) on delete cascade
);
create index cf_plans_by_date on cf_plans (workspace_id, on_date);

-- One row per kind of record a host app sends: invoice, payment, order...
create table cf_income_sources (
  workspace_id text not null,
  source text not null,
  label text not null,
  item_id uuid not null,
  counted boolean not null default true,
  primary key (workspace_id, source),
  foreign key (workspace_id, item_id) references cf_items(workspace_id, id) on delete cascade
);

create table cf_entries (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  item_id uuid not null,
  on_date date not null,
  amount bigint not null,
  note text not null default '',
  source text,
  external_id text,
  created_at timestamptz not null default now(),
  check ((source is null) = (external_id is null)),
  unique (workspace_id, source, external_id),
  foreign key (workspace_id, item_id) references cf_items(workspace_id, id) on delete cascade,
  foreign key (workspace_id, source) references cf_income_sources(workspace_id, source) on delete cascade
);
create index cf_entries_by_date on cf_entries (workspace_id, on_date);
create index cf_entries_by_item on cf_entries (item_id, on_date);
