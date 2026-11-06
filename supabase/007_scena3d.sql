-- Scena 3D: wymiary sali i elementy (ekran LED, krata, podest, totem, ściana) dla każdego miejsca
alter table sites add column if not exists stage jsonb;
notify pgrst, 'reload schema';
