-- What changed, when and by whom. The module only ever adds rows here.
-- Item names are copied into details, so a record still reads correctly after a rename.
create table cf_audit (
  id bigint generated always as identity primary key,
  workspace_id text not null references cf_workspaces(id) on delete cascade,
  at timestamptz not null default now(),
  actor text,
  action text not null,
  item_id uuid,
  details jsonb not null default '{}'
);
create index cf_audit_by_workspace on cf_audit (workspace_id, id desc);

-- An item's whole plan after each change, as {"2026-12-01": 4500000} in hundredths.
create table cf_plan_versions (
  workspace_id text not null,
  item_id uuid not null,
  version integer not null,
  audit_id bigint not null references cf_audit(id) on delete cascade,
  plan jsonb not null,
  primary key (item_id, version),
  foreign key (workspace_id, item_id) references cf_items(workspace_id, id) on delete cascade
);

-- Plans made before history existed become version 1.
with existing as (
  select p.workspace_id, p.item_id, i.name, jsonb_object_agg(p.on_date::text, p.amount) as plan
  from cf_plans p join cf_items i on i.id = p.item_id
  group by p.workspace_id, p.item_id, i.name
), logged as (
  insert into cf_audit (workspace_id, action, item_id, details)
  select workspace_id, 'plan.start', item_id, jsonb_build_object('item', name) from existing
  returning id, item_id
)
insert into cf_plan_versions (workspace_id, item_id, version, audit_id, plan)
select e.workspace_id, e.item_id, 1, l.id, e.plan from existing e join logged l on l.item_id = e.item_id;
