export const voices=Object.freeze([
 {id:'neural-female',label:'Neuronal local · voz 1'},
 {id:'neural-male',label:'Neuronal local · voz 2'},
 ...['alloy','nova','shimmer','onyx','echo','fable'].map(id=>({id,label:id+' · proveedor (respaldo local)'}))
]);
export const sampleText='Hola, gracias por escribirnos. Estoy aquí para ayudarte. ¿En qué puedo asistirte hoy?';
export function sampleVoice(id){if(id==='neural-female'||id==='neural-male')return id;return null}
