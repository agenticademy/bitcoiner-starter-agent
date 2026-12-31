#!/bin/sh
# Starts the Ark server of Second, its watchman and the small database they share, which only this container reaches.
# The watchman is a second program that must run too: without it, money that enters the Ark is never confirmed there.
# The wallets are made here the first time, on a test network, and their words are never printed.
set -e
umask 077
PATH=$(ls -d /usr/lib/postgresql/*/bin | tail -1):$PATH
export CAPTAIND_LOG=info WATCHMAND_LOG=info
mkdir -p /run/postgresql /data/server
chown postgres:postgres /run/postgresql
chmod 711 /data
as_db() { su postgres -s /bin/sh -c "PATH=$PATH $1"; }
if [ ! -s /data/db/PG_VERSION ]; then
  rm -rf /data/db.new
  install -d -o postgres -g postgres /data/db.new
  as_db "initdb -D /data/db.new --auth=trust" >/dev/null
  mv /data/db.new /data/db
fi
rm -f /data/db/postmaster.pid # one left by a power cut
as_db "pg_ctl start -w -D /data/db -l /run/postgresql/log -o '-c listen_addresses=127.0.0.1'" >/dev/null || { cat /run/postgresql/log; exit 1; }
fill() { sed "s/%NETWORK%/$NETWORK/; s#%BITCOIN%#$BITCOIN#; s#%COOKIE%#$COOKIE#; s/%SWEEP%/$2/" "/$1.toml" > "/tmp/$1.toml"; }
fill captaind
[ -s /data/server/mnemonic ] || captaind --config /tmp/captaind.toml create >/dev/null
captaind --config /tmp/captaind.toml start & server=$!
watchman=
finish() { kill -TERM $server $watchman 2>/dev/null || true; wait; as_db "pg_ctl stop -m fast -D /data/db" >/dev/null || true; }
trap 'finish; exit 0' TERM INT
# What the watchman collects goes back to the wallet of the server.
while [ ! -s /data/sweep ]; do
  kill -0 $server 2>/dev/null || { finish; exit 1; }
  sleep 1
  captaind rpc wallet 2>/dev/null | sed -n 's/.*"address": "\([a-z0-9]*\)".*/\1/p' | head -1 > /data/sweep
done
fill watchmand "$(cat /data/sweep)"
watchmand --config /tmp/watchmand.toml start & watchman=$!
# If one of the two ends, the other is no use alone. Docker starts both again.
while kill -0 $server 2>/dev/null && kill -0 $watchman 2>/dev/null; do sleep 3 & wait $!; done
finish
exit 1
