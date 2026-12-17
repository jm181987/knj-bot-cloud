// Apply only at delivery. Stored bodies and AI conversation history stay unchanged.
export function replyLabel(source){
 if(source==='manual')return 'Asesor humano';
 if(['ai','bot','rule','flow'].includes(source))return 'Asistente virtual';
 return '';
}
export function labeledReply(body,source){
 const label=replyLabel(source);
 if(!body)return label;
 return label?label+':\n'+body:body;
}
export function visitorMessage({source,...message}){
 const label=message.direction==='out'&&replyLabel(source);
 return label?{...message,senderLabel:label}:message;
}
