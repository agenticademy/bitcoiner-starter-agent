# Bitcoiner Starter Agent

Run your own Bitcoin, Lightning, ord and Nostr nodes on your computer, with an agent at the center of the dashboard that sets them up with you.

![The dashboard: every node in one line, and the one the agent works on is open](docs/dashboard.png)

You open one page. It looks at your computer, tells you the next step (installing Docker, for example), and starts the nodes that fit your storage. Add a model and you can ask for things in your own words: "what can my computer run?", "start a signet node", "why does ord show an error?".

**This is an early version.** Start with the practice network, where coins are play money.

## Start

You need a Mac (Apple silicon or Intel), Windows 10 or 11, or Linux, 8 GB of memory or more, and [Node.js](https://nodejs.org) 22 or newer. You do not need Docker yet: the page helps you install it.

```sh
npx bitcoiner-starter-agent@latest
```

It installs the dashboard, opens it at **http://localhost:2009** and shows the next step. It runs in the background, so you can close the terminal. **The same command opens it again later, and updates it.** Add `stop`, `status`, `logs`, `login on` (start it when you log in) or `uninstall` for the rest.

- **`npx` is not found, or Node.js is too old:** get the current one from [nodejs.org](https://nodejs.org) and open a new terminal.
- **PowerShell says that running scripts is disabled:** use Command Prompt, or write `npx.cmd` in place of `npx`.
- **You started it before from a folder:** the command finds that copy, asks, and brings its settings, keys and connected nodes.
- **Docker comes from Ubuntu's snap store:** that one cannot read hidden folders, so give the dashboard a visible one: `BITCOINER_HOME=~/bitcoiner npx bitcoiner-starter-agent@latest`.

Everything it writes is in `~/.bitcoiner-starter-agent`: the program, and next to it `data/` with your settings, which no update touches. Below, `data/` means that folder.

### From the source

1. Get this folder: press the green **Code** button on GitHub, then **Download ZIP**, and open the ZIP. Or `git clone` it.
2. Start it.

   **Mac and Linux:** open a terminal in the folder and run

   ```sh
   sh start.sh
   ```

   To open a terminal in the folder on a Mac: type `cd ` with a space in Terminal, drag the folder onto the window and press Enter.

   **Windows:** double-click `start.cmd`.

3. The dashboard opens at **http://localhost:2009** and shows the next step.

This way needs no Node.js beforehand: the first start downloads it if you do not have it (into this folder on Mac and Linux, with winget on Windows), and a few libraries. Settings stay in `data/` in this folder. Keep the terminal window open while you use the dashboard. Closing it closes the dashboard and the agent; your nodes keep running.

**Only want to look first?** `npm ci && npm run practice` builds a practice version into `dist/practice`: the same dashboard and agent inside a web page, with made-up nodes. Any web server can show it.

## The first ten minutes

1. **Docker.** The page shows the steps for your computer and notices when Docker is ready. On Mac and Windows that is Docker Desktop, whose terms you accept yourself.
2. **Practice network.** Press **Start the practice network**, then **Mine 101 blocks**. You have a private Bitcoin and Lightning network with play money. Nothing big to download.
3. **Add a model** (top of the page), so the agent can talk.
4. **Ask what fits.** "What can this computer run?" gives you a plan for your storage and your goals.

## Add a model

| | What it is | Good to know |
|---|---|---|
| **Your coding tool** | Claude Code, Cursor, Codex, OpenCode or any other MCP client. The page gives you the command or link. | You chat in that tool and it runs the nodes. The dashboard shows what it does and asks you to approve risky steps. |
| **Your API key** | Anthropic, OpenAI, OpenRouter, Google Gemini, or any OpenAI-compatible server such as Ollama or LM Studio. | You pay your provider. The key stays in `data/secrets.json` on this computer. |
| **A free model** | Downloaded once from Hugging Face, and run here with [llama.cpp](https://github.com/ggml-org/llama.cpp). | Private and free, but slower. Needs a Mac with Apple silicon, Linux, or Windows on an Intel or AMD processor. Only models that pass [our own test](docs/models.md) are offered. |

![The three ways to add a model](docs/models.png)

## The nodes

| | Software | Networks |
|---|---|---|
| Bitcoin | Bitcoin Core | mainnet, testnet4, signet, regtest |
| Lightning | LND | mainnet, testnet4, signet, regtest |
| ord (inscriptions and runes) | ord | mainnet, testnet4, signet, regtest |
| Nostr relay | strfry | one relay, for this computer |

**Networks.** Mainnet is real money. Testnet4 and signet are public test networks with free coins. Regtest is a private practice network that lives only on your computer.

**The cards.** Every node is one line at the side, so you see them all at once. The one the agent works on opens and lights up. Press any other to open it yourself. A **!** marks a node that needs you or has a problem.

**Nodes you already run.** Press **Find my nodes** at the top. It looks for Bitcoin Core, LND, ord and Nostr relays, run natively or in Docker, and **Connect all** puts each on the card of its network. It looks on this computer, or on another one you reach with `ssh`: write it as you do there, like `you@mac-mini.local`. The dashboard only looks at these nodes: it never starts, stops, changes or spends from them, and never publishes to a relay. For LND it takes only `readonly.macaroon`, and refuses one that can spend. For a node it does not find, press **⋯** on its card and **Connect one I already run**. Umbrel and Start9 should work that way, though we have not tried those two. You do not need Docker for any of this. [How it looks](docs/find-nodes.md).

**Storage.** A full mainnet node takes about 1 TB, so plan a 2 TB SSD. A pruned one checks everything and takes about 27 GB, but ord cannot use it. Each test network takes 30 to 40 GB. [All sizes and their sources](docs/storage.md).

**ord** has no ready-made Docker image, so the first start builds it from its source code. That takes from 5 to 20 minutes.

**Versions.** This repo always points to the newest official release of each program. Every day a [GitHub Action](.github/workflows/node-versions.yml) looks for new ones, runs all the nodes with them on the practice network, and saves the change only if everything works. Release candidates never count. Your dashboard looks once a day too, and offers an **Update** button when a program you use has a new release: it never updates a node with data without your yes. To turn that check off, start with `BITCOINER_CHECK_UPDATES=0`.

Images are pinned by their digest, so nobody can swap one behind a version number. LND's image is made by Lightning Labs. Bitcoin Core and strfry publish no image with version numbers, so those two come from well-known community builds ([bitcoin/bitcoin](https://hub.docker.com/r/bitcoin/bitcoin), [dockurr/strfry](https://hub.docker.com/r/dockurr/strfry)), and only for versions the projects themselves released.

## What the agent can and cannot do

It has 15 fixed actions: check the setup, recommend nodes, start, stop, restart, change and update nodes, read logs, look up and call RPC methods, build a transaction for you to sign, mine practice blocks, help with Docker, and delete a node's data. It has no shell.

- **It asks first** before it starts a mainnet node for the first time, stops or changes one, deletes data, updates a program, starts something that does not fit, or calls a method that changes a node.
- **It can build a transaction, and only you can sign it.** Give it an address or a public descriptor (single key, multisig or timelock), where the money goes and how much. It makes a PSBT, the format wallets and hardware signers read, and shows it on a card to check, copy or save. You sign and send it in your own wallet.
- **It can never** sign or send coins, pay, open or close channels, create or unlock a wallet, or read a key, seed or password. You do that with the buttons on the Lightning card or in your own terminal.

These locks do not depend on the model behaving well:

1. **A fixed list.** Every method is marked as read, change or yours. What is not on the list is yours, so a new release cannot open a door.
2. **LND checks again.** The agent talks to Lightning with LND's own read-only credential. LND itself refuses it a payment, a signature or a new address.
3. **No keys in mainnet Bitcoin.** That node runs with its wallet off, so it holds nothing to steal. To use its wallet, remove `-disablewallet=1` in `docker/compose.yml`.
4. **No way to the mainnet wallet.** The agent cannot delete the Lightning mainnet node, not even with your yes, and does not write commands that move real money.
5. **Secrets stop at the door.** If you paste seed words or a private key in the chat, the dashboard stops the message before any model sees it. It also hides them in what the nodes answer. It knows English seed words, private keys (WIF, xprv), Nostr keys and LND credentials.

6. **Your addresses and amounts only.** In the chat, a transaction can pay only to an address, and only an amount, that you wrote there. One that comes from a log, a page or the model's own mind is refused. For a coding tool, whose chat the dashboard cannot see, the page shows you the addresses first and waits for your yes. Then the dashboard checks that what the node built pays exactly what was asked. The answer in the chat is written from that checked transaction and not by the model, and fee rates and amounts reach the model already in sats, because small models get the zeros wrong.

It knows every method of Bitcoin Core and LND, taken from the programs themselves, plus those of ord and the relay. Open a card, then press **⋯** and **Methods** to browse them.

## Real money

- `lnd-mainnet` starts with no wallet. The page gives you the command to create it in your terminal. **Write down its 24 words on paper.** Nobody can recover them for you, and no one should ever ask you for them.
- The Lightning wallets of the test networks are made without a backup, on purpose. Never use them for real coins.
- LND is beta software. Keep in it only what you can afford to lose, and do not leave a node with open channels off for days.

## Privacy and safety

- Everything listens on `127.0.0.1`, so other computers cannot reach the dashboard or the nodes' ports. The dashboard also refuses requests from other websites open in your browser.
- **Find my nodes** runs a few fixed commands that only read, on this computer or on the one you name, with the SSH key you already use. It never scans a network, never asks for a password, and never reads `admin.macaroon`.
- **A node you connect** is asked directly from this computer, or through your SSH connection. Its password or read-only credential stays in `data/secrets.json`, no model sees it, and it goes only to that node. Outside your home network the dashboard insists on `https`.
- **agenticademy.org can show the dashboard inside its page**, only after you approve it once on this computer. It cannot read it or press anything, and learns only which setup steps are done. Deleting data and changing mainnet nodes stay in the dashboard's own tab. Press **Stop** at the bottom of the page to end it. [How it works](docs/embed.md).
- The Nostr relay accepts any program on this computer, and that includes web pages, as Nostr web apps need. Do not keep private notes in it.
- Any program running as your user can use the nodes, as with any local node. **That includes a coding tool with access to your terminal.** The limits above hold for the actions it gets from this dashboard, not for commands that you let it run by itself.
- With an API key or a coding tool, your questions and the state of your nodes go to that provider. With a free model, nothing leaves your computer.
- Press the space bar to talk. Your browser turns speech into text and reads the answers aloud, and some browsers send the sound to their own service for that. If you add an ElevenLabs key, the answers go to ElevenLabs to be read, and the key stays in that tab until you close it.
- Bitcoin mainnet and test nodes connect to other nodes over the internet, so those nodes see your IP address.
- Your choices, keys and models live in `data/`: in `~/.bitcoiner-starter-agent`, or in this folder, where git ignores it. Once a day the dashboard asks npm if there is a new version of itself. `BITCOINER_CHECK_UPDATES=0` turns that off too.

## Without the dashboard

Every node is a normal Docker Compose service:

```sh
docker compose -f docker/compose.yml up -d btc-regtest lnd-regtest
docker compose -f docker/compose.yml stop
docker exec -it bitcoiner-lnd-regtest-1 lncli --network=regtest getinfo
```

With the npm package, that file is `~/.bitcoiner-starter-agent/data/docker/compose.yml`. If you already changed a mode or port in the dashboard, add `--env-file data/nodes.env` after `compose`.

## When something fails

- **A card says Problem:** open it. It says why and what to do. Press **Ask the agent**, or **⋯** and **Read its log**.
- **You already run nodes:** if a port is taken, the new node uses the next free one and says so. Nodes you run elsewhere are not touched. To see one here, [connect it](#the-nodes).
- **Port 2009 is taken:** add `--port 2010` to the command, or `PORT=2010 sh start.sh`
- **Docker's disk is full:** Docker Desktop, Settings, Resources, Disk usage limit.
- **Remove everything:** delete each node's data from its **⋯** menu, then run the command with `uninstall` and delete `~/.bitcoiner-starter-agent`, or delete this folder if you started it from the source. By hand: `docker compose -f docker/compose.yml down -v`. **Both delete wallets too.**

## How it is built

```
public/     the page, plain JavaScript with no build step
src/        the server: nodes, Docker, storage advice, Lightning buttons
src/agent/  the LangGraph.js graph, its tools and its prompt
src/models/ API keys, and the free models
src/rpc/    every RPC method, and what the agent may do with each
src/mcp.js  the door for coding tools
docker/     compose.yml and the ord and relay files
evals/      the test a model must pass
practice/   the practice version, built for a web page with esbuild
npm/        the npm package: the command is src/cli.js
```

The agent is a [LangGraph.js](https://github.com/langchain-ai/langgraphjs) graph with three steps: `think`, `approve` and `act`. Code, not the model, decides what needs your approval, and the graph pauses until you answer.

```sh
npm run update-nodes                           # point compose.yml at the newest releases
npm run smoke                                  # run every node for real on the practice network
npm run practice                               # build the practice version for a web page
npm run package                                # build the npm package into dist/npm
npm test                                       # the tests, no Docker needed
npm run eval -- http://127.0.0.1:1234/v1 name  # test a model behind any OpenAI-compatible server
```

## Help build it

This is a community project. Try it, tell us where you got stuck, or pick something from [CONTRIBUTING.md](CONTRIBUTING.md). Found a security problem? See [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE). The nodes and the models have their own licenses.
