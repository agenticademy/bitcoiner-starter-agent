# Bitcoiner Starter Agent

Run your own Bitcoin, Lightning, ord and Nostr nodes on your computer, with an agent at the center of the dashboard that sets them up with you.

![The dashboard, with the agent at its center](docs/dashboard.png)

You open one page. It looks at your computer, tells you the next step (installing Docker, for example), and starts the nodes that fit your storage. Add a model and you can ask for things in your own words: "what can my computer run?", "start a signet node", "why does ord show an error?".

**This is an early version.** Start with the practice network, where coins are play money.

## Start

You need a Mac (Apple silicon or Intel), Windows 10 or 11, or Linux, and 8 GB of memory or more. You do not need Docker yet: the page helps you install it.

1. Get this folder: press the green **Code** button on GitHub, then **Download ZIP**, and open the ZIP. Or `git clone` it.
2. Start it.

   **Mac and Linux:** open a terminal in the folder and run

   ```sh
   sh start.sh
   ```

   To open a terminal in the folder on a Mac: type `cd ` with a space in Terminal, drag the folder onto the window and press Enter.

   **Windows:** double-click `start.cmd`.

3. The dashboard opens at **http://localhost:2009** and shows the next step.

The first start downloads Node.js if you do not have it (into this folder on Mac and Linux, with winget on Windows) and a few libraries. Keep the terminal window open while you use the dashboard. Closing it closes the dashboard and the agent; your nodes keep running.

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
| Bitcoin | Bitcoin Core 32.1 | mainnet, testnet4, signet, regtest |
| Lightning | LND 0.22.0 | mainnet, testnet4, signet, regtest |
| ord (inscriptions and runes) | ord 0.29.2 | mainnet, testnet4, signet, regtest |
| Nostr relay | strfry 1.1.3 | one relay, for this computer |

**Networks.** Mainnet is real money. Testnet4 and signet are public test networks with free coins. Regtest is a private practice network that lives only on your computer.

**Storage.** A full mainnet node takes about 1 TB, so plan a 2 TB SSD. A pruned one checks everything and takes about 27 GB, but ord cannot use it. Each test network takes 30 to 40 GB. [All sizes and their sources](docs/storage.md).

**ord** has no ready-made Docker image, so the first start builds it from its source code. That takes from 5 to 20 minutes.

## What the agent can and cannot do

It has 13 fixed actions: check the setup, recommend nodes, start, stop, restart and change nodes, read logs, look up and call RPC methods, mine practice blocks, help with Docker, and delete a node's data. It has no shell.

- **It asks first** before it starts a mainnet node for the first time, stops or changes one, deletes data, starts something that does not fit, or calls a method that changes a node.
- **It can never** send coins, pay, open or close channels, create or unlock a wallet, or read a key, seed or password. The code refuses those methods, whatever the model says. You do them with the buttons on the Lightning card or in your own terminal.

It knows every method of each node: 157 of Bitcoin Core and 92 of LND, taken from the programs themselves, plus those of ord and the relay. Press **⋯** and then **Methods** on a card to browse them.

## Real money

- `lnd-mainnet` starts with no wallet. The page gives you the command to create it in your terminal. **Write down its 24 words on paper.** Nobody can recover them for you, and no one should ever ask you for them.
- The Lightning wallets of the test networks are made without a backup, on purpose. Never use them for real coins.
- LND is beta software. Keep in it only what you can afford to lose, and do not leave a node with open channels off for days.

## Privacy and safety

- Everything listens on `127.0.0.1`, so other computers cannot reach the dashboard or the nodes' ports. The dashboard also refuses requests from other websites open in your browser.
- The Nostr relay accepts any program on this computer, and that includes web pages, as Nostr web apps need. Do not keep private notes in it.
- Any program running as your user can use the nodes, as with any local node. **That includes a coding tool with access to your terminal.** The limits above hold for the actions it gets from this dashboard, not for commands that you let it run by itself.
- With an API key or a coding tool, your questions and the state of your nodes go to that provider. With a free model, nothing leaves your computer.
- Bitcoin mainnet and test nodes connect to other nodes over the internet, so those nodes see your IP address.
- Your choices, keys and models live in `data/`, which git ignores.

## Without the dashboard

Every node is a normal Docker Compose service:

```sh
docker compose -f docker/compose.yml up -d btc-regtest lnd-regtest
docker compose -f docker/compose.yml stop
docker exec -it bitcoiner-lnd-regtest-1 lncli --network=regtest getinfo
```

If you already changed a mode or port in the dashboard, add `--env-file data/nodes.env` after `compose`.

## When something fails

- **A card says Problem:** it also says why and what to do. Press **Ask the agent**, or **⋯** and **Read its log**.
- **You already run nodes:** if a port is taken, the new node uses the next free one and says so. Nodes you run elsewhere are not touched or imported.
- **Port 2009 is taken:** `PORT=2010 sh start.sh`
- **Docker's disk is full:** Docker Desktop, Settings, Resources, Disk usage limit.
- **Remove everything:** delete each node's data from its **⋯** menu, then delete this folder. By hand: `docker compose -f docker/compose.yml down -v`. **Both delete wallets too.**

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
```

The agent is a [LangGraph.js](https://github.com/langchain-ai/langgraphjs) graph with three steps: `think`, `approve` and `act`. Code, not the model, decides what needs your approval, and the graph pauses until you answer.

```sh
npm test                                       # the tests, no Docker needed
npm run eval -- http://127.0.0.1:1234/v1 name  # test a model behind any OpenAI-compatible server
```

## License

[MIT](LICENSE). The nodes and the models have their own licenses.
