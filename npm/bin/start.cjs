#!/usr/bin/env node
// Old JavaScript on purpose: an old Node.js has to be able to read this file to say that it is old.
var have = process.versions.node, need = 22;
if (parseInt(have, 10) < need) {
  console.error('The Bitcoiner Starter Agent needs Node.js ' + need + ' or newer, and this is ' + have + '.\n\n'
    + 'Get the current one from https://nodejs.org, open a new terminal window and run this again:\n\n  npx bitcoiner-starter-agent@latest\n');
  process.exit(1);
}
require('./load.cjs');
