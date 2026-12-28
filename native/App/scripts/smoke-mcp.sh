#!/usr/bin/env bash
# The Debug app's `squurl mcp` on the smoke run's own socket, as an agent app would start it. The run
# calls it (ServiceSmoke+Selected.swift): only a debug helper can be pointed at another folder, and by
# a variable that nothing in a Release app may name.
# Usage: SQUURL_SMOKE_HELPER=<squurl> smoke-mcp.sh <socket>
set -euo pipefail
SQUURL_SOCKET="$1" exec "$SQUURL_SMOKE_HELPER" mcp --client smoke-mcp
