import net from 'node:net';

const port=Number(process.env.PORT||5220);
const subscribers=new Map();

const server=net.createServer(socket=>{
  let buffer='';
  socket.on('data',chunk=>{
    buffer+=chunk.toString('utf8');
    while(buffer.includes('\n')){
      const idx=buffer.indexOf('\n');
      const line=buffer.slice(0,idx).trim();
      buffer=buffer.slice(idx+1);
      if(line.startsWith('SUB ')){
        const topic=line.slice(4);
        if(!subscribers.has(topic)) subscribers.set(topic,new Set());
        subscribers.get(topic).add(socket);
        socket.write('READY '+topic+'\n');
      }else if(line.startsWith('PUB ')){
        const first=line.indexOf(' ',4);
        const topic=first<0?line.slice(4):line.slice(4,first);
        const payload=first<0?'':line.slice(first+1);
        const message='MSG '+topic+' '+payload+'\n';
        for(const client of subscribers.get(topic)||[]) client.write(message);
      }
    }
  });
  socket.on('close',()=>{for(const set of subscribers.values()) set.delete(socket);});
});
server.listen(port,'127.0.0.1',()=>console.log('synthetic broker ready '+port));
