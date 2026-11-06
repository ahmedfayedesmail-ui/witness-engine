export function buildSarif(result){
  const findings = result?.findings || [];
  const rules = new Map();
  for(const f of findings){
    if(!rules.has(f.code)) rules.set(f.code, {
      id:f.code,
      name:f.title || f.code,
      shortDescription:{text:String(f.title || f.code)},
      help:{text:'WITNESS observed this behavior during an application scan.'}
    });
  }
  const runs = [{
    tool:{driver:{name:'WITNESS Engine', version:'0.4.0', rules:[...rules.values()]}},
    results:findings.map(f=>({
      ruleId:f.code,
      level:f.severity==='high'?'error':f.severity==='medium'?'warning':'note',
      message:{text:`${f.title || f.code} · persona=${f.persona || 'n/a'} · page=${f.page || 'n/a'}`},
      locations:f.page?[{physicalLocation:{artifactLocation:{uri:String(f.page)}}}]:[],
      properties:{confidence:f.confidence || 'observed', persona:f.persona || null, evidence:f.evidence || {}}
    }))
  }];
  return {
    $schema:'https://json.schemastore.org/sarif-2.1.0.json',
    version:'2.1.0',
    runs
  };
}
