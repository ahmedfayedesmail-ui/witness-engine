import crypto from 'node:crypto';
import {sanitizeEvidencePayload} from './runtime-observation.js';

export const DISTRIBUTED_OBSERVATION_SCHEMA='witness-distributed-observation.v1';

function hash(value){return crypto.createHash('sha256').update(String(value),'utf8').digest('hex');}

export function normalizeDistributedTrace({traceId,spans=[]}={}) {
  if(!traceId) throw new Error('Distributed trace requires traceId.');
  if(!Array.isArray(spans)) throw new TypeError('Distributed trace spans must be an array.');
  const normalized=spans.map((span,index)=>{
    const s=span||{};
    if(!s.spanId) throw new Error('Distributed trace span '+index+' is missing spanId.');
    return {
      spanId:String(s.spanId),
      parentSpanId:s.parentSpanId?String(s.parentSpanId):null,
      service:s.service?String(s.service):'unknown',
      operation:s.operation?String(s.operation):null,
      kind:s.kind?String(s.kind):null,
      status:s.status?String(s.status):null,
      attributes:sanitizeEvidencePayload(s.attributes||{}),
      requestBody:s.requestBody===undefined?null:{redacted:true,sha256:hash(typeof s.requestBody==='string'?s.requestBody:JSON.stringify(s.requestBody))},
      responseBody:s.responseBody===undefined?null:{redacted:true,sha256:hash(typeof s.responseBody==='string'?s.responseBody:JSON.stringify(s.responseBody))}
    };
  });
  return {schema:DISTRIBUTED_OBSERVATION_SCHEMA,traceId:String(traceId),spanCount:normalized.length,services:[...new Set(normalized.map(s=>s.service))].sort(),spans:normalized};
}

export function correlateTrace(spans) {
  const byId=new Map(spans.map(span=>[span.spanId,span]));
  const roots=spans.filter(span=>!span.parentSpanId || !byId.has(span.parentSpanId));
  const orphaned=spans.filter(span=>span.parentSpanId && !byId.has(span.parentSpanId));
  return {rootSpanIds:roots.map(s=>s.spanId).sort(),orphanSpanIds:orphaned.map(s=>s.spanId).sort(),connected:orphaned.length===0 && roots.length===1};
}
