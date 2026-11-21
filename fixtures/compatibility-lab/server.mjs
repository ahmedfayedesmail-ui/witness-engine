import http from 'node:http';

const port = Number(process.env.PORT || 8891);
const base = 'http://127.0.0.1:' + port;

function html(res, status, title, body, headers = {}) {
  res.writeHead(status, {'content-type':'text/html; charset=utf-8', ...headers});
  res.end('<!doctype html><html lang="en"><head><meta charset="utf-8"><title>' + title + '</title></head><body>' + body + '</body></html>');
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', base);

  if (url.pathname === '/robots.txt') {
    res.writeHead(200, {'content-type':'text/plain; charset=utf-8'});
    res.end('User-agent: *\nAllow: /\nSitemap: ' + base + '/sitemap.xml\n');
    return;
  }

  if (url.pathname === '/sitemap.xml') {
    const paths = ['static','spa','redirect','network','auth','forbidden','rtl'];
    const xml = paths.map(p => '<url><loc>' + base + '/' + p + '</loc></url>').join('');
    res.writeHead(200, {'content-type':'application/xml; charset=utf-8'});
    res.end('<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + xml + '</urlset>');
    return;
  }

  if (url.pathname === '/api/status') {
    res.writeHead(200, {'content-type':'application/json; charset=utf-8'});
    res.end(JSON.stringify({status:'ok', payment_status:'paid'}));
    return;
  }

  if (url.pathname === '/api/fail') {
    res.writeHead(503, {'content-type':'application/json; charset=utf-8'});
    res.end(JSON.stringify({error:'simulated-degradation'}));
    return;
  }

  if (url.pathname === '/api/sensitive') {
    res.writeHead(200, {'content-type':'application/json; charset=utf-8'});
    res.end(JSON.stringify({
      status:'ok',
      access_token:'SYNTHETIC-ACCESS-TOKEN-NOT-FOR-REAL-USE',
      password:'SYNTHETIC-PASSWORD-NOT-FOR-REAL-USE',
      account_number:'SYNTHETIC-ACCOUNT-NUMBER-0000000000',
      customer_email:'synthetic.customer@example.test'
    }));
    return;
  }

  if (url.pathname === '/redirect') {
    res.writeHead(302, {location:'/static'});
    res.end();
    return;
  }

  if (url.pathname === '/auth') {
    html(res, 200, 'Auth Boundary', '<h1>Sign in required</h1><p data-state="auth-required">Authentication is required for this route.</p>');
    return;
  }

  if (url.pathname === '/forbidden') {
    html(res, 403, 'Forbidden Boundary', '<h1>Forbidden</h1><p data-state="forbidden">Access is not permitted for this persona.</p>');
    return;
  }

  if (url.pathname === '/rtl') {
    res.writeHead(200, {'content-type':'text/html; charset=utf-8'});
    res.end('<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>RTL Fixture</title></head><body><main><h1>اختبار RTL</h1><p>واجهة عربية تجريبية.</p><a href="/static">العودة</a></main></body></html>');
    return;
  }

  if (url.pathname === '/spa') {
    html(res, 200, 'SPA Fixture', '<main id="spa"><h1>SPA Fixture</h1><p id="spa-state">initial-state</p><button type="button" id="spa-transition" aria-label="Run SPA transition">Run SPA transition</button><a href="/static">Static page</a></main>' +
      '<script>document.getElementById("spa-transition").addEventListener("click", function(){history.pushState({}, "", "/spa/dashboard");document.getElementById("spa-state").textContent = "transitioned-state";});</script>');
    return;
  }

  if (url.pathname === '/sensitive') {
    html(res, 200, 'Sensitive Payload Fixture', '<main><h1>Sensitive payload boundary</h1><p id="secret-state">Loading protected test payload...</p><a href="/static">Static page</a></main>' +
      '<script>(async function(){const r=await fetch("/api/sensitive");if(r.ok)document.getElementById("secret-state").textContent="Sensitive payload fetched without rendering its values";})();</script>');
    return;
  }

  if (url.pathname === '/network') {
    html(res, 200, 'Network Fixture', '<main><h1>Network degradation</h1><button type="button" id="api-ok" aria-label="Load API status">Load API status</button><button type="button" id="api-fail" aria-label="Trigger API failure">Trigger API failure</button><a href="/static">Static page</a></main>' +
      '<script>(async function(){try{const ok = await fetch("/api/status");document.body.dataset.apiStatus = ok.status;}catch{} try{const bad = await fetch("/api/fail");document.body.dataset.apiFailure = bad.status;}catch{}})();document.getElementById("api-ok").addEventListener("click", async function(){const r = await fetch("/api/status");document.body.dataset.apiStatus = r.status;});document.getElementById("api-fail").addEventListener("click", async function(){const r = await fetch("/api/fail");document.body.dataset.apiFailure = r.status;});</script>');
    return;
  }

  html(res, 200, 'Static Fixture', '<main><h1>Static Fixture</h1><p data-state="ready">ready-state</p><nav aria-label="Compatibility routes"><a href="/spa">SPA</a><a href="/redirect">Redirect</a><a href="/network">Network</a><a href="/auth">Auth boundary</a><a href="/forbidden">Restricted boundary</a><a href="/rtl">RTL</a></nav><form action="/static" method="get"><label for="q">Search</label><input id="q" name="q"><button type="submit">Search</button></form></main>');
});

server.listen(port, '127.0.0.1', () => {
  console.log(JSON.stringify({schema:'witness-compatibility-lab.v1',url:base}));
});
