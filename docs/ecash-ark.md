# Fedimint, Cashu and Ark

Three ways to pay with bitcoin without a transaction on the chain for each payment. The dashboard runs the server side of each one, so you can see how they work and help their networks.

| Card | What it does | Networks | What it needs |
|---|---|---|---|
| Cashu mint | Gives out ecash for sats that arrive over Lightning, and pays Lightning invoices when the ecash comes back. | signet | `lnd-signet` |
| Federation | A Fedimint community for practice. It has one guardian: your computer. | signet | nothing |
| Gateway | Moves payments between Lightning and Fedimint communities. | signet, mainnet | the Lightning node of its network. On signet also the practice federation |
| Ark server | Lets Ark wallets pay each other off the chain. | signet | `btc-signet` in full mode, about 30 GB |

They start from their card, and what they need starts with them. The one exception is the mainnet gateway: start `lnd-mainnet` and open its wallet first.

**Why only the gateway is on mainnet.** Whoever runs a mint, a federation or an Ark server holds other people's money, and in many countries that has legal duties. A gateway does not hold its users' money: it swaps its own.

## Try the Cashu mint

1. Start **Cashu signet**. It starts `lnd-signet` if it was off.
2. Give `lnd-signet` test coins, open a channel, and make sure it can receive ("Can receive" on its card).
3. In a Cashu wallet **on this computer**, add the address on the card as a mint. Use only test coins.

## Try the gateway

Start **Gateway signet**. It also starts the practice federation, joins it, and puts itself on its list of gateways. The federation holds a wallet to try with. The commands are in **⋯**, **Methods** of its card, for example:

```sh
docker exec -it bitcoiner-federation-signet-1 bash /cli.sh module lnv2 receive 1000sat
```

A member can receive only when the gateway has ecash in that community. To get some, use `ecash pegin` in the methods of the gateway, and send test coins to the address. Paying needs sats in the channels of `lnd-signet`.

Nobody outside this computer can join the practice federation: its invite code points inside Docker.

## Try the Ark server

1. Start **Ark signet**. `btc-signet` has to finish its first sync.
2. Send some test coins to the address on the card. The server uses them for its rounds.
3. Use the `bark` wallet of Second on Docker's network, where the server is `http://ark-signet:3535`, or on this computer at the address on the card.

Second publishes this server only for Intel and AMD processors. On a Mac with Apple silicon Docker runs it emulated. **We have not tried that.**

## The gateway on mainnet

**It spends real sats by itself.** A community asks it to pay, and it pays from your Lightning channels without asking you each time. In return it gets ecash of that community, which is worth only what its guardians honor.

- **Join only communities whose guardians you know.** Dishonest ones can give your gateway worthless ecash for everything it can reach. **Join a community** on the card asks for the invite code and shows the risks again.
- **The cap.** The gateway stops by itself when your channels and its ecash are together worth more than the cap: 100,000 sats, or what you set in **⋯**. It cannot start above it. A payment only turns one into the other, so many at once cannot pass the cap. The dashboard's script looks every 10 seconds, so sats that arrive in your channels in between are within its reach until it looks. The cap is a brake on how much is at stake, not insurance.
- **It cannot touch your on-chain coins,** open or close channels, or make other credentials: LND refuses it. See below.
- **The agent cannot start it,** change its cap, join a community or delete its data, not even with your yes. Only you can, with the buttons. The agent may read it, and stop it when you agree.
- **Its ecash lives in its data.** Before you delete it, take the ecash out (`ecash pegout`) and leave each community. **⋯**, **Methods**, `seed` shows its own seed words, for paper.

## What LND lets them do

The mint and the gateway each get a credential of their own from LND, never the admin one. It can read, make invoices and pay over Lightning. It cannot spend on-chain coins, make addresses, open or close channels, sign messages, or make another credential. `npm run smoke` tries it against LND on the practice network.

The credential goes from LND straight into the volume of the node. The dashboard, its logs and the agent never see it. When you delete the node's data, LND also forgets it, if it is running.

## Privacy

- The gateway, and the practice federation on signet, ask [blockstream.info](https://blockstream.info) about the chain, so it sees your internet address. The Tor card does not cover this.
- A mainnet gateway is reached through [Iroh](https://www.iroh.computer), which helps two computers find each other. Its relays, and the communities you join, can learn your internet address.
- Everything else listens on this computer only.

## What we tried

On the practice network: the federation sets itself up and the gateway joins it, payments go in and out through the mint and the gateway, the cap stops the gateway, and one Ark wallet pays another. **The mainnet gateway has not moved real money in our tests.** Its limits are checked in code and on the practice network.

## Points

A mint, a gateway or an Ark server on signet earns 1 point a day. The practice federation earns none, and neither does the mainnet gateway: points should never be a reason to put real money at risk.

## Whose software this is

[Fedimint](https://fedimint.org), the [Cashu Development Kit](https://github.com/cashubtc/cdk) and [Second's Ark server](https://second.tech) are open source, under the MIT license. Their makers do not run or endorse this dashboard. The images come from each project's own account on Docker Hub.
