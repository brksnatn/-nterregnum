#!/usr/bin/env bash
# Yerel test: boş bir PostgreSQL'de Supabase taklidi + tüm oyun migrasyonları + duman testi.
# Canlı Supabase'e bağlanmaz. Kullanım: PGHOST=/var/lib/postgresql PGPORT=54329 ./run_local.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
export PGUSER="${PGUSER:-postgres}"
db="${IG_TEST_DB:-ig_test}"
psql -qX -d postgres -c "drop database if exists $db" -c "create database $db"
run() { psql -qX -v ON_ERROR_STOP=1 -d "$db" -f "$1" >/dev/null && echo "ok  $(basename "$1")"; }
run "$here/00_supabase_stub.sql"
for f in "$here"/../migrations/*.sql; do run "$f"; done
if [ "${1:-}" != "--no-smoke" ]; then
  psql -X -q -t -A -v ON_ERROR_STOP=1 -d "$db" -f "$here/smoke.sql" 2>&1 | sed -n "/^$/d; s/^psql:[^ ]* NOTICE:  //p; /ERROR\|CONTEXT\|TAMAM/p"; test "${PIPESTATUS[0]}" -eq 0
fi
