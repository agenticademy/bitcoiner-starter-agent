# The dashboard on agenticademy.org

The page is the dashboard. Every node starts off. Start, on any card, and the character at the center take the visitor through the installation, and when their own dashboard runs, the page shows that one, with real nodes.

All of this lives in one folder of plain files that this repo builds. The site only has to serve it.

## Build it

```sh
npm ci
npm run practice                 # into dist/practice
npm run practice -- some/folder  # or into another folder. Its old content goes
```

About 47 MB. A visitor loads under 500 KB of it (compressed). Most of the rest is the programs that run a model and the robot voice in the browser, and they load only if asked for.

## Serve it

1. Put the folder at any path of the site.
2. Show its `index.html` in one frame, full width, from the site's bar to the bottom of the window. Nothing else goes on that page.

   ```html
   <iframe src="/some/path/index.html" title="Bitcoin node dashboard" allow="loopback-network; clipboard-write; microphone; autoplay"></iframe>
   ```

   No `sandbox`, and the same origin as the page: the page loads the character from that origin.
3. Send these headers with the files of the folder. Its scripts have no nonce, so a site-wide policy with nonces must leave this path out.

   ```
   Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' https: http://localhost:* http://127.0.0.1:*; frame-src 'self' http://localhost:2009; frame-ancestors 'self'
   ```

   `connect-src` is that wide because the visitor can connect any MCP server. Without it, leave out `https:` and list the hosts of the models and the voice, and only **Tools** stops working.

   `X-Frame-Options`, if any, has to be `SAMEORIGIN`. If the site sends a `Permissions-Policy`, it must allow `loopback-network` and `microphone`.
4. The page around it needs `frame-src 'self' http://localhost:2009` in its own policy.

**The page has to be public.** Behind a login, the character does not load once the visitor's own dashboard is on screen, because the browser does not send the site's cookie there.

## A character of the site

This repo has no character of its own: in your own tab, the ring is empty. The site may put its character inside it: the page `/embed/bitcoiner-agent`, in a square, transparent frame over the ring at the center, 200 to 240 px wide, or smaller during a chat. Clicks go through it to the agent's button. The ring stays empty until that page says it is ready, so the sooner it sends `ready`, the better: from an inline script right after the drawing, not after a framework has started. The practice page has the frame in its HTML, so the character loads at the same time as the dashboard.

Two pages show it: the dashboard on the website, from the site's own origin, and the visitor's own dashboard, from `http://localhost:2009`. So it:

- sends `Content-Security-Policy: frame-ancestors 'self' http://localhost:2009`
- has a transparent background and `<meta name="color-scheme" content="dark">`, or the browser paints it white
- runs with `sandbox="allow-scripts allow-same-origin"`
- once drawn, says so **to both**. The browser delivers only the right one, and notes the other in the console:

  ```js
  for (const origin of ['http://localhost:2009', location.origin]) parent.postMessage({ from: 'agenticademy', type: 'ready' }, origin);
  ```
- accepts only messages with `event.source === parent` and one of those two as `event.origin`

It then gets these, each with `from: 'bitcoiner-starter-agent', v: 1`:

| Message | When |
|---|---|
| `{ type: 'mood', mood }` | The mood changes, and once at the start: `idle`, `asleep` (no model yet), `thinking`, `working`, `asking` (it waits for a yes), `guiding` (it is explaining a step of the installation, in the bubble right below it) |
| `{ type: 'look', node, why: 'pointer', x, y }` | The visitor's pointer moves, anywhere on the dashboard, or the keyboard goes to something, or a finger taps. At most once a frame. `x` and `y` go from the middle of the character to that point, in CSS pixels, right and down. `node` is the node there, or `pointer` |
| `{ type: 'look', node, why: 'agent', x, y }` | The agent works on a node. `x` and `y` point at the top line of its card. For two seconds, the pointer does not take over |
| `{ type: 'look', node: 'step', why: 'agent', x, y }` | A new step of the installation appeared. `x` and `y` point at the bubble |
| `{ type: 'look', node: null }` | The pointer rested for four seconds or left the dashboard: time for something of the character's own |
| `{ type: 'react', name }` | A short reaction: `done`, `error`, or `no` (someone pasted a secret) |

