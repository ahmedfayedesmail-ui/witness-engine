document.body.dataset.witness='csp-external-script';
fetch('/api/state').then(r=>r.json()).then(v=>document.body.dataset.state=v.status);
