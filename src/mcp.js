// The same tools, for the user's own coding tool (Claude Code, Cursor, Codex, OpenCode and any
// other MCP client), over Streamable HTTP at /mcp. Risky calls wait for a yes on the dashboard.
import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import { brief } from './advisor.js';
import { askUser } from './approvals.js';
import { SYSTEM } from './agent/prompt.js';
import { TOOLS, prepare, runTool } from './agent/tools.js';
import { snapshot } from './nodes.js';
import { visible } from './realmoney.js';

export const harness = { name: null, version: null, lastSeen: 0, calls: 0 };
const NAMES = { 'claude-code': 'Claude Code', codex: 'Codex', 'codex-mcp-client': 'Codex', cursor: 'Cursor', 'cursor-vscode': 'Cursor', opencode: 'OpenCode', 'visual studio code': 'VS Code', 'gemini-cli-mcp-client': 'Gemini CLI' };
const niceName = (n) => NAMES[String(n).toLowerCase()] || Object.entries(NAMES).find(([k]) => String(n).toLowerCase().startsWith(k))?.[1] || String(n).slice(0, 40);

const reply = (text, isError = false) => ({ content: [{ type: 'text', text }], isError });

/** onActivity(event) shows on the page what the connected tool is doing. */
export function mcpHandler({ onActivity, version }) {
  let n = 0;
  const factory = () => {
    const server = new McpServer({ name: 'bitcoiner', title: 'Bitcoiner Starter Agent', version }, {
      instructions: SYSTEM.replace('- Each message starts with <setup>, the state of this computer when it was sent. Trust it over your memory. Use check_setup only when something may have changed since.', '- Call check_setup first, to see this computer and its nodes.\n- Work on the nodes only through these tools, even if you also have a terminal: they are where the user approves risky steps. Never run docker, lncli or bitcoin-cli commands, or call the dashboard over HTTP, to get around an approval or a refusal.'),
    });
    for (const t of TOOLS) {
      server.registerTool(t.name, { title: t.label, description: t.about, inputSchema: t.input, annotations: { readOnlyHint: !!t.read, destructiveHint: t.name === 'delete_node_data', openWorldHint: false } }, async (args) => {
        const id = `mcp-${++n}`, from = harness.name || 'Your coding tool';
        harness.lastSeen = Date.now(); harness.calls += 1;
        const say = (status, text) => onActivity({ type: 'tool', id, name: t.name, label: t.label, args, status, text, from });
        say('running');
        const p = await prepare(t.name, args);
        if (p.error) { say('failed', p.error); return reply(p.error, true); }
        if (p.ask) {
          // Most clients give up on a call after a minute, so stop waiting just before that.
          const said = await askUser({ ...p.ask, from });
          if (said !== 'yes') {
            const text = said === 'no' ? 'The user said no on the dashboard. Do not try again. Ask what they would like instead.' : 'This needs the user\'s approval on the dashboard page, and nobody answered yet. Ask them to open it, then call this again. Never approve it yourself.';
            say('failed', text);
            return reply(text, true);
          }
          const now = await prepare(t.name, args); // things may have changed while the user was deciding
          if (now.error) { say('failed', now.error); return reply(now.error, true); }
        }
        const r = await runTool(t.name, p.args);
        say(r.ok ? 'done' : 'failed', r.text);
        return reply(r.text, !r.ok);
      });
    }
    server.registerResource('setup', 'bitcoiner://setup', { title: 'This computer and its nodes', mimeType: 'text/plain' }, async (uri) => ({ contents: [{ uri: uri.href, text: brief(visible(await snapshot())) }] }));
    return server;
  };
  const handler = createMcpHandler(factory);
  return async (request, body) => {
    const who = body?.params?.clientInfo || body?.params?._meta?.['io.modelcontextprotocol/clientInfo'];
    if (who?.name) { const fresh = harness.name !== niceName(who.name) || Date.now() - harness.lastSeen > 60000; harness.name = niceName(who.name); harness.version = who.version; harness.lastSeen = Date.now(); if (fresh) onActivity({ type: 'connected', from: harness.name }); }
    return handler.fetch(request, { parsedBody: body });
  };
}

/** How to connect each tool: a link where the tool has one, and the command or file otherwise. */
export function harnessGuide(url) {
  const b64 = Buffer.from(JSON.stringify({ url })).toString('base64');
  return [
    { id: 'claude-code', label: 'Claude Code', command: `claude mcp add --transport http --scope user bitcoiner ${url}`, then: 'Then run claude and ask: "Check my Bitcoin setup."', remove: 'claude mcp remove bitcoiner', docs: 'https://code.claude.com/docs/en/mcp' },
    { id: 'cursor', label: 'Cursor', link: `cursor://anysphere.cursor-deeplink/mcp/install?name=bitcoiner&config=${encodeURIComponent(b64)}`, linkLabel: 'Add to Cursor', file: '~/.cursor/mcp.json', config: JSON.stringify({ mcpServers: { bitcoiner: { url } } }, null, 2), then: 'Accept it in Cursor, then ask its agent: "Check my Bitcoin setup."', docs: 'https://docs.grok.com/build/agents-window/mcp' },
    { id: 'codex', label: 'Codex', command: `codex mcp add bitcoiner --url ${url}`, then: 'Then run codex and ask: "Check my Bitcoin setup."', remove: 'codex mcp remove bitcoiner', docs: 'https://learn.chatgpt.com/docs/extend/mcp' },
    { id: 'opencode', label: 'OpenCode', command: `opencode mcp add bitcoiner --url ${url}`, file: '~/.config/opencode/opencode.json', config: JSON.stringify({ mcp: { bitcoiner: { type: 'remote', url } } }, null, 2), then: 'Then run opencode and ask: "Check my Bitcoin setup."', docs: 'https://opencode.ai/docs/mcp-servers' },
    { id: 'other', label: 'Another tool', link: `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: 'bitcoiner', type: 'http', url }))}`, linkLabel: 'Add to VS Code', config: url, then: 'Any tool that speaks MCP over HTTP can use this address. Claude Desktop cannot, because it only accepts public addresses.' },
  ];
}