`node` is a name from the catalog, such as `btc-signet`. No amounts, states or text of the nodes go out. After an `agent` look, go back to normal after a couple of seconds: no message ends it.

## A voice

The visitor talks with the space bar or the mic button, and hears the answer. Their browser does both: speech to text (Chrome, Edge and Safari have it, Firefox does not) and reading aloud. Chrome and others may send the sound to their own speech service, and the page says so. A risky step still needs a click.

The space bar reaches the dashboard only while the focus is inside its frame. The site can pass it on, from the same origin, when nobody is typing or on a button:

```js
frame.contentWindow.postMessage({ from: 'agenticademy', type: 'mic' }, location.origin);
```

The **Robot voice** is offered first: [Kokoro](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX), an open model, with a robot sound. It is one download, and then it speaks on the visitor's device in English, Spanish, French and Portuguese. In German and Japanese, or if anything fails, the browser's voice reads. On a website the 110 MB come from Hugging Face and from `robot-voice/` in this folder, and stay in the browser's cache. The installed dashboard fetches 142 MB from npm and Hugging Face, checks them and keeps them in `data/voice`. Through the `.onion` address it is not offered.

Its worker, `robot-voice/worker.js` and `phonemes.js`, is under the GPL 3, because it runs eSpeak NG. It is a program apart from the dashboard, which is MIT. Keep `COPYING.txt` and `NOTICE.txt` beside it.

An ElevenLabs voice is an option, on the visitor's own account. With a key, it goes from their browser straight to `api.elevenlabs.io`, and `sessionStorage` keeps it until they close the tab.

