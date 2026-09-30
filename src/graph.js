export function buildBehaviorGraph(pages){
  const nodes=[],edges=[];
  for(const page of pages){
    nodes.push({id:`route:${page.url}`,kind:'route',label:page.title||page.url});
    for(const link of page.links||[]){
      const target=link.url||link.href; if(!target) continue;
      nodes.push({id:`route:${target}`,kind:'route',label:link.text||target});
      edges.push({from:`route:${page.url}`,to:`route:${target}`,kind:'link'});
    }
    for(const form of page.forms||[]){const id=`form:${page.url}:${form.index}`;nodes.push({id,kind:'form',label:form.action||'form'});edges.push({from:`route:${page.url}`,to:id,kind:'contains'});}
    for(const button of page.buttons||[]){const id=`action:${page.url}:${button.index}`;nodes.push({id,kind:'action',label:button.label||'button'});edges.push({from:`route:${page.url}`,to:id,kind:'contains'});}
  }
  return {nodes:[...new Map(nodes.map(n=>[n.id,n])).values()],edges:[...new Map(edges.map(e=>[`${e.from}|${e.to}|${e.kind}`,e])).values()]};
}
