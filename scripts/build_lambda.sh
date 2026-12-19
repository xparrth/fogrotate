
#!/usr/bin/env bash

set -euo pipefail

cd "$(dirname "$0")/.."

BUILD_DIR=".build/lambda"

rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR"

python -m pip install \
    --requirement requirements.txt \
    --platform manylinux2014_x86_64 \
    --platform manylinux_2_28_x86_64 \
    --implementation cp \
    --python-version 3.12 \
    --only-binary=:all: \
    --target "$BUILD_DIR"

cp -R backend fixtures "$BUILD_DIR/"

find "$BUILD_DIR/backend" -type d -name __pycache__ \
    -prune -exec rm -rf {} +

echo "Lambda deployment package ready."
