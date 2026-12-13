export const voices=Object.freeze([
 {id:'neural-female',label:'Español · Sharvard 1',model:'es_ES-sharvard-medium',speaker:0},
 {id:'neural-male',label:'Español · Sharvard 2',model:'es_ES-sharvard-medium',speaker:1},
 {id:'ar-daniela',label:'Español Argentina · Daniela (femenina)',model:'es_AR-daniela-medium',speaker:0},
 {id:'br-faber',label:'Português Brasil · Faber',model:'pt_BR-faber-medium',speaker:0},
 {id:'br-cadu',label:'Português Brasil · Cadu',model:'pt_BR-cadu-medium',speaker:0},
 {id:'br-jeff',label:'Português Brasil · Jeff',model:'pt_BR-jeff-medium',speaker:0},
 ...['alloy','nova','shimmer','onyx','echo','fable'].map(id=>({id,label:id+' · voz local equivalente (legado)'}))
]);
export const sampleText='Hola, gracias por escribirnos. Estoy aquí para ayudarte. ¿En qué puedo asistirte hoy?';
export const sampleFor=id=>id.startsWith('br-')?'Olá, tudo bem? Obrigado por entrar em contato. Como posso ajudar você hoje?':id==='ar-daniela'?'¡Hola! ¿Cómo andás? Gracias por escribirnos. Decime, ¿en qué te puedo ayudar hoy?':sampleText;
export function sampleVoice(id){return voices.find(v=>v.id===id&&v.model)?.id||null}
export function voiceSpeed(value=0.85){const n=Number(value);if(!Number.isFinite(n)||n<0.65||n>1.25)throw Error('Invalid voice speed');return Math.round(n*100)/100}
