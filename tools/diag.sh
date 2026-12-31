G=$(grep -oE 'fedimint/fedimintd:[^}]+' docker/compose.yml | head -1)
if [ "$1" = web ]; then
  for u in https://mempool.space/signet/api https://blockstream.info/signet/api https://mempool.space/api https://blockstream.info/api; do for p in blocks/tip/height block-height/0 fee-estimates; do for i in 1 2 3; do echo "$u/$p $(curl -s -m 15 -o /tmp/o -w '%{http_code} %{time_total}' $u/$p) $(head -c 70 /tmp/o | tr -d '\n')"; done; done; done
  n=0; for u in https://mempool.space/signet/api https://mempool.space/signet/api/ https://blockstream.info/signet/api; do n=$((n+1))
    docker run -d --name f$n -e NAME=x -e FM_BITCOIN_NETWORK=signet -e FM_ESPLORA_URL=$u -e FM_ENABLE_IROH=false -e FM_BIND_P2P=0.0.0.0:8173 -e FM_P2P_URL=fedimint://f$n:8173 -e FM_BIND_API=0.0.0.0:8174 -e FM_API_URL=ws://f$n:8174 -e FM_BIND_UI=0.0.0.0:8175 -v $PWD/docker/fedimint/federation.sh:/run.sh:ro -v $PWD/docker/fedimint/cookie.sh:/cookie.sh:ro --entrypoint bash $G /run.sh; done
  sleep 300; for i in 1 2 3; do echo "== f$i"; docker logs f$i 2>&1 | grep -iE "bitcoin|esplora|block|err" | cut -c1-260 | sort -k3 | uniq -c -f1 | tail -30; done
else
  L=$(grep -oE 'lightninglabs/lnd:[^}]+' docker/compose.yml | head -1); [ "$1" = old ] && L=lightninglabs/lnd:v0.21.8-beta
  for net in signet mainnet; do docker run -d --name l-$net $L --bitcoin.$([ $net = mainnet ] && echo mainnet || echo signet) --bitcoin.node=neutrino --noseedbackup; done
  for i in $(seq 120); do sleep 10; for net in signet mainnet; do echo "$((i*10)) $net $(docker exec l-$net lncli --network=$net getinfo 2>&1 | grep -E 'block_height|synced_to_chain|rpc error' | tr -d ' \n' | cut -c1-160)"; [ "$1" = again ] && [ $((i%9)) = 0 ] && ! docker exec l-$net lncli --network=$net getinfo >/dev/null 2>&1 && docker restart -t 20 l-$net >/dev/null && echo "restarted $net"; done; done
fi
exit 0
