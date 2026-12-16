import {esc} from './central-accounts.js';
import {validDirectContact} from './wa-reactions.js';

export function profilePhotoPath(bot,contact,size='preview'){
 if(!/^[1-9]\d{0,18}$/.test(String(bot||''))||!validDirectContact(contact))return '';
 return '/customer-profile-photo?'+new URLSearchParams({bot:String(bot),contact,...(size==='image'?{size:'image'}:{})}).toString();
}
export function profileAvatar({bot,contact,initials='•',className='chat-avatar',expand=false,enabled=true}){
 const src=enabled?profilePhotoPath(bot,contact):'',open=src&&expand;
 return '<span class="'+esc(className)+(src?' wa-profile-avatar':'')+'"'+(open?'':' aria-hidden="true"')+'><span aria-hidden="true">'+esc(initials||'•')+'</span>'+(src?'<img src="'+esc(src)+'" data-profile-photo loading="'+(expand?'eager':'lazy')+'" decoding="async" referrerpolicy="no-referrer" alt="">'+(open?'<a class="wa-profile-photo-link" href="'+esc(profilePhotoPath(bot,contact,'image'))+'" target="_blank" rel="noopener noreferrer" aria-label="Ver foto de perfil de WhatsApp" title="Ver foto de perfil"> </a>':''):'')+'</span>';
}
