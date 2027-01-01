# How much space each node takes

Figures from December 2026. The dashboard uses the ones in the "We plan" column (`src/catalog.js`). 1 GB is 1,000,000,000 bytes.

| Node | Mode | We plan | Where it comes from |
|---|---|---|---|
| Bitcoin mainnet | full, with transaction index | 995 GB | Bitcoin Core 32 states 897 GiB (963 GB) for a synced node, with a 5 to 10% margin ([chainparams.cpp](https://github.com/bitcoin/bitcoin/blob/v32.2/src/kernel/chainparams.cpp)). The index adds 26 to 29 GB when Core 32 builds it ([PR 35531](https://github.com/bitcoin/bitcoin/pull/35531)). |
| Bitcoin mainnet | pruned, 10 GB of blocks | 27 GB | 14 GB for the list of unspent coins ([PR 36196](https://github.com/bitcoin/bitcoin/pull/36196)), the blocks you keep, and a margin. |
| Bitcoin testnet4 | full | 36 GB | Core states 31 GiB, with a margin. Our own margin for the index. |
| Bitcoin signet | full | 30 GB | Core states 25 GiB, with a margin. Our own margin for the index. |
| Bitcoin testnet4, signet | pruned | 5 and 8 GB | The list of unspent coins (1 and 4.3 GB, PR 36196) and 2 GB of blocks. |
| Lightning | any | 5 GB mainnet, 2 GB test | Lightning Labs asks for at least 5 GB ([guide](https://docs.lightning.engineering/lightning-network-tools/lnd/run-lnd)). The test figure is **our estimate**. |
| ord mainnet | runes, addresses, sats | 150, 180, 400 GB | **Our estimate.** Nobody publishes a current size. The newest measure we found is [68 GB in April 2024](https://github.com/yanowo/ORD-index.redb-Share), with runes and without every sat. |
| ord testnet4, signet | runes, addresses, sats | 5, 8, 30 GB | **Our estimate.** No published size. |
| Nostr relay | | 1 GB | **Our estimate.** It grows with what you store. |
| Tor | | 0.1 GB | **Our estimate.** |
| Cashu mint, Fedimint | | 0.2 GB, 1 GB each | **Our estimate.** They grow with use. |
| Ark server | | 1.5 GB | **Our estimate,** plus Bitcoin signet in full mode. |
| Regtest | | 0.1 GB | Measured: a few MB. |

Bitcoin mainnet grows about 7 GB a month (83 GB in the last year, [blockchain.com](https://www.blockchain.com/explorer/charts/blocks-size)).

## Good to know

- **A 1 TB drive no longer fits a full mainnet node** with its index. Get 2 TB, and an SSD: on a spinning disk the first sync takes weeks.
- **Docker Desktop has its own limit**, 1 TB on new installations. Raise it in Settings, Resources, or a full mainnet node will hit it.
- **To use an external drive on a Mac or Windows PC**, move Docker's disk there: Docker Desktop, Settings, Resources, Disk image location. Format the drive as APFS (Mac) or NTFS (Windows) first.
- **Never use an exFAT drive.** Bitcoin Core warns that it damages node databases on a Mac ([files.md](https://github.com/bitcoin/bitcoin/blob/v32.2/doc/files.md#filesystem-recommendations)). Most external drives are sold as exFAT.
- **ord needs a full node.** It reads old blocks, and a pruned node has thrown them away.
- **The first mainnet sync** took 12 hours on a fast desktop in [a December 2025 test](https://blog.lopp.net/2025-bitcoin-node-performance-tests/). Expect one to several days on a laptop.
