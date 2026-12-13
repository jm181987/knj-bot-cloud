// Best-effort WhatsApp chat presence; never block an automatic reply on network presence.
const active=new WeakMap();
export function startTyping(socket,contact,{interval=4000,isActive=()=>true}={}){
 if(typeof socket?.sendPresenceUpdate!=='function'||!contact)return ()=>{};
 let chats=active.get(socket);if(!chats){chats=new Map();active.set(socket,chats)}
 let entry=chats.get(contact);
 if(!entry){
  entry={users:new Set(),timer:null,busy:false,closed:false};
  chats.set(contact,entry);
  const send=state=>{try{return Promise.resolve(socket.sendPresenceUpdate(state,contact)).catch(()=>{})}catch{return Promise.resolve()}};
  entry.finish=()=>{if(entry.closed)return;entry.closed=true;clearInterval(entry.timer);if(chats.get(contact)===entry)chats.delete(contact);void send('paused')};
  entry.tick=()=>{if(entry.closed)return;for(const user of entry.users){try{if(!user())entry.users.delete(user)}catch{entry.users.delete(user)}}if(!entry.users.size){entry.finish();return}if(entry.busy)return;entry.busy=true;void send('composing').finally(()=>{entry.busy=false;if(entry.closed&&!chats.has(contact))void send('paused')})};
  entry.timer=setInterval(entry.tick,interval);entry.timer.unref?.();
 }
 const user=()=>isActive();entry.users.add(user);entry.tick();
 let stopped=false;return ()=>{if(stopped)return;stopped=true;entry.users.delete(user);if(!entry.users.size)entry.finish()};
}
