#!/bin/bash
# Ship the current code to the gbcl-webhook Lambda.
#
#   ./deploy.sh
#
# Runs the unit tests, installs production dependencies, zips this folder and
# uploads it. The function, its URL, role and network were created once by
# hand; see README.md. Environment variables are not touched here.
set -euo pipefail

FUNCTION="gbcl-webhook"
REGION="us-east-2"
DIR="$(cd "$(dirname "$0")" && pwd)"
ZIP="$(mktemp -d)/gbcl-webhook.zip"

node --test "$DIR/../../test/gbcl_webhook.test.js"

cd "$DIR"
npm ci --omit=dev --no-audit --no-fund
zip -qr "$ZIP" index.js webhook.js store.js package.json node_modules

aws lambda update-function-code --region "$REGION" --function-name "$FUNCTION" \
    --zip-file "fileb://$ZIP" --query 'LastModified' --output text
aws lambda wait function-updated --region "$REGION" --function-name "$FUNCTION"
echo "Deployed $FUNCTION"
