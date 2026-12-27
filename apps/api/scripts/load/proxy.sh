#!/usr/bin/env bash
# Traefik with TLS in front of the API and web app, with latency added to everything it sends.
#   proxy.sh start <dir> <api-port> <web-port> | stop
set -euo pipefail
if [ "$1" = stop ]; then docker rm -f ooro-load-delay ooro-load-proxy >/dev/null 2>&1 || true; exit 0; fi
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
    api: { loadBalancer: { servers: [ { url: "http://host.docker.internal:$api" } ] } }
    web: { loadBalancer: { servers: [ { url: "http://host.docker.internal:$web" } ] } }
YAML
"$0" stop
docker run -d --name ooro-load-proxy --add-host=host.docker.internal:host-gateway -p 127.0.0.1:8443:8443 -p 127.0.0.1:8444:8444 -v "$dir:/load:ro" traefik:v3.3 \
  --entrypoints.api.address=:8443 --entrypoints.web.address=:8444 --providers.file.filename=/load/routes.yml --log.level=ERROR >/dev/null
if [ "${LATENCY_MS:-0}" -gt 0 ]; then
  docker run --rm --name ooro-load-delay --net=container:ooro-load-proxy --cap-add NET_ADMIN alpine:3.20 \
    sh -c "apk add -q iproute2-tc && tc qdisc add dev eth0 root netem delay ${LATENCY_MS}ms $((LATENCY_MS / 4))ms limit 100000"
fi
sleep 2
