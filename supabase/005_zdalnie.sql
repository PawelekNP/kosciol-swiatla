-- Zdalnie: stan komputera w kościele + polecenia z panelu (aktualizacja, restart)
create table if not exists agent_status (
  id int primary key default 1,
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
alter table agent_status enable row level security;
alter table agent_commands enable row level security;
drop policy if exists "zalogowani" on agent_status;
create policy "zalogowani" on agent_status for all to authenticated using (true) with check (true);
drop policy if exists "zalogowani" on agent_commands;
create policy "zalogowani" on agent_commands for all to authenticated using (true) with check (true);
notify pgrst, 'reload schema';
