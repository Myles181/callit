#!/usr/bin/env bash
#
# Callit API smoke test — hits every endpoint and prints the HTTP status.
#
# Usage:
#   BASE=http://localhost:8080 \
#   TOKEN=<privy access token> \   # optional; needed for the 10 authed routes
#   MARKET=<market pubkey> \        # optional; auto-discovered from the feed
#   ./scripts/smoke.sh
#
# Public routes run with no TOKEN. Authed routes are skipped (marked SKIP) when
# TOKEN is empty. POST /api/markets is not exercised here because it needs a
# freshly created on-chain market + tx signature (see the create flow).

set -u
BASE="${BASE:-http://localhost:8080}"
TOKEN="${TOKEN:-}"
MARKET="${MARKET:-}"
Q="${Q:-lu}"

pass=0 fail=0 skip=0
LAST_BODY=""

say() { printf '%b\n' "$*"; }

# hit <METHOD> <PATH> <public|auth> [json-body]
hit() {
  local method="$1" path="$2" kind="$3" body="${4:-}"
  local label; label=$(printf '%-4s %s' "$method" "$path")

  if [ "$kind" = "auth" ] && [ -z "$TOKEN" ]; then
    printf '  %-52s \033[33mSKIP\033[0m (no TOKEN)\n' "$label"
    skip=$((skip + 1)); LAST_BODY=""; return
  fi

  local args=(-s -X "$method" -w $'\n%{http_code}' -H 'content-type: application/json')
  [ "$kind" = "auth" ] && args+=(-H "authorization: Bearer $TOKEN")
  [ -n "$body" ] && args+=(--data "$body")

  local out code resp
  out=$(curl "${args[@]}" "$BASE$path" 2>/dev/null)
  code=${out##*$'\n'}; resp=${out%$'\n'*}
  LAST_BODY=$resp

  local color snippet
  if [ "$code" -ge 200 ] && [ "$code" -lt 300 ]; then color='\033[32m'; pass=$((pass + 1))
  else color='\033[31m'; fail=$((fail + 1)); fi
  snippet=$(printf '%s' "$resp" | tr -d '\n' | cut -c1-70)
  printf '  %-52s '"$color"'%s\033[0m  %s\n' "$label" "$code" "$snippet"
}

# crude JSON string field extractor (avoids a jq dependency)
field() { printf '%s' "$1" | sed -nE 's/.*"'"$2"'":"?([^",}]*)"?.*/\1/p' | head -1; }

say "\n\033[1mCallit API smoke test\033[0m  →  $BASE"
[ -z "$TOKEN" ] && say "\033[33m(no TOKEN set — authed routes will be skipped)\033[0m"

say "\n\033[1mPublic\033[0m"
hit GET  "/health" public
hit GET  "/api/markets?sort=closing" public
FEED="$LAST_BODY"
hit GET  "/api/markets?sort=popular" public

# Auto-discover a market pubkey from the feed if not provided.
if [ -z "$MARKET" ]; then
  MARKET=$(field "$FEED" "pubkey")
  [ -n "$MARKET" ] && say "  (discovered MARKET=$MARKET)"
fi

if [ -n "$MARKET" ]; then
  hit GET "/api/markets/$MARKET" public
  hit GET "/api/markets/$MARKET/quote?side=yes&amount=10" public
  hit GET "/m/$MARKET" public
else
  say "  \033[33m(no markets yet — skipping market/quote/share routes)\033[0m"
fi

say "\n\033[1mAuthed\033[0m"
hit POST "/api/session" auth
USERNAME=$(field "$LAST_BODY" "username")
[ -n "$USERNAME" ] && say "  (username=$USERNAME)"
hit GET  "/api/me" auth
hit POST "/api/me/username/reroll" auth
hit GET  "/api/me/positions" auth
hit GET  "/api/me/notifications" auth
hit POST "/api/me/notifications/read" auth
hit GET  "/api/users/search?q=$Q" auth
[ -n "$USERNAME" ] && hit GET "/api/users/$USERNAME" public
hit POST "/api/faucet" auth
[ -n "$MARKET" ] && hit POST "/api/markets/$MARKET/refresh" auth '{"txSig":"smoketest"}'

say "\n\033[1mSummary\033[0m  \033[32m$pass ok\033[0m / \033[31m$fail failed\033[0m / \033[33m$skip skipped\033[0m\n"
[ "$fail" -eq 0 ]
