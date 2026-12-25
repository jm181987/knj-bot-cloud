import test from 'node:test';
import assert from 'node:assert/strict';
import {createAiTelegramAlerter,aiTelegramEnabled,AI_ALERT_REMINDER_MS} from '../src/ai-alerts.js';
import {recordAiResult,setAiResultListener,resetAiStatus} from '../src/ai-status.js';

const env={PLAN_TELEGRAM_TOKEN:'123456789:'+'A'.repeat(35),PLAN_TELEGRAM_CHAT_ID:'-1001234567890'};
const t0=Date.parse('2026-12-25T13:37:00Z');
const fail=(at,code='AI_HTTP_401')=>({ok:false,code,model:'claude-sonnet-5',gateway:'https://gw.example',bot:5,at});
const ok=at=>({ok:true,model:'claude-sonnet-5',gateway:'https://gw.example',bot:5,at});

test('primera falla alerta con código, bot, modelo y hora, sin clave',async()=>{
 const messages=[];
 const notify=createAiTelegramAlerter({env,send:async(e,text)=>messages.push(text)});
 await notify(fail(t0));
 assert.equal(messages.length,1);
 assert.match(messages[0],/IA sin responder/);
 assert.match(messages[0],/AI_HTTP_401/);
 assert.match(messages[0],/Bot afectado: #5/);
 assert.match(messages[0],/claude-sonnet-5 · https:\/\/gw\.example/);
 assert.match(messages[0],/25\/12\/2026, 10:37/);
 assert.match(messages[0],/renová la API key/);
 assert.ok(!messages[0].includes(env.PLAN_TELEGRAM_TOKEN));
});

test('fallas repetidas mismo código no spamean; recordatorio tras 60 min',async()=>{
 const messages=[];
 const notify=createAiTelegramAlerter({env,send:async(e,text)=>messages.push(text)});
 await notify(fail(t0));
 await notify(fail(t0+60000));
 await notify(fail(t0+30*60000));
 assert.equal(messages.length,1);
 await notify(fail(t0+AI_ALERT_REMINDER_MS));
 assert.equal(messages.length,2);
 assert.match(messages[1],/sigue fallando/);
 assert.match(messages[1],/Fallos consecutivos: 4/);
 await notify(fail(t0+AI_ALERT_REMINDER_MS+60000));
 assert.equal(messages.length,2);
});

test('cambio de código alerta de nuevo sin esperar el recordatorio',async()=>{
 const messages=[];
 const notify=createAiTelegramAlerter({env,send:async(e,text)=>messages.push(text)});
 await notify(fail(t0,'AI_HTTP_401'));
 await notify(fail(t0+60000,'AI_HTTP_429'));
 assert.equal(messages.length,2);
 assert.match(messages[1],/AI_HTTP_429/);
 await notify(fail(t0+120000,'AI_HTTP_429'));
 assert.equal(messages.length,2);
});

test('recuperación avisa una vez y la próxima caída vuelve a alertar',async()=>{
 const messages=[];
 const notify=createAiTelegramAlerter({env,send:async(e,text)=>messages.push(text)});
 await notify(ok(t0)); // sin caída previa: no avisa
 assert.equal(messages.length,0);
 await notify(fail(t0+60000));
 await notify(ok(t0+120000));
 assert.equal(messages.length,2);
 assert.match(messages[1],/IA recuperada/);
 await notify(ok(t0+180000));
 assert.equal(messages.length,2);
 await notify(fail(t0+240000));
 assert.equal(messages.length,3);
 assert.match(messages[2],/AI_HTTP_401/);
});

test('fallo de Telegram no rompe ni martilla: reintenta acotado',async()=>{
 let calls=0;const warnings=[];
 const notify=createAiTelegramAlerter({env,send:async()=>{calls++;throw Error('telegram_failed')},warn:(...a)=>warnings.push(a.join(' '))});
 await notify(fail(t0)); // no lanza
 assert.equal(calls,1);
 assert.equal(warnings.length,1);
 await notify(fail(t0+60000)); // dentro de la ventana de reintento: no llama
 assert.equal(calls,1);
 await notify(fail(t0+6*60000)); // pasado el acotado: reintenta
 assert.equal(calls,2);
 await notify(ok(t0+7*60000)); // nunca se alertó: no hay recuperación que avisar
 assert.equal(calls,2);
});

test('toggles: AI_TELEGRAM_ALERTS y el existente apagan; sin Telegram no hay alerta',async()=>{
 assert.equal(aiTelegramEnabled(env),true);
 assert.equal(aiTelegramEnabled({...env,AI_TELEGRAM_ALERTS:'false'}),false);
 assert.equal(aiTelegramEnabled({...env,RUNTIME_TELEGRAM_ALERTS:'false'}),false);
 assert.equal(aiTelegramEnabled({}),false);
 let calls=0;
 for(const e of [{},{...env,AI_TELEGRAM_ALERTS:'false'}])
  await createAiTelegramAlerter({env:e,send:async()=>calls++})(fail(t0));
 assert.equal(calls,0);
});

test('el hook de recordAiResult alimenta la alerta y un oyente roto no rompe',async()=>{
 resetAiStatus();
 const messages=[];
 setAiResultListener(createAiTelegramAlerter({env,send:async(e,text)=>messages.push(text)}));
 recordAiResult(fail(t0));
 await new Promise(setImmediate);
 assert.equal(messages.length,1);
 setAiResultListener(()=>{throw Error('boom')});
 assert.doesNotThrow(()=>recordAiResult(ok(t0+60000)));
 setAiResultListener(null);
 resetAiStatus();
});
