#!/bin/sh
# Installs or updates the backend from the main branch on GitHub:
#   sh deploy/backend.sh user@server
# Goes back to the previous version when the new one does not start.
set -eu
[ $# -eq 1 ] || { echo "Usage: sh deploy/backend.sh user@server" >&2; exit 2; }

ssh "$1" 'bash -s' <<'REMOTE'
set -euo pipefail
id nokro >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin nokro
[ -d /opt/nokro/.git ] || git clone --quiet https://github.com/Tuxa4Life/nokro.git /opt/nokro
cd /opt/nokro
git fetch --quiet origin main
previous=$(git rev-parse HEAD)

start() {
    git checkout --quiet --detach "$1"
    npm ci --workspace backend --omit=dev --no-fund --no-audit --loglevel=error
    install -m 644 deploy/nokro.service /etc/systemd/system/nokro.service
    install -m 644 deploy/nokro.env /etc/nokro.env
    systemctl daemon-reload
    systemctl enable --quiet nokro
    systemctl restart nokro
    port=$(sed -n 's/^PORT=//p' /etc/nokro.env)
    for _ in $(seq 20); do
        curl -fs -m 2 "http://127.0.0.1:$port/api/health" >/dev/null && return 0
        sleep 0.5
    done
    return 1
}

if start origin/main; then
    echo "Running $(git log -1 --format='%h %s')"
else
    journalctl -u nokro -n 30 --no-pager >&2
    echo "The new version does not start. Going back to $previous." >&2
    start "$previous" || true
    exit 1
fi
REMOTE
