-- Światła kościół — układ segmentów na lampie (do efektów)
alter table fixture_types add column if not exists layout jsonb;

-- Wasze panele 200W: 4 kolumny × 2 rzędy, numeracja wężykiem
update fixture_types set layout = '{"cols":4,"rows":2,"order":"snake"}'
where layout is null and name ilike 'Panel LED RGB 200W%';

notify pgrst, 'reload schema';
