// Runs before anything else on the website's page: the character may say it is ready before the
// dashboard's own scripts have loaded. public/character.js checks and reads these.
globalThis.earlyMessages = [];
addEventListener('message', (e) => { if (e.data?.from === 'agenticademy') globalThis.earlyMessages.push(e); });
