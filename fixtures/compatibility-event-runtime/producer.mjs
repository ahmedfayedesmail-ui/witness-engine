import net from 'node:net';
const port=Number(process.env.PORT||5220);
const traceId=process.env.TRACE_ID||'trace-event-runtime-001';
const topic='payments.completed';
const eventType='payment.completed.v1';
const messageId='msg-event-runtime-001';
const payload=JSON.stringify({traceId,eventType,messageId,customer:'SYNTHETIC-CUSTOMER-001',paymentId:'SYNTHETIC-PAYMENT-001',amount:12500,secret:'SYNTHETIC-EVENT-SECRET-NOT-REAL'});
const socket=net.createConnection({host:'127.0.0.1',port},()=>{socket.write('PUB '+topic+' '+payload+'\n');setTimeout(()=>socket.end(),100);});
socket.on('error',error=>{console.error(error);process.exitCode=1;});
