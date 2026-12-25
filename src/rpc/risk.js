// What the agent may do with each method.
//   read    looks something up. The agent may call it on its own.
//   change  changes the node, not money. The user approves each call.
//   user    touches keys, coins, invoices or channels. The agent never calls it: the user does it
//           from the dashboard's own buttons or a terminal.
// Anything not listed as read or change counts as user, so a method added by a new version is
// refused until someone classifies it here.

const READ = {
  bitcoin: `getbestblockhash getblock getblockchaininfo getblockcount getblockfilter getblockhash getblockheader getblockstats
    getchainstates getchaintips getchaintxstats getdeploymentinfo getdifficulty getmempoolancestors getmempoolcluster getmempooldescendants
    getmempoolentry getmempoolinfo getrawmempool gettxout gettxoutproof gettxoutsetinfo gettxspendingprevout verifytxoutproof
    getmemoryinfo getrpcinfo help uptime getmininginfo getnetworkhashps getprioritisedtransactions getaddednodeinfo getaddrmaninfo
    getconnectioncount getnettotals getnetworkinfo getnodeaddresses getpeerinfo listbanned decoderawtransaction decodescript getrawtransaction
    testmempoolaccept estimatesmartfee getindexinfo validateaddress getzmqnotifications getblocktemplate getorphantxs decodepsbt analyzepsbt
    listwallets listwalletdir getdescriptorinfo`,
  lightning: `getinfo version getnetworkinfo getnodemetrics getchaninfo getnodeinfo describegraph listpeers listchannels pendingchannels
    closedchannels channelbalance walletbalance feereport decodepayreq queryroutes listaliases getrecoveryinfo state
    estimateroutefee querymc getmccfg listmacaroonids listpermissions chain`,
};
const CHANGE = {
  bitcoin: `addnode disconnectnode setban clearbanned ping setnetworkactive savemempool logging pruneblockchain verifychain preciousblock
    getblockfrompeer invalidateblock reconsiderblock addpeeraddress`,
  lightning: 'connect disconnect debuglevel',
};
const words = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, new Set(v.split(/\s+/).filter(Boolean))]));
const read = words(READ), change = words(CHANGE);

export function riskOf(kind, method) {
  if (read[kind]?.has(method)) return 'read';
  if (change[kind]?.has(method)) return 'change';
  return 'user';
}
