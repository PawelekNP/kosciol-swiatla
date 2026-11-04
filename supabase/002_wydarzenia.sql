-- ============================================================
--  Światła kościół — aktualizacja bazy: harmonogram wydarzeń
--  Wklej w Supabase: SQL Editor -> New query -> Run
--  (można uruchomić kilka razy, nic się nie zepsuje)
-- ============================================================

-- harmonogram: [{"day":0,"start":"09:00","end":"13:00"}, ...]   (day: 0 = niedziela, 1 = poniedziałek ... 6 = sobota)
alter table events add column if not exists schedule jsonb not null default '[]';

-- przykładowe wydarzenia na start (tylko jeśli jeszcze żadnych nie ma)
insert into events (name, color, sort, schedule)
select * from (values
  ('Nabożeństwo', '#3b82f6', 1, '[{"day":0,"start":"09:00","end":"13:30"}]'::jsonb),
  ('Młodzieżówka', '#a855f7', 2, '[]'::jsonb)
) v(name, color, sort, schedule)
where not exists (select 1 from events);

-- odśwież listę kolumn w API (żeby panel od razu widział zmiany)
notify pgrst, 'reload schema';
