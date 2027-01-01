# Bitcoiner Starter Agent

Run your own Bitcoin, Lightning, ord and Nostr nodes on your computer, with an agent at the center of the dashboard that sets them up with you.

```sh
npx bitcoiner-starter-agent@latest
```

That one command installs the dashboard, opens it at http://localhost:2009, and later updates it. You need [Node.js](https://nodejs.org) 22 or newer on a Mac, Windows or Linux. You do not need Docker yet: the page helps you install it.

**This is an early version.** Start with the practice network, where coins are play money.

## Commands

| | |
|---|---|
| `npx bitcoiner-starter-agent@latest` | Install it, open it, or update it |
| `npx bitcoiner-starter-agent@latest status` | Is it running, and where |
| `npx bitcoiner-starter-agent@latest stop` | Stop the dashboard. Your nodes keep running |
| `npx bitcoiner-starter-agent@latest logs` | What it wrote. With `-f` it keeps showing it |
| `npx bitcoiner-starter-agent@latest login on` | Start it when you log in. `login off` ends that |
| `npx bitcoiner-starter-agent@latest uninstall` | Remove the program. Your settings and nodes stay |

It runs in the background, so you can close the terminal window. After a crash it starts again by itself.

## What it puts on your computer

Everything is in one folder, `~/.bitcoiner-starter-agent`:

- `program/` is this package. An update replaces it.
- `data/` holds your choices, your API key, your connected nodes, your points and the agent's memory, and only your user can read it. **An update never touches it.** Coming from a copy you started with `start.sh` or `start.cmd`? The command finds it, asks, and copies its settings here.
- `dashboard.log` is the log.

The nodes run in Docker and keep their data there. Nothing starts at login unless you turn that on.

The dashboard listens on this computer only. Once a day, after you start your first node, it asks npm and the nodes' projects if there is a new version, through Tor if you use it. `BITCOINER_CHECK_UPDATES=0` turns that off.

## What is inside

The server and the command are two readable files, `src/server.js` and `src/cli.js`, built from [the source on GitHub](https://github.com/agenticademy/bitcoiner-starter-agent) with `npm run package`. The libraries are inside them, with their licenses in `LICENSES.txt`, so npm downloads nothing else and runs no install script. What the agent can and cannot do is in the [README of the project](https://github.com/agenticademy/bitcoiner-starter-agent#what-the-agent-can-and-cannot-do).

[MIT](LICENSE), except `worker.js` and `phonemes.js` in `public/robot-voice`, which are under the GPL 3: see `NOTICE.txt` there
