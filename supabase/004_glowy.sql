-- Głowy ruchome: ustawienia lampy (odwrócenie obrotu/pochylenia, zapisane pozycje)
alter table fixtures add column if not exists opts jsonb;
notify pgrst, 'reload schema';
