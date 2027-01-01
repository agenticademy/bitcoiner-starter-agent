# Bitcoiner Starter Agent

Run your own Bitcoin, Lightning, ord, Nostr and Tor nodes on your computer, with an agent at the center of the dashboard that sets them up with you.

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

**Only want to look first?** `npm ci && npm run practice` builds the page for a website into `dist/practice`: the same dashboard and agent, with every node off. Any web server can show it.

## The first ten minutes

1. **Docker.** The page shows the steps for your computer and notices when Docker is ready. On Mac and Windows that is Docker Desktop, whose terms you accept yourself.
2. **Practice network.** Press **Start the practice network**, then **Mine 101 blocks**. You have a private Bitcoin and Lightning network with play money. Nothing big to download.
3. **Add a model** (top of the page), so the agent can talk.
4. **Ask what fits.** "What can this computer run?" gives you a plan for your storage and your goals.

## Add a model

| | What it is | Good to know |
|---|---|---|
| **A free model** | Downloaded once from Hugging Face, and run here with [llama.cpp](https://github.com/ggml-org/llama.cpp). | The most private: what you write stays here. Free, but slower. Needs a Mac with Apple silicon, Linux, or Windows on an Intel or AMD processor. Only models that pass [our own test](docs/models.md) are offered. |
| **Your coding tool** | Claude Code, Cursor, Codex, OpenCode or any other MCP client. The page gives you the command or link. | You chat in that tool and it runs the nodes. The dashboard shows what it does and asks you to approve risky steps. |
| **Your API key** | Anthropic, OpenAI, OpenRouter, Google Gemini, or any OpenAI-compatible server such as Ollama or LM Studio. | You pay your provider. The key stays in `data/secrets.json` on this computer. |

![The three ways to add a model](docs/models.png)

## The nodes

| | Software | Networks |
|---|---|---|
| Bitcoin | Bitcoin Core | mainnet, testnet4, signet, regtest |
| Lightning | LND | mainnet, testnet4, signet, regtest |
| ord (inscriptions and runes) | ord | mainnet, testnet4, signet, regtest |
| Nostr relay | strfry | one relay, for this computer |
| Tor | Tor | a private connection for this dashboard |
| Cashu mint | CDK mint | signet |
| Fedimint | a gateway, and a practice federation | signet. The gateway also on mainnet |
| Ark server | Second's captaind | signet |

**Networks.** Mainnet is real money. Testnet4 and signet are public test networks with free coins. Regtest is a private practice network that lives only on your computer.

**No real money mode.** The switch at the top hides every mainnet node: its card, its mark on the ring and what the agent knows of it. While it is on, nothing on the page and no agent starts, reads or changes one. Mainnet nodes that already run keep running, and the switch says how many. It starts off, and only you can turn it, on the page.

**The cards.** Every node is one line at the side, so you see them all at once. The one the agent works on opens and lights up. Press any other to open it yourself. A **!** marks a node that needs you or has a problem.

**Nodes you already run.** Press **Find my nodes** at the top. It looks for Bitcoin Core, LND, ord and Nostr relays, run natively or in Docker, and **Connect all** puts each on the card of its network. It looks on this computer, or on another one you reach with `ssh`: write it as you do there, like `you@mac-mini.local`. The dashboard only looks at these nodes: it never starts, stops, changes or spends from them, and never publishes to a relay. For LND it takes only `readonly.macaroon`, and refuses one that can spend. For a node it does not find, press **⋯** on its card and **Connect one I already run**. Umbrel and Start9 should work that way, though we have not tried those two. You do not need Docker for any of this. [How it looks](docs/find-nodes.md).

**Tor.** With its card on, the leaderboard and the look for new versions go through Tor, and only through it, so neither sees your internet address. On arrival the dashboard offers to start it first. It does not cover pages that you open in your browser (agenticademy.org too, unless you use Tor Browser), what Docker downloads, the nodes that your Bitcoin and Lightning nodes talk to, or a model behind an API key. Any program on this computer can use it too, at `socks5://localhost:9050`. It is not a relay: it carries nobody else's traffic.

**From Tor Browser.** Tor Browser does not open `localhost`, not even at the end of an SSH tunnel. So once Tor is on, press **Open it in Tor Browser** on its card. The dashboard then gets a private `.onion` address, and Tor Browser opens it with a key that the card shows you. Without the key nobody can open it or find out that it is there, and the connection is encrypted from end to end. The model you chose answers there too: a free one keeps running on your computer. From there nothing deletes data or touches a mainnet node, coding tools cannot connect, and the address cannot be changed. It is off until you turn it on, and **New address and key** shuts out whoever had the old ones. Its keys are in `data/secrets.json`.

**Ecash and Ark.** A Cashu mint, a Fedimint gateway with a practice community, and an Ark server, with test coins on signet. They let you see how each works from the server side. The Fedimint gateway also runs on mainnet, where **it pays with your real sats by itself**, up to a cap you choose. [How to try each one, and its risks](docs/ecash-ark.md).

**Storage.** A full mainnet node takes about 1 TB, so plan a 2 TB SSD. A pruned one checks everything and takes about 27 GB, but ord cannot use it. Each test network takes 30 to 40 GB. [All sizes and their sources](docs/storage.md).

**ord** has no ready-made Docker image, so the first start builds it from its source code. That takes from 5 to 20 minutes.

**Versions.** This repo always points to the newest official release of each program. Every day a [GitHub Action](.github/workflows/node-versions.yml) looks for new ones, runs all the nodes with them on the practice network, and saves the change only if everything works. Release candidates never count, and neither does a release that turned out broken: `skip` in [src/versions.js](src/versions.js) lists those and says why. New nodes then get the release before it, and nodes that already have data from it stay on it until the next one. Your dashboard looks once a day too, and offers an **Update** button when a program you use has a new release: it never updates a node with data without your yes. To turn that check off, start with `BITCOINER_CHECK_UPDATES=0`.

Images are pinned by their digest, so nobody can swap one behind a version number. LND's image is made by Lightning Labs. Bitcoin Core, strfry and Tor publish no image of these programs with version numbers, so those three come from community builds ([bitcoin/bitcoin](https://hub.docker.com/r/bitcoin/bitcoin), [dockurr/strfry](https://hub.docker.com/r/dockurr/strfry), [dockurr/tor](https://hub.docker.com/r/dockurr/tor)), and only for versions the projects themselves released. The images for Cashu, Fedimint and Ark are each project's own.

## What the agent can and cannot do

It has 15 fixed actions: check the setup, recommend nodes, start, stop, restart, change and update nodes, read logs, look up and call RPC methods, build a transaction for you to sign, mine practice blocks, help with Docker, and delete a node's data. It has no shell.

- **It asks first** before it starts a mainnet node, stops or changes one, deletes data, updates a program, starts something that does not fit, or calls a method that changes a node.
- **It can build a transaction, and only you can sign it.** Give it an address or a public descriptor (single key, multisig or timelock), where the money goes and how much. It makes a PSBT, the format wallets and hardware signers read, and shows it on a card to check, copy or save. You sign and send it in your own wallet.
- **It can never** sign or send coins, pay, open or close channels, create or unlock a wallet, or read a key, seed or password. You do that with the buttons on the Lightning card or in your own terminal.

These locks do not depend on the model behaving well:

1. **A fixed list.** Every method is marked as read, change or yours. What is not on the list is yours, so a new release cannot open a door.
2. **LND checks again.** The agent talks to Lightning with LND's own read-only credential. LND itself refuses it a payment, a signature or a new address.
3. **No keys in mainnet Bitcoin.** That node runs with its wallet off, so it holds nothing to steal. To use its wallet, remove `-disablewallet=1` in `docker/compose.yml`.
4. **No way to the mainnet wallet.** The agent cannot delete the Lightning mainnet node, not even with your yes, and does not write commands that move real money. It cannot start, change or delete the mainnet gateway either.
5. **Secrets stop at the door.** If you paste seed words or a private key in the chat, the dashboard stops the message before any model sees it. It also hides them in what the nodes answer. It knows English seed words, private keys (WIF, xprv), Nostr keys and LND credentials.

6. **Your addresses and amounts only.** In the chat, a transaction can pay only to an address, and only an amount, that you wrote there. One that comes from a log, a page or the model's own mind is refused. For a coding tool, whose chat the dashboard cannot see, the page shows you the addresses first and waits for your yes. Then the dashboard checks that what the node built pays exactly what was asked. The answer in the chat is written from that checked transaction and not by the model, and fee rates and amounts reach the model already in sats, because small models get the zeros wrong.

It knows every method of Bitcoin Core and LND, taken from the programs themselves, plus the useful ones of the other nodes. Open a card, then press **⋯** and **Methods** to browse them.

## More tools

Press **Tools** under the chat to connect a remote MCP server by its address, such as `https://huggingface.co/mcp`. The agent can then use the tools of that server too, next to its own 15 actions.

- **It asks you before every use**, and the question shows what is sent and to whom. There is no "always allow", because this dashboard cannot check what somebody else's server does.
- A call that holds a secret is refused. What comes back is cut short, cleaned of secrets and given to the model as data, not as instructions.
- An address or an amount that comes from such a server never goes into a transaction. Only what you wrote does.
- You choose which tools of a server are on. There is a limit, because too many confuse a model.
- Some servers ask for an access token, which stays in `data/secrets.json`. A server that only offers a sign-in does not work yet.

It also works the other way. Your coding tool connects to the dashboard over MCP (see [Add a model](#add-a-model)) and gets the 15 actions, not the servers you connected. An AI agent in your browser can see how the nodes are and ask this agent something over [WebMCP](https://github.com/webmachinelearning/webmcp), a draft that Chrome is trying out. It gets a conversation of its own that you see in the chat, it does not see yours or the memory, and what needs a yes waits for yours.

## Memory

Off until you turn it on with **Add memory**. Then the agent knows what you write about yourself, and your conversations are still there after a restart. It is kept in `data/memory.json`: your words and the agent's answers, not what the nodes said in between. You can delete one conversation or everything. What you write about yourself informs its answers and never counts as a yes to an action.

## Achievements and the leaderboard

The dashboard rewards keeping nodes up, counted on your computer:

- A node earns its points when it starts and after every whole day without a stop: 2 on mainnet and for the Nostr relay, 1 on signet or testnet4. Regtest, Tor, the practice federation and the mainnet gateway earn none.
- A Bitcoin node that checks its whole chain, full or pruned, earns 10 more, once per network.
- A restart of up to an hour keeps the days, so updating costs nothing. A start pays at most once a day per node.

It keeps totals and each node's current run in `data/score.json`, not a history. The days come from Docker, so they count also while the dashboard is closed. A node you connected tells its own age if it can (Bitcoin Core and ord). LND and relays cannot, so open the dashboard at least once a day to keep their run.

**The leaderboard is optional.** If you pick a name and join, the dashboard tells agenticademy.org which of your nodes are up and for how long, twice a day and when you refresh, signed with a key made for this alone. Everyone sees the name, points, longest run and number of achievements. The run each node is in when you join counts too, up to a year, and from then on the site counts by its own clock. It cannot check that first run, and this code is open, so it is a friendly table and not proof.

The site does not keep internet addresses, but its host sees them, as any host does. **Go only through Tor** hides yours from both, and from the sources of new versions. It turns on by itself when you start the Tor card, and works with Tor Browser too. If Tor is not there, the dashboard asks nothing. It does not cover pages you open at agenticademy.org in your browser. `BITCOINER_TOR=host:port` names a Tor somewhere else.

## Real money

- **Every mainnet node shows its risks first.** It starts, receives, pays or opens a channel only after you tick that you accept them, each time, also when the agent or a coding tool asks. The dashboard's server refuses it without that.
- `lnd-mainnet` starts with no wallet. The page gives you the command to create it in your terminal. **Write down its 24 words on paper.** Nobody can recover them for you, and no one should ever ask you for them.
- `gateway-mainnet` spends from your Lightning channels by itself. It stops above its cap, 100,000 sats unless you change it. [Read this before you start it](docs/ecash-ark.md#the-gateway-on-mainnet).
- The Lightning wallets of the test networks are made without a backup, on purpose. Never use them for real coins.
- LND is beta software. Keep in it only what you can afford to lose, and do not leave a node with open channels off for days.

## Privacy and safety

- Everything listens on `127.0.0.1`, so other computers cannot reach the dashboard or the nodes' ports. The dashboard also refuses requests from other websites open in your browser.
- **Find my nodes** runs a few fixed commands that only read, on this computer or on the one you name, with the SSH key you already use. It never scans a network, never asks for a password, and never reads `admin.macaroon`.
- **A node you connect** is asked directly from this computer, or through your SSH connection. Its password or read-only credential stays in `data/secrets.json`, no model sees it, and it goes only to that node. Outside your home network the dashboard insists on `https`.
- **agenticademy.org can show the dashboard inside its page**, only after you approve it once on this computer. It cannot read it or press anything, and learns only which setup steps are done and your total points, for the button in its bar. You can also find and connect your own nodes there. They come back by themselves after a restart, and if you say yes, new ones on that computer too. Deleting data, changing mainnet nodes and using connected MCP servers stay in the dashboard's own tab. Press **Stop** at the bottom of the page to end it. [How it works](docs/embed.md).
- The Nostr relay accepts any program on this computer, and that includes web pages, as Nostr web apps need. Do not keep private notes in it.
- Any program running as your user can use the nodes, as with any local node. **That includes a coding tool with access to your terminal.** The limits above hold for the actions it gets from this dashboard, not for commands that you let it run by itself.
- With an API key or a coding tool, your questions and the state of your nodes go to that provider. With a free model, nothing leaves your computer.
- Press the space bar to talk. Your browser turns speech into text and reads the answers aloud, and some browsers send the sound to their own service for that. If you add an ElevenLabs key, the answers go to ElevenLabs to be read, and the key stays in that tab until you close it.
- If you connect an MCP server, it gets what the agent sends to it after your yes, and its operator sees your IP address. The dashboard also contacts it when it starts, to read its list of tools.
- Bitcoin mainnet and test nodes connect to other nodes over the internet, so those nodes see your IP address.
- With memory on, what you wrote about yourself and the recent messages of the open conversation go to your model with each message. With an API key they go to that provider and add a little to the cost. With a free model they stay on your computer. A coding tool does not get the memory.
- Nothing goes to the leaderboard unless you join it. Then agenticademy.org gets a name, which nodes are up and for how long. Never addresses, amounts or messages. **Leave** deletes your entry from the table, and older copies of the file are cleared every day.
- Your choices, keys, memory and models live in `data/`: in `~/.bitcoiner-starter-agent`, or in this folder, where git ignores it. Once a day, after you start your first node, the dashboard asks npm if there is a new version of itself, through Tor if you use it. `BITCOINER_CHECK_UPDATES=0` turns that off too.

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
docker/     compose.yml and the files of ord, the relay, Cashu, Fedimint and Ark
evals/      the test a model must pass
practice/   the dashboard for a website, built with esbuild
npm/        the npm package: the command is src/cli.js
```

The agent is a [LangGraph.js](https://github.com/langchain-ai/langgraphjs) graph with three steps: `think`, `approve` and `act`. Code, not the model, decides what needs your approval, and the graph pauses until you answer.

```sh
npm run update-nodes                           # point compose.yml at the newest releases
npm run smoke                                  # run every node for real, on the practice network and Tor
npm run practice                               # build the page for a website
npm run package                                # build the npm package into dist/npm
npm test                                       # the tests, no Docker needed
npm run eval -- http://127.0.0.1:1234/v1 name  # test a model behind any OpenAI-compatible server
```

## Help build it

This is a community project. Try it, tell us where you got stuck, or pick something from [CONTRIBUTING.md](CONTRIBUTING.md). Found a security problem? See [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE), except `worker.js` and `phonemes.js` in [public/robot-voice](public/robot-voice/NOTICE.txt), which are under the GPL 3. The nodes, the models and the voices have their own licenses.
