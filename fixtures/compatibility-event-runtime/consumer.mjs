import net from 'node:net';
import fs from 'node:fs/promises';
const port=Number(process.env.PORT||5220);
const out=process.env.OUT;
const topic='payments.completed';
const traceId='trace-event-runtime-001';
const socket=net.createConnection({host:'127.0.0.1',port},()=>socket.write('SUB '+topic+'\n'));
let buffer='';
socket.on('data',async chunk=>{
  buffer+=chunk.toString('utf8');
  if(!buffer.includes('\n'))return;
  const lines=buffer.trim().split('\n');
  for(const line of lines){
    if(!line.startsWith('MSG '+topic+' '))continue;
    const raw=line.slice(('MSG '+topic+' ').length);
    let parsed={};try{parsed=JSON.parse(raw);}catch{}
    const capture={schema:'synthetic-event-runtime.v1',broker:'synthetic-tcp-broker',topic,eventType:parsed.eventType||null,messageId:parsed.messageId||null,traceId:parsed.traceId||null,payload:parsed};
    await fs.writeFile(out,JSON.stringify(capture,null,2)+'\n');
    socket.end();
  }
});
socket.on('error',error=>{console.error(error);process.exitCode=1;});
