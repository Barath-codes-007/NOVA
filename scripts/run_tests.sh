#!/bin/sh
# Runs the Python tests, plus the JS logic and UI smoke tests when Node + jsdom/esbuild are available.
cd "$(dirname "$0")/.."
pip install -q -r requirements-dev.txt
( cd tests/js && [ -d node_modules ] || npm install --silent ) 2>/dev/null
python -m pytest -v
