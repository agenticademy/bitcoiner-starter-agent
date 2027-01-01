#!/bin/sh
# Starts the Cashu mint. Its seed is made here the first time, stays in the volume and is never printed.
# LND_HOST, NAME and PORT come from compose.yml. The dashboard puts the LND credential in /data/lnd: it can make and pay
# Lightning invoices, and cannot touch on-chain coins.
set -e
umask 077
[ -s /data/lnd/lnd.macaroon ] || { echo "The LND credential is missing. Start this node from the dashboard."; exit 1; }
[ -s /data/seed ] || { head -c 32 /dev/urandom | od -An -tx1 -v | tr -d ' \n' > /data/seed.new; mv /data/seed.new /data/seed; }
cat > /tmp/config.toml <<EOF
[info]
url = "http://127.0.0.1:$PORT/"
listen_host = "0.0.0.0"
listen_port = 3338
seed = "file:/data/seed"
[info.logging]
output = "stderr"
console_level = "info"
[mint_info]
name = "$NAME"
description = "A practice mint. Its tokens are worth nothing."
[database]
engine = "sqlite"
[payment_backend]
backend = "lnd"
[lnd]
address = "https://$LND_HOST:10009"
cert_file = "/data/lnd/tls.cert"
macaroon_file = "/data/lnd/lnd.macaroon"
EOF
# The mint keeps its settings in its own database, so a changed port has to be put there too.
if [ -e /data/ready ]; then cdk-mintd --work-dir /data config apply --file /tmp/config.toml
else cdk-mintd --work-dir /data config init --new-mint --file /tmp/config.toml; touch /data/ready; fi
exec cdk-mintd --work-dir /data
