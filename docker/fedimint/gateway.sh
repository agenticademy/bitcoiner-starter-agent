#!/bin/bash
# The Fedimint gateway: it moves payments between Lightning and the ecash of the federations it joined.
# Its password is made here, stays in the volume and is never printed.
#   --cap SATS   stops the gateway when what it can reach, the channels of LND plus its ecash, is worth more than this.
#                A payment only moves money between those two, so many payments at once do not get past the cap.
umask 077
[ -s /data/lnd/lnd.macaroon ] || { echo "The LND credential is missing. Start this node from the dashboard."; exit 1; }
[ -s /data/password ] || { head -c 24 /dev/urandom | od -An -tx1 -v | tr -d ' \n' > /data/password.new; mv /data/password.new /data/password; }
password=$(cat /data/password) cap=
[ "$1" = --cap ] && cap=$2
if [ "$FM_GATEWAY_NETWORK" = bitcoin ] || [ -n "$cap" ]; then case $cap in ""|*[!0-9]*) echo "On mainnet the gateway runs only with a cap, in sats."; exit 1 ;; esac; fi
rm -f /data/over-cap
. /cookie.sh
FM_GATEWAY_BCRYPT_PASSWORD_HASH=$(gateway-cli create-password-hash "$password" | tr -d '"\n'); export FM_GATEWAY_BCRYPT_PASSWORD_HASH
export FM_GATEWAY_DATA_DIR=/data FM_GATEWAY_LISTEN_ADDR=0.0.0.0:8176 FM_GATEWAY_SKIP_SETUP=true
export FM_LND_RPC_ADDR=https://$LND_HOST:10009 FM_LND_TLS_CERT=/data/lnd/tls.cert FM_LND_MACAROON=/data/lnd/lnd.macaroon
gatewayd lnd & main=$!
trap 'kill -TERM $main; wait $main; exit 0' TERM INT
ask() { timeout 20 gateway-cli -a http://127.0.0.1:8176 --rpcpassword "$password" "$@" 2>/dev/null; }
# The sats in the channels of LND and in ecash. Nothing, when the gateway does not say.
reach() { ask get-balances | tr -d ' \n' | grep -oE '"(lightning_balance_msats|ecash_balance_msats)":[0-9]+' | { s=0 n=0; while IFS=: read -r _ v; do s=$((s + v)) n=$((n + 1)); done; [ $n -gt 0 ] && echo $((s / 1000)); }; }
silent=0
while kill -0 $main 2>/dev/null; do
  pause=10
  cookie_changed && { echo "The Bitcoin node has a new cookie. Starting again with it."; kill -TERM $main; }
  if [ -n "$cap" ]; then
    now=$(reach)
    if [ -z "$now" ]; then silent=$((silent + 1)) pause=3; else silent=0; fi
    if [ -n "$now" ] && [ "$now" -gt "$cap" ]; then
      echo "Over the cap: the gateway can reach $now sats, and the cap is $cap. It stops."
      echo "$now" > /data/over-cap
      ask stop >/dev/null
      for _ in $(seq 60); do kill -0 $main 2>/dev/null || break; sleep 1; done
      kill -KILL $main 2>/dev/null
      while :; do sleep 3600 & wait $!; done # until the person changes the cap or starts it again
    fi
    # It cannot be watched, so it does not run.
    [ $silent -ge 20 ] && { echo "The gateway does not say what it holds, so the cap cannot be checked. It stops."; kill -TERM $main; }
  fi
  sleep $pause & wait $!
done
wait $main; exit 1
