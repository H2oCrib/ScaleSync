#!/bin/bash
# ScaleSync launcher — starts the dev server (if it isn't running) and opens
# the app in its own Chrome/Edge window. build-app.sh copies this into
# ~/Desktop/ScaleSync.app; it can also be run directly from a terminal.
#
# Set SCALESYNC_NO_BROWSER=1 to start the server without opening a window.

set -u

# build-app.sh replaces the placeholder with the repo path. Run from the repo,
# the placeholder is left as-is and the script finds the repo next to itself.
APP_DIR="__SCALESYNC_APP_DIR__"
case "${APP_DIR}" in
  __SCALESYNC*) APP_DIR="$(cd "$(dirname "$0")/.." && pwd)" ;;
esac

PORT=5173
URL="http://localhost:${PORT}"
LOG_DIR="${HOME}/Library/Logs/ScaleSync"
LOG_FILE="${LOG_DIR}/dev-server.log"
mkdir -p "${LOG_DIR}"

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*" >> "${LOG_FILE}"; }

fail() {
  log "ERROR: $1"
  osascript -e "display alert \"ScaleSync couldn't start\" message \"$1\" as critical" >/dev/null 2>&1 || true
  exit 1
}

# Apps launched from Finder get a minimal PATH, so look for Node where the
# usual installers put it: newest nvm version, Volta, Homebrew, nodejs.org.
NVM_BIN=""
if [ -d "${HOME}/.nvm/versions/node" ]; then
  NVM_LATEST="$(ls -1 "${HOME}/.nvm/versions/node" 2>/dev/null | sort -V | tail -1)"
  [ -n "${NVM_LATEST}" ] && NVM_BIN="${HOME}/.nvm/versions/node/${NVM_LATEST}/bin"
fi
export PATH="${NVM_BIN:+${NVM_BIN}:}${HOME}/.volta/bin:/opt/homebrew/bin:/usr/local/bin:${PATH}"

[ -d "${APP_DIR}" ] || fail "The ScaleSync folder is missing: ${APP_DIR}. If you moved it, open the app from the new folder and press Add to desktop again."
command -v npm >/dev/null 2>&1 || fail "Node.js wasn't found. Install Node 20 from nodejs.org, then try again."

# Ours = the health endpoint answers "scalesync". Anything else on the port
# is another program, and opening it would show the wrong app.
is_ours()   { curl -s --max-time 1 "${URL}/__scalesync/health" 2>/dev/null | grep -q scalesync; }
port_busy() { curl -s --max-time 1 -o /dev/null "${URL}" 2>/dev/null; }

if ! is_ours; then
  port_busy && fail "Another program is using port ${PORT}. Close it, then open ScaleSync again."

  cd "${APP_DIR}" || fail "Couldn't open ${APP_DIR}."

  if [ ! -d node_modules ]; then
    log "node_modules missing, running npm install"
    npm install >> "${LOG_FILE}" 2>&1 || fail "npm install failed. See ~/Library/Logs/ScaleSync/dev-server.log."
  fi

  log "starting dev server on ${PORT}"
  # nohup + disown so the server outlives this script. --strictPort makes Vite
  # fail loudly instead of drifting to another port the launcher never checks.
  nohup npm run dev -- --port "${PORT}" --strictPort >> "${LOG_FILE}" 2>&1 &
  disown || true

  for _ in $(seq 1 90); do
    is_ours && break
    sleep 0.5
  done
  is_ours || fail "The server didn't start within 45 seconds. See ~/Library/Logs/ScaleSync/dev-server.log."
fi

[ "${SCALESYNC_NO_BROWSER:-0}" = "1" ] && exit 0

# Web Serial (the scale) needs Chrome or Edge. --app opens a window without
# tabs or an address bar, so it looks like a normal app.
if [ -d "/Applications/Google Chrome.app" ]; then
  open -na "Google Chrome" --args --app="${URL}" --start-fullscreen
elif [ -d "/Applications/Microsoft Edge.app" ]; then
  open -na "Microsoft Edge" --args --app="${URL}" --start-fullscreen
elif [ -d "/Applications/Brave Browser.app" ]; then
  open -na "Brave Browser" --args --app="${URL}" --start-fullscreen
else
  # Safari can't talk to the scale, but can still open the app.
  open "${URL}"
fi
