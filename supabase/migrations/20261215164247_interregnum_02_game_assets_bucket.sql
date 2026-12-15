-- Interregnum: harita, portre ve ikonlar için herkese açık okunabilir kova.
-- malikane-media kovasına ve onun politikalarına dokunmaz; tüm politikalar bucket_id = 'game-assets' ile sınırlıdır.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'game-assets', 'game-assets', true, 20971520, -- 20 MB
  array['image/png','image/jpeg','image/webp','image/avif','image/gif','image/svg+xml','application/json']
)
on conflict (id) do nothing;

-- Okuma: herkes.
create policy game_assets_public_read on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'game-assets');

-- Yazma: yalnızca forumda admin ve üstü (role_weight >= 3: admin, head_admin, owner),
-- onaylı ve yasaklı olmayan hesaplar (private.my_weight() bunları 0 döndürür).
-- service_role (sunucu) RLS'i zaten bypass eder.
create policy game_assets_admin_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'game-assets' and (select private.my_weight()) >= 3);

create policy game_assets_admin_update on storage.objects
  for update to authenticated
  using (bucket_id = 'game-assets' and (select private.my_weight()) >= 3)
  with check (bucket_id = 'game-assets' and (select private.my_weight()) >= 3);

create policy game_assets_admin_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'game-assets' and (select private.my_weight()) >= 3);
