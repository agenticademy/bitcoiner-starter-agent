# Help build it

Thank you for looking. You do not need to be a Bitcoin or an AI expert: a clear report of where you got stuck is a real contribution.

## Where help is welcome

- **Try it on your computer.** Mac, Windows, Linux, old and new. Say what worked and what did not in an [issue](../../issues).
- **Languages.** The agent answers in yours, but the page is in English only.
- **Models.** Test a free model with `npm run eval` and share the result. Smaller ones that pass are gold. See [docs/models.md](docs/models.md).
- **Seed words in other languages.** The chat stops English seed words before a model sees them. The other official lists are missing.
- **Real sizes.** Several storage figures are our estimates. If you run ord or LND, tell us how much they take. See [docs/storage.md](docs/storage.md).
- **Nodes people already run.** Connecting Umbrel, Start9 and other home nodes is written but not tried on them, and `Find my nodes` does not know their folders yet (`src/finder.js`).
- **The practice version.** It understands a few set requests in English and Spanish, in `practice/phrases.js`. More ways to say them, and more languages, are easy to add.
- **More nodes,** like Core Lightning. Open an issue first, so we agree on how it should work.

## Make a change

```sh
sh start.sh          # the dashboard, on http://localhost:2009
npm test             # the tests, no Docker needed
npm run package && node npm/test.js  # the npm package, installed with npx from a registry on this computer
npm run smoke        # every node for real, on the practice network. Close the dashboard first
```

For anything bigger than a fix, open an issue first. Keep each pull request to one thing, say how you tested it, and add a test when you change what the agent may do.

The dashboard has no build step: the page is plain JavaScript in `public/`. Only the practice version for the web is built, from the same files: `npm run practice`. The README has a map of the folders.

## Rules that do not bend

- **The agent never spends and never sees a key.** No tool may send coins, pay, sign, make or unlock a wallet, or show a seed, on any network. `test/guardrails.test.js` checks it, and a change that weakens those tests will not be merged.
- **Code decides, not the prompt.** What needs the user's yes is written in `src/agent/tools.js`, not asked of the model.
- **The agent gets actions, never a shell.**
- **Everything listens on this computer only.**
- **A method nobody classified is refused.** Add it to `src/rpc/risk.js` on purpose.
- **Node versions are not edited by hand.** `npm run update-nodes` does it, only from the projects' own releases.
- **Words are plain.** The reader is new to this. Say what is an estimate and what was not tested.

Never post a seed, private key, macaroon or API key in an issue, a pull request or a log. If one slips out, treat it as stolen.

Be kind and patient. People here range from first-timers to node veterans. By contributing you agree that your work is published under the [MIT license](LICENSE).
