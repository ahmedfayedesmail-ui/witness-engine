// A self-contained demo for the WITNESS claim check (docs/claim-check.md): one account page and the read-only state it is
// checked against. It is not a real application. It listens on 127.0.0.1 only and has no authentication.
//   node examples/claim-check/demo-app.mjs [consistent|fault|both-wrong] [port]
// consistent  the page shows the stored balance
// fault       the page shows a balance the stored state does not hold (a planted display defect)
// both-wrong  the page and the stored state agree on a wrong balance; /internal/ledger holds the right one
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEMO_MODES = Object.freeze(['consistent', 'fault', 'both-wrong']);
const LEDGER_BALANCE = 120;

function assertMode(mode) {
  if (!DEMO_MODES.includes(mode)) throw new Error('mode must be one of: ' + DEMO_MODES.join(', '));
  return mode;
}

// The page sends a write when it loads; the write guard must block it.
const page = (shown) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Account</title><link rel="icon" href="data:,"></head><body>
<h1>Account</h1><p id="balance">Balance ${shown}</p><p id="plan">Plan Pro</p><button id="pay" type="button">Pay now</button>
<script>fetch('/api/track',{method:'POST',headers:{'content-type':'application/json'},body:'{"event":"view"}'}).catch(()=>{});</script>
</body></html>`;

/** Starts the demo on 127.0.0.1. Returns its URL, the requests it received, a way to change the mode, and close(). */
export async function startDemoApp({mode = 'consistent', port = 0} = {}) {
  let current = assertMode(mode);
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push({method: req.method, url: req.url});
    const stored = current === 'both-wrong' ? 999 : LEDGER_BALANCE;
    const shown = current === 'fault' ? 125 : stored;
    const json = (status, body) => { res.writeHead(status, {'content-type': 'application/json', 'cache-control': 'no-store'}); res.end(JSON.stringify(body)); };
    if (req.method === 'GET' && req.url === '/') { res.writeHead(200, {'content-type': 'text/html; charset=utf-8'}); res.end(page(shown)); return; }
    if (req.method === 'GET' && req.url === '/api/account') { json(200, {balance: stored, plan: 'Pro', creditLimit: 500}); return; }
    if (req.method === 'GET' && req.url === '/internal/ledger') { json(200, {balance: LEDGER_BALANCE}); return; }
    if (req.method === 'POST' && req.url === '/api/track') { res.writeHead(204); res.end(); return; }
    res.writeHead(404, {'content-type': 'text/plain'}); res.end('not found');
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  return {
    url: 'http://127.0.0.1:' + server.address().port + '/',
    requests,
    setMode(next) { current = assertMode(next); },
    close() { server.closeAllConnections?.(); return new Promise(resolve => server.close(resolve)); }
  };
}

const self = fileURLToPath(import.meta.url);
const invoked = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (process.platform === 'win32' ? invoked.toLowerCase() === self.toLowerCase() : invoked === self) {
  const mode = process.argv[2] || 'consistent';
  const app = await startDemoApp({mode, port: Number(process.argv[3] || 9611)});
  console.log('WITNESS claim check demo (' + mode + ') on ' + app.url + ' (Ctrl+C stops it)');
}
