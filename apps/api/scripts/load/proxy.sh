#!/usr/bin/env bash
# Traefik with TLS in front of the API and web app, behind a relay that adds LATENCY_MS each way.
# Host networking: containers on this machine cannot open connections to the host.
#   proxy.sh start <dir> <api-port> <web-port> | stop
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
pidfile=/tmp/ooro-load-latency.pid
if [ "$1" = stop ]; then
  docker rm -f ooro-load-proxy >/dev/null 2>&1 || true
  [ -f $pidfile ] && kill "$(cat $pidfile)" 2>/dev/null || true
  rm -f $pidfile; exit 0
fi
dir=$2 api=$3 web=$4
openssl req -x509 -newkey rsa:2048 -nodes -days 7 -subj /CN=localhost -addext 'subjectAltName=DNS:localhost,IP:127.0.0.1' -keyout "$dir/tls.key" -out "$dir/tls.crt" 2>/dev/null
chmod 644 "$dir/tls.key"   # a throwaway key for this loopback test
cat > "$dir/routes.yml" <<YAML
tls:
  stores:
    default:
      defaultCertificate: { certFile: /load/tls.crt, keyFile: /load/tls.key }
http:
  routers:
    api: { rule: "PathPrefix(\`/\`)", entryPoints: [api], service: api, tls: {} }
    web: { rule: "PathPrefix(\`/\`)", entryPoints: [web], service: web, tls: {} }
  services:
    api: { loadBalancer: { servers: [ { url: "http://127.0.0.1:$api" } ] } }
    web: { loadBalancer: { servers: [ { url: "http://127.0.0.1:$web" } ] } }
YAML
"$0" stop
docker run -d --name ooro-load-proxy --network host -v "$dir:/load:ro" traefik:v3.3 \
  --entrypoints.api.address=127.0.0.1:18443 --entrypoints.web.address=127.0.0.1:18444 --providers.file.filename=/load/routes.yml --log.level=ERROR >/dev/null
node "$here/latency.mjs" "${LATENCY_MS:-0}" 8443:18443 8444:18444 >"$dir/latency.log" 2>&1 &
echo $! > $pidfile
for _ in $(seq 40); do [ "$(ss -ltnH 'sport = :18443' | wc -l)" = 1 ] && [ "$(ss -ltnH 'sport = :8443' | wc -l)" = 1 ] && break; sleep 0.25; done
