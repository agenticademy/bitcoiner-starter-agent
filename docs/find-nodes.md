# How "Find my nodes" looks

It answers one question: which Bitcoin, Lightning, ord and Nostr programs already run on this computer, or on one other computer that you name? It is in `src/finder.js` and `src/other.js`.

1. **What runs.** It lists the running programs and containers, and keeps `bitcoind`, `bitcoin-qt`, `lnd`, `ord` and `strfry`, with their arguments and the ports they listen on. It never reads the environment of a container, which may hold passwords.
2. **How to ask them.** It reads their settings file (`bitcoin.conf`, `lnd.conf`) and the credential that is made for reading: Bitcoin Core's `.cookie` and LND's `readonly.macaroon`. It never looks for `admin.macaroon`, and it refuses a macaroon that can spend.
3. **Who they are.** Each one is asked for its network, and its own answer decides its card. What does not answer is listed with the reason.

Nothing is connected until you press **Connect all**.

## Another computer

- You type the computer as you do after `ssh`: `you@mac-mini.local`, or a name from your `~/.ssh/config`. Your SSH key must already let you in with no password.
- `ssh` runs with `BatchMode`, so it never asks for a password and never accepts an unknown computer by itself. The commands it runs there are fixed text. The host is a separate argument, and paths travel as input, so neither can become a command.
- Each node's port is carried to `127.0.0.1` on this computer, inside the SSH connection. Nothing new is open to your network, there or here. When the dashboard closes, so do these connections. When one drops, it is opened again.
- Bitcoin Core writes a new `.cookie` at every start. The dashboard keeps the last one in memory only, and reads it again when the node refuses it.

## What it cannot do yet

- Find nodes on another computer that runs Windows. On this computer with Windows it finds Bitcoin Core and LND in their usual folders and ports, and not ord or a relay. We have not tried it there.
- Find Umbrel and Start9 by themselves. They keep their files in folders of their own.
- Reach a container whose port is not open outside it. It says so in the list.
