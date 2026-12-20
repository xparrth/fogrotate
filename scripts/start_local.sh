#!/usr/bin/env bash
# Run the real Lambda handler and DynamoDB Local, never the AWS cloud.
set -euo pipefail
cd "$(dirname "$0")/.."

for tool in docker aws sam python; do
    command -v "$tool" >/dev/null || { echo "Missing $tool; see README.md"; exit 1; }
done
# SAM's Docker SDK does not always follow the active Docker CLI context.
# On macOS, explicitly use the local Desktop socket when one is available.
if [[ "$(uname -s)" == Darwin && -z "${DOCKER_HOST:-}" ]]; then
    docker_socket="$(docker context inspect --format '{{.Endpoints.docker.Host}}' 2>/dev/null || true)"
    if [[ "$docker_socket" == unix://* && -S "${docker_socket#unix://}" ]]; then
        export DOCKER_HOST="$docker_socket"
    elif [[ -S "$HOME/.docker/run/docker.sock" ]]; then
        export DOCKER_HOST="unix://$HOME/.docker/run/docker.sock"
    fi
fi
docker info >/dev/null 2>&1 || { echo "Start Docker Desktop first."; exit 1; }

# Keep actual AWS accounts, config, and credentials out of this process.
unset AWS_PROFILE AWS_DEFAULT_PROFILE AWS_SESSION_TOKEN AWS_SECURITY_TOKEN
unset AWS_ROLE_ARN AWS_WEB_IDENTITY_TOKEN_FILE AWS_ENDPOINT_URL AWS_ENDPOINT_URL_DYNAMODB
unset AWS_IGNORE_CONFIGURED_ENDPOINT_URLS
export AWS_ACCESS_KEY_ID=local
export AWS_SECRET_ACCESS_KEY=local
export AWS_DEFAULT_REGION=ap-south-1
export AWS_REGION=ap-south-1
export AWS_CONFIG_FILE=/dev/null
export AWS_SHARED_CREDENTIALS_FILE=/dev/null
export AWS_EC2_METADATA_DISABLED=true
export AWS_PAGER=""

docker compose -f compose.local.yaml up -d
ddb() {
    aws dynamodb --endpoint-url http://127.0.0.1:8000 --region ap-south-1 \
        --cli-connect-timeout 2 --cli-read-timeout 3 "$@"
}
ready=false
for ((i=0; i<45; i++)); do
    if ddb list-tables >/dev/null 2>&1; then ready=true; break; fi
    sleep 1
done
if [[ "$ready" != true ]]; then
    echo "DynamoDB Local did not become ready. Check docker compose -f compose.local.yaml logs."
    exit 1
fi
if ! ddb describe-table --table-name fogrotate-local >/dev/null 2>&1; then
    ddb create-table --table-name fogrotate-local \
        --attribute-definitions AttributeName=pk,AttributeType=S AttributeName=sk,AttributeType=S \
        --key-schema AttributeName=pk,KeyType=HASH AttributeName=sk,KeyType=RANGE \
        --billing-mode PAY_PER_REQUEST >/dev/null
fi

bash scripts/build_lambda.sh
echo "Starting SAM on http://127.0.0.1:3000; wait for SAM to report the listener (Ctrl+C stops SAM)"
exec sam local start-api --template template.yaml --env-vars config/sam-local.json \
    --region ap-south-1 --docker-network fogrotate-local-runtime --host 127.0.0.1 --port 3000
