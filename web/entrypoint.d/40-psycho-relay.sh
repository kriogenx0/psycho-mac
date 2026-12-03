#!/bin/sh
# Psycho: start the online co-op relay (server/relay.mjs) next to nginx,
# which proxies /net/ to it. Restarts it if it ever stops.
RELAY=/opt/psycho-relay/relay.mjs
[ -f "$RELAY" ] || exit 0
echo "psycho: starting the co-op relay on port ${RELAY_PORT:-8081}"
( while true; do node "$RELAY"; echo "psycho: co-op relay stopped, restarting"; sleep 1; done ) &
