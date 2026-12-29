// ElevenLabs sends the visitor back here after the sign-in. The dashboard that asked takes it from
// there: only it has the other half of the secret, without which the code is worth nothing.
const back = new URLSearchParams(location.search), channel = new BroadcastChannel('elevenlabs-sign-in');
channel.postMessage({ state: back.get('state'), code: back.get('code'), iss: back.get('iss') });
history.replaceState(null, '', location.pathname);
setTimeout(() => close(), 300);
