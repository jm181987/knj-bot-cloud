import test from 'node:test';
import assert from 'node:assert/strict';
import {TRASH_RETENTION_DAYS,purgeDueAt,isPurgeDue,cleanupTargets,validIdent} from '../src/retention.js';
import {trashInput,trashView,deleteControl} from '../src/trash.js';
import {legalPage} from '../src/legal-pages.js';
import {accessModule} from '../src/tenant-workspace.js';
import {workspacePanel} from '../src/workspace-panels.js';

test('papelera vence a los 30 días declarados',()=>{
  assert.equal(TRASH_RETENTION_DAYS,30);
  const deleted='2027-01-01T00:00:00Z';
  assert.equal(purgeDueAt(deleted).toISOString(),'2027-01-31T00:00:00.000Z');
  assert.equal(isPurgeDue(deleted,new Date('2027-01-30T23:59:59Z')),false);
  assert.equal(isPurgeDue(deleted,new Date('2027-01-31T00:00:00Z')),true);
  assert.equal(purgeDueAt('no-es-fecha'),null);
});

test('cleanupTargets solo tablas seguras con la columna pedida, sin núcleo',()=>{
  const rows=[
    {table_name:'knj_runtime_messages',column_name:'bot_id'},
    {table_name:'knj_managed_bots',column_name:'bot_id'},
    {table_name:'knj_companies',column_name:'company_id'},
    {table_name:'knj_company_payments',column_name:'company_id'},
    {table_name:'knj_runtime_messages',column_name:'bot_id'},
    {table_name:'x; DROP TABLE y',column_name:'bot_id'},
    {table_name:'knj_tenant_contacts',column_name:'bot_id'},
  ];
  assert.deepEqual(cleanupTargets(rows,'bot_id'),['knj_runtime_messages','knj_tenant_contacts']);
  assert.deepEqual(cleanupTargets(rows,'company_id'),['knj_company_payments']);
  assert.throws(()=>cleanupTargets(rows,'id'));
  assert.equal(validIdent('knj_x1'),true);
  assert.equal(validIdent('Knj'),false);
});

test('purga manual exige confirmación BORRAR y la vista declara el plazo',()=>{
  const f=new URLSearchParams({kind:'company',id:'3',action:'purge',confirm:'BORRAR'});
  assert.deepEqual(trashInput(f),{kind:'company',id:'3',restore:false,purge:true});
  f.set('confirm','ELIMINAR');assert.throws(()=>trashInput(f));
  const html=trashView({companies:[{id:3,name:'Demo',deleted_at:'2027-01-01T12:00:00Z'}],bots:[]},'csrf');
  assert.match(html,/borran de forma permanente/);
  assert.match(html,/value="purge"/);
  assert.doesNotMatch(html,/No se borran los datos de forma permanente/);
  assert.match(deleteControl('bot',1,'csrf'),/30 días/);
});

test('legales nombran proveedores, IA etiquetada, retención y cobro manual',()=>{
  for(const p of ['/privacidad','/pt/privacidade']){
    const html=legalPage(p);
    for(const name of ['Meta','Telegram','LunaxCore','Contabo','Asistente virtual','30 d.as'])assert.match(html,new RegExp(name));
    assert.doesNotMatch(html,/12 meses|sobrescriben en un plazo máximo de 90|sobrescritos em até 90/);
  }
  assert.match(legalPage('/privacidad'),/persona física/);
  assert.match(legalPage('/pt/privacidade'),/pessoa física/);
  assert.match(legalPage('/terminos'),/ni renueva automáticamente/);
  assert.match(legalPage('/pt/termos'),/nem renova automaticamente/);
  assert.match(legalPage('/eliminacion-de-datos'),/Datos y baja/);
  assert.match(legalPage('/eliminacion-de-datos'),/30 días se borran de forma permanente/);
});

test('Datos y baja es solo del titular y ofrece exportar antes de bajar',()=>{
  assert.equal(accessModule('owner','data'),true);
  assert.equal(accessModule('owner','data',true),true);
  assert.equal(accessModule('agent','data'),false);
  assert.equal(accessModule('viewer','data'),false);
  const html=workspacePanel({mod:'data',bot:'7',role:'owner',csrf:'x',data:{plan:'Pro',expires:'2027-02-01'},edit:true,allowed:false});
  assert.match(html,/customer-export\?bot=7/);
  assert.match(html,/Escribe BAJA/);
  assert.match(html,/borran de forma permanente a los 30 días/);
  assert.match(html,/no hay renovación automática/);
});
