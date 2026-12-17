(()=>{
 let busy=false,activeMenu=null;
 function closeMessageMenu(restoreFocus=false){
  if(!activeMenu)return;
  const {trigger,panel}=activeMenu;activeMenu=null;
  if(typeof panel.hidePopover==='function'&&panel.matches(':popover-open'))panel.hidePopover();
  panel.removeAttribute('popover');panel.hidden=true;panel.removeAttribute('style');trigger.setAttribute('aria-expanded','false');
  if(restoreFocus&&trigger.isConnected)trigger.focus({preventScroll:true});
 }
 function positionMessageMenu(){
  if(!activeMenu)return;
  const {trigger,panel}=activeMenu;
  const r=trigger.getBoundingClientRect(),v=window.visualViewport;
  const left=v?.offsetLeft||0,top=v?.offsetTop||0,right=left+(v?.width||window.innerWidth),bottom=top+(v?.height||window.innerHeight),gap=6,pad=8;
  const width=panel.offsetWidth,height=panel.offsetHeight;
  const x=Math.max(left+pad,Math.min(r.right-width,right-width-pad));
  const y=r.bottom+gap+height<=bottom-pad?r.bottom+gap:Math.max(top+pad,Math.min(r.top-gap-height,bottom-height-pad));
  panel.style.left=x+'px';panel.style.top=y+'px';
 }
 function openMessageMenu(trigger,keyboard){
  if(activeMenu?.trigger===trigger){closeMessageMenu(true);return}
  closeMessageMenu();
  const article=trigger.closest('[data-message-key]'),panel=article?.querySelector('[data-message-menu-panel]');
  if(!panel)return;
  activeMenu={article,trigger,panel};trigger.setAttribute('aria-expanded','true');panel.hidden=false;
  if(typeof panel.showPopover==='function'){
   panel.setAttribute('popover','manual');
   try{panel.showPopover()}catch{panel.removeAttribute('popover')}
  }
  positionMessageMenu();
  if(keyboard)panel.querySelector('button:not(:disabled)')?.focus({preventScroll:true});
 }
 document.addEventListener('pointerdown',e=>{
  if(activeMenu&&!activeMenu.panel.contains(e.target)&&!e.target.closest('[data-message-menu-trigger]'))closeMessageMenu();
 });
 document.addEventListener('click',e=>{
  const trigger=e.target.closest('[data-message-menu-trigger]');
  if(trigger){openMessageMenu(trigger,e.detail===0);return}
  if(activeMenu&&e.target.closest('.wa-message-action'))closeMessageMenu();
 });
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&activeMenu){e.preventDefault();closeMessageMenu(true)}});
 document.addEventListener('scroll',e=>{if(activeMenu&&!activeMenu.panel.contains(e.target))closeMessageMenu()},true);
 window.addEventListener('resize',positionMessageMenu);
 window.visualViewport?.addEventListener('resize',positionMessageMenu);
 const maxFile=16*1024*1024,maxVoice=8*1024*1024;
 let attachment=null,previewUrl='',recorder=null,stream=null,recordTimer=null,recordClock=null,recordStart=0,recordPending=false,sending=false,blocked=false,discardRecording=false;
 let camera=null,nativeCameraPending=false,cameraGeneration=0;
 const cameraActive=()=>!!camera||nativeCameraPending;
 const composer=()=>document.querySelector('.tenant-reply-form');
 const find=selector=>composer()?.querySelector(selector);
 const status=message=>{const el=find('[data-attachment-status]');if(el){el.textContent=message;el.hidden=!message}};
 const recording=()=>recorder?.state==='recording';
 function controls(){
  const form=composer();if(!form)return;
  const tools=find('[data-attachment-tools]');if(!tools)return;tools.hidden=false;
  const record=find('[data-record]'),attach=find('[data-attach]'),cameraButton=find('[data-camera]'),field=find('textarea'),send=find('button[value="send"]');
  record.hidden=!window.MediaRecorder||!navigator.mediaDevices?.getUserMedia;
  record.disabled=blocked||sending||recordPending||cameraActive()||(!recording()&&(!!attachment||!!recorder));
  record.setAttribute('aria-label',recording()?'Detener grabación':'Grabar audio');record.title=record.getAttribute('aria-label');record.classList.toggle('is-recording',recording());
  attach.disabled=blocked||sending||recordPending||!!recorder||cameraActive();
  find('[data-attachment-file]').disabled=attach.disabled;
  if(cameraButton)cameraButton.disabled=blocked||sending||recordPending||!!recorder||!!attachment||cameraActive();
  send.disabled=blocked||sending||recordPending||!!recorder||cameraActive();
  field.required=!attachment;
  const remove=find('[data-remove-attachment]');if(remove)remove.disabled=sending;const closeQuote=find('.wa-quote-close');if(closeQuote)closeQuote.disabled=sending;const mode=find('[data-audio-mode]');if(mode)mode.disabled=sending||blocked;
 }
 function clearQuote(){find('[name="quoteId"]')?.remove();find('[data-quote-preview]')?.remove();document.querySelectorAll('.wa-quote-selected').forEach(m=>m.classList.remove('wa-quote-selected'))}
 function clearAttachment(){if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl='';attachment=null;const preview=find('[data-attachment-preview]');if(preview){preview.replaceChildren();preview.hidden=true}const input=find('[data-attachment-file]');if(input)input.value='';controls()}
 function setAttachment(file,voice=false,capture=null){
  if(!file?.size){status('Selecciona un archivo no vacío.');return}
  if(file.size>(voice?maxVoice:maxFile)){status('El archivo supera el límite (16 MB; grabación 8 MB).');return}
  clearAttachment();attachment={file,voice,capture};const preview=find('[data-attachment-preview]');if(!preview)return;
  const info=document.createElement('span');info.textContent=(voice?'Nota de voz':file.name)+' · '+(file.size<1024?file.size+' B':file.size<1048576?(file.size/1024).toFixed(1)+' KB':(file.size/1048576).toFixed(2)+' MB');
  const remove=document.createElement('button');remove.type='button';remove.className='secondary';remove.dataset.removeAttachment='';remove.setAttribute('aria-label','Quitar adjunto');remove.textContent='×';
  preview.append(info,remove);
  const type=file.type.split(';')[0];const tag=voice||type.startsWith('audio/')?'audio':['image/jpeg','image/png','image/webp','image/gif'].includes(type)?'img':type.startsWith('video/')?'video':null;
  if(tag){const media=document.createElement(tag);previewUrl=URL.createObjectURL(file);media.src=previewUrl;if(tag==='img')media.alt='Vista previa del adjunto';else{media.controls=true;media.preload='metadata';if(tag==='video')media.playsInline=true}preview.prepend(media)}
  if(tag==='audio'){
   const mode=document.createElement('select');mode.dataset.audioMode='';mode.setAttribute('aria-label','Formato de envío de audio');mode.title='Formato de envío de audio';
   for(const [value,label] of [['mp3','Audio MP3 (compatible)'],['ptt','Nota de voz (Opus)'],['document','Archivo MP3 (alternativo)']]){const option=document.createElement('option');option.value=value;option.textContent=label;mode.append(option)}
   mode.value=voice?'ptt':'mp3';
   preview.append(mode);
  }
  preview.hidden=false;status(voice||type.startsWith('audio/')?'Escucha el audio antes de enviarlo. El texto del borrador se conserva.':'Adjunto listo. Puedes añadir una descripción de hasta 1000 caracteres.');controls();
 }
 let meterContext=null,meterFrame=null,meterButton=null,meterSource=null;function stopMicMeter(){if(meterFrame!==null)cancelAnimationFrame(meterFrame);meterFrame=null;meterSource?.disconnect();meterSource=null;if(meterContext){void meterContext.close().catch(()=>{});meterContext=null}if(meterButton){meterButton.style.boxShadow='';meterButton=null}}function startMicMeter(){try{const AudioCtx=window.AudioContext||window.webkitAudioContext;meterButton=composer()?.querySelector('[data-record]');if(!AudioCtx||!meterButton||!stream)return;meterContext=new AudioCtx();void meterContext.resume().catch(()=>{});meterSource=meterContext.createMediaStreamSource(stream);const analyser=meterContext.createAnalyser();analyser.fftSize=1024;meterSource.connect(analyser);const data=new Float32Array(analyser.fftSize);let level=0;const draw=()=>{if(!recording()||!meterButton){stopMicMeter();return}analyser.getFloatTimeDomainData(data);let sum=0;for(const sample of data)sum+=sample*sample;const rms=Math.sqrt(sum/data.length),target=Math.min(1,rms*5);level=level*0.72+target*0.28;meterButton.style.boxShadow='0 0 0 '+(2+level*13).toFixed(1)+'px rgba(34,197,94,'+(0.16+level*0.35).toFixed(2)+'), 0 0 '+(4+level*16).toFixed(1)+'px rgba(34,197,94,0.35)';meterFrame=requestAnimationFrame(draw)};draw()}catch{stopMicMeter()}}function releaseMic(){stopMicMeter();clearTimeout(recordTimer);clearInterval(recordClock);stream?.getTracks().forEach(t=>t.stop());stream=null}
 function stopRecording(discard=false){discardRecording=discard;if(recording()){recorder.stop();controls()}else if(!recorder)releaseMic()}
 async function startRecording(){
  if(recordPending||recorder||sending||blocked||attachment||cameraActive())return;
  recordPending=true;controls();
  try{
   stream=await navigator.mediaDevices.getUserMedia({audio:true});
   if(blocked||!composer()){releaseMic();return}
   const supported=['audio/webm;codecs=opus','audio/ogg;codecs=opus','audio/mp4'].find(t=>MediaRecorder.isTypeSupported(t));
   recorder=new MediaRecorder(stream,supported?{mimeType:supported}:undefined);const chunks=[];let size=0;discardRecording=false;
   recorder.ondataavailable=e=>{if(e.data.size){size+=e.data.size;if(size>maxVoice){stopRecording(true);status('La grabación supera el límite de 8 MB.')}else chunks.push(e.data)}};
   recorder.onerror=()=>{stopRecording(true);status('No se pudo grabar audio.');releaseMic();controls()};
   recorder.onstop=()=>{const type=recorder.mimeType||chunks[0]?.type||'audio/webm',ext=type.includes('ogg')?'ogg':type.includes('mp4')?'m4a':'webm';releaseMic();recorder=null;if(!discardRecording&&chunks.length)setAttachment(new File(chunks,'nota-de-voz.'+ext,{type}),true);else if(!discardRecording)status('No se grabó audio. Intenta nuevamente.');controls()};
   recorder.start(250);startMicMeter();recordStart=Date.now();recordClock=setInterval(()=>{const seconds=Math.floor((Date.now()-recordStart)/1000);status('Grabando '+Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0')+' · Pulsa el micrófono para detener.');},250);recordTimer=setTimeout(()=>stopRecording(),120000);status('Grabando 0:00 · Pulsa el micrófono para detener.');
  }catch{releaseMic();recorder=null;status('No se pudo acceder al micrófono. Comprueba los permisos del navegador.')}
  finally{recordPending=false;controls()}
 }
 // The camera is opened only by an explicit click, and its tracks are stopped on every exit.
 const camEl=(session,selector)=>session.dialog.querySelector(selector);
 const camStatus=(session,message)=>{camEl(session,'[data-camera-status]').textContent=message};
 function stopCameraTracks(session){
  if(session.stream){const stream=session.stream;session.stream=null;stream.getTracks().forEach(track=>track.stop())}
  const video=camEl(session,'[data-camera-preview]');video.srcObject=null;
 }
 function cameraControls(session){
  if(camera!==session)return;
  const locked=session.loading||session.capturing||!!session.recorder;
  for(const button of session.dialog.querySelectorAll('[data-camera-mode]')){
   button.disabled=locked;button.setAttribute('aria-pressed',String(button.dataset.cameraMode===session.mode));
  }
  camEl(session,'[data-camera-flip]').disabled=locked||!session.stream;
  camEl(session,'[data-camera-native]').disabled=!!session.recorder||session.capturing;
  const shutter=camEl(session,'[data-camera-shutter]'),video=camEl(session,'[data-camera-preview]');
  shutter.disabled=session.loading||session.capturing||session.stopping||!session.stream||!video.videoWidth||(session.mode==='video'&&!window.MediaRecorder);
  shutter.textContent=session.recorder?'Detener video':session.mode==='photo'?'Tomar foto':'Grabar video';
  shutter.classList.toggle('is-recording',!!session.recorder);
  camEl(session,'[data-camera-indicator]').hidden=!session.recorder;
 }
 function clearCameraTimers(session){clearTimeout(session.timer);clearInterval(session.clock);session.timer=session.clock=null}
 function closeCamera(){
  if(!camera)return;
  const session=camera;camera=null;session.request++;session.discard=true;clearCameraTimers(session);
  if(session.recorder&&session.recorder.state!=='inactive')try{session.recorder.stop()}catch{}
  stopCameraTracks(session);
  if(session.dialog.open){if(typeof session.dialog.close==='function')session.dialog.close();else session.dialog.removeAttribute('open')}
  controls();
 }
 async function selectCameraMode(session,mode,facing=session.facing){
  if(camera!==session||session.recorder||session.capturing)return;
  const request=++session.request;session.mode=mode;session.facing=facing;session.loading=true;stopCameraTracks(session);cameraControls(session);
  if(!navigator.mediaDevices?.getUserMedia||(mode==='video'&&!window.MediaRecorder)){
   session.loading=false;camStatus(session,'Este navegador no permite la captura en directo. Usa la cámara del dispositivo.');cameraControls(session);return;
  }
  camStatus(session,mode==='video'?'Permite el acceso a la cámara y al micrófono.':'Permite el acceso a la cámara.');
  try{
   const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:facing},width:{ideal:1280},height:{ideal:720},frameRate:{ideal:30,max:30}},audio:mode==='video'});
   if(camera!==session||session.request!==request||blocked){stream.getTracks().forEach(track=>track.stop());return}
   if(!stream.getVideoTracks().length){stream.getTracks().forEach(track=>track.stop());throw Error('camera_unavailable')}
   session.stream=stream;
   const video=camEl(session,'[data-camera-preview]');video.srcObject=stream;
   video.onloadedmetadata=()=>cameraControls(session);
   video.oncanplay=()=>cameraControls(session);
   void video.play().catch(()=>{if(camera===session)camStatus(session,'No se pudo mostrar la vista previa. Usa la cámara del dispositivo.')});
   for(const track of stream.getVideoTracks())track.addEventListener('ended',()=>{
    if(camera===session&&session.stream===stream){closeCamera();status('La cámara se desconectó. Intenta nuevamente.')}
   });
   camStatus(session,mode==='photo'?'Encuadra la foto y pulsa Tomar foto.':'Graba hasta 60 segundos. El video se enviará después de revisar la vista previa.');
  }catch{
   if(camera!==session||session.request!==request)return;
   stopCameraTracks(session);camStatus(session,'No se pudo acceder a '+(mode==='video'?'la cámara o al micrófono':'la cámara')+'. Comprueba los permisos o usa la cámara del dispositivo.');
  }finally{if(camera===session&&session.request===request){session.loading=false;cameraControls(session)}}
 }
 function frameToJpeg(source,width,height){
  return new Promise((resolve,reject)=>{
   if(!width||!height){reject(Error('invalid_photo'));return}
   try{
    const scale=Math.min(1,1600/Math.max(width,height)),canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale));
    const ctx=canvas.getContext('2d');if(!ctx)throw Error('invalid_photo');
    ctx.drawImage(source,0,0,canvas.width,canvas.height);
    canvas.toBlob(blob=>blob?.size?resolve(blob):reject(Error('invalid_photo')),'image/jpeg',0.88);
   }catch(error){reject(error)}
  });
 }
 async function takeCameraPhoto(session){
  if(camera!==session||session.capturing||!session.stream)return;
  session.capturing=true;cameraControls(session);
  try{
   const video=camEl(session,'[data-camera-preview]'),blob=await frameToJpeg(video,video.videoWidth,video.videoHeight);
   if(camera!==session||blocked)return;
   const file=new File([blob],'foto-'+Date.now()+'.jpg',{type:'image/jpeg'});
   closeCamera();setAttachment(file,false,'photo');
  }catch{if(camera===session){session.capturing=false;camStatus(session,'No se pudo tomar la foto. Intenta nuevamente.');cameraControls(session)}}
 }
 function stopCameraVideo(session){
  if(camera!==session||session.stopping||!session.recorder)return;
  session.stopping=true;clearCameraTimers(session);cameraControls(session);camStatus(session,'Preparando la vista previa…');
  try{if(session.recorder.state!=='inactive')session.recorder.stop()}catch{closeCamera();status('No se pudo finalizar el video. Intenta nuevamente.')}
 }
 function startCameraVideo(session){
  if(camera!==session||session.recorder||!session.stream||!window.MediaRecorder||!camEl(session,'[data-camera-preview]').videoWidth)return;
  try{
   const Recorder=window.MediaRecorder;
   const preferred=['video/mp4;codecs=avc1.42E01E,mp4a.40.2','video/mp4','video/webm;codecs=vp8,opus','video/webm'].find(type=>Recorder.isTypeSupported?.(type));
   const options={videoBitsPerSecond:950000,audioBitsPerSecond:96000,...(preferred?{mimeType:preferred}:{})};
   let recorder;try{recorder=new Recorder(session.stream,options)}catch{recorder=new Recorder(session.stream,preferred?{mimeType:preferred}:undefined)}
   session.recorder=recorder;session.discard=false;session.stopping=false;
   const chunks=[];let size=0;
   recorder.ondataavailable=e=>{
    if(!e.data?.size||session.discard)return;
    size+=e.data.size;
    if(size>maxFile){session.discard=true;stopCameraVideo(session);return}
    chunks.push(e.data);
    if(size>=maxFile-1024*1024&&camera===session)stopCameraVideo(session);
   };
   recorder.onerror=()=>{if(camera===session){closeCamera();status('No se pudo grabar el video. Intenta con la cámara del dispositivo.')}};
   recorder.onstop=()=>{
    clearCameraTimers(session);
    if(camera!==session)return;
    const type=(recorder.mimeType||chunks[0]?.type||'video/webm').split(';')[0],extension=type==='video/mp4'?'mp4':'webm';
    const discarded=session.discard,valid=!discarded&&chunks.length&&size>0&&size<=maxFile;
    session.recorder=null;closeCamera();
    if(valid)setAttachment(new File(chunks,'video-'+Date.now()+'.'+extension,{type}),false,'video');
    else status(discarded?'El video supera el límite de 16 MB. Graba un clip más corto.':'No se grabó video. Intenta nuevamente.');
   };
   recorder.start(250);
   const started=Date.now();
   session.clock=setInterval(()=>{if(camera!==session)return;const seconds=Math.floor((Date.now()-started)/1000);camStatus(session,'Grabando '+Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0')+' / 1:00')},250);
   session.timer=setTimeout(()=>stopCameraVideo(session),60000);cameraControls(session);camStatus(session,'Grabando 0:00 / 1:00');
  }catch{closeCamera();status('No se pudo iniciar la grabación. Usa la cámara del dispositivo.')}
 }
 function openCamera(){
  if(blocked||sending||recordPending||recorder||attachment||cameraActive())return;
  const dialog=find('[data-camera-dialog]');if(!dialog)return;
  const session={dialog,mode:'photo',facing:'environment',stream:null,request:0,loading:false,capturing:false,recorder:null,stopping:false,discard:false};camera=session;
  camEl(session,'[data-camera-close]').onclick=closeCamera;
  dialog.oncancel=e=>{e.preventDefault();closeCamera()};
  dialog.onclose=()=>{if(camera===session)closeCamera()};
  for(const button of dialog.querySelectorAll('[data-camera-mode]'))button.onclick=()=>void selectCameraMode(session,button.dataset.cameraMode);
  camEl(session,'[data-camera-flip]').onclick=()=>void selectCameraMode(session,session.mode,session.facing==='environment'?'user':'environment');
  camEl(session,'[data-camera-shutter]').onclick=()=>{if(session.mode==='photo')void takeCameraPhoto(session);else if(session.recorder)stopCameraVideo(session);else startCameraVideo(session)};
  camEl(session,'[data-camera-native]').onclick=()=>{const input=find(session.mode==='photo'?'[data-camera-photo]':'[data-camera-video]');closeCamera();input?.click()};
  try{if(typeof dialog.showModal==='function')dialog.showModal();else dialog.setAttribute('open','')}catch{camera=null;controls();return}
  controls();void selectCameraMode(session,'photo');
 }
 async function acceptNativeCapture(file,mode){
  if(blocked||sending||recordPending||recorder||attachment||cameraActive())return;
  const generation=++cameraGeneration;nativeCameraPending=true;controls();
  let url='';
  try{
   if(mode==='photo'){
    url=URL.createObjectURL(file);
    const img=await new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>resolve(image);image.onerror=reject;image.src=url});
    const blob=await frameToJpeg(img,img.naturalWidth,img.naturalHeight);
    if(generation!==cameraGeneration||blocked||!composer())return;
    nativeCameraPending=false;setAttachment(new File([blob],'foto-'+Date.now()+'.jpg',{type:'image/jpeg'}),false,'photo');
   }else{
    if(file.size>maxFile){status('El video supera el límite de 16 MB. Graba un clip más corto.');return}
    if(!file.size)throw Error('invalid_video');
    const extension=file.name.split('.').at(-1)?.toLowerCase(),type=file.type||({mov:'video/quicktime',webm:'video/webm','3gp':'video/3gpp',mp4:'video/mp4'})[extension]||'video/mp4';
    if(generation!==cameraGeneration||blocked||!composer())return;
    nativeCameraPending=false;setAttachment(new File([file],file.name||'video-'+Date.now()+'.mp4',{type}),false,'video');
   }
  }catch{if(generation===cameraGeneration)status(mode==='photo'?'No se pudo abrir la foto. Prueba con la captura directa o una imagen JPEG.':'No se pudo abrir el video. Intenta nuevamente.')}
  finally{if(url)URL.revokeObjectURL(url);if(generation===cameraGeneration){nativeCameraPending=false;controls()}}
 }
 document.addEventListener('click',e=>{
  if(e.target.closest('.tenant-reply-form [data-attach]'))find('[data-attachment-file]')?.click();
  else if(e.target.closest('.tenant-reply-form [data-camera]'))openCamera();
  else if(e.target.closest('.tenant-reply-form [data-record]')){if(recording())stopRecording();else void startRecording()}
  else if(e.target.closest('.tenant-reply-form [data-remove-attachment]')){clearAttachment();status('')}
 });
 // Local media controls do not alter WhatsApp payloads or the server-rendered history.
 const audioRates=new WeakMap();
 document.addEventListener('click',e=>{
  const rate=e.target.closest('[data-local-audio-rate]');
  if(rate){const audio=rate.previousElementSibling;if(audio?.tagName==='AUDIO'){const next=audio.playbackRate===1?1.5:audio.playbackRate===1.5?2:1;audio.playbackRate=next;audioRates.set(audio,next);rate.textContent=next+'x';}return}
  const image=e.target.closest('.archive-image-link');
  if(image&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&typeof HTMLDialogElement!=='undefined'){e.preventDefault();const dialog=document.createElement('dialog');dialog.style.cssText='max-width:96vw;max-height:96vh;padding:12px;background:#111;color:white;border:0;border-radius:12px';const close=document.createElement('button');close.type='button';close.textContent='Cerrar ×';close.setAttribute('aria-label','Cerrar imagen');const img=document.createElement('img');img.src=image.href;img.alt=image.querySelector('img')?.alt||'Imagen';img.style.cssText='display:block;max-width:88vw;max-height:82vh;object-fit:contain;margin-top:8px';dialog.append(close,img);document.body.append(dialog);close.onclick=()=>dialog.close();dialog.addEventListener('close',()=>dialog.remove(),{once:true});dialog.showModal();}
 });
 function enhanceMedia(){for(const audio of document.querySelectorAll('#tenant-messages audio')){if(audio.nextElementSibling?.matches('[data-local-audio-rate]'))continue;const button=document.createElement('button');button.type='button';button.className='secondary';button.dataset.localAudioRate='';button.textContent=audio.playbackRate+'x';button.setAttribute('aria-label','Cambiar velocidad de reproducción');audio.after(button)}}
 document.addEventListener('dragover',e=>{if(e.target.closest('.tenant-reply-form')&&Array.from(e.dataTransfer?.types||[]).includes('Files')){e.preventDefault();e.dataTransfer.dropEffect=blocked||sending||recordPending||recorder||cameraActive()?'none':'copy'}});
 document.addEventListener('drop',e=>{if(!e.target.closest('.tenant-reply-form')||!e.dataTransfer?.files?.length)return;e.preventDefault();if(blocked||sending||recordPending||recorder||cameraActive())return;if(e.dataTransfer.files.length!==1){status('Adjunta un archivo por vez.');return}setAttachment(e.dataTransfer.files[0])});
 document.addEventListener('keydown',e=>{const quote=e.target.closest?.('[data-quote-target]');if(quote&&(e.key==='Enter'||e.key===' ')){e.preventDefault();quote.click()}});
 document.addEventListener('click',e=>{const jump=e.target.closest('[data-quote-target]');if(jump){const target=Array.from(document.querySelectorAll('[data-message-key]')).find(m=>m.dataset.messageKey===jump.dataset.quoteTarget);if(target){target.scrollIntoView({block:'center',behavior:'smooth'});target.classList.add('wa-quote-flash');setTimeout(()=>target.classList.remove('wa-quote-flash'),1400)}return}const button=e.target.closest('[data-quote-message]');if(!button)return;const form=composer();if(!form||blocked||sending)return;const article=button.closest('[data-message-key]');let input=form.querySelector('[name="quoteId"]');if(!input){input=document.createElement('input');input.type='hidden';input.name='quoteId';form.prepend(input)}input.value=article.dataset.messageKey;form.querySelector('[data-quote-preview]')?.remove();const preview=document.createElement('div');preview.dataset.quotePreview='';preview.className='wa-quote-composer';const content=document.createElement('div');content.className='wa-quote-bubble';const author=document.createElement('strong');author.textContent='Respuesta a '+(article.classList.contains('out')?'tu mensaje':document.getElementById('tenant-chat-title')?.textContent||'Cliente');const text=document.createElement('span');text.textContent=(article.querySelector(':scope > p')?.textContent||article.querySelector('.tenant-archived-file strong')?.textContent||'Mensaje').slice(0,180);content.append(author,text);const img=article.querySelector('.archive-image');if(img){const thumb=document.createElement('img');thumb.src=img.src;thumb.alt='';content.append(thumb)}const close=document.createElement('button');close.type='button';close.className='wa-quote-close';close.textContent='×';close.setAttribute('aria-label','Cancelar cita');close.onclick=()=>{if(!sending)clearQuote()};document.querySelectorAll('.wa-quote-selected').forEach(m=>m.classList.remove('wa-quote-selected'));article.classList.add('wa-quote-selected');preview.append(content,close);form.prepend(preview);form.querySelector('textarea')?.focus()});
 document.addEventListener('click',e=>{
  const button=e.target.closest('[data-forward-message]');if(!button||blocked||sending||document.querySelector('.wa-forward-dialog'))return;
  const article=button.closest('[data-message-key]'),messageId=article?.dataset.messageKey,csrf=find('[name="csrf"]')?.value,contact=find('[name="contact"]')?.value;
  if(!messageId||!csrf||!contact)return;
  const destinations=Array.from(document.querySelectorAll('#tenant-chat-list a.tenant-chat')).map(link=>{const id=new URL(link.href,location.href).searchParams.get('contact'),name=link.querySelector('.chat-summary-head strong')?.textContent?.trim()||'Contacto';return {id,name:name+(id?(id.endsWith('@s.whatsapp.net')?' · '+id.split('@')[0].split(':')[0]:' · …'+id.split('@')[0].split(':')[0].slice(-4)):'')}}).filter(x=>x.id&&x.id!==contact);
  if(!destinations.length){status('No hay otra conversación disponible para reenviar.');return}
  const dialog=document.createElement('dialog');dialog.className='wa-forward-dialog';dialog.setAttribute('aria-label','Reenviar mensaje');
  const title=document.createElement('h2');title.textContent='Reenviar mensaje';
  const preview=document.createElement('p');preview.className='wa-forward-preview';preview.textContent=(article.querySelector(':scope > p')?.textContent||article.querySelector('.tenant-archived-file strong')?.textContent||'Archivo multimedia').slice(0,180);
  const form=document.createElement('form'),search=document.createElement('input');search.type='search';search.placeholder='Buscar conversación';search.setAttribute('aria-label','Buscar conversación');
  const select=document.createElement('select');select.size=Math.min(6,destinations.length+1);select.required=true;select.setAttribute('aria-label','Conversación de destino');
  const feedback=document.createElement('p');feedback.hidden=true;feedback.setAttribute('role','status');
  const actions=document.createElement('div');actions.className='wa-edit-actions';const cancel=document.createElement('button');cancel.type='button';cancel.className='secondary';cancel.textContent='Cancelar';const approve=document.createElement('button');approve.type='submit';approve.textContent='Reenviar';approve.disabled=true;
  let saving=false;
  const render=()=>{const selected=select.value,term=search.value.trim().toLocaleLowerCase();select.replaceChildren();const placeholder=document.createElement('option');placeholder.value='';placeholder.disabled=true;placeholder.selected=true;placeholder.textContent='Selecciona una conversación';select.append(placeholder);for(const item of destinations.filter(x=>(x.name+' '+x.id).toLocaleLowerCase().includes(term))){const option=document.createElement('option');option.value=item.id;option.textContent=item.name;select.append(option)}if(Array.from(select.options).some(o=>o.value===selected))select.value=selected;approve.disabled=!select.value||saving};
  search.addEventListener('input',render);select.addEventListener('change',()=>approve.disabled=!select.value||saving);render();
  cancel.onclick=()=>dialog.close();dialog.addEventListener('cancel',event=>{if(saving)event.preventDefault()});dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  actions.append(cancel,approve);form.append(search,select,feedback,actions);dialog.append(title,preview,form);document.body.append(dialog);
  form.addEventListener('submit',async event=>{event.preventDefault();const destination=select.value;if(saving||!destination||!destinations.some(x=>x.id===destination))return;saving=true;cancel.disabled=approve.disabled=search.disabled=select.disabled=true;feedback.textContent='Enviando…';feedback.hidden=false;
   try{const response=await fetch(location.pathname+location.search,{method:'POST',credentials:'same-origin',body:new URLSearchParams({action:'forward',csrf,contact,messageId,destination})});const result=await response.json().catch(()=>null);if(!response.ok||!result?.sent)throw Error(result?.message||'No se pudo confirmar el reenvío.');dialog.close();status(result.message||'Reenvío enviado.');void refresh()}catch(error){feedback.textContent=error.message||'No se pudo reenviar.';feedback.hidden=false}finally{saving=false;cancel.disabled=search.disabled=select.disabled=false;approve.disabled=!select.value}});
  dialog.showModal();search.focus();
 });
 document.addEventListener('click',e=>{
  const button=e.target.closest('[data-revoke-message]');if(!button||blocked||sending||document.querySelector('.wa-revoke-dialog'))return;
  const article=button.closest('[data-message-key]'),messageId=article?.dataset.messageKey,csrf=find('[name="csrf"]')?.value,contact=find('[name="contact"]')?.value;
  if(!messageId||!csrf||!contact)return;
  const dialog=document.createElement('dialog');dialog.className='wa-revoke-dialog';dialog.setAttribute('aria-label','Eliminar para todos');
  const title=document.createElement('h2');title.textContent='¿Eliminar para todos?';
  const explanation=document.createElement('p');explanation.textContent='Se solicitará a WhatsApp eliminar este mensaje. La copia del inbox y su archivo adjunto se eliminarán; esta acción no se puede deshacer.';
  const feedback=document.createElement('p');feedback.hidden=true;feedback.setAttribute('role','status');
  const actions=document.createElement('div');actions.className='wa-edit-actions';
  const cancel=document.createElement('button');cancel.type='button';cancel.className='secondary';cancel.textContent='Cancelar';
  const approve=document.createElement('button');approve.type='button';approve.className='wa-revoke-confirm';approve.textContent='Eliminar para todos';
  let saving=false;cancel.onclick=()=>dialog.close();dialog.addEventListener('cancel',event=>{if(saving)event.preventDefault()});dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  actions.append(cancel,approve);dialog.append(title,explanation,feedback,actions);document.body.append(dialog);
  approve.onclick=async()=>{if(saving)return;saving=true;cancel.disabled=approve.disabled=true;feedback.textContent='Enviando solicitud…';feedback.hidden=false;
   try{const response=await fetch(location.pathname+location.search,{method:'POST',credentials:'same-origin',body:new URLSearchParams({action:'revoke',csrf,contact,messageId})});const result=await response.json().catch(()=>null);if(!response.ok||!result?.sent)throw Error(result?.message||'No se pudo confirmar la eliminación.');if(find('[name="quoteId"]')?.value===messageId)clearQuote();dialog.close();status(result.message||'Solicitud de eliminación enviada.');void refresh()}catch(error){feedback.textContent=error.message||'No se pudo eliminar.';feedback.hidden=false}finally{saving=false;cancel.disabled=approve.disabled=false}};
  dialog.showModal();cancel.focus();
 });
 document.addEventListener('click',e=>{
  const button=e.target.closest('[data-edit-message]');if(!button||blocked||sending||document.querySelector('.wa-edit-dialog'))return;
  const article=button.closest('[data-message-key]'),messageId=article?.dataset.messageKey;
  const csrf=find('[name="csrf"]')?.value,contact=find('[name="contact"]')?.value;
  if(!messageId||!csrf||!contact)return;
  const dialog=document.createElement('dialog');dialog.className='wa-edit-dialog';dialog.setAttribute('aria-label','Editar mensaje');
  const title=document.createElement('h2');title.textContent='Editar mensaje';
  const form=document.createElement('form'),field=document.createElement('textarea');field.required=true;field.maxLength=4000;field.rows=4;field.setAttribute('aria-label','Nuevo texto');field.value=article.querySelector(':scope > p')?.textContent||'';
  const feedback=document.createElement('p');feedback.setAttribute('role','status');feedback.hidden=true;
  const actions=document.createElement('div');actions.className='wa-edit-actions';
  const cancel=document.createElement('button');cancel.type='button';cancel.className='secondary';cancel.textContent='Cancelar';
  const submit=document.createElement('button');submit.type='submit';submit.textContent='Guardar';
  let saving=false;cancel.onclick=()=>dialog.close();dialog.addEventListener('cancel',event=>{if(saving)event.preventDefault()});
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  actions.append(cancel,submit);form.append(field,feedback,actions);dialog.append(title,form);document.body.append(dialog);
  form.addEventListener('submit',async event=>{event.preventDefault();if(saving)return;const body=field.value.trim();if(!body){feedback.textContent='Escribe un mensaje.';feedback.hidden=false;return}saving=true;cancel.disabled=submit.disabled=field.disabled=true;feedback.textContent='Enviando edición…';feedback.hidden=false;
   try{const response=await fetch(location.pathname+location.search,{method:'POST',credentials:'same-origin',body:new URLSearchParams({action:'edit',csrf,contact,messageId,body})});const result=await response.json().catch(()=>null);if(!response.ok||!result?.sent)throw Error(result?.message||'No se confirmó la edición.');dialog.close();status(result.message||'Edición enviada.');void refresh()}catch(error){feedback.textContent=error.message||'No se pudo editar el mensaje.';feedback.hidden=false}finally{saving=false;cancel.disabled=submit.disabled=field.disabled=false}});
  dialog.showModal();field.focus();
 });
 document.addEventListener('submit',async e=>{const form=e.target;if(!form.matches('.wa-reaction-form'))return;e.preventDefault();if(form.dataset.sending)return;const button=e.submitter;if(!button)return;const data=new URLSearchParams(new FormData(form));data.set('emoji',button.value);form.dataset.sending='1';const buttons=Array.from(form.querySelectorAll('button'));buttons.forEach(b=>b.disabled=true);try{const response=await fetch(location.pathname+location.search,{method:'POST',body:data,credentials:'same-origin'});const result=await response.json().catch(()=>null);if(!response.ok||!result?.sent)throw Error(result?.message||('No se pudo procesar la reacción (HTTP '+response.status+').'));if(activeMenu?.panel.contains(form))closeMessageMenu();await refresh()}catch(error){status(error.message||'No se pudo enviar la reacción.');window.alert(error.message||'No se pudo enviar la reacción.')}finally{delete form.dataset.sending;buttons.forEach(b=>b.disabled=false)}});
 document.addEventListener('change',e=>{
  if(e.target.matches('.tenant-reply-form [data-camera-photo],.tenant-reply-form [data-camera-video]')){
   const file=e.target.files?.[0],mode=e.target.hasAttribute('data-camera-photo')?'photo':'video';e.target.value='';
   if(file)void acceptNativeCapture(file,mode);return;
  }
  if(e.target.matches('.tenant-reply-form [data-attachment-file]')&&e.target.files?.[0]&&!cameraActive())setAttachment(e.target.files[0])
 });
 document.addEventListener('submit',async e=>{
  if(!e.target.matches('.tenant-reply-form'))return;
  if(blocked||sending||recordPending||recorder||cameraActive()){e.preventDefault();return}
  if(!attachment)return; // Preserve the existing normal text POST.
  e.preventDefault();
  const field=find('textarea'),csrf=find('[name="csrf"]').value,chosen=attachment;
  const audio=chosen.voice||chosen.file.type.startsWith('audio/');
  const caption=audio?'':field.value;
  if(caption.length>1000){status('La descripción del archivo admite hasta 1000 caracteres. Envía el resto como mensaje de texto.');return}
  const form=new FormData();form.append('file',chosen.file,chosen.file.name);form.append('body',caption);form.append('voice',chosen.voice?'1':'0');if(chosen.capture)form.append('capture',chosen.capture);const quoteId=find('[name="quoteId"]')?.value;if(quoteId)form.append('quoteId',quoteId);if(audio)form.append('audioMode',find('[data-audio-mode]')?.value||(chosen.voice?'ptt':'mp3'));
  sending=true;controls();status('Enviando adjunto…');
  try{
   const response=await fetch(location.pathname+location.search,{method:'POST',headers:{'X-CSRF-Token':csrf},body:form,credentials:'same-origin'});
   const result=await response.json();
   if(!response.ok||!result.sent){status(result.message||'No se confirmó el envío. Comprueba WhatsApp antes de reintentar.');return}
   if(result.mediaVerified===false){status(result.message);void refresh();return}
   clearAttachment();if(quoteId)clearQuote();if(!audio&&field.value===caption)field.value='';status(result.message||'Adjunto enviado.');void refresh();
  }catch{status('No se pudo confirmar el envío. Comprueba WhatsApp antes de reintentar.')}
  finally{sending=false;controls()}
 });
 window.addEventListener('pagehide',()=>{closeCamera();cameraGeneration++;nativeCameraPending=false;stopRecording(true);releaseMic();if(previewUrl){URL.revokeObjectURL(previewUrl);previewUrl=''}});
 controls();enhanceMedia();
 const history=document.getElementById('tenant-messages');
 if(history)history.scrollTop=history.scrollHeight;
 function filterChats(){
  const q=(document.getElementById('tenant-chat-search')?.value||'').trim().toLocaleLowerCase();
  let count=0;
  for(const a of document.querySelectorAll('#tenant-chat-list .tenant-chat')){
   a.hidden=!a.textContent.toLocaleLowerCase().includes(q);
   if(!a.hidden)count++;
  }
  const empty=document.getElementById('tenant-search-empty');
  if(empty)empty.hidden=!q||count>0;
 }
 document.getElementById('tenant-chat-search')?.addEventListener('input',filterChats);
 // Search saved history without putting message content in the URL or changing the reply draft.
 const searchPanel=document.getElementById('tenant-history-search'),searchToggle=document.querySelector('[data-history-toggle]');
 let searchResults=[],searchIndex=-1,searchBefore=null,searchQuery='',searchLoading=false,searchRequest=null;
 const searchEl=selector=>searchPanel?.querySelector(selector);
 const searchStatus=message=>{const el=searchEl('[data-history-status]');if(el&&el.textContent!==message)el.textContent=message};
 function clearHistoryHit(){
  for(const node of document.querySelectorAll('.wa-search-hit'))node.classList.remove('wa-search-hit');
 }
 function markHistoryPreview(text){
  const preview=searchEl('[data-history-preview]');if(!preview||preview.textContent===text)return;
  preview.replaceChildren();
  const at=text.toLocaleLowerCase().indexOf(searchQuery.toLocaleLowerCase());
  if(at<0||!searchQuery){preview.textContent=text;return}
  const mark=document.createElement('mark');mark.textContent=text.slice(at,at+searchQuery.length);
  preview.append(document.createTextNode(text.slice(0,at)),mark,document.createTextNode(text.slice(at+searchQuery.length)));
 }
 function syncHistoryHit(scroll=false){
  if(!searchPanel||searchPanel.hidden)return;
  const result=searchResults[searchIndex],resultView=searchEl('[data-history-result]');
  resultView.hidden=!result;
  if(!result){clearHistoryHit();return}
  const article=Array.from(document.querySelectorAll('#tenant-messages [data-message-key]')).find(m=>m.dataset.messageKey===result.id);
  for(const node of document.querySelectorAll('.wa-search-hit'))if(node!==article||node.classList.contains('wa-revoked'))node.classList.remove('wa-search-hit');
  const revoked=article?.classList.contains('wa-revoked'),date=new Date(result.created_at);
  const currentText=[article?.querySelector(':scope > p')?.textContent,article?.querySelector('.tenant-archived-file strong')?.textContent].find(text=>text?.toLocaleLowerCase().includes(searchQuery.toLocaleLowerCase()));
  const text=revoked?'Mensaje eliminado':currentText||result.preview;
  markHistoryPreview(String(text||''));
  searchEl('[data-history-date]').textContent=(result.direction==='out'?'Empresa':'Cliente')+' · '+(Number.isNaN(date.getTime())?'':date.toLocaleString('es-UY'));
  searchEl('[data-history-location]').textContent=revoked?'Mensaje eliminado':article?'Mensaje en la conversación': 'Vista previa de un mensaje anterior al historial cargado.';
  if(article&&!revoked){article.classList.add('wa-search-hit');if(scroll)article.scrollIntoView({block:'center',behavior:'smooth'})}
 }
 function historyNavigation(){
  if(!searchPanel)return;
  const nav=searchEl('.wa-history-navigation');nav.hidden=!searchQuery&&!searchLoading;
  searchEl('[data-history-prev]').disabled=searchLoading||searchIndex<=0;
  searchEl('[data-history-next]').disabled=searchLoading||searchIndex<0||searchIndex>=searchResults.length-1&&!searchBefore;
  if(searchLoading){searchStatus('Buscando…');return}
  if(!searchResults.length){searchStatus(searchQuery?'Sin coincidencias.':'');return}
  searchStatus((searchIndex+1)+' de '+searchResults.length+(searchBefore?'+':'')+' resultados');
 }
 function cancelHistorySearch(){
  searchRequest?.abort();searchRequest=null;searchLoading=false;searchResults=[];searchIndex=-1;searchBefore=null;searchQuery='';
  clearHistoryHit();
  if(searchPanel){searchEl('[data-history-result]').hidden=true;searchEl('[data-history-preview]').replaceChildren();historyNavigation()}
 }
 function toggleHistorySearch(open){
  if(!searchPanel||!searchToggle)return;
  searchPanel.hidden=!open;searchToggle.setAttribute('aria-expanded',String(open));
  if(open){closeMessageMenu();setStarredPanel(false,false);searchEl('[data-history-query]').focus()}
  else{cancelHistorySearch();searchEl('[data-history-query]').value='';searchToggle.focus({preventScroll:true})}
 }
 async function loadHistorySearch(query,before=null){
  if(!searchPanel||searchPanel.hidden)return;
  if(!before){cancelHistorySearch();searchQuery=query;if(!query)return}
  const request=new AbortController();searchRequest=request;searchLoading=true;historyNavigation();
  try{
   const url=new URL(location.href);url.searchParams.set('history-search','1');url.hash='';
   const data=new URLSearchParams({csrf:searchPanel.dataset.searchCsrf,contact:searchPanel.dataset.searchContact,query,...(before?{before}:{})});
   const response=await fetch(url,{method:'POST',credentials:'same-origin',cache:'no-store',body:data,signal:request.signal});
   const payload=await response.json().catch(()=>null);
   if(searchRequest!==request)return;
   if(!response.ok||!Array.isArray(payload?.results))throw Error(payload?.message||'No se pudo buscar en la conversación.');
   const rows=payload.results.filter(row=>typeof row.id==='string'&&typeof row.preview==='string'&&!searchResults.some(previous=>previous.id===row.id));
   const firstNew=searchResults.length;
   searchResults.push(...rows);searchBefore=payload.next&&payload.next!==before?payload.next:null;
   if(rows.length)searchIndex=firstNew;
   if(!rows.length&&!searchResults.length)searchIndex=-1;
   searchLoading=false;historyNavigation();syncHistoryHit(true);
  }catch(error){
   if(searchRequest!==request)return;
   searchLoading=false;historyNavigation();searchStatus(error.message||'No se pudo buscar en la conversación.');
  }finally{if(searchRequest===request)searchRequest=null}
 }
 if(searchPanel&&searchToggle){
  searchToggle.addEventListener('click',()=>toggleHistorySearch(searchPanel.hidden));
  searchEl('[data-history-close]').addEventListener('click',()=>toggleHistorySearch(false));
  searchPanel.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();toggleHistorySearch(false)}});
  searchEl('[data-history-query]').addEventListener('input',cancelHistorySearch);
  searchEl('.wa-history-search-form').addEventListener('submit',e=>{e.preventDefault();const query=searchEl('[data-history-query]').value.trim();if(query)void loadHistorySearch(query)});
  searchEl('[data-history-prev]').addEventListener('click',()=>{if(!searchLoading&&searchIndex>0){searchIndex--;historyNavigation();syncHistoryHit(true)}});
  searchEl('[data-history-next]').addEventListener('click',()=>{if(searchLoading)return;if(searchIndex<searchResults.length-1){searchIndex++;historyNavigation();syncHistoryHit(true)}else if(searchBefore)void loadHistorySearch(searchQuery,searchBefore)});
 }
 // Team-local message marks; these actions never send a WhatsApp protocol message.
 const starredPanel=document.getElementById('tenant-starred-panel'),starredToggle=document.querySelector('[data-starred-toggle]');
 let starredBefore=null,starredRequest=null,starredLoading=false,markNoticeTimer=null;
 const pendingMarks=new Set(),starredEl=selector=>starredPanel?.querySelector(selector);
 function markNotice(message){
  const notice=document.getElementById('tenant-mark-status');if(!notice)return;
  clearTimeout(markNoticeTimer);notice.textContent=message;notice.hidden=!message;
  if(message)markNoticeTimer=setTimeout(()=>{notice.hidden=true},6000);
 }
 function starredNotice(message){const el=starredEl('[data-starred-status]');if(el){el.textContent=message;el.hidden=!message}}
 async function requestMarks(payload,signal){
  const url=new URL(location.href);url.searchParams.set('message-marks','1');url.hash='';
  const body=new URLSearchParams({csrf:starredPanel.dataset.marksCsrf,contact:starredPanel.dataset.marksContact,...payload});
  const response=await fetch(url,{method:'POST',credentials:'same-origin',cache:'no-store',body,signal});
  const result=await response.json().catch(()=>null);
  if(!response.ok||!result)throw Error(result?.message||'No se pudo completar la acción.');
  return result;
 }
 function renderStarredRow(row){
  const item=document.createElement('div');item.className='wa-starred-row';item.dataset.starredId=row.id;
  const jump=document.createElement('button');jump.type='button';jump.className='wa-starred-preview';jump.dataset.markJump=row.id;
  const date=document.createElement('small'),stamp=new Date(row.created_at);
  date.textContent=(row.direction==='out'?'Empresa':'Cliente')+' · '+(Number.isNaN(stamp.getTime())?'':stamp.toLocaleString('es-UY'));
  const text=document.createElement('span');text.textContent=row.preview||'Mensaje';jump.append(date,text);item.append(jump);
  if(starredPanel.dataset.canManage==='true'){
   const remove=document.createElement('button');remove.type='button';remove.className='secondary wa-starred-remove';remove.dataset.markAction='star';remove.dataset.markMessage=row.id;remove.dataset.markEnabled='0';remove.setAttribute('aria-label','Quitar destacado');remove.title='Quitar destacado';remove.textContent='★';item.append(remove);
  }
  return item;
 }
 async function loadStarred(append=false){
  if(!starredPanel||starredPanel.hidden)return;
  if(append&&(!starredBefore||starredLoading))return;
  const before=append?starredBefore:null;
  starredRequest?.abort();
  const request=new AbortController();starredRequest=request;starredLoading=true;
  const list=starredEl('[data-starred-list]'),more=starredEl('[data-starred-more]');
  if(!append){list.replaceChildren();starredBefore=null}
  more.disabled=true;starredNotice('Cargando destacados…');
  try{
   const result=await requestMarks({action:'list',...(before?{before}:{})},request.signal);
   if(starredRequest!==request)return;
   if(!Array.isArray(result.results))throw Error('No se pudo consultar los destacados.');
   const existing=new Set(Array.from(list.children,el=>el.dataset.starredId));
   for(const row of result.results)if(typeof row.id==='string'&&typeof row.preview==='string'&&!existing.has(row.id)){list.append(renderStarredRow(row));existing.add(row.id)}
   starredBefore=result.next&&result.next!==before?result.next:null;
   more.hidden=!starredBefore;starredNotice(list.children.length?'':'No hay mensajes destacados.');
  }catch(e){if(starredRequest===request)starredNotice(e.message||'No se pudo consultar los destacados.')}
  finally{if(starredRequest===request){starredRequest=null;starredLoading=false;more.disabled=false}}
 }
 function syncStarredRows(){
  if(!starredPanel||starredPanel.hidden||starredLoading)return;
  const list=starredEl('[data-starred-list]'),messages=new Map(Array.from(document.querySelectorAll('#tenant-messages [data-message-key]'),m=>[m.dataset.messageKey,m]));
  for(const row of Array.from(list.children)){
   const article=messages.get(row.dataset.starredId);if(!article)continue;
   if(article.classList.contains('wa-revoked')||!article.querySelector('.wa-star-indicator')){row.remove();continue}
   const body=article.querySelector(':scope > p')?.textContent||article.querySelector('.tenant-archived-file strong')?.textContent;
   const preview=row.querySelector('.wa-starred-preview > span');
   if(body&&preview&&preview.textContent!==body.slice(0,360))preview.textContent=body.slice(0,360);
  }
  if(!list.children.length&&!starredBefore)starredNotice('No hay mensajes destacados.');
 }
 function setStarredPanel(open,focus=true){
  if(!starredPanel||!starredToggle)return;
  if(open){
   if(searchPanel&&!searchPanel.hidden)toggleHistorySearch(false);
   closeMessageMenu();starredPanel.hidden=false;starredToggle.setAttribute('aria-expanded','true');
   if(focus)starredEl('[data-starred-close]').focus({preventScroll:true});
   void loadStarred();
  }else{
   starredPanel.hidden=true;starredToggle.setAttribute('aria-expanded','false');starredRequest?.abort();starredRequest=null;starredLoading=false;starredBefore=null;
   starredEl('[data-starred-list]').replaceChildren();starredEl('[data-starred-more]').hidden=true;starredNotice('');
   if(focus)starredToggle.focus({preventScroll:true});
  }
 }
 if(starredPanel&&starredToggle){
  starredToggle.addEventListener('click',()=>setStarredPanel(starredPanel.hidden));
  starredEl('[data-starred-close]').addEventListener('click',()=>setStarredPanel(false));
  starredEl('[data-starred-refresh]').addEventListener('click',()=>void loadStarred());
  starredEl('[data-starred-more]').addEventListener('click',()=>void loadStarred(true));
  starredPanel.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();setStarredPanel(false)}});
 }
 document.addEventListener('click',async e=>{
  const jump=e.target.closest('[data-mark-jump]');
  if(jump){
   const target=Array.from(document.querySelectorAll('#tenant-messages [data-message-key]')).find(m=>m.dataset.messageKey===jump.dataset.markJump&&!m.classList.contains('wa-revoked'));
   if(target){target.scrollIntoView({block:'center',behavior:'smooth'});target.classList.add('wa-mark-flash');setTimeout(()=>target.classList.remove('wa-mark-flash'),1500)}
   else{if(jump.closest('.wa-pinned-banner'))jump.classList.toggle('wa-pin-expanded');markNotice('Mensaje anterior al historial cargado. Vista previa disponible.')}
   return;
  }
  const button=e.target.closest('[data-mark-action]');
  if(!button||!starredPanel||starredPanel.dataset.canManage!=='true')return;
  const action=button.dataset.markAction,messageId=button.dataset.markMessage||button.closest('[data-message-key]')?.dataset.messageKey,enabled=button.dataset.markEnabled;
  if(!messageId||!['star','pin'].includes(action)||!['1','0'].includes(enabled))return;
  const key=action+':'+messageId;if(pendingMarks.has(key))return;
  if(action==='pin'&&enabled==='1'){
   const old=document.querySelector('[data-pinned-id]')?.dataset.pinnedId;
   if(old&&old!==messageId&&!window.confirm('¿Reemplazar el mensaje fijado en esta conversación?'))return;
  }
  pendingMarks.add(key);button.disabled=true;
  try{
   const result=await requestMarks({action,messageId,enabled});
   if(!result.saved)throw Error(result.message||'No se pudo guardar la acción.');
   markNotice(action==='star'?(enabled==='1'?'Mensaje destacado.':'Destacado eliminado.'):(enabled==='1'?'Mensaje fijado.':'Mensaje desfijado.'));
   await refresh();
   if(action==='star'&&!starredPanel.hidden)void loadStarred();
  }catch(error){markNotice(error.message||'No se pudo guardar la acción.')}
  finally{pendingMarks.delete(key);button.disabled=false}
 });
 // Opening a disclosure is local UI state, not a changed server response.
 function normalizedMarkup(node){
  const copy=node.cloneNode(true);for(const badge of copy.querySelectorAll('.inbox-count'))badge.remove();for(const avatar of copy.querySelectorAll('[data-profile-ready]'))avatar.removeAttribute('data-profile-ready');copy.classList.remove('wa-quote-selected','wa-quote-flash','wa-search-hit','wa-mark-flash');
  for(const message of copy.querySelectorAll('.wa-quote-selected,.wa-quote-flash,.wa-search-hit,.wa-mark-flash'))message.classList.remove('wa-quote-selected','wa-quote-flash','wa-search-hit','wa-mark-flash');
  for(const trigger of copy.querySelectorAll('[data-message-menu-trigger]'))trigger.setAttribute('aria-expanded','false');
  for(const panel of copy.querySelectorAll('[data-message-menu-panel]')){panel.hidden=true;panel.removeAttribute('popover');panel.removeAttribute('style')}
  for(const button of copy.querySelectorAll('[data-mark-action]'))button.disabled=false;
  for(const button of copy.querySelectorAll('.wa-pin-expanded'))button.classList.remove('wa-pin-expanded');
  for(const form of copy.querySelectorAll('.wa-reaction-form[data-sending]')){delete form.dataset.sending;for(const button of form.querySelectorAll('button'))button.disabled=false}
  for(const button of copy.querySelectorAll('[data-local-audio-rate]'))button.remove();
  for(const detail of copy.querySelectorAll('details[open]'))detail.removeAttribute('open');
  for(const frame of copy.querySelectorAll('iframe[data-archive-src]'))frame.removeAttribute('src');
  return copy.innerHTML;
 }
 function preserveDisclosures(current,next,id){
  if(id==='tenant-chat-actions'){
   const old=current.querySelector('[data-consent-menu]'),fresh=next.querySelector('[data-consent-menu]');
   if(old?.open&&fresh)fresh.open=true;
  }
  if(id==='tenant-messages'){
   const opened=new Map(Array.from(current.querySelectorAll('[data-message-key]'),m=>[m.dataset.messageKey,Array.from(m.querySelectorAll('details'),d=>d.open)]));
   for(const m of next.querySelectorAll('[data-message-key]')){
    const states=opened.get(m.dataset.messageKey);
    if(states)Array.from(m.querySelectorAll('details')).forEach((d,i)=>{if(states[i])d.open=true});
   }
  }
 }
 document.addEventListener('toggle',e=>{if(e.target.matches?.('.archive-doc')&&e.target.open){const frame=e.target.querySelector('iframe[data-archive-src]');if(frame&&!frame.hasAttribute('src'))frame.src=frame.dataset.archiveSrc}},true);
 function reconcileMessages(current,next){
  const old=new Map(Array.from(current.children,el=>[el.dataset.messageKey,el]));
  const nextKeys=new Set(Array.from(next.children,el=>el.dataset.messageKey));
  for(const [key,node] of old)if(!nextKeys.has(key)){if(activeMenu?.article===node)closeMessageMenu();node.remove();old.delete(key)}
  let cursor=current.firstElementChild;
  for(const incoming of next.children){
   const key=incoming.dataset.messageKey,existing=old.get(key);
   let node=existing;
   if(!node||normalizedMarkup(node)!==normalizedMarkup(incoming)){
    node=document.importNode(incoming,true);
    if(existing){if(activeMenu?.article===existing)closeMessageMenu();existing.replaceWith(node);if(cursor===existing)cursor=node}
    if(find('[name="quoteId"]')?.value===key&&!node.classList.contains('wa-revoked'))node.classList.add('wa-quote-selected');
    // If an open document preview was replaced, load it again.
    for(const frame of node.querySelectorAll('.archive-doc[open] iframe[data-archive-src]'))frame.src=frame.dataset.archiveSrc;
   }
   old.delete(key);
   if(node!==cursor)current.insertBefore(node,cursor);
   cursor=node.nextElementSibling;
  }
  for(const node of old.values())node.remove();
 }
 async function refresh(){
  if(busy||document.hidden)return;
  busy=true;
  try{
   const r=await fetch(location.pathname+location.search,{cache:'no-store'});
   if(!r.ok||r.redirected)return;
   const doc=new DOMParser().parseFromString(await r.text(),'text/html');
   for(const id of ['tenant-chat-list','tenant-messages','tenant-chat-title','tenant-chat-actions','tenant-pinned-message','tenant-connection-status','tenant-compose']){
    const current=document.getElementById(id),next=doc.getElementById(id);
    if(!current||!next||current.innerHTML===next.innerHTML)continue;
    if((id==='tenant-chat-list'||id==='tenant-chat-actions'||id==='tenant-messages'||id==='tenant-pinned-message')&&normalizedMarkup(current)===normalizedMarkup(next))continue;
    const bottom=current.scrollHeight-current.scrollTop-current.clientHeight<60;
    if(id==='tenant-compose'){
     const draft=current.querySelector('textarea'),newDraft=next.querySelector('textarea');
     if(draft){
      // Never replace an existing composer: the user may be typing, recording or uploading.
      blocked=!newDraft;
      if(blocked){if(recording())stopRecording();closeCamera();cameraGeneration++;nativeCameraPending=false;status(next.textContent.trim())}
      else if(current.querySelector('[data-compose-blocked]'))status('');
      let notice=current.querySelector('[data-compose-blocked]');
      if(blocked&&!notice){notice=document.createElement('span');notice.dataset.composeBlocked='yes';notice.hidden=true;current.append(notice)}
      if(!blocked)notice?.remove();
      controls();continue;
     }
     current.replaceChildren(...Array.from(next.childNodes).map(n=>document.importNode(n,true)));
     blocked=false;controls();
    }else{
     preserveDisclosures(current,next,id);
     const focused=current.contains(document.activeElement);
     const action=focused?document.activeElement.getAttribute('value'):null;
     const summaryFocused=focused&&document.activeElement.tagName==='SUMMARY';
     if(id==='tenant-messages'){reconcileMessages(current,next);const selected=find('[name="quoteId"]')?.value;if(selected&&Array.from(current.querySelectorAll('.wa-revoked')).some(m=>m.dataset.messageKey===selected))clearQuote()}else current.replaceChildren(...Array.from(next.childNodes).map(n=>document.importNode(n,true)));
     if(id==='tenant-chat-actions'&&focused){
      if(summaryFocused)current.querySelector('[data-consent-menu] summary')?.focus();
      else if(action)Array.from(current.querySelectorAll('button')).find(b=>b.value===action)?.focus();
     }
     if(bottom)current.scrollTop=current.scrollHeight;
    }
   }
   enhanceMedia();filterChats();syncHistoryHit();syncStarredRows();
  }catch{}finally{busy=false}
 }
 setInterval(refresh,4000);
 document.addEventListener('visibilitychange',()=>{if(document.hidden){if(camera){closeCamera();status('La cámara se cerró al salir del chat.')}}else void refresh()});
})();
