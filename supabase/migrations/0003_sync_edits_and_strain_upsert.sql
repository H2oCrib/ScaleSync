-- 1. pushHarvest upserts harvest_strains (INSERT ... ON CONFLICT DO UPDATE).
--    Postgres requires an UPDATE policy for the conflict path, so re-pushing a
--    harvest (outbox retry, re-import) was rejected by RLS without this.
create policy "anon update strains" on public.harvest_strains
  for update to anon using (true) with check (true);

-- 2. Undo / delete of a reading on the weighing station now syncs to the
--    cloud. Without this the removed plant stayed in Supabase and inflated
--    totals, and re-scanning the same tag hit unique (harvest_id, tag_id).
create policy "anon delete readings" on public.harvest_readings
  for delete to anon using (true);
