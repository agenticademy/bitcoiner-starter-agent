#!/bin/bash
# The command line tool of this container, with what it needs to answer:
#   docker exec -it bitcoiner-gateway-signet-1 bash /cli.sh info
# In a federation, it is a wallet of that community, which joined it already.
if command -v gateway-cli >/dev/null; then exec gateway-cli -a http://127.0.0.1:8176 --rpcpassword "$(cat /data/password)" "$@"; fi
exec fedimint-cli --data-dir /data/wallet "$@"
