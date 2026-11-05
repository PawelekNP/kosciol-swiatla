-- Miejsca (np. Kościół, NPrecords): każde ma swoje lampy, sceny, wydarzenia i komputer.
-- Typy lamp są wspólne. Zawiera też zdalne sterowanie (nie trzeba uruchamiać 005).
create table if not exists sites (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  sort int not null default 0,
  created_at timestamptz not null default now()
);
alter table sites enable row level security;
drop policy if exists "zalogowani" on sites;
create policy "zalogowani" on sites for all to authenticated using (true) with check (true);

-- pierwsze miejsce = to, co już jest (kościół)
insert into sites (name, sort) select 'Kościół', 0 where not exists (select 1 from sites);

alter table fixtures     add column if not exists site_id uuid references sites(id) on delete cascade;
alter table events       add column if not exists site_id uuid references sites(id) on delete cascade;
alter table scenes       add column if not exists site_id uuid references sites(id) on delete cascade;
alter table publications add column if not exists site_id uuid references sites(id) on delete cascade;
update fixtures     set site_id = (select id from sites order by sort, created_at limit 1) where site_id is null;
update events       set site_id = (select id from sites order by sort, created_at limit 1) where site_id is null;
update scenes       set site_id = (select id from sites order by sort, created_at limit 1) where site_id is null;
update publications set site_id = (select id from sites order by sort, created_at limit 1) where site_id is null;

-- Komputer w danym miejscu: stan (co 15 s) + polecenia z panelu
create table if not exists agents (
  site_id uuid primary key references sites(id) on delete cascade,
  data jsonb,
  seen_at timestamptz default now()
);
create table if not exists agent_commands (
  id bigserial primary key,
  cmd text not null,
  created_at timestamptz default now(),
  done_at timestamptz,
  result text
);
alter table agent_commands add column if not exists site_id uuid references sites(id) on delete cascade;
alter table agents enable row level security;
alter table agent_commands enable row level security;
drop policy if exists "zalogowani" on agents;
create policy "zalogowani" on agents for all to authenticated using (true) with check (true);
drop policy if exists "zalogowani" on agent_commands;
create policy "zalogowani" on agent_commands for all to authenticated using (true) with check (true);
drop table if exists agent_status;

notify pgrst, 'reload schema';
