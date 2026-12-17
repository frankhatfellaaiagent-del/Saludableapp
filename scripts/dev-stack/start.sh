#!/usr/bin/env bash
# Local end-to-end stack WITHOUT Docker: PostgreSQL (real migrations + RLS)
# + PostgREST + a small test gateway for auth/storage.
# For smoke tests only — production runs on Supabase.
#
#   POSTGREST_BIN=/path/to/postgrest ./scripts/dev-stack/start.sh
#
# Then run the app with the variables printed at the end.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
PG_BIN="${PG_BIN:-$(dirname "$(command -v initdb || ls -d /usr/lib/postgresql/*/bin/initdb | tail -1)")}"
POSTGREST_BIN="${POSTGREST_BIN:?Set POSTGREST_BIN to a PostgREST binary (https://github.com/PostgREST/postgrest/releases)}"
WORK="${DEV_STACK_DIR:-$(mktemp -d)}"
PG_PORT=54331; REST_PORT=54330; GATEWAY_PORT=54321
export JWT_SECRET="dev-only-secret-dev-only-secret-dev-only"

RUN=()
if [ "$(id -u)" = "0" ]; then chmod 755 "$WORK"; mkdir -p "$WORK/pg"; touch "$WORK/pg.log"; chown postgres "$WORK/pg" "$WORK/pg.log"; RUN=(runuser -u postgres --); fi
mkdir -p "$WORK/pg" "$WORK/storage"

"${RUN[@]}" "$PG_BIN/initdb" -D "$WORK/pg" -U postgres -A trust >/dev/null
"${RUN[@]}" "$PG_BIN/pg_ctl" -D "$WORK/pg" -o "-p $PG_PORT -c listen_addresses=127.0.0.1 -k $WORK/pg" -l "$WORK/pg.log" -w start >/dev/null
PSQL=(psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -p "$PG_PORT" -U postgres -d postgres)
"${PSQL[@]}" -f "$ROOT/supabase/tests/00_supabase_stub.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do "${PSQL[@]}" -f "$f"; done
node -e '
  const users = require(process.argv[1]);
  for (const u of users) {
    console.log(`insert into auth.users (id, email, raw_user_meta_data) values (${"\x27"}${u.id}${"\x27"}, ${"\x27"}${u.email}${"\x27"}, ${"\x27"}${JSON.stringify({ full_name: u.name })}${"\x27"});`);
    console.log(`update public.profiles set role = ${"\x27"}${u.role}${"\x27"} where id = ${"\x27"}${u.id}${"\x27"};`);
  }' "$HERE/users.json" | "${PSQL[@]}"

cat > "$WORK/postgrest.conf" <<CONF
db-uri = "postgres://authenticator:test@127.0.0.1:$PG_PORT/postgres"
db-schemas = "public"
db-anon-role = "anon"
jwt-secret = "$JWT_SECRET"
server-host = "127.0.0.1"
server-port = $REST_PORT
CONF
"$POSTGREST_BIN" "$WORK/postgrest.conf" >"$WORK/postgrest.log" 2>&1 &
echo $! > "$WORK/postgrest.pid"
STORAGE_DIR="$WORK/storage" GATEWAY_PORT=$GATEWAY_PORT POSTGREST_URL="http://127.0.0.1:$REST_PORT" \
  node "$HERE/gateway.mjs" >"$WORK/gateway.log" 2>&1 &
echo $! > "$WORK/gateway.pid"
sleep 2

cat <<OUT
Dev stack running (state in $WORK). Stop with:
  kill \$(cat $WORK/postgrest.pid) \$(cat $WORK/gateway.pid); $PG_BIN/pg_ctl -D $WORK/pg stop

NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:$GATEWAY_PORT
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_test
SUPABASE_SECRET_KEY=sb_secret_test

Test users (password): admin@test.local (test-admin-1), fabian@test.local (test-collector-1), persona@test.local (test-consumer-1)
OUT
