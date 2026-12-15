-- Interregnum: izole oyun şeması. public (forum), private ve storage nesnelerine dokunmaz.
create schema if not exists game;
comment on schema game is 'Interregnum oyun tabloları (izole). Forum tabloları public şemasında kalır.';

-- Data API rollerinin şemayı görebilmesi için USAGE.
grant usage on schema game to anon, authenticated, service_role;

-- Sunucu tarafı (service_role, RLS'i zaten bypass eder): yeni nesnelerde tam yetki.
alter default privileges for role postgres in schema game grant all on tables to service_role;
alter default privileges for role postgres in schema game grant all on sequences to service_role;
alter default privileges for role postgres in schema game grant execute on functions to service_role;

-- anon / authenticated için varsayılan tablo yetkisi BİLEREK verilmez:
-- her oyun tablosunda RLS açılıp gereken yetki tablo bazında açıkça GRANT edilmelidir.
