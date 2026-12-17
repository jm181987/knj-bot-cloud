// This script runs on the customer site. Only display settings cross the frame boundary.
(()=>{
 'use strict';
 const script=document.currentScript,key=script?.dataset.chat;
 if(!/^[a-f0-9]{48}$/.test(key||'')||location.protocol!=='https:')return;
 const origin=new URL(script.src).origin;
 if(!origin.startsWith('https://'))return;
 function mount(){
  const id='knj-chat-'+key;
  if(document.getElementById(id))return;
  const root=document.createElement('div');
  root.id=id;
  const shadow=root.attachShadow({mode:'closed'});
  const panel=document.createElement('iframe'),button=document.createElement('button');
  panel.title='Chat de atención al cliente';
  panel.referrerPolicy='no-referrer';
  panel.id='knj-panel';
  panel.style.cssText='display:none;position:fixed;bottom:86px;width:min(390px,calc(100vw - 24px));height:min(600px,calc(100vh - 100px));height:min(600px,calc(100dvh - 100px));border:0;border-radius:18px;box-shadow:0 12px 52px #0d1c3840;background:white';
  button.type='button';
  button.style.cssText='display:none;position:fixed;bottom:16px;width:58px;height:58px;border-radius:50%;border:0;font:bold 20px system-ui;cursor:pointer;box-shadow:0 5px 22px #0d1c3840;align-items:center;justify-content:center';
  button.setAttribute('aria-controls',panel.id);
  let opened=false,label='•••';
  function toggle(open){
   opened=open;
   button.setAttribute('aria-expanded',String(open));
   button.setAttribute('aria-label',open?'Minimizar chat':'Abrir chat');
   button.textContent=open?'×':label;
   panel.style.display=open?'block':'none';
   panel.contentWindow.postMessage({type:'knj:visibility',open},origin);
   if(open)panel.focus();else button.focus();
  }
  button.addEventListener('click',()=>toggle(!opened));
  button.addEventListener('keydown',e=>{if(e.key==='Escape'&&opened)toggle(false)});
  window.addEventListener('message',e=>{
   if(e.origin!==origin||e.source!==panel.contentWindow||!e.data)return;
   if(e.data.type==='knj:minimize'){toggle(false);return}
   if(e.data.type!=='knj:ready'||!/^#[a-f0-9]{6}$/i.test(e.data.color))return;
   const side=e.data.position==='left'?'left':'right';
   const width=['330','390','460'].includes(e.data.width)?Number(e.data.width):390;
   const diameter=['48','58','68'].includes(e.data.diameter)?Number(e.data.diameter):58;
   const radius=['4','14','24'].includes(e.data.corners)?Number(e.data.corners):14;
   label=typeof e.data.label==='string'&&e.data.label.trim()?e.data.label.slice(0,20):'•••';
   panel.style.width='min('+width+'px,calc(100vw - 24px))';
   panel.style.bottom=(diameter+28)+'px';
   panel.style.height='min(600px,calc(100dvh - '+(diameter+40)+'px))';
   panel.style.borderRadius=radius+'px';
   button.style.height=button.style.minWidth=diameter+'px';
   if(!['•••','💬'].includes(label)){
    Object.assign(button.style,{width:'auto',maxWidth:'calc(100vw - 32px)',padding:'0 20px',fontSize:'15px',borderRadius:'999px',overflowWrap:'anywhere'});
   }
   button.style[side]='16px';panel.style[side]='12px';
   button.style.backgroundColor=e.data.color;
   button.style.color=e.data.dark?'#090909':'#fff';
   button.style.display='flex';
   button.textContent=label;
   button.setAttribute('aria-label','Abrir chat');
   button.setAttribute('aria-expanded','false');
  });
  panel.src=origin+'/chat-widget/'+key+'?site='+encodeURIComponent(location.origin);
  root.style.cssText='all:initial!important;position:fixed!important;z-index:2147483646!important;inset:0 auto auto 0!important;width:0!important;height:0!important';
  shadow.append(panel,button);
  document.body.append(root);
 }
 if(document.body)mount();else document.addEventListener('DOMContentLoaded',mount,{once:true});
})();
