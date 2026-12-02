#!/usr/bin/env bash
# Test de migraties + RLS tegen een lokale PostgreSQL met PostGIS.
# Gebruik: DATABASE_URL=postgres://postgres@localhost:5432/postgres ./supabase/tests/run.sh
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
DB="${DATABASE_URL:-postgres://postgres@localhost:5432/postgres}"
TEST_DB="swiftroute_test_$$"
psql "$DB" -q -c "create database $TEST_DB" >/dev/null
trap 'psql "$DB" -q -c "drop database if exists $TEST_DB" >/dev/null' EXIT
URL="${DB%/*}/$TEST_DB"
psql "$URL" -q -v ON_ERROR_STOP=1 -f "$DIR/00_supabase_stubs.sql" >/dev/null
for f in "$DIR"/../migrations/*.sql; do psql "$URL" -q -v ON_ERROR_STOP=1 -f "$f" >/dev/null; done
psql "$URL" -q -v ON_ERROR_STOP=1 -f "$DIR/10_rls_test.sql"
