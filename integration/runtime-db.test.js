import {defaultFlow,normalizeFlow} from '../src/visual-flow.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createHash,randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import pg from 'pg';
import {defaults,local} from '../src/booking.js';
import {createDatabase} from '../src/db.js';
import {createMultiBot, vault} from '../src/multibot.js';
import {createRuntimeLeases} from '../src/runtime-leases.js';
import {companyFields,botFields,settingsFields} from '../src/management-api-validation.js';
import {hashPassword} from '../src/access.js';

const url = process.env.KNJ_TEST_DB_URL;
if (process.env.KNJ_REQUIRE_TEST_DB === '1' && !url) throw Error('KNJ_TEST_DB_URL is required for the integration job');
const key = 'a'.repeat(64); // Fake test key; never a production credential.
const contact = '59800000000@s.whatsapp.net';

async function eventually(check) {
  const deadline = Date.now() + 5000;
  while (!(await check())) {
    if (Date.now() >= deadline) throw Error('Timed out waiting for runtime state');
    await delay(25);
  }
}

test('runtime capacity, recovery, isolation and quotas with PostgreSQL', {
  skip: !url,
  timeout: 60000
}, async () => {
  // This suite initializes tables and changes fixtures. Refuse any non-local or reused DB.
  const parsed = new URL(url);
  assert.equal(parsed.protocol, 'postgresql:');
  assert.equal(parsed.hostname, '127.0.0.1');
  assert.equal(parsed.pathname, '/knj_runtime_test');
  assert.equal(parsed.username, 'knj_test');
  assert.equal(parsed.search, '');
  assert.ok(process.env.DATABASE_CA_BASE64, 'A trusted test CA must be supplied');
  assert.equal(process.env.DATABASE_TLS_MODE, 'verify-full');
  const probe = new pg.Client({
    connectionString: url,
    ssl: {rejectUnauthorized: true, ca: Buffer.from(process.env.DATABASE_CA_BASE64, 'base64').toString('utf8')}
  });
  await probe.connect();
  try {
    const {rows} = await probe.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'");
    assert.equal(rows[0].n, 0, 'Use a fresh disposable test database, never production');
    const ssl = await probe.query('SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()');
    assert.equal(ssl.rows[0].ssl, true);
  } finally {
    await probe.end();
  }

  const db = createDatabase(url);
  const ids = [];
  const sockets = [];
  let sequence = 0;
  const lib = {
    BufferJSON: {replacer: (k, v) => v, reviver: (k, v) => v},
    initAuthCreds: () => ({sequence: ++sequence, registered: false}),
    makeWASocket: opts => {
      const socket = {opts, ev: new EventEmitter(), ended: false, end() { this.ended = true; }};
      sockets.push(socket);
      return socket;
    }
  };
  const bot = createMultiBot({db, key, load: async () => lib, max: 12});
  try {
    await db.initAdvanced();
    await db.initRuntime();
    await db.initRuntimeInbox();
    await db.initRuntimeAttachments();
    await db.initTenantWorkspace();
    await db.initAgenda();await db.initAgenda();
    await db.channels.init();await db.channels.init();
    await db.initTenantNames();
    await db.initTenantMedia();
    await db.initConversationEnhancements();
    await db.initOutboundQueue();await db.initOutboundQueue();
    // Two or more distinct companies; same external ID/contact in two tenants.
    for (let i = 1; i <= 13; i++) {
      const created = await db.manualActivate({
        name: 'Test company ' + i, slug: 'test-company-' + i, plan: 'test',
        currency: 'UYU', fee: 0, email: 'test' + i + '@example.invalid',
        bot: {name: 'Test bot ' + i, limit: 2, users: 1, expires: null}
      }, 'test-token-' + i);
      ids.push(created.bot);
      await db.runtimeDesired(created.bot, true);
    }

    // Real PostgreSQL verifies the same configured professional is shared across channels,
    // confirmation is atomic under concurrent requests and separate companies stay isolated.
    {
    const settings=new URLSearchParams({op:'settings'});
    for(const [k,v] of Object.entries({...defaults,enabled:true,approval:false,staff:'Maiko,Ana',services:'Reunión|30|0',days:'1,2,3,4,5,6,7'})){
      if(typeof v!=='boolean'||v)settings.set(k,String(v));
    }
    settings.set('ownerWhatsApp','+59899111111');
    settings.set('staffWhatsApp','Maiko|+59899222222');
    await db.agenda(ids[0],settings,true);
    settings.delete('ownerWhatsApp');settings.delete('staffWhatsApp');
    await db.agenda(ids[1],settings,true);
    const date=local(defaults,Date.now()+3*86400000).slice(0,10);
    const requests=['whatsapp:59800000000@s.whatsapp.net','telegram:1','webchat:2'];
    for(const who of requests){
      const first=await db.bookingReply(ids[0],who,'Quiero una reunión con Maiko para '+date);
      assert.match(first.answer,/con Maiko/);
      for(const body of ['10:00','Cliente prueba','+59812345678'])assert.ok((await db.bookingReply(ids[0],who,body)).answer);
    }
    assert.equal((await db.agenda(ids[0])).rows.length,0);
    const confirmations=await Promise.all(requests.map(who=>db.bookingReply(ids[0],who,'confirmar')));
    assert.equal(confirmations.filter(r=>r.answer.includes('Cita confirmada')).length,1);
    assert.equal(confirmations.filter(r=>r.answer.includes('ya no está libre')).length,2);
    const reserved=(await db.agenda(ids[0])).rows;
    assert.equal(reserved.length,1);assert.equal(reserved[0].person,'Maiko');assert.equal(reserved[0].when,date+' 10:00');
    assert.equal((await db.agenda(ids[1])).rows.length,0);
    for(const body of ['Quiero una reunión con Maiko para '+date,'10:00','Cliente prueba','+59812345678','confirmar'])assert.ok((await db.bookingReply(ids[1],requests[0],body)).answer);
    assert.equal((await db.agenda(ids[1])).rows.length,1);
    const notices=[];
    await Promise.all([1,2].map(()=>db.agendaTick(async(bot,who,text,role)=>notices.push([String(bot),who,role]))));
    assert.deepEqual(notices,[
      [String(ids[0]),'whatsapp:59899111111@s.whatsapp.net','propietario'],
      [String(ids[0]),'whatsapp:59899222222@s.whatsapp.net','profesional']
    ]);
    }

    const initialPrompt=await db.runtimeConfig(ids[12]);
    await bot.save(ids[12],{prompt:'A\r\n'+'ñ'.repeat(3998),enabled:false});
    assert.equal((await db.runtimeConfig(ids[12])).prompt,'A\n'+'ñ'.repeat(3998));
    await bot.save(ids[12],{prompt:initialPrompt.prompt,enabled:initialPrompt.ai_enabled});
    const wantedRows=await db.runtimeWanted();
    assert.equal(wantedRows[0].name,'Test bot 1');
    assert.equal(wantedRows[0].company_name,'Test company 1');
    await bot.tick();
    assert.equal(sockets.length, 12);
    assert.equal((await db.runtimeConfig(ids[12])).runtime_status, 'capacity_wait');
    const active = sockets.slice();
    await bot.tick();
    assert.equal(sockets.length, 12);

    // Pairing and restart persist encrypted creds in the actual DB.
    active[0].ev.emit('connection.update', {qr: 'fake-qr'});
    await eventually(async () => (await bot.view(ids[0])).qr === 'fake-qr');
    active[0].opts.auth.creds.registered = true;
    active[0].ev.emit('creds.update', {});
    await eventually(async () => {
      const value = await db.runtimeSecret(ids[0], 'creds');
      return value && JSON.parse(vault(key, ids[0]).open(value, 'creds')).registered;
    });
    const encrypted = await db.runtimeSecret(ids[0], 'creds');
    assert.throws(() => vault(key, ids[1]).open(encrypted, 'creds'));
    active[0].ev.emit('connection.update', {connection: 'close', lastDisconnect: {error: {output: {statusCode: 515}}}});
    await eventually(async () => (await db.runtimeConfig(ids[0])).runtime_status === 'pairing_restart');
    await bot.tick();
    assert.equal(sockets.length, 13);
    assert.equal(sockets[12].opts.auth.creds.registered, true);
    assert.equal(sockets[12].opts.auth.creds.sequence, active[0].opts.auth.creds.sequence);

    // Persistent outbound queue: idempotent intent, atomic claim,
    // confirmed rows are never due again, tenants stay isolated.
    {
      const intent={key:'integration-key-1',waId:'3EB0'+'C'.repeat(36),
        contact,body:'cola',historyBody:'cola',source:'api'};
      const row=await db.outboundEnqueue(ids[0],intent);
      assert.equal(row.status,'pending');
      assert.equal((await db.outboundEnqueue(ids[0],intent)).id,row.id,
        'same idempotency key returns the same row');
      const claims=await Promise.all([
        db.outboundClaim(ids[0],row.id),db.outboundClaim(ids[0],row.id)]);
      assert.equal(claims.filter(Boolean).length,1,'only one claim wins');
      assert.equal(await db.outboundClaim(ids[1],row.id),null,'tenant isolated');
      await db.outboundConfirm(ids[0],row.id,row.wa_message_id);
      assert.equal(await db.outboundClaim(ids[0],row.id),null,
        'confirmed is never claimable');
      assert.deepEqual(await db.outboundDue(ids[0]),[],
        'confirmed is never due');
    }

    // Shared DB, distinct tenants and duplicate delivery protection.
    assert.equal(await db.runtimeMessage(ids[0], contact, 'same-event', 'in', 'company one'), true);
    assert.equal(await db.runtimeMessage(ids[0], contact, 'same-event', 'in', 'duplicate'), false);
    assert.equal(await db.runtimeMessage(ids[1], contact, 'same-event', 'in', 'company two'), true);
    assert.deepEqual((await db.runtimeChat(ids[0], contact)).map(m => m.body), ['company one']);
    assert.deepEqual((await db.runtimeChat(ids[1], contact)).map(m => m.body), ['company two']);
    // The first two records came from history. Only live events count.
    const team='agent@example.test', other='owner@example.test', guest='891234567@lid';
    const pending=async(email=team)=> (await db.runtimeUnread([ids[0]],email)).filter(m=>m.contact===guest).map(m=>m.total);
    await db.runtimeMessage(ids[0],guest,'seen-history','in','historial');
    await db.runtimeMessage(ids[0],guest,'seen-out','out','respuesta');
    assert.deepEqual(await pending(),[]);
    await db.runtimeReplyResult(ids[0],'seen-history','history');
    assert.equal(await db.runtimeClaimLive(ids[0],guest,'seen-history'),true);
    const firstSeen=(await db.runtimeChat(ids[0],guest)).find(m=>m.direction==='in').id;
    await db.runtimeMessage(ids[0],guest,'seen-live','in','hola',true);
    const waRow=(await db.runtimeOperatorChats(ids[0],team)).find(r=>r.contact===guest);
    assert.equal(waRow.unread,2);
    assert.equal((await db.runtimeOperatorContact(ids[0],waRow.id)).contact,guest);
    assert.equal(await db.runtimeOperatorContact(ids[1],waRow.id),undefined);
    assert.deepEqual(await pending(),[2]);
    await db.runtimeReadThrough(ids[1],team,guest,firstSeen);
    assert.deepEqual(await pending(),[2]);
    await db.runtimeReadThrough(ids[0],team,guest,firstSeen);
    assert.deepEqual(await pending(),[1]);
    assert.deepEqual(await pending(other),[2]);
    const lastSeen=(await db.runtimeChat(ids[0],guest)).find(m=>m.external_id==='seen-live').id;
    await db.runtimeReadThrough(ids[0],team,guest,lastSeen);
    await db.runtimeReadThrough(ids[0],team,guest,firstSeen);
    assert.deepEqual(await pending(),[]);
    // Reactions update only the original row, with separate author state and monotonic timestamps.
    const change={contacts:[contact],external:'same-event',direction:'in',own:false,emoji:'❤️',timestamp:1000};
    assert.equal(await db.runtimeReaction(ids[0],change),true);
    await db.runtimeOwnReaction(ids[0],contact,'same-event','👍','in',1001);
    assert.equal(await db.runtimeReaction(ids[0],{...change,emoji:'',timestamp:1002}),true);
    assert.equal(await db.runtimeReaction(ids[0],change),false,'an old replay must not restore a removed reaction');
    assert.equal(await db.runtimeReaction(ids[0],{...change,direction:'out',timestamp:1003}),false);
    assert.equal(await db.runtimeReaction(ids[0],{...change,contacts:['999@lid'],timestamp:1003}),false);
    const [reacted]=await db.runtimeChat(ids[0],contact);
    assert.equal(reacted.own_reaction,'👍');
    assert.equal(reacted.contact_reaction,null);
    const [otherTenant]=await db.runtimeChat(ids[1],contact);
    assert.equal(otherTenant.own_reaction,null);
    assert.equal(otherTenant.contact_reaction,null);
    // Out-of-order quote sync: the reference survives even before the original arrives.
    const quoteContact='987654321@lid';
    await db.runtimeMessage(ids[0],quoteContact,'reply','in','Respuesta');
    await db.runtimeSaveQuoteReference(ids[0],quoteContact,'reply','in',{external:'original',preview:'Texto recibido en la cita'});
    await db.runtimeMessage(ids[1],quoteContact,'original','out','Mensaje de otra empresa');
    await db.runtimeMessage(ids[0],'55555@lid','original','in','Mensaje de otro contacto');
    let quoteRow=(await db.runtimeChat(ids[0],quoteContact)).find(m=>m.external_id==='reply');
    assert.equal(quoteRow.quoted_preview,'Texto recibido en la cita');
    assert.equal(quoteRow.resolved_quoted_message_id,null);
    await db.runtimeMessage(ids[0],quoteContact,'original','out','Mensaje original');
    quoteRow=(await db.runtimeChat(ids[0],quoteContact)).find(m=>m.external_id==='reply');
    assert.ok(quoteRow.resolved_quoted_message_id);
    assert.equal(quoteRow.quoted_body,'Mensaje original');
    assert.equal(quoteRow.quoted_direction,'out');
    // Edit updates only the original message and refuses stale replays or other tenants.
    const editAt=Date.now();
    await db.runtimeStampText(ids[0],quoteContact,'original',editAt-1000);
    assert.equal(await db.runtimeEditText(ids[0],{contacts:[quoteContact],external:'original',direction:'out',body:'Mensaje actualizado',timestamp:editAt}),true);
    assert.equal(await db.runtimeEditText(ids[0],{contacts:[quoteContact],external:'original',direction:'out',body:'Texto obsoleto',timestamp:editAt-1}),false);
    const edited=(await db.runtimeChat(ids[0],quoteContact)).find(m=>m.external_id==='original');
    assert.equal(edited.body,'Mensaje actualizado');
    assert.equal(Number(edited.wa_text_sent_at),editAt-1000);
    assert.equal(Number(edited.wa_edited_at),editAt);
    assert.equal((await db.runtimeChat(ids[1],quoteContact)).find(m=>m.external_id==='original').body,'Mensaje de otra empresa');
    assert.equal((await db.runtimeChat(ids[0],quoteContact)).find(m=>m.external_id==='reply').quoted_body,'Mensaje actualizado');
    // Forwardability is durable, private-message restrictions cannot be overwritten, and tenant labels stay isolated.
    await db.runtimeStampForward(ids[0],quoteContact,'reply','in','text',true);
    const forwardedRow=(await db.runtimeChat(ids[0],quoteContact)).find(m=>m.external_id==='reply');
    assert.equal(forwardedRow.wa_forward_kind,'text');assert.equal(forwardedRow.wa_forwarded,true);
    await db.runtimeStampForward(ids[0],quoteContact,'reply','in','blocked',false);
    await db.runtimeStampForward(ids[0],quoteContact,'reply','in','text',false);
    const blockedRow=(await db.runtimeChat(ids[0],quoteContact)).find(m=>m.external_id==='reply');
    assert.equal(blockedRow.wa_forward_kind,'blocked');assert.equal(blockedRow.wa_forwarded,true);
    assert.equal((await db.runtimeChat(ids[1],quoteContact)).find(m=>m.external_id==='original').wa_forwarded,false);

    // Shared starred and pinned messages persist, stay scoped and cannot cross bot/contact boundaries.
    const originalId=String(edited.id),replyId=String(forwardedRow.id);
    await db.runtimeMarkMessage(ids[0],quoteContact,{action:'star',messageId:originalId,enabled:true});
    assert.deepEqual((await db.runtimeStarredMessages(ids[0],quoteContact)).results.map(m=>m.id),[originalId]);
    assert.equal((await db.runtimeStarredMessages(ids[1],quoteContact)).results.length,0);
    await assert.rejects(db.runtimeMarkMessage(ids[1],quoteContact,{action:'star',messageId:originalId,enabled:true}),/invalid_message/);
    await db.runtimeMarkMessage(ids[0],quoteContact,{action:'pin',messageId:replyId,enabled:true});
    await db.runtimeMarkMessage(ids[0],quoteContact,{action:'pin',messageId:originalId,enabled:true});
    await db.runtimeMarkMessage(ids[0],quoteContact,{action:'pin',messageId:replyId,enabled:false});
    assert.equal((await db.runtimePinnedMessage(ids[0],quoteContact)).id,originalId);
    assert.equal(await db.runtimePinnedMessage(ids[1],quoteContact),null);
    await assert.rejects(db.runtimeMarkMessage(ids[0],'55555@lid',{action:'pin',messageId:originalId,enabled:true}),/invalid_message/);
    assert.equal((await db.runtimeChat(ids[0],quoteContact)).find(m=>String(m.id)===originalId).wa_starred,true);

    // Revocation is irreversible locally and scoped to one bot/chat, yet leaves the original row in place.
    const revokeTime=Date.now();
    const revokedChange={contacts:[quoteContact],external:'original',direction:'out',timestamp:revokeTime};
    assert.equal(await db.runtimeRevoke(ids[0],revokedChange),true);
    assert.equal(await db.runtimeRevoke(ids[0],revokedChange),false);
    assert.equal(await db.runtimeEditText(ids[0],{...revokedChange,body:'restored',timestamp:revokeTime+1}),false);
    assert.equal(await db.runtimeMessage(ids[0],quoteContact,'original','out','restored'),false);
    await db.runtimeOutgoingAttachment(ids[0],quoteContact,'original','restored attachment');
    const deleted=(await db.runtimeChat(ids[0],quoteContact)).find(m=>m.external_id==='original');
    assert.equal(deleted.id,edited.id);assert.equal(deleted.body,'[Mensaje eliminado]');assert.ok(deleted.wa_revoked_at);
    assert.equal(deleted.wa_starred,false);
    assert.equal((await db.runtimeStarredMessages(ids[0],quoteContact)).results.length,0);
    assert.equal(await db.runtimePinnedMessage(ids[0],quoteContact),null);
    await assert.rejects(db.runtimeMarkMessage(ids[0],quoteContact,{action:'pin',messageId:originalId,enabled:true}),/invalid_message/);
    assert.equal((await db.runtimeChat(ids[1],quoteContact)).find(m=>m.external_id==='original').body,'Mensaje de otra empresa');
    assert.equal((await db.runtimeChat(ids[0],quoteContact)).find(m=>m.external_id==='reply').quoted_body,'[Mensaje eliminado]');
    // History search matches literal case-insensitive text, excludes revoked messages and isolates chats/tenants.
    assert.equal((await db.runtimeSearchMessages(ids[0],quoteContact,{query:'Mensaje actualizado'})).results.length,0);
    assert.deepEqual((await db.runtimeSearchMessages(ids[1],quoteContact,{query:'MENSAJE'})).results.map(m=>m.preview),['Mensaje de otra empresa']);
    const searchContact='98123456@lid';
    await db.runtimeMessage(ids[1],searchContact,'search-other','in','100% search');
    await db.runtimeMessage(ids[0],'98888888@lid','search-other','in','100% search');
    for(let i=0;i<52;i++)await db.runtimeMessage(ids[0],searchContact,'search-'+i,'in','100% search '+i);
    await db.runtimeMessage(ids[0],searchContact,'not-literal','in','100X search');
    const searchPage=await db.runtimeSearchMessages(ids[0],searchContact,{query:'100% SEARCH'});
    assert.equal(searchPage.results.length,50);assert.ok(searchPage.next);
    const searchRest=await db.runtimeSearchMessages(ids[0],searchContact,{query:'100% SEARCH',before:searchPage.next});
    assert.equal(searchRest.results.length,2);assert.equal(searchRest.next,null);
    assert.equal(new Set([...searchPage.results,...searchRest.results].map(m=>m.id)).size,52);
    // A revocation received before the original prevents an old message from reappearing.
    assert.equal(await db.runtimeRevoke(ids[0],{...revokedChange,external:'never-seen',direction:'in'}),false);
    assert.equal(await db.runtimeMessage(ids[0],quoteContact,'never-seen','in','old text'),false);
    assert.equal(await db.runtimeMessage(ids[1],quoteContact,'never-seen','in','other tenant'),true);
    // Removing a media message also removes its downloadable archive, without affecting other messages.
    await db.runtimeMessage(ids[0],quoteContact,'revoked-file','out','[Imagen]');
    const revokeImage=Buffer.from([255,216,255,0,1,2]);
    assert.equal(await db.runtimeStoreAttachment(ids[0],quoteContact,'revoked-file','out',{bytes:revokeImage,kind:'image',mime:'image/jpeg',name:'private.jpg'}),true);
    const fileRow=(await db.runtimeChat(ids[0],quoteContact)).find(m=>m.external_id==='revoked-file');
    assert.ok(await db.runtimeAttachment(ids[0],quoteContact,fileRow.id));
    await db.runtimeRevoke(ids[0],{...revokedChange,external:'revoked-file'});
    assert.equal(await db.runtimeAttachment(ids[0],quoteContact,fileRow.id),undefined);
    assert.equal(await db.runtimeStoreAttachment(ids[0],quoteContact,'revoked-file','out',{bytes:revokeImage,kind:'image',mime:'image/jpeg',name:'private.jpg'}),false);





    await db.runtimeSetManual(ids[0], contact, true);
    assert.equal(await db.runtimeManual(ids[0], contact), true);
    assert.equal(await db.runtimeManual(ids[1], contact), false);
    const reservations = await Promise.all(Array.from({length: 5}, () => db.runtimeReserve(ids[0])));
    assert.equal(reservations.filter(Boolean).length, 2);
    assert.equal(await db.runtimeReserve(ids[1]), true);

    // Two independent worker pools contend for the same bot (no real sockets).
    const tls = {rejectUnauthorized: true, ca: Buffer.from(process.env.DATABASE_CA_BASE64, 'base64').toString('utf8')};
    const pools = [new pg.Pool({connectionString: url, ssl: tls, max: 2}), new pg.Pool({connectionString: url, ssl: tls, max: 2})];
    const workers = pools.map(pool => createRuntimeLeases(pool));
    const write = async (client, id, external, body) => client.query(
      'INSERT INTO public.knj_runtime_messages(bot_id,contact,external_id,direction,body) VALUES($1,$2,$3,$4,$5)',
      [id,contact,external,'in',body]);
    try {
      await workers[0].init();
      const claims = await Promise.all(workers.map(worker => worker.claim(ids[2])));
      assert.equal(claims.filter(Boolean).length, 1);
      const winnerIndex = claims.findIndex(Boolean), loserIndex = 1-winnerIndex;
      const winner = workers[winnerIndex], loser = workers[loserIndex], first = claims[winnerIndex];
      assert.equal((await loser.owner(ids[2])).workerId,winner.workerId);
      assert.equal(await loser.claim(ids[2]),null);
      assert.equal(await winner.claim(ids[2]),null,'same worker cannot claim twice');
      const different = await loser.claim(ids[3]);
      assert.equal(different.workerId,loser.workerId,'different bot can be owned concurrently');
      assert.equal((await winner.renew(first)).generation,first.generation);
      assert.equal((await winner.withLease(first, client => write(client,ids[2],'fenced-ok','owned'))).accepted,true);
      await assert.rejects(winner.withLease(first,async client => {
        await write(client,ids[2],'failed-event','must not persist');
        throw Error('deliberate transaction failure');
      }),/deliberate transaction failure/);
      assert.equal(await winner.release(first),true);
      const second = await loser.claim(ids[2]);
      assert.equal(BigInt(second.generation),BigInt(first.generation)+1n);
      assert.equal(await winner.renew(first),null);
      assert.equal(await winner.release(first),false);
      let staleRan = false;
      assert.deepEqual(await winner.withLease(first,() => {staleRan = true;}),{accepted:false});
      assert.equal(staleRan,false);
      assert.equal(await loser.release(second),true);
      const third = await winner.claim(ids[2]);
      assert.equal(BigInt(third.generation),BigInt(second.generation)+1n);
      assert.equal(await winner.renew(first),null,'old generation of same worker stays invalid');
      assert.deepEqual((await db.runtimeChat(ids[2],contact)).map(m => m.body),['owned']);
      await db.managedBotToggle(ids[3],false);
      assert.equal(await loser.owner(ids[3]),null);
      assert.equal(await loser.renew(different),null);
      assert.equal(await winner.claim(ids[3]),null);
      await db.managedBotToggle(ids[3],true);

      // A crashed worker stops renewing; DB time expires its ownership.
      const short = createRuntimeLeases(pools[0],{ttlMs:1000});
      const abandoned = await short.claim(ids[4]);
      assert.ok(abandoned);
      await eventually(async () => !await workers[1].owner(ids[4]));
      assert.equal(await short.renew(abandoned),null);
      const recovered = await workers[1].claim(ids[4]);
      assert.equal(BigInt(recovered.generation),BigInt(abandoned.generation)+1n);
      assert.equal(await short.release(abandoned),false);

      // Transaction rolls back if its lease expires during the work.
      const expiring = await short.claim(ids[5]);
      let began = false;
      const result = await short.withLease(expiring,async client => {
        began = true;
        await write(client,ids[5],'rollback-event','must not persist');
        await client.query('SELECT pg_sleep(1.1)');
      });
      assert.equal(began,true);
      assert.deepEqual(result,{accepted:false});
      assert.equal((await db.runtimeChat(ids[5],contact)).length,0);
      assert.ok(await workers[1].claim(ids[5]));
    } finally {
      await Promise.all(pools.map(pool => pool.end()));
    }

    // Releasing a slot does not reset credentials, messages or other bots.
    const saved = await db.runtimeSecret(ids[0], 'creds');
    const historyBeforeStop=await db.runtimeHistory(ids[0]);
    await bot.action(ids[0], 'stop');
    await bot.tick();
    assert.equal(sockets.length, 14);
    assert.equal((await db.runtimeConfig(ids[12])).runtime_status, 'starting');
    assert.ok(active.slice(1).every(s => !s.ended));
    assert.equal(await db.runtimeSecret(ids[0], 'creds'), saved);
    assert.deepEqual(await db.runtimeHistory(ids[0]),historyBeforeStop);

    // An outgoing WhatsApp event may arrive first. Store the attachment reference once.
    const mediaContact='59800000004@s.whatsapp.net';
    await db.runtimeMessage(ids[8],mediaContact,'out-attachment','out','[Imagen]');
    await db.runtimeOutgoingAttachment(ids[8],mediaContact,'out-attachment','[Imagen: foto.jpg]\nHola');
    await db.runtimeMessage(ids[8],mediaContact,'out-attachment','out','duplicate event');
    await db.runtimeOutgoingAttachment(ids[9],mediaContact,'out-attachment','[Archivo: prueba.pdf]');
    assert.deepEqual((await db.runtimeChat(ids[8],mediaContact)).map(m=>m.body),['[Imagen: foto.jpg]\nHola']);
    assert.deepEqual((await db.runtimeChat(ids[9],mediaContact)).map(m=>m.body),['[Archivo: prueba.pdf]']);

    // Copies are private to a message/bot/contact. At day 30 only the bytes expire.
    const copy={name:'foto.jpg',mime:'image/jpeg',kind:'image',bytes:Buffer.from('attachment-test')};
    assert.equal(await db.runtimeStoreAttachment(ids[8],mediaContact,'out-attachment','out',copy),true);
    assert.equal(await db.runtimeStoreAttachment(ids[8],mediaContact,'out-attachment','out',copy),true);
    const savedAttachment=(await db.runtimeChat(ids[8],mediaContact))[0];
    assert.equal(savedAttachment.attachment_name,'foto.jpg');
    assert.equal(savedAttachment.attachment_available,true);
    assert.ok(new Date(savedAttachment.attachment_expires_at)-Date.now()>29*86400000);
    assert.deepEqual((await db.runtimeAttachment(ids[8],mediaContact,savedAttachment.id)).content,copy.bytes);
    assert.equal(await db.runtimeAttachment(ids[9],mediaContact,savedAttachment.id),undefined);
    assert.equal(await db.runtimeAttachment(ids[8],contact,savedAttachment.id),undefined);
    const expiryClient=new pg.Client({connectionString:url,ssl:tls});await expiryClient.connect();
    try {
      await expiryClient.query("UPDATE public.knj_runtime_attachments SET expires_at=now()-interval '1 second' WHERE message_id=$1",[savedAttachment.id]);
      assert.equal(await db.runtimeAttachment(ids[8],mediaContact,savedAttachment.id),undefined);
      assert.equal(await db.runtimeExpireAttachments(),1);
      const expired=(await expiryClient.query("SELECT filename,content FROM public.knj_runtime_attachments WHERE message_id=$1",[savedAttachment.id])).rows[0];
      assert.equal(expired.content,null);assert.equal(expired.filename,'foto.jpg');
      const chat=(await db.runtimeChat(ids[8],mediaContact))[0];assert.equal(chat.attachment_expired,true);assert.equal(chat.attachment_available,false);assert.match(chat.body,/Hola/);
      assert.equal(await db.runtimeExpireAttachments(),0);
    } finally {await expiryClient.end()}


    // Extracted document context is scoped by bot, contact, original message and expiration.
    const docContact='59800098765@s.whatsapp.net',otherDocContact='59800098766@s.whatsapp.net';
    for(const id of [ids[8],ids[9]]){
      await db.runtimeMessage(id,docContact,'doc-ctx','in','[Documento]');
      await db.runtimeMessage(id,docContact,'doc-question','in','¿Cuál es el importe?');
      await db.runtimeMessage(id,otherDocContact,'other-question','in','¿Cuál es el importe?');
    }
    const doc={text:'Factura privada: 1250 USD',name:'factura.pdf',scope:'PDF: 1 de 1 páginas.',partial:false};
    assert.equal(await db.runtimeSaveDocumentText(ids[8],docContact,'doc-ctx',doc),true);
    assert.equal(await db.runtimeSaveDocumentText(ids[8],otherDocContact,'doc-ctx',doc),false);
    assert.equal((await db.runtimeDocumentContext(ids[8],docContact,'doc-question'))[0].text,doc.text);
    assert.equal((await db.runtimeDocumentContext(ids[8],docContact,'doc-ctx')).length,0);
    assert.equal((await db.runtimeDocumentContext(ids[8],docContact,'doc-question','missing')).length,0);
    assert.equal((await db.runtimeDocumentContext(ids[9],docContact,'doc-question')).length,0);
    assert.equal((await db.runtimeDocumentContext(ids[8],otherDocContact,'other-question')).length,0);
    const docRow=(await db.runtimeChat(ids[8],docContact)).find(r=>r.external_id==='doc-ctx');
    assert.equal(docRow.document_name,'factura.pdf');assert.equal(docRow.document_text,undefined);
    await db.runtimeRevoke(ids[8],{contacts:[docContact],external:'doc-ctx',direction:'in',timestamp:Date.now()});
    assert.equal((await db.runtimeDocumentContext(ids[8],docContact,'doc-question')).length,0);
    assert.equal(await db.runtimeSaveDocumentText(ids[8],docContact,'doc-ctx',doc),false);
    await db.runtimeSaveDocumentText(ids[9],docContact,'doc-ctx',doc);
    const expiration=new pg.Client({connectionString:url,ssl:tls});await expiration.connect();
    try{
      await expiration.query("UPDATE public.knj_runtime_messages SET document_expires_at=now()-interval '1 second' WHERE bot_id=$1 AND contact=$2 AND external_id='doc-ctx'",[ids[9],docContact]);
      assert.equal((await db.runtimeDocumentContext(ids[9],docContact,'doc-question')).length,0);
      assert.equal(await db.runtimeExpireDocumentTexts(),1);
      const saved=(await expiration.query("SELECT document_text FROM public.knj_runtime_messages WHERE bot_id=$1 AND contact=$2 AND external_id='doc-ctx'",[ids[9],docContact])).rows[0];
      assert.equal(saved.document_text,null);
    }finally{await expiration.end()}

    // Prior authorization is a per-bot fallback, not a bulk rewrite of consent.
    const followupContact = '59800000001@s.whatsapp.net';
    const optedOutContact = '59800000002@s.whatsapp.net';
    const explicitlyAllowed = '59800000003@s.whatsapp.net';
    for (const id of [ids[10], ids[11]]) {
      for (const person of [followupContact, optedOutContact, explicitlyAllowed]) {
        await db.runtimeMessage(id, person, 'followup-'+person, 'out', 'Propuesta');
        await db.tenantContactSave(id,{contact:person,name:'',stage:'negociacion',tags:[],notes:''});
      }
    }
    const firstBot=ids[10], secondBot=ids[11];
    await db.followupConsent(firstBot,optedOutContact,false);
    await db.followupConsent(firstBot,explicitlyAllowed,true);
    assert.equal(await db.followupConsentStatus(firstBot,followupContact),false);
    assert.deepEqual((await db.followupCandidates(firstBot,0)).map(c=>c.contact),[explicitlyAllowed]);
    await db.conversationSettingsSave(firstBot,{followupEnabled:true,followupConsentDefault:true});
    assert.equal(await db.followupConsentStatus(firstBot,followupContact),true);
    assert.equal(await db.followupConsentStatus(firstBot,optedOutContact),false);
    assert.equal(await db.followupConsentStatus(secondBot,followupContact),false);
    const candidates=await db.followupCandidates(firstBot,0);
    assert.deepEqual(candidates.map(c=>c.contact).sort(),[followupContact,explicitlyAllowed].sort());
    const candidate=candidates.find(c=>c.contact===followupContact);
    const deniedCandidate=(await db.runtimeChat(firstBot,optedOutContact)).at(-1);
    assert.equal(await db.claimFollowup(firstBot,optedOutContact,deniedCandidate.id),false);
    const attempts=await Promise.all(Array.from({length:5},()=>db.claimFollowup(firstBot,followupContact,candidate.id)));
    assert.equal(attempts.filter(Boolean).length,1);
    assert.equal(await db.followupConsentStatus(firstBot,followupContact),true);
    assert.equal((await db.followupCandidates(firstBot,0)).some(c=>c.contact===followupContact),false);
    // Turning off the default doesn't turn an implicit claim into explicit consent.
    await db.conversationSettingsSave(firstBot,{followupConsentDefault:false});
    assert.equal(await db.followupConsentStatus(firstBot,followupContact),false);
    assert.equal(await db.followupConsentStatus(firstBot,explicitlyAllowed),true);
    await db.conversationSettingsSave(firstBot,{followupConsentDefault:true});
    await db.followupConsent(firstBot,followupContact,false);
    assert.equal(await db.followupConsentStatus(firstBot,followupContact),false);
    assert.equal(await db.claimFollowup(firstBot,followupContact,candidate.id),false);
    await db.followupConsent(firstBot,followupContact,true);
    assert.equal(await db.followupConsentStatus(firstBot,followupContact),true);
    assert.equal(await db.claimFollowup(firstBot,followupContact,candidate.id),false,'reactivation does not reset the sent marker');

    // Management API uses the same real database and runtime rows; never return secrets.
    await db.initTeam();
    await db.initCentralAccounts();
    const store=db.management;
    const ca=await store.createCompany(companyFields({name:'API A',slug:'api-company-a',status:'active'},{create:true}),'test-api');
    const cb=await store.createCompany(companyFields({name:'API B',slug:'api-company-b'},{create:true}),'test-api');
    assert.equal(typeof ca.id,'string');assert.equal(ca.fee_cents,0);
    await assert.rejects(store.createCompany(companyFields({name:'Duplicate',slug:'api-company-a'},{create:true}),'test-api'),{code:'23505'});
    assert.equal((await store.listCompanies(ca.id,'0',2)).length,1);
    assert.equal(await store.company(cb.id,ca.id),null);
    await assert.rejects(store.patchCompany(cb.id,ca.id,{name:'Cross'},'test-api'),{status:404});
    assert.equal((await store.patchCompany(ca.id,ca.id,{fee_cents:1450},'test-api')).name,'API A');
    const ba=await store.createBot(botFields({company_id:ca.id,name:'API bot A',user_limit:1},{create:true}),ca.id,'test-api');
    const bb=await store.createBot(botFields({company_id:cb.id,name:'API bot B'},{create:true}),cb.id,'test-api');
    assert.equal(ba.local_runtime,true);assert.equal(ba.desired_running,false);assert.equal(ba.allowed,true);
    assert.equal(ba.token_hash,undefined);assert.equal(ba.runtime_qr,undefined);
    assert.equal((await store.listBots(ca.id,cb.id,'0',10)).length,0);
    assert.equal((await store.listBots(ca.id,null,'0',10,true))[0].id,ba.id);
    await assert.rejects(store.createBot(botFields({company_id:cb.id,name:'Cross'},{create:true}),ca.id,'test-api'),{status:404});
    await assert.rejects(store.patchBot(bb.id,ca.id,{enabled:false},'test-api'),{status:404});
    assert.equal((await store.patchBot(ba.id,ca.id,{reply_limit:250},'test-api')).user_limit,1);
    assert.equal((await store.patchSettings(ba.id,ca.id,settingsFields({prompt:'API prompt',conversation_settings:{voiceEnabled:true}}),'test-api',false)).prompt,'API prompt');
    await assert.rejects(store.patchSettings(ba.id,ca.id,{ai_enabled:true},'test-api',false),{status:409});
    const settings=await store.patchSettings(ba.id,ca.id,settingsFields({ai_enabled:true,conversation_settings:{documentAnalysisEnabled:true}}),'test-api',true);
    assert.equal(settings.conversation_settings.voiceEnabled,true);assert.equal(settings.conversation_settings.documentAnalysisEnabled,true);assert.equal(settings.ai_secret,undefined);
    assert.equal(await store.settings(bb.id,ca.id),null);
    const pass=await hashPassword('disposable-api-password');
    const apiOwner=await store.createAccount(ba.id,ca.id,{email:'api-owner@example.invalid',role:'owner'},pass,'test-api');
    assert.equal(apiOwner.password_hash,undefined);
    await assert.rejects(store.createAccount(ba.id,ca.id,{email:'second-owner@example.invalid',role:'owner'},pass,'test-api'),{status:409});
    await store.createAccount(ba.id,ca.id,{email:'api-agent@example.invalid',role:'agent'},pass,'test-api');
    await assert.rejects(store.createAccount(ba.id,ca.id,{email:'api-viewer@example.invalid',role:'viewer'},pass,'test-api'),{status:409});
    assert.equal((await store.listAccounts(ba.id,ca.id,'',5)).length,2);
    assert.equal(await store.account(ba.id,cb.id,apiOwner.email),null);
    await assert.rejects(store.patchAccount(ba.id,ca.id,apiOwner.email,{role:'agent'},null,'test-api'),{status:409});
    assert.equal((await store.patchAccount(ba.id,ca.id,'api-agent@example.invalid',{enabled:false},null,'test-api')).enabled,false);
    {
    // Multichannel works independently of the WhatsApp session and shares the subscription quota.
    const cs=db.channels,webKey='a'.repeat(48),otherKey='b'.repeat(48),tgKey='c'.repeat(48),peer='d'.repeat(64),peer2='e'.repeat(64);
    assert.equal((await cs.webConfigure(ba.id,webKey,'owner')).public_key,webKey);
    assert.equal((await cs.webConfigure(ba.id,'f'.repeat(48),'owner')).public_key,webKey);
    await cs.webConfigure(bb.id,otherKey,'owner');
    assert.equal((await cs.publicConfig(webKey,'webchat')).bot_id,ba.id);
    const widgetKey='1'.repeat(48),site='https://tienda.example.com',widget={enabled:true,sites:[site],color:'#123456'};
    assert.ok(await cs.saveWidget(ba.id,widget,widgetKey,'owner'));
    assert.ok(await cs.saveWidget(ba.id,widget,'2'.repeat(48),'owner'));
    assert.equal((await cs.widgetConfig(widgetKey,site)).bot_id,ba.id);
    assert.equal(await cs.widgetConfig(widgetKey,site+'.invalid'),undefined);
    assert.equal(await cs.widgetConfig(otherKey,site),undefined);
    assert.deepEqual((await cs.settings(ba.id)).find(r=>r.kind==='webchat').widget,widget);
    assert.ok(await cs.saveWidget(ba.id,{...widget,enabled:false},widgetKey,'owner'));
    assert.equal(await cs.widgetConfig(widgetKey,site),undefined);
    assert.ok(await cs.saveWidget(ba.id,widget,widgetKey,'owner'));
    const webInput={bot:ba.id,kind:'webchat',key:webKey,peer,name:'Visitante web',external:'message-1',body:'Mensaje bot A'};
    const first=await cs.receive(webInput);assert.equal(first.status,'queued');
    assert.equal((await cs.receive(webInput)).status,'duplicate');
    const second=await cs.receive({...webInput,peer:peer2,body:'Visitante separado'});assert.notEqual(second.thread,first.thread);
    await cs.receive({...webInput,bot:bb.id,key:otherKey,body:'Mensaje bot B'});
    assert.equal((await cs.receive({...webInput,bot:bb.id})).status,'inactive');
    assert.equal((await cs.visitorMessages(ba.id,peer))[0].body,'Mensaje bot A');
    assert.equal((await cs.visitorMessages(ba.id,peer2))[0].body,'Visitante separado');
    assert.equal((await cs.visitorMessages(bb.id,peer))[0].body,'Mensaje bot B');
    assert.equal(await cs.thread(bb.id,first.thread),undefined);
    assert.equal(await cs.setThread(bb.id,first.thread,{manual:true},'owner'),undefined);
    assert.equal((await cs.threads(ba.id,'all')).length,2);assert.equal((await cs.history(ba.id,first.thread)).length,1);
    const operatorCount=async actor=>(await cs.operatorThreads(ba.id,actor)).find(t=>t.id===first.thread).unread;
    const incomingId=(await cs.history(ba.id,first.thread))[0].id;
    assert.equal(await operatorCount('staff'),1);
    await cs.operatorRead(bb.id,first.thread,'staff',incomingId);
    assert.equal(await operatorCount('staff'),1);
    await cs.operatorRead(ba.id,first.thread,'staff',incomingId);
    assert.equal(await operatorCount('staff'),0);
    assert.equal(await operatorCount('owner'),1);
    assert.equal((await cs.operatorThreads(ba.id,'staff')).find(t=>t.id===second.thread).unread,1);
    assert.ok(await cs.setThread(ba.id,first.thread,{manual:true,stage:'ganado'},'owner'));
    assert.equal((await cs.thread(ba.id,first.thread)).manual,true);assert.equal((await cs.thread(ba.id,first.thread)).stage,'ganado');
    assert.equal(await db.runtimeAllowed(ba.id),false);
    const before=Number((await db.tenantSubscription(ba.id)).used);
    assert.equal(await cs.reserve(ba.id,'webchat'),true);assert.equal(Number((await db.tenantSubscription(ba.id)).used),before+1);
    const tg={key:tgKey,providerId:'1234567',username:'test_telegram',cipher:'encrypted-fixture',hash:'hash-fixture'};
    assert.equal((await cs.telegramPrepare(ba.id,tg,'owner')).public_key,tgKey);
    assert.equal(await cs.enableTelegram(ba.id,'wrong','owner'),undefined);assert.ok(await cs.enableTelegram(ba.id,tg.hash,'owner'));
    assert.equal((await cs.settings(ba.id)).find(c=>c.kind==='telegram').secret_cipher,undefined);
    await assert.rejects(cs.telegramPrepare(bb.id,{...tg,key:'9'.repeat(48)},'owner'),{code:'23505'});
    const telegramInput={bot:ba.id,kind:'telegram',key:tgKey,webhookHash:tg.hash,peer:'123456',name:'Telegram user',external:'update:1',body:'Hola de Telegram'};
    assert.equal((await cs.receive({...telegramInput,webhookHash:'wrong'})).status,'inactive');
    const tf=await cs.receive(telegramInput);assert.equal(tf.status,'queued');
    const tgList=async()=>(await cs.operatorThreads(ba.id,'staff','telegram'));
    assert.deepEqual((await tgList()).map(r=>r.id),[tf.thread]);
    assert.equal((await tgList())[0].unread,1);
    const tgMessage=(await cs.history(ba.id,tf.thread))[0].id;
    await cs.operatorRead(ba.id,tf.thread,'staff',tgMessage,'webchat');
    assert.equal((await tgList())[0].unread,1);
    await cs.operatorRead(ba.id,tf.thread,'staff',tgMessage,'telegram');
    assert.equal((await tgList())[0].unread,0);
    const claims=await cs.claim(4);assert.equal(claims.length,4);
    assert.equal((await cs.claim(4)).length,0);
    for(const job of claims){await cs.finish(job.id,'sent','flow','Respuesta '+job.kind,'out-'+job.id)}
    assert.equal((await cs.visitorMessages(ba.id,peer)).at(-1).body,'Respuesta webchat');assert.equal((await cs.history(ba.id,tf.thread)).at(-1).body,'Respuesta telegram');
    assert.ok(await cs.manualMessage(ba.id,first.thread,'manual-test','Respuesta humana'));
    assert.equal(await cs.manualMessage(bb.id,first.thread,'manual-test','No permitido'),undefined);
    assert.ok(await cs.disable(ba.id,'webchat','owner'));assert.equal(await cs.reserve(ba.id,'webchat'),false);
    assert.equal((await cs.receive({...webInput,external:'paused'})).status,'inactive');
    assert.equal((await cs.publicConfig(webKey,'webchat')).enabled,false);
    assert.equal(await cs.widgetConfig(widgetKey,site),undefined);
    }
    {
    // Duplicating a bot copies its behavior and knowledge, but creates no live session or tenant data.
    const cloneContact='59800033333@s.whatsapp.net';
    await store.patchBot(ba.id,ca.id,{expires:'2099-12-31'},'test-api');
    await db.runtimeSave(ba.id,'API prompt','legacy-ai-secret-fixture',true);
    await db.conversationSettingsSave(ba.id,{batchSeconds:5,voiceEnabled:true,voiceOnlyAudio:true,voice:'br-faber',voiceSpeed:1.1,memoryEnabled:true,documentAnalysisEnabled:true,followupEnabled:true,followupHours:72,followupConsentDefault:true});
    await db.tenantKnowledgeSave(ba.id,'Conocimiento original');
    await db.tenantRuleAdd(ba.id,{keyword:'A',answer:'Primera',match:'exact',priority:1});
    await db.tenantRuleAdd(ba.id,{keyword:'B',answer:'Segunda',match:'contains',priority:1});
    const origRules=await db.tenantRules(ba.id);
    await db.tenantRuleChange(ba.id,origRules[1].id,'pause');
    await db.runtimeDesired(ba.id,true);
    await db.runtimeStatus(ba.id,'connected','old-qr-fixture');
    const secret=vault(key,ba.id).seal({registered:true},'creds');
    await db.runtimeSecrets(ba.id,[{label:'creds',value:secret}]);
    await db.runtimeMessage(ba.id,cloneContact,'clone-message','in','Mensaje privado');
    await db.tenantContactSave(ba.id,{contact:cloneContact,name:'Cliente privado',stage:'nuevo',tags:['privado'],notes:'Notas privadas'});
    await db.tenantTaskAdd(ba.id,{contact:cloneContact,title:'Tarea privada',due:'2099-01-01'});
    await db.followupConsent(ba.id,cloneContact,true);
    assert.equal(await db.runtimeReserve(ba.id),true);
    await db.initProfitability();
    await db.saveEconomics({bot:ba.id,server:1,support:2,other:3,audio:4,revenue:50});
    const visual=normalizeFlow(defaultFlow(),{publish:true});
    assert.deepEqual(await db.visualFlowContext(ba.id),{prompt:'API prompt',knowledge:'Conocimiento original'});
    assert.notEqual((await db.visualFlowContext(bb.id)).knowledge,'Conocimiento original');
    const initial=await db.visualFlowState(ba.id);
    assert.equal(initial.published,null);
    const first=await db.visualFlowWrite(ba.id,{action:'save',graph:visual,revision:initial.revision},'owner@example.invalid');
    assert.equal(first.published,null);assert.deepEqual(first.draft,visual);
    assert.equal(await db.visualFlowWrite(ba.id,{action:'publish',graph:visual,revision:initial.revision},'conflict'),undefined);
    const published=await db.visualFlowWrite(ba.id,{action:'publish',graph:visual,revision:first.revision},'owner@example.invalid');
    assert.deepEqual(published.published,visual);
    assert.equal((await db.visualFlowState(bb.id)).published,null);
    assert.equal(await db.visualFlowContactStage(ba.id,cloneContact),'nuevo');
    const changed=structuredClone(visual);changed.nodes[2].text='Borrador distinto';
    const draft=await db.visualFlowWrite(ba.id,{action:'save',graph:changed,revision:published.revision},'owner@example.invalid');
    assert.deepEqual(draft.published,visual);assert.deepEqual(draft.draft,changed);
    assert.ok((await db.tenantAudit(ba.id)).some(a=>a.action==='visual_flow:publish'));
    const cloned=await db.managedBotDuplicate({id:ba.id,name:'API Bot Copia'},'owner@example.invalid');
    assert.notEqual(cloned.id,ba.id);assert.equal(cloned.company_id,ca.id);
    const orig=await store.bot(ba.id,ca.id),copy=await store.bot(cloned.id,ca.id);
    assert.equal(copy.name,'API Bot Copia');assert.equal(copy.local_runtime,true);assert.equal(copy.enabled,orig.enabled);assert.equal(copy.reply_limit,orig.reply_limit);assert.equal(copy.user_limit,orig.user_limit);assert.equal(copy.expires,orig.expires);
    assert.equal(copy.desired_running,false);assert.equal(copy.runtime_status,'stopped');assert.equal(copy.last_seen,null);
    assert.equal((await db.runtimeWanted()).some(b=>String(b.id)===cloned.id),false);
    const originalConfig=await db.runtimeConfig(ba.id),clonedConfig=await db.runtimeConfig(cloned.id);
    assert.deepEqual(clonedConfig.visual_flow,visual);
    const clonedFlow=await db.visualFlowState(cloned.id);
    assert.deepEqual(clonedFlow.draft,changed);assert.deepEqual(clonedFlow.published,visual);assert.equal(clonedFlow.revision,0);
    assert.equal((await db.visualFlowWrite(cloned.id,{action:'pause',graph:null,revision:0},'test')).published,null);
    assert.deepEqual((await db.visualFlowState(ba.id)).published,visual);
    assert.equal(clonedConfig.prompt,originalConfig.prompt);assert.equal(clonedConfig.ai_enabled,true);assert.equal(clonedConfig.ai_secret,null);
    assert.deepEqual(clonedConfig.conversation_settings,{...originalConfig.conversation_settings,followupConsentDefault:false});
    assert.equal(originalConfig.conversation_settings.followupConsentDefault,true);
    assert.equal(await db.tenantKnowledge(cloned.id),'Conocimiento original');
    const originalRules=await db.tenantRules(ba.id),clonedRules=await db.tenantRules(cloned.id);
    assert.deepEqual(clonedRules.map(({id,...r})=>r),originalRules.map(({id,...r})=>r));
    for(const rule of clonedRules)assert.ok(!originalRules.some(r=>r.id===rule.id));
    assert.equal(await db.runtimeSecret(cloned.id,'creds'),undefined);
    assert.equal(await db.runtimeSecret(ba.id,'creds'),secret);
    assert.equal((await db.runtimeChats(cloned.id)).length,0);
    assert.deepEqual(await db.channels.settings(cloned.id),[]);assert.deepEqual(await db.channels.threads(cloned.id,'all'),[]);
    assert.equal((await db.tenantContacts(cloned.id)).length,0);
    assert.equal((await db.tenantTasks(cloned.id)).length,0);
    assert.equal((await db.centralAccounts(cloned.id)).length,0);
    assert.equal(await db.followupConsentStatus(cloned.id,cloneContact),false);
    assert.equal(Number((await db.tenantSubscription(cloned.id)).used),0);
    const cloneProbe=new pg.Client({connectionString:url,ssl:tls});await cloneProbe.connect();
    try{
      const fields=(await cloneProbe.query("SELECT id::text AS id,token_hash,runtime_qr FROM public.knj_managed_bots WHERE id IN ($1,$2)",[ba.id,cloned.id])).rows;
      assert.notEqual(fields.find(r=>r.id===ba.id).token_hash,fields.find(r=>r.id===cloned.id).token_hash);
      assert.equal(fields.find(r=>r.id===cloned.id).runtime_qr,null);
      assert.equal((await cloneProbe.query("SELECT 1 FROM public.knj_bot_economics WHERE bot_id=$1",[cloned.id])).rowCount,0);
      const external=(await cloneProbe.query("INSERT INTO public.knj_managed_bots(company_id,name,token_hash,reply_limit,user_limit) VALUES($1,'External fixture','external-clone-test',1,1) RETURNING id::text AS id",[ca.id])).rows[0];
      await assert.rejects(db.managedBotDuplicate({id:external.id,name:'No copy'},'owner@example.invalid'),{status:404});
    }finally{await cloneProbe.end()}
    await db.tenantKnowledgeSave(cloned.id,'Solo copia');
    await db.tenantRuleChange(cloned.id,clonedRules[0].id,'pause');
    assert.equal(await db.tenantKnowledge(ba.id),'Conocimiento original');
    assert.equal((await db.tenantRules(ba.id))[0].enabled,true);
    await store.patchBot(ba.id,ca.id,{enabled:false},'test-api');
    const pausedCopy=await db.managedBotDuplicate({id:ba.id,name:'Copia suspendida'},'owner@example.invalid');
    assert.equal((await store.bot(pausedCopy.id,ca.id)).enabled,false);
    assert.equal((await store.bot(pausedCopy.id,ca.id)).desired_running,false);
    assert.ok((await db.auditList()).some(a=>a.action==='managed_bot.duplicate'&&a.target==='source:'+ba.id+';bot:'+cloned.id));
    await assert.rejects(db.managedBotDuplicate({id:'999999999999999999',name:'Unknown'},'owner@example.invalid'),{status:404});
    }

    const auditRows=await db.auditList();
    assert.ok(auditRows.some(a=>a.actor==='api:test-api'&&a.action==='api.bot.create'&&a.target==='company:'+ca.id+'/bot:'+ba.id+' fields:company_id,enabled,expires,name,reply_limit,user_limit'));
    assert.ok(!JSON.stringify(auditRows).includes(pass));
    await db.trashChange('bot',ba.id,false);
    await assert.rejects(db.managedBotDuplicate({id:ba.id,name:'Deleted'},'owner@example.invalid'),{status:404});
    assert.equal(await store.bot(ba.id,ca.id),null);
    assert.equal(await store.account(ba.id,ca.id,apiOwner.email),null);
    await assert.rejects(store.patchSettings(ba.id,ca.id,{prompt:'Hidden'},'test-api',true),{status:404});

    // API keys are persisted only as hashes, scoped, rotatable and immediately revocable.
    const keyStore=db.managementKeys,hashToken=value=>createHash('sha256').update(value).digest('hex');
    await keyStore.init();await keyStore.init();
    const issued=await keyStore.create({name:'CRM API',company_id:ca.id,scopes:['bots:read'],expiryDays:90},'owner@example.invalid');
    const oldHash=hashToken(issued.token);
    assert.match(issued.token,/^[a-f0-9]{64}$/);assert.equal(issued.key.company_id,ca.id);assert.equal(issued.key.token_hash,undefined);
    assert.equal((await keyStore.lookup(oldHash)).id,issued.key.id);
    assert.equal((await keyStore.listKeys())[0].token_hash,undefined);
    assert.doesNotMatch(JSON.stringify(await keyStore.listKeys()),new RegExp(issued.token+'|'+oldHash));
    const updated=await keyStore.edit(issued.key.id,{name:'CRM updated',company_id:cb.id,scopes:['instances:read'],expiryDays:undefined},'owner@example.invalid');
    assert.equal(updated.company_id,cb.id);assert.deepEqual((await keyStore.lookup(oldHash)).scopes,['instances:read']);
    const rotated=await keyStore.rotate(issued.key.id,'owner@example.invalid');
    assert.notEqual(rotated.token,issued.token);assert.equal(await keyStore.lookup(oldHash),null);
    assert.equal((await keyStore.lookup(hashToken(rotated.token))).id,issued.key.id);
    await keyStore.revoke(issued.key.id,'owner@example.invalid');
    assert.equal(await keyStore.lookup(hashToken(rotated.token)),null);
    assert.equal((await keyStore.listKeys()).find(k=>k.id===issued.key.id).status,'revoked');
    await assert.rejects(keyStore.rotate(issued.key.id,'owner@example.invalid'),{status:409});
    const envHash=hashToken('environment-test-token');
    assert.equal(await keyStore.envRevoked(envHash),false);
    await keyStore.revokeEnv('legacy-test',envHash,'owner@example.invalid');
    assert.equal(await keyStore.envRevoked(envHash),true);assert.ok((await keyStore.envRevocations()).has(envHash));
    await assert.rejects(keyStore.revokeEnv('legacy-test',envHash,'owner@example.invalid'),{status:409});
    const requestId=randomUUID();
    await keyStore.logRequest({key_id:issued.key.id,source:'panel',company_id:ca.id,method:'GET',route:'/bots/{id}',status:200,duration_ms:42,request_id:requestId});
    assert.equal((await keyStore.listRequests())[0].request_id,requestId);
    assert.equal((await keyStore.listRequests())[0].company_id,ca.id);
    await keyStore.expireRequests();assert.equal((await keyStore.listRequests())[0].request_id,requestId);
    const scoped=await keyStore.create({name:'Company key',company_id:cb.id,scopes:['companies:read'],expiryDays:0},'owner@example.invalid');
    assert.equal(scoped.key.expires_at,null);
    await db.trashChange('company',cb.id,false);
    assert.equal(await keyStore.lookup(hashToken(scoped.token)),null);
    const expiring=await keyStore.create({name:'Expiry test',company_id:null,scopes:['bots:read'],expiryDays:30},'owner@example.invalid');
    const keyProbe=new pg.Client({connectionString:url,ssl:tls});await keyProbe.connect();
    try{
      await keyProbe.query("UPDATE public.knj_management_api_keys SET expires_at=now()-interval '1 day' WHERE id=$1",[expiring.key.id]);
      assert.equal(await keyStore.lookup(hashToken(expiring.token)),null);
      await keyProbe.query("UPDATE public.knj_management_api_requests SET created_at=now()-interval '31 days' WHERE request_id=$1",[requestId]);
      await keyStore.expireRequests();assert.equal((await keyStore.listRequests()).length,0);
    }finally{await keyProbe.end()}
    const logs=await keyStore.listAudits();
    assert.ok(logs.some(r=>r.action==='management_api.key.rotate'&&r.target===issued.key.id));
    assert.ok(logs.some(r=>r.action==='management_api.environment.revoke'&&r.target==='legacy-test'));
    assert.doesNotMatch(JSON.stringify(logs),new RegExp(issued.token+'|'+rotated.token+'|'+envHash));


  } finally {
    for (const id of ids) await bot.action(id, 'stop').catch(() => {});
    await db.close();
  }
});
