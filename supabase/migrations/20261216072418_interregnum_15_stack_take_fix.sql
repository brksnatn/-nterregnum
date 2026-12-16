-- Interregnum 15 · game._stack_take düzeltmesi (yığının son adedi).
--
-- 05_characters'taki _stack_take önce `qty = qty - p_qty` güncellemesi yapıp sonra 0'a düşen
-- satırı siliyordu. stacks_qty_chk (qty > 0) kısıtı UPDATE anında denetlendiği için yığının
-- TAMAMI alınırken (ör. oyuncunun son iksirini içtiği savaşın commit'i) işlem
-- "violates check constraint stacks_qty_chk" hatasıyla düşüyordu. Yerel savaş motoru uçtan
-- uca testinde yakalandı (supabase/tests/engine_e2e.ts).
--
-- Yalnızca game şemasındaki bu yardımcı fonksiyon değişir; imza, dönüş değeri (kalan adet,
-- tamamı alındıysa 0) ve IG_STACK hatası aynıdır. CREATE OR REPLACE yetkileri korur.
-- Hiçbir tablo, forum (public) nesnesi ya da Storage kovası etkilenmez.

create or replace function game._stack_take(p_char uuid, p_def text, p_qty integer) returns integer
language plpgsql set search_path = '' as $$
declare v_qty integer;
begin
  if p_qty <= 0 then return 0; end if;
  select qty into v_qty from game.stacks
   where owner_id = p_char and def_id = p_def
     for update;
  if not found or v_qty < p_qty then
    raise exception 'IG_STACK: Yeterli malzemen yok.' using errcode = 'P0001';
  end if;
  if v_qty = p_qty then
    delete from game.stacks where owner_id = p_char and def_id = p_def;
    return 0;
  end if;
  update game.stacks set qty = qty - p_qty
   where owner_id = p_char and def_id = p_def
  returning qty into v_qty;
  return v_qty;
end $$;
