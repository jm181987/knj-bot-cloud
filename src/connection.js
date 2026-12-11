export function createConnectionState({now=Date.now}={}){
 let status='starting',qr=null,expires=0,phone=null;
 return {
  pending(){status='connecting';qr=null;expires=0;phone=null},
  pairing(value){if(typeof value!=='string'||!value||value.length>4096)return;status='pairing';qr=value;expires=now()+40000;phone=null},
  connected(host){status='connected';qr=null;expires=0;if(host?.phone)phone=String(host.phone).slice(0,32)},
  disconnected(){status='disconnected';qr=null;expires=0;phone=null},
  snapshot(){const fresh=qr&&expires>now();return {status:status==='pairing'&&!fresh?'waiting':status,qr:fresh?qr:null,expires:fresh?expires:0,phone}},
 };
}
export function attachConnection(provider,connection){
 connection.pending();
 provider.on('require_action',event=>{if(event?.payload?.qr)connection.pairing(event.payload.qr)});
 provider.on('ready',()=>connection.connected());
 provider.on('host',host=>connection.connected(host));
 provider.on('auth_failure',()=>connection.disconnected());
 // The provider emits ready again after reconnecting. Observe socket close when available.
 let observed;
 const observe=()=>{const socket=provider.vendor;if(socket?.ev&&socket!==observed){observed=socket;socket.ev.on('connection.update',update=>{if(provider.vendor!==socket)return;if(update.connection==='close')connection.disconnected();else if(update.connection==='connecting'&&!update.qr)connection.pending();if(update.qr)connection.pairing(update.qr)})}};
 observe();const timer=setInterval(observe,1000);timer.unref();
 return ()=>clearInterval(timer);
}
