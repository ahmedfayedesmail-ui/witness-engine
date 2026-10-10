const finding = (code,severity,title,page,evidence,confidence='confirmed')=>({code,severity,title,page,evidence,confidence});

export function detectPageIssues(page){
  const findings=[];
  if(page.documentOverflow?.overflowX>1) findings.push(finding('LAYOUT-001','medium','Document has horizontal overflow',page.url,{viewport:page.viewport,scrollWidth:page.documentOverflow.scrollWidth,clientWidth:page.documentOverflow.clientWidth,overflowX:page.documentOverflow.overflowX}));
  for(const err of page.pageErrors||[]) findings.push(finding('RUNTIME-001','high','Unhandled page error',page.url,{message:err}));
  for(const err of page.consoleErrors||[]) findings.push(finding('CONSOLE-001','medium','Browser console error',page.url,{message:err}));
  for(const req of page.failedRequests||[]) findings.push(finding('NETWORK-001','high','Failed network request',page.url,{url:req.url,status:req.status,error:req.error,method:req.method||null}));
  for(const form of page.forms||[]) if(form.inputs>0 && form.accessibleLabels<form.inputs) findings.push(finding('A11Y-001','low','Form controls missing accessible labels',page.url,{formIndex:form.index,inputs:form.inputs,accessibleLabels:form.accessibleLabels}));
  // Hidden/inert controls are not currently exposed to users. Ignore them for the page-level label check.
  // Older callers without a visibility field retain the previous conservative behavior.
  for(const button of page.buttons||[]) if(button.visible!==false && !button.label?.trim()) findings.push(finding('UX-001','low','Interactive button has no accessible label',page.url,{buttonIndex:button.index}));
  if(page.state==='error' && !(page.failedRequests||[]).length) findings.push(finding('TRUTH-003','medium','Visible application error without an observed failed network request',page.url,{state:page.state,title:page.title,excerpt:page.text?.slice(0,1000)},'observed'));
  if(page.state==='auth-required' && /\/login|\/signin|\/account|\/admin|\/seller/i.test(page.url)===false) findings.push(finding('AUTH-001','low','Page appears to require authentication outside a conventional auth route',page.url,{state:page.state,excerpt:page.text?.slice(0,1000)},'observed'));
  return findings;
}
