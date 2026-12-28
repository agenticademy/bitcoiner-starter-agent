# The dashboard on agenticademy.org

A page of agenticademy.org can show the dashboard that runs on the visitor's computer. The page guides the installation, then becomes the dashboard. This is everything that page needs. [embed-example.html](embed-example.html) is a complete, working one.

## Why a frame

The site shows `http://localhost:2009/embed` in a frame. The other way, a page of the site calling the dashboard's API, would hand every answer of the nodes, every chat and every action to the site's own scripts, and would need the dashboard built twice. In a frame, the browser itself keeps the site out: it cannot read the dashboard, call its server or press its buttons. The seed-word stop, the approvals and the locks on money run on the visitor's computer as always.

## What the visitor does

1. Downloads the starter agent and starts it (`sh start.sh`, or `start.cmd` on Windows). The dashboard guides the rest from there: Docker, the nodes and a model.
2. Presses **Connect** on the site. Chrome, Edge and Firefox ask once if the site may reach apps on this device.
3. Presses **Approve in a new tab**, and **Yes, show it** in the dashboard's own tab. Once per computer. **Stop**, at the bottom of the dashboard, takes it back.

## What the site does

**Its Content-Security-Policy**, on that page only: `frame-src 'self' http://localhost:2009`.

**The frame**, made after the visitor presses Connect, so that the browser's question makes sense to them:

```html
<iframe src="http://localhost:2009/embed" title="Your node dashboard"
  allow="loopback-network; clipboard-write"
  sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"></iframe>
```

Give it the full width and about the height of the window. It scrolls inside.

**Messages.** The frame sends `message` events. Accept one only if `event.origin` is `http://localhost:2009` and `event.source` is that frame.

| `event.data` | What to do |
|---|---|
| `{ from: 'bitcoiner-starter-agent', v: 1, state: 'needs-approval' }` | Show the frame, about 340 px high. It asks for the approval, and turns into the dashboard by itself |
| `{ from: 'bitcoiner-starter-agent', v: 1, state: 'ready', done: { docker, bitcoin, blocks, lightning, model } }` | Show only the frame. Each part of `done` is `true` or `false`. It comes again when one changes |

That is all the site learns about the computer.

**No message after 4 seconds.** Look at `navigator.permissions.query({ name: 'loopback-network' })`:

- `prompt`: the browser is still asking. Say so and wait.
- `denied`: the visitor said no. Say where to change it.
- `granted`: the starter agent is not running. Say how to start it and let them press Connect again.
- It throws: this is Safari. Link to `http://localhost:2009` in a new tab.

## A character of the site

The site may put its own character where the robot is. The dashboard opens `https://agenticademy.org/embed/bitcoiner-agent` in a square, transparent frame over the ring at the center, 200 to 240 px wide, or smaller during a chat. It moves, scrolls and hides behind dialogs with the rest. Clicks go through it to the robot's button. If that page does not exist or does not answer, the robot stays.

That page:

- sends `Content-Security-Policy: frame-ancestors 'self' http://localhost:2009`
- has a transparent background and `<meta name="color-scheme" content="dark">`, or the browser paints it white
- runs with `sandbox="allow-scripts allow-same-origin"`
- once drawn, says so: `parent.postMessage({ from: 'agenticademy', type: 'ready' }, 'http://localhost:2009')`. The dashboard hides the robot then
- accepts only messages with `event.source === parent` and `event.origin === 'http://localhost:2009'`

It then gets these, each with `from: 'bitcoiner-starter-agent', v: 1`:

| Message | When |
|---|---|
| `{ type: 'mood', mood }` | The mood changes, and once at the start: `idle`, `asleep` (no model yet), `thinking`, `working`, `asking` (it waits for a yes) |
| `{ type: 'look', node, why, x, y }` | The visitor points at a node or moves the keyboard to it (`why: 'pointer'`), or the agent works on it (`why: 'agent'`). `x` and `y` go from the middle of the character to the middle of the node's card, in CSS pixels, right and down |
| `{ type: 'look', node: null }` | The pointer left the nodes |
| `{ type: 'react', name }` | A short reaction: `done`, `error`, or `no` (someone pasted a secret) |

`node` is a name from the catalog, such as `btc-signet`. No amounts, states or text of the nodes go out. After an `agent` look, go back to normal after a couple of seconds: no message ends it.

## What does not work from the site

Deleting data, approving anything that changes a mainnet node, and every payment button of the mainnet Lightning node. A page around the dashboard could cover it to trick a click, so the server refuses these from the frame, and the page offers **Open in its own tab**. Practice and test networks work in full.

## Tested browsers

| Browser | Result |
|---|---|
| Chrome 159 | Works. Edge uses the same engine and was not tried |
| Firefox 162 | Works, with its own question to the visitor |
| Safari (tried on WebKit 26.6, its engine) | Blocks every `http://localhost` address on a secure page ([WebKit bug 171934](https://bugs.webkit.org/show_bug.cgi?id=171934)). The dashboard opens in its own tab |

On December 28, 2026, on Linux, with a test copy of the site. In a phone's browser there is nothing to connect to.

## Working on the site's page

Start the dashboard with `BITCOINER_SITE=http://localhost:3000 sh start.sh` to let one more address show it. The character then loads from the address that shows the dashboard.
