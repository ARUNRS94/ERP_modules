-- Warn when the projected balance drops below this.
alter table cf_workspaces add column minimum_balance bigint not null default 0;
