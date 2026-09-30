import http from 'node:http';

const port = Number(process.env.PORT || 8787);
const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>WITNESS Re-entry Fixture</title></head><body>
<h1>Demo application</h1><a id="dashboard" href="/dashboard">Open dashboard</a>
<script>
let visits = Number(sessionStorage.getItem('dashboardVisits') || '0');
document.querySelector('#dashboard').addEventListener('click', () => sessionStorage.setItem('dashboardVisits', String(visits + 1)));
if (visits >= 1) document.querySelector('#dashboard').remove();
</script></body></html>`;
const dashboard = `<!doctype html><html><head><meta charset="utf-8"><title>Dashboard</title></head><body><h1>Dashboard</h1><a href="/">Home</a></body></html>`;

http.createServer((req,res)=>{
  const body=req.url==='/dashboard' ? dashboard : html;
  res.writeHead(200,{'content-type':'text/html; charset=utf-8'});
  res.end(body);
}).listen(port, '127.0.0.1', ()=>console.log(`Fixture listening on http://127.0.0.1:${port}`));
