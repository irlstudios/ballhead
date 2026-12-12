#!/bin/bash
# Send a signed ping to the live gbcl-webhook, signed the way GBCL signs.
# Reads the secret from the Lambda's config so it never has to be pasted.
#
#   ./ping.sh        expect: HTTP 200 {"ok":true,"pong":true}
set -euo pipefail

FUNCTION="gbcl-webhook"
REGION="us-east-2"
URL="https://r432t66bq57fs4m4oih7z7gmbi0fnbzq.lambda-url.us-east-2.on.aws/"

SECRET=$(aws lambda get-function-configuration --region "$REGION" --function-name "$FUNCTION" \
    --query 'Environment.Variables.GBCL_SIGNING_SECRET' --output text)
TS=$(date +%s)
BODY="{\"id\":\"evt_ping_$TS\",\"type\":\"ping\"}"
SIG=$(printf '%s.%s' "$TS" "$BODY" | openssl dgst -sha256 -hmac "$SECRET" -hex | sed 's/^.* //')

curl -sS -w '\nHTTP %{http_code}\n' -X POST "$URL" \
    -H 'Content-Type: application/json' \
    -H 'X-GBCL-Event: ping' \
    -H "X-GBCL-Timestamp: $TS" \
    -H "X-GBCL-Signature: v1=$SIG" \
    --data-binary "$BODY"
