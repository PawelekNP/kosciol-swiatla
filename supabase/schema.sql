-- ============================================================
--  Światła kościół — baza danych (etap 2)
--  Wklej całość w Supabase: SQL Editor -> New query -> Run
-- ============================================================

-- Typy lamp (szablony): jakie kanały ma dana lampa
create table if not exists fixture_types (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  -- lista kanałów w kolejności od adresu lampy, np.
  -- [{"label":"Czerwony 1","kind":"red","segment":1}, ...]
  -- kind: dimmer | red | green | blue | white | amber | uv | strobe | pan | tilt | other
  channels jsonb not null default '[]',
  created_at timestamptz not null default now()
);

-- Lampy w kościele
create table if not exists fixtures (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  type_id uuid not null references fixture_types(id) on delete restrict,
  address int not null check (address between 1 and 512),
  grp text,                       -- grupa, np. "Panele lewe"
  pos_x real not null default 0,  -- położenie na planie sali (0..1)
  pos_y real not null default 0,
  sort int not null default 0,
  created_at timestamptz not null default now()
);

-- Wydarzenia (Nabożeństwo, Młodzieżówka...) — używane od etapu 4
create table if not exists events (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  color text,
  sort int not null default 0,
  created_at timestamptz not null default now()
);

-- Sceny
create table if not exists scenes (
  id uuid primary key default gen_random_uuid(),
  event_id uuid references events(id) on delete cascade,
  name text not null,
  fade_ms int not null default 1000,
  -- ustawienia lamp: {"<id lampy>": {"dimmer":255,"red":200,...} lub {"ch":[...]} }
  data jsonb not null default '{}',
  sort int not null default 0,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

-- Opublikowane wersje (to "zasysa" komputer w kościele)
create table if not exists publications (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  note text,
  snapshot jsonb not null
);

-- Dostęp: tylko zalogowani użytkownicy (konta zakładasz ręcznie w panelu Supabase)
alter table fixture_types enable row level security;
alter table fixtures      enable row level security;
alter table events        enable row level security;
alter table scenes        enable row level security;
alter table publications  enable row level security;

do $$
declare t text;
begin
  foreach t in array array['fixture_types','fixtures','events','scenes','publications'] loop
    execute format('drop policy if exists "zalogowani" on %I', t);
    execute format('create policy "zalogowani" on %I for all to authenticated using (true) with check (true)', t);
  end loop;
end $$;

-- ============================================================
--  Dane startowe: Wasze obecne lampy
-- ============================================================
do $$
declare
  t_dimmer uuid;
  t_panel  uuid;
  segs jsonb := '[]';
  i int;
begin
  if exists (select 1 from fixture_types) then return; end if;

  insert into fixture_types (name, channels)
  values ('Dimmer (1 kanał)', '[{"label":"Jasność","kind":"dimmer"}]')
  returning id into t_dimmer;

  for i in 1..8 loop
    segs := segs || jsonb_build_array(
      jsonb_build_object('label','Czerwony '||i,'kind','red','segment',i),
      jsonb_build_object('label','Zielony '||i,'kind','green','segment',i),
      jsonb_build_object('label','Niebieski '||i,'kind','blue','segment',i));
  end loop;
  insert into fixture_types (name, channels)
  values ('Panel LED RGB 200W (24 kanały, 8 segmentów)', segs)
  returning id into t_panel;

  insert into fixtures (name, type_id, address, grp, pos_x, pos_y, sort) values
    ('PC 1', t_dimmer, 1, 'PC-ty', 0.2, 0.15, 1),
    ('PC 2', t_dimmer, 2, 'PC-ty', 0.4, 0.15, 2),
    ('PC 3', t_dimmer, 3, 'PC-ty', 0.6, 0.15, 3),
    ('PC 4', t_dimmer, 4, 'PC-ty', 0.8, 0.15, 4),
    ('Panele A', t_panel, 67, 'Panele', 0.3, 0.6, 5),
    ('Panele B', t_panel, 92, 'Panele', 0.7, 0.6, 6);
end $$;
