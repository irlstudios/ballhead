#!/bin/bash
# Set or rotate the signing secret GBCL gave us on the gbcl-webhook Lambda.
#
#   ./set-secret.sh
#
# Prompts for the secret so it never lands in shell history. Until a secret is
# set the endpoint answers 503 to everything.
set -euo pipefail

FUNCTION="gbcl-webhook"
REGION="us-east-2"

read -rsp "GBCL signing secret: " SECRET
echo
if [[ -z "$SECRET" ]]; then
  echo "No secret entered." >&2; exit 1
fi

# update-function-configuration replaces every variable, so merge the secret
# into the current set instead of sending it alone.
ENV_FILE="$(mktemp)"
trap 'rm -f "$ENV_FILE"' EXIT
aws lambda get-function-configuration --region "$REGION" --function-name "$FUNCTION" \
    --query 'Environment.Variables' --output json \
  | SECRET="$SECRET" ENV_FILE="$ENV_FILE" node -e '
      let input = "";
      process.stdin.on("data", (d) => { input += d; }).on("end", () => {
          const merged = { ...JSON.parse(input), GBCL_SIGNING_SECRET: process.env.SECRET };
          require("fs").writeFileSync(process.env.ENV_FILE, JSON.stringify({ Variables: merged }));
      });'

aws lambda update-function-configuration --region "$REGION" --function-name "$FUNCTION" \
    --environment "file://$ENV_FILE" --query 'LastUpdateStatus' --output text
aws lambda wait function-updated-v2 --region "$REGION" --function-name "$FUNCTION"
echo "Secret set on $FUNCTION"
