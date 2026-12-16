#!/usr/bin/env bash
# Yerel test: boş bir PostgreSQL'de Supabase taklidi + oyun migrasyonları + testler.
# Canlı Supabase'e bağlanmaz. Kullanım: PGHOST=/var/lib/postgresql PGPORT=54329 ./run_local.sh [--no-smoke|--no-e2e]
#
# İki veritabanı kurar:
#   ig_test : tüm migrasyonlar, *_seed_* HARİÇ  → smoke.sql (kendi küçük kataloğunu ekler)
#   ig_seed : tüm migrasyonlar                  → seed_check.sql (MVP içeriğini doğrular)
#                                                 → engine_e2e.ts (savaş motoru + svc_battle_*; Node ≥ 22.6)
# --no-smoke yalnızca kurar, test çalıştırmaz; --no-e2e motor uçtan uca testini atlar.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
export PGUSER="${PGUSER:-postgres}"
run() { psql -qX -v ON_ERROR_STOP=1 -d "$1" -f "$2" >/dev/null && echo "ok  $(basename "$2")"; }
build() { # $1 = veritabanı, $2 = 1 ise seed migrasyonlarını atla
  psql -qX -d postgres -c "drop database if exists $1" -c "create database $1"
  run "$1" "$here/00_supabase_stub.sql"
  for f in "$here"/../migrations/*.sql; do
    if [ "$2" = 1 ] && [[ "$f" == *_seed_* ]]; then continue; fi
    run "$1" "$f"
  done
}
filter() { sed -n "/^$/d; s/^psql:[^ ]* NOTICE:  //p; /ERROR\|CONTEXT\|TAMAM/p"; }

build "${IG_TEST_DB:-ig_test}" 1
build "${IG_SEED_DB:-ig_seed}" 0
if [ "${1:-}" != "--no-smoke" ]; then
  psql -X -q -t -A -v ON_ERROR_STOP=1 -d "${IG_TEST_DB:-ig_test}" -f "$here/smoke.sql" 2>&1 | filter; test "${PIPESTATUS[0]}" -eq 0
  psql -X -q -t -A -v ON_ERROR_STOP=1 -d "${IG_SEED_DB:-ig_seed}" -f "$here/seed_check.sql" 2>&1 | filter; test "${PIPESTATUS[0]}" -eq 0
  psql -X -q -t -A -v ON_ERROR_STOP=1 -d "${IG_SEED_DB:-ig_seed}" -f "$here/shop.sql" 2>&1 | filter; test "${PIPESTATUS[0]}" -eq 0
  psql -X -q -t -A -v ON_ERROR_STOP=1 -d "${IG_SEED_DB:-ig_seed}" -f "$here/katedral.sql" 2>&1 | filter; test "${PIPESTATUS[0]}" -eq 0
  psql -X -q -t -A -v ON_ERROR_STOP=1 -d "${IG_SEED_DB:-ig_seed}" -f "$here/atolye.sql" 2>&1 | filter; test "${PIPESTATUS[0]}" -eq 0
  psql -X -q -t -A -v ON_ERROR_STOP=1 -d "${IG_SEED_DB:-ig_seed}" -f "$here/arena.sql" 2>&1 | filter; test "${PIPESTATUS[0]}" -eq 0
  psql -X -q -t -A -v ON_ERROR_STOP=1 -d "${IG_SEED_DB:-ig_seed}" -f "$here/market.sql" 2>&1 | filter; test "${PIPESTATUS[0]}" -eq 0
  psql -X -q -t -A -v ON_ERROR_STOP=1 -d "${IG_SEED_DB:-ig_seed}" -f "$here/cemiyet.sql" 2>&1 | filter; test "${PIPESTATUS[0]}" -eq 0
  if [ "${1:-}" != "--no-e2e" ]; then
    IG_SEED_DB="${IG_SEED_DB:-ig_seed}" "${NODE:-node}" "$here/engine_e2e.ts" | sed -n '/TAMAM/p'; test "${PIPESTATUS[0]}" -eq 0
  fi
fi
