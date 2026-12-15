-- Interregnum 12 — yabancı anahtar indeksleri (yalnızca game şeması, yalnızca CREATE INDEX).
-- Supabase performans danışmanı (0001_unindexed_foreign_keys) bulgularından, silme yolunu
-- etkileyenler: bir karakter, savaş, cemiyet ya da forum konusu silindiğinde PostgreSQL
-- referans veren tabloyu tarar; indeks yoksa bu tablo büyüdükçe silme yavaşlar.
-- Katalog tablolarına (item_bases, enemies, cosmetics …) giden anahtarlar bilerek dışarıda:
-- o satırlar pratikte silinmez, sıcak tablolara (items, characters) fazladan yazma yükü eklenmez.
-- Forum tablolarına dokunmaz.

-- karakter silinince (hesap silme yolu) taranan tablolar
create index if not exists ledger_actor_idx              on game.ledger (actor_id);
create index if not exists world_boss_damage_char_idx    on game.world_boss_damage (char_id);
create index if not exists bounty_claims_char_idx        on game.bounty_claims (char_id);
create index if not exists arena_ratings_char_idx        on game.arena_ratings (char_id);
create index if not exists guild_war_matches_attacker_idx on game.guild_war_matches (attacker_char);
create index if not exists guild_war_matches_defender_idx on game.guild_war_matches (defender_char);
create index if not exists guild_war_matches_winner_idx   on game.guild_war_matches (winner_char);
create index if not exists guild_wars_declared_by_idx    on game.guild_wars (declared_by);
create index if not exists guilds_created_by_idx         on game.guilds (created_by);
create index if not exists world_bosses_last_hit_idx     on game.world_bosses (last_hit_char);
create index if not exists arena_seasons_lord_idx        on game.arena_seasons (lord_char);

-- savaş silinince (karakterle birlikte zincirleme) taranan tablolar
create index if not exists bounty_claims_battle_idx      on game.bounty_claims (battle_id);
create index if not exists guild_war_matches_battle_idx  on game.guild_war_matches (battle_id);

-- cemiyet silinince taranan tablo
create index if not exists guild_wars_attacker_idx       on game.guild_wars (attacker_guild);
create index if not exists guild_wars_defender_idx       on game.guild_wars (defender_guild);
create index if not exists guild_wars_winner_idx         on game.guild_wars (winner_guild);

-- forum konusu silinince (moderatör silmesi) taranan oyun tabloları
create index if not exists announcements_topic_idx       on game.announcements (topic_id);
create index if not exists guilds_forum_topic_idx        on game.guilds (forum_topic_id);
