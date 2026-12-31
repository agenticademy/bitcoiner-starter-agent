# With COOKIE set, the chain comes from a Bitcoin node here, which writes a new cookie every time it starts.
if [ -n "$COOKIE" ]; then
  until [ -s "$COOKIE" ]; do echo "Waiting for the Bitcoin node."; sleep 2; done
  used=$(cat "$COOKIE")
  export FM_BITCOIND_USERNAME=${used%%:*} FM_BITCOIND_PASSWORD=${used#*:}
fi
cookie_changed() { [ -n "$COOKIE" ] && [ -s "$COOKIE" ] && [ "$(cat "$COOKIE")" != "$used" ]; }
