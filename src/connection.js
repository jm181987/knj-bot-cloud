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
 provider.on('require_action',event=>{if(event?.payload?.qr){connection.pairing(event.payload.qr);console.log('WhatsApp pairing QR received')}});
 provider.on('ready',()=>{connection.connected();console.log('WhatsApp connected')});
 provider.on('host',host=>connection.connected(host));
 provider.on('auth_failure',()=>{connection.disconnected();console.warn('WhatsApp authentication or connection failed; check private baileys.log')});
 // The provider emits ready again after reconnecting. Observe socket close when available.
 let observed;
 const observe=()=>{const socket=provider.vendor;if(socket?.ev&&socket!==observed){observed=socket;socket.ev.on('connection.update',update=>{if(provider.vendor!==socket)return;if(update.connection==='close')connection.disconnected();else if(update.connection==='open')connection.connected({phone:socket.user?.id?.split(':')[0]?.split('@')[0]});else if(update.connection==='connecting'&&!update.qr&&!connection.snapshot().qr)connection.pending();if(update.qr)connection.pairing(update.qr)})}};
 observe();const timer=setInterval(observe,1000);timer.unref();
 return ()=>clearInterval(timer);
}

// BuilderBot createBot wires the flow but does not start the vendor until httpServer/initAll.
// Start only the socket and message listeners, without exposing the provider HTTP routes.
export async function startWhatsAppProvider(provider){
 if(typeof provider.initVendor!=='function'||typeof provider.listenOnEvents!=='function')throw Error('Unsupported WhatsApp provider lifecycle');
 const events=await provider.initVendor();
 if(!events)throw Error('WhatsApp socket initialization returned no events');
 provider.listenOnEvents(events);
}
