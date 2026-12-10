-- Pulso: bucket público para las imágenes de resumen del cierre de cada charla.
-- Solo PNG, máximo 2 MB; cualquiera puede leer, y subir solo a este bucket (sin update ni delete).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('summaries', 'summaries', true, 2097152, array['image/png'])
on conflict (id) do nothing;

drop policy if exists "summaries_insert" on storage.objects;
create policy "summaries_insert" on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'summaries');
