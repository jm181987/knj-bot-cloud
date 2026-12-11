export function amount(value){const s=String(value??'').trim();if(!/^\d{1,9}(\.\d{1,2})?$/.test(s))throw Error('Invalid amount');const [a,b='']=s.split('.');return Number(a)*100+Number(b.padEnd(2,'0'))}
export function quantity(value){const n=Number(value);if(!Number.isSafeInteger(n)||n<1||n>10000)throw Error('Invalid quantity');return n}
export const currencies=['UYU','USD'];
export const quoteStates=['borrador','enviado','aceptado','rechazado'];
export function csvCell(v){let s=String(v??'');if(/^[\s]*[=+@-]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'}
