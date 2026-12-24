import assert from 'node:assert/strict';import {build} from 'esbuild';import {chromium} from 'playwright';
const jose='200b40bb-c823-4267-b9f0-9f603b27539e',ambar='c7aa8241-3de1-44e0-a2f7-533e672d3f19';
const contents=`
import React from'react';import{createRoot}from'react-dom/client';import Page from './src/pages/ReceivablesV21Page';
import{ReceivablesNavigationGate}from'./src/pages/receivablesV21/ReceivablesNavigationGate';import'./src/styles.css';
const params=new URLSearchParams(location.search),isAmbar=params.has('ambar'),actor=isAmbar?'${ambar}':'${jose}',scope=isAmbar?'ambar':'jose',shifts=params.has('shifts');
const date=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Panama'}).format(new Date()),stamp=new Date().toISOString();
window.actor=actor;window.writes=[];window.managementRequests=[];window.holdManagement=false;
if(shifts)localStorage.setItem('cxc.v21.preview:'+JSON.stringify(['local',actor+':']),JSON.stringify(scope));
const clients=['A','B'].flatMap(group=>Array.from({length:9},(_,i)=>({id:group+String(i+1).padStart(2,'0'),unitId:group+String(i+1).padStart(2,'0'),name:'Cliente '+group+(i+1),
 status:shifts?'activo':['taller','libre','custodia','chapisteria','archivado'][i]??'activo',frequency:'monthly',rentAmount:100,balance:shifts?100:0,
 advanceBalance:0,savings:0,otherCharges:[],installmentsAgreed:12,installmentsIssued:6,installmentsPaid:shifts?5:6,installmentsRemaining:shifts?7:6,createdAt:'2026-01-01T12:00:00Z'})));
const records=Object.fromEntries(clients.map(r=>[r.id,{status:shifts?'pending':'contacted',comment:'',updatedAt:stamp,
 operationalReviewChecks:{unitId:r.unitId,status:r.status,gpsReviewed:true,billingGroupAbsent:r.status==='libre',updatedAt:stamp},dailyContactAttemptsByDate:{[date]:{morning:{result:'contacted',updatedAt:stamp}}}}]));
createRoot(document.getElementById('root')).render(<div className='cxc-v21-production'><ReceivablesNavigationGate owner='local' actor={actor} portfolio={scope}>
 <Page clients={clients} payments={[]} streetManagementData={records} routePermissions={{isAdmin:shifts,currentUserId:actor}}
 onStreetManagementPersist={v=>{window.writes.push(v);return window.holdManagement?new Promise(resolve=>window.managementRequests.push({value:v,resolve})):true}} lateFeeSettings={{active:false,dailyAmount:0,chargeLabel:'Mora',selectedUnits:[]}}/>
</ReceivablesNavigationGate></div>);`;
const built=await build({stdin:{contents,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,outdir:'virtual',format:'iife',jsx:'automatic',define:{'import.meta.env':'{"PROD":true,"DEV":false}'},loader:{'.png':'dataurl','.svg':'dataurl'},plugins:[{name:'isolated-navigation',setup(b){
 b.onResolve({filter:/navigationCloudData$/},()=>({path:'navigation',namespace:'fixture'}));
 b.onResolve({filter:/useCollectorPortfolios$/},()=>({path:'portfolios',namespace:'fixture'}));
 b.onResolve({filter:/lib\/supabase$/},()=>({path:'supabase',namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},({path:file})=>({resolveDir:process.cwd(),contents:file==='navigation'?`
 async function request(kind,payload,signal){const response=await fetch('/nav/'+kind,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal});if(!response.ok)throw Error('Fixture network failure');return response.json()}
 export const readNavigation=(context,signal)=>request('read',{context},signal);
 export const saveNavigation=(context,key,value,revision)=>request('save',{context,key,value,revision});
 export const completeNavigation=(context,completion)=>request('complete',{context,completion});
 `:file==='portfolios'?`
 import{DEFAULT_COLLECTOR_PORTFOLIOS}from'./src/pages/receivablesV21/collectorPortfolio';export const useCollectorPortfolios=()=>({status:'ready',data:DEFAULT_COLLECTOR_PORTFOLIOS,revision:1});
 `:`
 export const supabaseUrl='https://fixture.supabase.co',supabaseAnonKey='fixture',isSupabaseConfigured=true;
 export const supabase={channel(){const c={on(event,filter,callback){if(filter.table==='cxc_v21_navigation_cloud')(window.navigationSignals??=[]).push(callback);return c},subscribe(){return c}};return c},removeChannel(){return Promise.resolve()}};export const createEphemeralSupabaseClient=()=>null;
 `}));
 }}]});
const js=built.outputFiles.find(f=>f.path.endsWith('.js')).text,css=built.outputFiles.find(f=>f.path.endsWith('.css')).text;
const body='<meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style><div id="root"></div><script>'+js.replaceAll('</script','<\\/script')+'</script>';
const browser=await chromium.launch(),records=new Map(),completions=new Set(),requests=[],errors=[],external=[];
let holdRead=false,heldRead,failRead=false,failSave=false;
const prefix=c=>JSON.stringify([c.owner,c.actor,c.date,c.portfolio]);
const id=(c,key)=>prefix(c)+key;
const rowFor=(actor,turn,date='1970-01-01')=>[...records].find(([key,row])=>key.startsWith(JSON.stringify(['local',actor,date,actor===jose?'jose':'ambar']))&&row.key.endsWith('::'+turn))?.[1];
const poll=async predicate=>{const deadline=Date.now()+12000;while(!predicate()){if(Date.now()>deadline)throw Error('Navigation persistence timeout');await new Promise(r=>setTimeout(r,20));}};
async function open(query='',day='18',width=390){
 const context=await browser.newContext({viewport:{width,height:844},timezoneId:'America/Panama'}),page=await context.newPage();page.setDefaultTimeout(10000);
 await page.clock.install({time:new Date('2026-12-'+day+'T16:00:00Z')});page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async route=>{const url=new URL(route.request().url());
  if(url.pathname==='/cross-device')return route.fulfill({contentType:'text/html',body});
  if(url.pathname.startsWith('/nav/')){
   const payload=route.request().postDataJSON(),c=payload.context;requests.push({kind:url.pathname,...payload});
   if(url.pathname==='/nav/read'){
    if(failRead)return route.fulfill({status:503,body:'offline'});
    const rows=structuredClone([...records].filter(([key])=>key.startsWith(prefix(c))).map(([,row])=>row));
    if(holdRead){holdRead=false;heldRead=()=>route.fulfill({json:rows});return;}
    return route.fulfill({json:rows});
   }
   if(failSave)return route.fulfill({status:503,body:'offline'});
   if(url.pathname==='/nav/complete'){
    const finish=payload.completion,token=prefix(c)+finish.id,applied=!completions.has(token);
    if(applied){completions.add(token);for(const[key,value]of [['view',finish.view],[finish.key,finish.selection]]){const old=records.get(id(c,key));records.set(id(c,key),{key,value,revision:(old?.revision??0)+1});}}
    return route.fulfill({json:{applied,rows:[...records].filter(([key])=>key.startsWith(prefix(c))).map(([,row])=>row)}});
   }
   const key=id(c,payload.key),existing=records.get(key);
   if((existing?.revision??0)!==payload.revision)return route.fulfill({json:{saved:false,row:existing}});
   const row={key:payload.key,value:payload.value,revision:payload.revision+1};records.set(key,row);return route.fulfill({json:{saved:true,row}});
  }
  external.push(url.href);return route.abort();
 });
 await page.goto('http://127.0.0.1:5174/cross-device'+query);return{context,page};
}
const wait=(page,unit)=>page.waitForFunction(unit=>document.querySelector('.ar-essential-unit')?.textContent===unit,unit);
const next=page=>page.getByRole('button',{name:'Siguiente',exact:true}).click();
const shift=(page,name)=>page.getByRole('button',{name:new RegExp('^Contacto por la '+name.toLowerCase()+':')});
const signal=page=>page.evaluate(()=>window.navigationSignals.forEach(callback=>callback({new:{user_id:'local',navigation_date:'1970-01-01',portfolio_id:new URLSearchParams(location.search).has('ambar')?'ambar':'jose'}})));
try{
 const a=await open('', '18',1366);await wait(a.page,'B01');assert.equal(await a.page.locator('.ar-ledger-pagination-status strong').innerText(),'Unidad 1 de 9');
 for(let n=2;n<=7;n++){await next(a.page);await wait(a.page,'B'+String(n).padStart(2,'0'));}
 await poll(()=>rowFor(jose,'morning')?.value.rowId==='B07');
 holdRead=true;const b=await open();await poll(()=>Boolean(heldRead));
 assert.equal(await b.page.locator('.ar-essential-unit').count(),0,'A second device waits for the cloud cursor before rendering or writing defaults');
 await next(a.page);await wait(a.page,'B08');await poll(()=>rowFor(jose,'morning')?.value.rowId==='B08');
 const count=requests.filter(r=>r.kind==='/nav/save').length;await heldRead();heldRead=undefined;await wait(b.page,'B07');
 await new Promise(r=>setTimeout(r,100));assert.equal(requests.filter(r=>r.kind==='/nav/save').length,count,'Hydrating an older read never re-uploads it');
 await next(b.page);await wait(b.page,'B08');await poll(()=>rowFor(jose,'morning')?.value.rowId==='B08');
 const c=await open();await wait(c.page,'B08');
 failSave=true;await next(c.page);await wait(c.page,'B09');await c.page.getByText(/Posición pendiente de sincronizar/).waitFor();
 assert.equal(rowFor(jose,'morning').value.rowId,'B08');failSave=false;await c.page.getByRole('button',{name:'Reintentar',exact:true}).click();await poll(()=>rowFor(jose,'morning').value.rowId==='B09');
 const d=await open('?ambar');await wait(d.page,'A01');for(let n=2;n<=4;n++){await next(d.page);await wait(d.page,'A0'+n);}await poll(()=>rowFor(ambar,'morning')?.value.rowId==='A04');await d.context.close();
 const e=await open('?ambar');await wait(e.page,'A04');
 const f=await open('?shifts=1');await wait(f.page,'B09');await shift(f.page,'Tarde').click();await wait(f.page,'B01');for(let n=2;n<=6;n++){await next(f.page);await wait(f.page,'B0'+n);}await poll(()=>rowFor(jose,'afternoon')?.value.rowId==='B06');
 const g=await open('?shifts=1');await wait(g.page,'B06');assert.equal(await shift(g.page,'Tarde').getAttribute('aria-pressed'),'true');await shift(g.page,'Noche').click();await wait(g.page,'B01');await next(g.page);await wait(g.page,'B02');await next(g.page);await wait(g.page,'B03');await poll(()=>rowFor(jose,'night')?.value.rowId==='B03');
 const h=await open('?shifts=1');await wait(h.page,'B03');await shift(h.page,'Mañana').click();await wait(h.page,'B09');
 failRead=true;const failed=await open();await failed.page.getByText('No se pudo recuperar tu posición del recorrido.',{exact:true}).waitFor();assert.equal(await failed.page.locator('.ar-essential-unit').count(),0);failRead=false;await failed.page.getByRole('button',{name:'Reintentar',exact:true}).click();await wait(failed.page,'B09');
 for(const query of ['', '?ambar']){const tomorrow=await open(query,'19');await wait(tomorrow.page,query?'A04':'B09');assert.equal(await tomorrow.page.locator('.ar-ledger-pagination-status strong').innerText(),query?'Unidad 4 de 9':'Unidad 9 de 9');}
 assert.equal(rowFor(jose,'morning').value.rowId,'B09');assert.equal(rowFor(ambar,'morning').value.rowId,'A04');
 // Already-open screens follow automatically, with no reload or navigation write-back.
 const sender=await open('', '18',1366),receiver=await open();await wait(sender.page,'B09');await wait(receiver.page,'B09');
 await sender.page.getByRole('button',{name:'Anterior',exact:true}).click();await wait(sender.page,'B08');await poll(()=>rowFor(jose,'morning').value.rowId==='B08');
 const beforeLive=requests.filter(r=>r.kind==='/nav/save').length;await signal(receiver.page);await wait(receiver.page,'B08');
 await new Promise(r=>setTimeout(r,100));assert.equal(requests.filter(r=>r.kind==='/nav/save').length,beforeLive,'Following a remote cursor never echoes an older local position');
 await receiver.page.evaluate(()=>{window.holdManagement=true});
 await receiver.page.getByText('Registrar contacto opcional',{exact:true}).click();
 const note=receiver.page.getByRole('textbox',{name:'Notas de B08',exact:true});await note.fill('Seguimiento de B08 en curso');
 for(const id of ['B07','B06']){await sender.page.getByRole('button',{name:'Anterior',exact:true}).click();await wait(sender.page,id);await poll(()=>rowFor(jose,'morning').value.rowId===id);await signal(receiver.page);}
 await receiver.page.getByText('Hay un avance de otro equipo. Se aplicará al terminar la gestión actual.',{exact:true}).waitFor();
 assert.equal(await receiver.page.locator('.ar-essential-unit').innerText(),'B08');assert.equal(await note.inputValue(),'Seguimiento de B08 en curso');
 await receiver.page.locator('.ar-essential-client-name').click();await receiver.page.clock.runFor(800);await receiver.page.waitForFunction(()=>window.managementRequests.length===1);
 await receiver.page.evaluate(()=>window.managementRequests[0].resolve(false));
 await receiver.page.getByRole('button',{name:'Reintentar guardado',exact:true}).first().waitFor();
 await signal(receiver.page);assert.equal(await receiver.page.locator('.ar-essential-unit').innerText(),'B08','Failed note save holds the remote cursor');
 assert.equal(await note.inputValue(),'Seguimiento de B08 en curso');
 await receiver.page.getByRole('button',{name:'Reintentar guardado',exact:true}).first().click();await receiver.page.waitForFunction(()=>window.managementRequests.length===2);
 await receiver.page.evaluate(()=>window.managementRequests[1].resolve(true));
 await receiver.page.waitForFunction(()=>!document.querySelector('.ar-unit-attention'));
 assert.equal(await receiver.page.locator('.ar-essential-unit').innerText(),'B08','An explicitly open contact form remains open after saving');
 await receiver.page.getByText('Registrar contacto opcional',{exact:true}).click();await poll(()=>rowFor(jose,'morning').value.rowId==='B08');await wait(receiver.page,'B08');
 assert.equal(await receiver.page.evaluate(()=>window.managementRequests[1].value.B08.supportNote),'Seguimiento de B08 en curso');
 await signal(sender.page);await wait(sender.page,'B08');await next(sender.page);await wait(sender.page,'B09');await poll(()=>rowFor(jose,'morning').value.rowId==='B09');
 await receiver.page.clock.runFor(60000);await wait(receiver.page,'B09');
 // Changes of search and turn follow too, once the receiving screen is free.
 await sender.page.getByRole('searchbox',{name:'Buscar unidad o cliente',exact:true}).fill('B03');await sender.page.getByRole('button',{name:'Buscar',exact:true}).click();await wait(sender.page,'B03');
 await poll(()=>[...records.values()].some(row=>row.key==='view'&&row.value.search==='B03'));await signal(receiver.page);await wait(receiver.page,'B03');
 assert.equal(await receiver.page.getByRole('searchbox',{name:'Buscar unidad o cliente',exact:true}).inputValue(),'B03');
 await shift(sender.page,'Mañana').click();await wait(sender.page,'B09');await poll(()=>[...records.values()].some(row=>row.key==='view'&&row.value.search===''));await signal(receiver.page);await wait(receiver.page,'B09');
 const turnSender=await open('?shifts=1'),turnReceiver=await open('?shifts=1');await wait(turnSender.page,'B09');await wait(turnReceiver.page,'B09');
 await shift(turnSender.page,'Tarde').click();await wait(turnSender.page,'B01');for(let n=2;n<=4;n++){await next(turnSender.page);await wait(turnSender.page,'B0'+n);}await poll(()=>rowFor(jose,'afternoon').value.rowId==='B04');
 await signal(turnReceiver.page);await wait(turnReceiver.page,'B04');assert.equal(await shift(turnReceiver.page,'Tarde').getAttribute('aria-pressed'),'true');
 await shift(turnSender.page,'Noche').click();await wait(turnSender.page,'B01');await next(turnSender.page);await wait(turnSender.page,'B02');await poll(()=>rowFor(jose,'night').value.rowId==='B02');
 await signal(turnReceiver.page);await wait(turnReceiver.page,'B02');assert.equal(await shift(turnReceiver.page,'Noche').getAttribute('aria-pressed'),'true');
 assert.equal(await e.page.locator('.ar-essential-unit').innerText(),'A04','Other collectors keep their own cursor');
 await shift(turnSender.page,'Mañana').click();await wait(turnSender.page,'B09');await poll(()=>[...records.values()].some(row=>row.key==='view'&&row.value.contactFilter==='morning'));
 const finishingA=await open('', '18',1366),finishingB=await open();await wait(finishingA.page,'B09');await wait(finishingB.page,'B09');
 await finishingA.page.getByRole('searchbox',{name:'Buscar unidad o cliente',exact:true}).fill('B07');await finishingA.page.getByRole('button',{name:'Buscar',exact:true}).click();await wait(finishingA.page,'B07');
 for(const [page,unit]of [[finishingA.page,'B07'],[finishingB.page,'B09']]){await page.evaluate(()=>{window.holdManagement=true});await page.getByText('Registrar contacto opcional',{exact:true}).click();await page.getByRole('textbox',{name:'Notas de '+unit,exact:true}).fill('Gestión propia de '+unit);await page.locator('.ar-essential-client-name').click();await page.waitForFunction(()=>window.managementRequests.length===1);}
 const priorFinishes=completions.size;
 await finishingA.page.evaluate(()=>window.managementRequests[0].resolve(true));await finishingA.page.waitForFunction(()=>!document.querySelector('.ar-unit-attention'));await finishingA.page.getByText('Registrar contacto opcional',{exact:true}).click();await poll(()=>completions.size===priorFinishes+1);
 await signal(finishingB.page);assert.equal(await finishingB.page.locator('.ar-essential-unit').innerText(),'B09');assert.equal(await finishingB.page.getByRole('textbox',{name:'Notas de B09',exact:true}).inputValue(),'Gestión propia de B09');
 await finishingB.page.evaluate(()=>window.managementRequests[0].resolve(true));await finishingB.page.waitForFunction(()=>!document.querySelector('.ar-unit-attention'));await finishingB.page.getByText('Registrar contacto opcional',{exact:true}).click();await poll(()=>completions.size===priorFinishes+2);
 await poll(()=>rowFor(jose,'morning').value.rowId==='B09');await signal(finishingA.page);await wait(finishingA.page,'B09');
 assert.equal(await finishingA.page.evaluate(()=>window.managementRequests[0].value.B07.supportNote),'Gestión propia de B07');assert.equal(await finishingB.page.evaluate(()=>window.managementRequests[0].value.B09.supportNote),'Gestión propia de B09');
 // The local fixture may flush an empty snapshot while unmounting; navigation must never change a management record.
 for(const context of browser.contexts())for(const page of context.pages())if(![receiver.page,finishingA.page,finishingB.page].includes(page))assert.equal(await page.evaluate(()=>window.writes.filter(value=>Object.keys(value).length).length),0,JSON.stringify(await page.evaluate(()=>({url:location.search,writes:window.writes}))));
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 console.log('PASS actual desktop/mobile workspaces: live cursor/search/turn updates without reload or echo; typing, pending save and failed save retain work; last confirmed local finish wins; simultaneous independent notes preserved; polling fallback, account isolation and continuity across days; fixture management saves only.');
}finally{await browser.close();}
