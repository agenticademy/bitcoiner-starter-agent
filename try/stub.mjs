// Answers as an OpenAI-style model would, slowly, to see that an answer arrives through Tor as it is written.
import { createServer } from 'node:http';
createServer(async (req, res) => {
  let b = ''; for await (const c of req) b += c;
  const q = b ? JSON.parse(b) : {}, last = q.messages?.at(-1), test = q.tools?.length === 1 && last?.role === 'user';
  if (!b) return res.end(JSON.stringify({ data: [{ id: 'stand-in' }] }));
  const f = q.tools?.[0]?.function, args = f && Object.fromEntries(Object.entries(f.parameters.properties || {}).map(([k, p]) => [k, p.enum ? p.enum[0] : p.type === 'string' ? (/btc-\w+/.exec(last.content)?.[0] || 'signet') : 1]));
  const call = [{ index: 0, id: 'call_1', type: 'function', function: { name: f?.name, arguments: JSON.stringify(args) } }], base = { id: 'x', created: 1, model: 'stand-in' };
  if (!q.stream) return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ...base, object: 'chat.completion', choices: [{ index: 0, finish_reason: test ? 'tool_calls' : 'stop', message: { role: 'assistant', content: test ? '' : 'Hello.', ...(test ? { tool_calls: call } : {}) } }] }));
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  const say = (delta, end = null) => res.write(`data: ${JSON.stringify({ ...base, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: end }] })}\n\n`);
  if (test) say({ role: 'assistant', content: '', tool_calls: call }, 'tool_calls');
  else { await new Promise((r) => setTimeout(r, 150_000)); for (const w of 'A Bitcoin node checks every block and keeps its own copy.'.split(/(?<= )/)) { say({ content: w }); await new Promise((r) => setTimeout(r, 300)); } say({}, 'stop'); }
  res.end('data: [DONE]\n\n');
}).listen(5055, '127.0.0.1');
