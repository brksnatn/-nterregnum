-- Interregnum 11 · Şehir Tellalı için forumda yeni bir kategori ve oda.
-- FORUM VERİSİNE YAZAR: public.categories ve public.rooms'a birer satır EKLER (INSERT).
-- Mevcut hiçbir satır değişmez ya da silinmez, şema değişmez. Forumun kendi denetim
-- tetikleyicileri (audit_structure) bu eklemeleri audit_logs'a normal şekilde yazar.
-- Oda türü '' (sıradan oda); 'defter' türü kullanılmaz.
-- Tellal hesabı (Authentication → Users ile açılacak) hazır olunca kimliği ayrıca
-- game.config.tellal_profile_id'ye yazılır; o zamana dek duyurular kuyrukta bekler.

insert into public.categories (id, name, subtitle, is_green, sort_order)
values ('w-interregnum', 'Kule: Interregnum', 'Sınır Başkenti''nden haberler', false, 5)
on conflict (id) do nothing;

insert into public.rooms (id, category_id, name, subtitle, description, kind, sort_order)
values ('sehir-tellali', 'w-interregnum', 'Şehir Tellalı', 'Fermanlar ve büyük zaferler',
        'Interregnum''da düşen Dünya Boss''ları, yeni Arena Lordları ve Cemiyet savaşlarının sonuçları burada ilan edilir.',
        '', 1)
on conflict (id) do nothing;

update game.config set value = '"sehir-tellali"', updated_at = now() where key = 'tellal_room_id';