They could also sign in there without a key. For that the site serves `/elevenlabs-client.json`, an [OAuth client metadata document](https://datatracker.ietf.org/doc/draft-ietf-oauth-client-id-metadata-document/) whose `client_id` is its own public address and whose `redirect_uris` has the address of `voice.html` in this folder. ElevenLabs lists this sign-in in its [server metadata](https://api.elevenlabs.io/.well-known/oauth-authorization-server), but does not document it for speech, so the button shows only at the page's address with `#elevenlabs` until a real sign-in has worked (`SIGN_IN_TRIED` in `public/voice.js`).

## Achievements and the leaderboard

No node runs on the page, so it only shows what there is to earn, and the real leaderboard. The site serves it at `/api/node-scores`:

- `GET` gives `{ total, players: [{ rank, name, points, best, badges }] }`.
- `POST` takes one message from a dashboard's own server, `{ v: 1, id, at, do, name, up: [{ id, for }], synced }`, where `do` is `join`, `in` or `leave`, `id` is an Ed25519 public key (base64url), and `for` is seconds. The header `X-Signature` signs the body. It answers `{ board, you }`, or `{ error }` with one of the codes in `src/score.js`. The site does not read the address a message comes from. If the user chose Tor, the dashboard's server sends all of this through it (`src/tor.js`).

The points button can be in the site's bar. Every message goes between the site's page and the frame, on the same origin, and the page passes them on to and from the visitor's own dashboard:

- The frame sends `{ from: 'bitcoiner-starter-agent', v: 1, type: 'points', points }` at the start and when it looks again, about once a minute. `points` is the total, 0 before the visitor's own dashboard shows, or `null` while an older dashboard shows, which keeps its own button.
- The site answers `{ from: 'agenticademy', type: 'bar' }`, and sends it once when it starts. The dashboard then hides its own button.
- `{ from: 'agenticademy', type: 'points' }` opens the points and the leaderboard.

The site counts the points itself with a copy of `src/score-rules.js`. `BITCOINER_BOARD` points a dashboard to another address, to develop that side.

## How the page works without a dashboard

It is the same page and the same agent, in one bundle for the browser: `public/`, the LangGraph.js graph, its approvals and its lists of what is allowed. Only what Node.js and Docker would give is replaced, by the files in `practice/`, where every node is off. Its tools for nodes answer that nodes run on the visitor's own computer.

- **Nothing real goes in.** It refuses mainnet, real addresses, invoices and seed words. It cannot connect a node.
- **No model at first.** `practice/phrases.js` understands a few set questions, in English and Spanish, and opens the installation. It is not a language model, and says so.
- **Memory stays in the browser.** The same button as in the real dashboard, kept in `localStorage`, off until they turn it on.
- **Tools of others.** With a model, the visitor can connect a remote MCP server by its address, as in the real dashboard and with the same yes before every use. The server has to accept calls from web pages (CORS), and many do not. The list stays in `localStorage`, a token in `sessionStorage`.
- **WebMCP.** The page offers two tools to an AI agent of the browser, `get_node_status` and `ask_node_agent`. The page around a frame of the same origin sees them too. The dashboard inside the site (`/embed`) offers none.
- **A model, if they ask.** The same three ways as in the real dashboard:
  - A free one: Qwen3.5 4B, 2.7 GB, runs on their graphics card with [wllama](https://github.com/ngxson/wllama). The page says the size before it downloads. If the browser has no room for the file, as in a private window, the page says so and gives the link of the file, to download it with another browser and pick it from the disk. No key, no server and no cost.
  - Their API key: Anthropic, OpenAI, OpenRouter or Google Gemini. It goes from their browser straight to the provider, and `sessionStorage` keeps it until they close the tab. The scripts of the site's own origin could read it there, so serve no others.
  - Their coding tool: it cannot reach a web page, so this one explains itself and leads to the installation.

## How it finds the visitor's own dashboard

It asks `http://localhost:2009` for one picture, without being able to read the answer. Chrome, Edge and Firefox ask the visitor first if the site may reach apps on this device. If something answers, it shows `http://localhost:2009/embed` in a frame. That page asks for an approval, once per computer, in the dashboard's own tab. Then it covers this page. **Stop**, at the bottom of the dashboard, takes the approval back.

**Why a frame.** The other way, a page of the site calling the dashboard's API, would hand every answer of the nodes, every chat and every action to the site's own scripts. In a frame, the browser itself keeps the site out: it cannot read the dashboard, call its server or press its buttons. The site learns only which steps of the setup are done: `{ from: 'bitcoiner-starter-agent', v: 1, state: 'ready', done: { docker, bitcoin, blocks, lightning, model } }`, or `state: 'needs-approval'`. It also gets the total points, for a button in its bar (see [Achievements](#achievements-and-the-leaderboard)).

**What does not work from the site.** Deleting data, approving anything that changes a mainnet node, connecting a server of tools, using the tools of such a server, and every payment button of the mainnet Lightning node. A page around the dashboard could cover it to trick a click, so the server refuses these from the frame, and the page offers **Open in its own tab**.

## Tested browsers

| Browser | The page | The visitor's own dashboard inside the page |
|---|---|---|
| Chrome 159 | Works | Works. Edge uses the same engine and was not tried |
| Firefox 162 | Works | Works, with its own question to the visitor |
| Safari (tried on WebKit 26.6, its engine) | Works, also at the size of a phone | No: it blocks every `http://localhost` address on a secure page ([WebKit bug 171934](https://bugs.webkit.org/show_bug.cgi?id=171934)). The page sends them to the dashboard's own tab |

On December 28, 2026, on Linux, with a test copy of the site. The model in the browser was loaded only on a computer with no graphics card, where it is far too slow to use. **Its speed on a real graphics card is not measured.**

On a phone, the page explains and answers questions, and nodes wait for a computer.

## A preview of the site

The dashboard lets only agenticademy.org show it. To allow one more address, start it with `npx bitcoiner-starter-agent@latest --site https://that-address`, or `BITCOINER_SITE=https://that-address sh start.sh` from the source, without a slash at the end. The package remembers the address, and asks for a new approval when it changes. The page writes that command by itself when it is on another address, so no other address has to be in this repo.
