#!/bin/bash
# A practice federation with one guardian, set up by itself. Its password is made here, stays in the volume and is never printed.
umask 077
[ -s /data/password ] || { head -c 24 /dev/urandom | od -An -tx1 -v | tr -d ' \n' > /data/password.new; mv /data/password.new /data/password; }
FM_PASSWORD_API=$(cat /data/password); export FM_PASSWORD_API FM_PASSWORD_UI=$FM_PASSWORD_API FM_DATA_DIR=/data
. /cookie.sh
fedimintd & main=$!
trap 'kill -TERM $main; wait $main; exit 0' TERM INT
setup() { fedimint-cli --data-dir /tmp/cli --password "$FM_PASSWORD_API" admin setup ws://127.0.0.1:8174 "$@" 2>/dev/null; }
if [ ! -s /data/invite-code ]; then
  for _ in $(seq 60); do case "$(setup status)" in
    *AwaitingLocalParams*) setup set-local-params guardian --federation-name "$NAME" --federation-size 1 >/dev/null ;;
    *SharingConnectionCodes*) setup start-dkg >/dev/null ;;
    *ConsensusIsRunning*) echo "The practice federation is ready."; break ;;
  esac; sleep 1; done
fi
while kill -0 $main 2>/dev/null; do cookie_changed && { echo "The Bitcoin node has a new cookie. Starting again with it."; kill -TERM $main; }; sleep 3 & wait $!; done
wait $main; exit 1
