import crypto from 'node:crypto';
import {sanitizeEvidencePayload} from './runtime-observation.js';

export const EVENT_OBSERVATION_SCHEMA='witness-event-observation.v1';

function digest(value){
  return crypto.createHash('sha256').update(String(value),'utf8').digest('hex');
}

export function normalizeEventObservation({broker,topic,eventType,messageId,traceId=null,headers={},payload=null}={}) {
  if(!broker) throw new Error('Event observation requires broker.');
  if(!topic) throw new Error('Event observation requires topic.');
  if(!eventType) throw new Error('Event observation requires eventType.');
  if(!messageId) throw new Error('Event observation requires messageId.');
  return {
    schema:EVENT_OBSERVATION_SCHEMA,
    broker:String(broker),
    topic:String(topic),
    eventType:String(eventType),
    messageId:String(messageId),
    traceId:traceId?String(traceId):null,
    headers:sanitizeEvidencePayload(headers),
    payload:payload===null||payload===undefined?{present:false}:{present:true,sha256:digest(typeof payload==='string'?payload:JSON.stringify(payload))}
  };
}
