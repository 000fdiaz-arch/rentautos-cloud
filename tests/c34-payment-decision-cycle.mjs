import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {build} from 'esbuild';
import {PGlite} from '@electric-sql/pglite';
import {chromium} from 'playwright';

// The SQL functions, CxC form, route views, save client and navigation are real.
// Only the HTTP/realtime transport is simulated; all records live in PGlite.
const db=new PGlite(),owner='11111111-1111-4111-8111-111111111111',ambar='22222222-2222-4222-8222-222222222222';
const client='client-c34',originalReport='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',newReport='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
let browser,failNext=false,requests=0,saves=0,debugPages=[],routeViewers=[],loseNextDecisionEvent=false;
const results=[];
try {
 await db.exec(`
 create role authenticated;create role anon;create schema auth;create type public.app_role as enum('admin','operador','buscador');
 create function auth.uid()returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
 create table auth.users(id uuid primary key);insert into auth.users values('${owner}'),('${ambar}');
 create function public.current_user_role()returns public.app_role language sql stable as $$select 'operador'::public.app_role$$;
 create function public.has_role(role public.app_role)returns boolean language sql stable as $$select role=public.current_user_role()$$;
 create function public.can_view_owner_screen(o uuid,s text)returns boolean language sql stable as $$select o='${owner}'::uuid and auth.uid()='${ambar}'::uuid$$;
 create function public.can_edit_owner_screen(o uuid,s text)returns boolean language sql stable as $$select public.can_view_owner_screen(o,s)$$;
 create table public.receivables_portfolios_cloud(user_id uuid primary key,data jsonb);
 create table public.active_route_items_cloud(user_id uuid,client_id text,data jsonb,in_custody boolean default false,updated_at timestamptz default now(),primary key(user_id,client_id));
 create table public.street_management_items_cloud(user_id uuid,client_id text,data jsonb,updated_at timestamptz default now(),primary key(user_id,client_id));
 create table public.payments_cloud(user_id uuid,id text,data jsonb,created_at timestamptz default now(),updated_at timestamptz default now(),primary key(user_id,id));
 create table public.clients_cloud(user_id uuid,id text,data jsonb);
 create table public.route_payment_reports(id uuid primary key,user_id uuid,client_id text,published_at text,snapshot jsonb,status text,method text,amount numeric,cash_amount numeric default 0,bank_amount numeric default 0,confirmed_cash_amount numeric default 0,confirmed_bank_amount numeric default 0,confirmed_bank_received_amount numeric default 0,confirmed_bank_savings_amount numeric default 0,bank_confirmed_visually_at timestamptz,bank_settled_payment_id text,bank_settled_at timestamptz,confirmed_payment_id text,confirmed_at timestamptz,reported_at timestamptz default now());
 create table public.route_report_payment_links(report_id uuid,user_id uuid,payment_id text,method text);
 grant select on all tables in schema public to authenticated;
 set test.uid='${ambar}';`);
 for(const file of ['20261210000100_cxc_v21_confirmed_route_payment_reviews.sql','20261210000200_cxc_v21_optional_route_review_note.sql','20261210000300_cxc_v21_route_payment_amounts.sql'])
  await db.exec((await fs.readFile('supabase/migrations/'+file,'utf8')).replaceAll('\r\n','\n'));
 const latest=(await fs.readFile('supabase/migrations/20261214000100_route_rent_excludes_savings_cents.sql','utf8')).replaceAll('\r\n','\n');
 for(const name of ['cxc_v21_route_payment_snapshot','cxc_v21_route_review_amounts']){
  const definition=latest.match(new RegExp('CREATE OR REPLACE FUNCTION public\\.'+name+'\\([\\s\\S]*?\\$function\\$;','i'))?.[0];
  assert.ok(definition,name);await db.exec(definition);
 }
 const time=(await db.query("select clock_timestamp() as now,to_char(timezone('America/Panama',clock_timestamp()),'YYYY-MM-DD') as day")).rows[0];
 const day=time.day,now=new Date(time.now),start=new Date(day+'T00:00:00-05:00'),pub=start.toISOString(),visual=new Date((start.getTime()+now.getTime())/2).toISOString();
 const config={version:1,collectors:[{id:'ambar',name:'Ambar',groups:['A','C'],userId:ambar,emails:[]}]};
 await db.query('insert into public.receivables_portfolios_cloud values($1,$2)',[owner,config]);
 const item={clientId:client,unitId:'C34',clientName:'Cliente de prueba',releaseAmount:53,publishedAt:pub,routeStartedAt:pub,routeAssignment:'PTY',assignedDelta:'delta1',pendingAmount:53,overdueBalance:53,rentAmount:36,daysLate:2,comment:''};
 await db.query('insert into public.active_route_items_cloud(user_id,client_id,data)values($1,$2,$3)',[owner,client,item]);
 await db.query('insert into public.street_management_items_cloud(user_id,client_id,data)values($1,$2,$3)',[owner,client,{isRouteTagged:true,routeReleaseAmount:53}]);
 await db.query('insert into public.clients_cloud values($1,$2,$3)',[owner,client,{balance:53,savings:.34}]);
 const addBank=async(id,amount,at)=>db.query("insert into public.route_payment_reports(id,user_id,client_id,published_at,snapshot,status,method,amount,bank_amount,confirmed_bank_amount,confirmed_bank_received_amount,bank_confirmed_visually_at,confirmed_at,reported_at)values($1,$2,$3,$4,$5,'confirmed','bank',$6,$6,$6,$6,$7,$7,$7)",[id,owner,client,pub,item,amount,at]);
 await addBank(originalReport,36.34,visual);
 await db.exec('set role authenticated');
 const reviews=async()=>(await db.query('select public.read_cxc_v21_route_payment_reviews($1)as rows',[owner])).rows[0].rows;
 const resolve=async args=>(await db.query('select public.resolve_cxc_v21_route_payment_review($1,$2,$3,$4,$5,$6,$7,$8)as result',
  [owner,args.p_client_id,args.p_published_at,args.p_source_key,args.p_route_version,args.p_action,args.p_note,args.p_remaining_amount])).rows[0].result;
 const first=(await reviews())[0];assert.equal(first.rentPaidToday,36);
 await resolve({p_client_id:client,p_published_at:pub,p_source_key:first.sourceKey,p_route_version:first.routeVersion,p_action:'keep',p_note:'',p_remaining_amount:null});
 await db.exec('reset role');
 const addReceipt=async(id,received,rent)=>{
  const savings=Math.round((received-Math.trunc(received))*100)/100,other=Math.round((received-rent-savings)*100)/100;
  return db.query('insert into public.payments_cloud(user_id,id,data)values($1,$2,$3)',[owner,id,
   {id,clientId:client,clientUnit:'C34',clientName:'Cliente de prueba',receiptNumber:id,paymentMethod:'ACH Xpress',amountReceived:received,appliedToRent:rent,centavosAhorro:savings,
    otherChargesApplied:other>0?[{id:'collision',label:'COLISION',amount:other}]:[],dateApplied:day,createdAt:new Date().toISOString()}]);
 };
 await addReceipt('settled-c34',36.34,34);
 await db.query('update public.route_payment_reports set bank_settled_payment_id=$1,bank_settled_at=clock_timestamp() where id=$2',['settled-c34',originalReport]);
 await db.exec('set role authenticated');assert.deepEqual(await reviews(),[],'Issuing the original receipt must not reopen CxC');
 const financial=async()=>({payments:(await db.query('select id,data from public.payments_cloud order by id')).rows,clients:(await db.query('select * from public.clients_cloud')).rows,reports:(await db.query('select * from public.route_payment_reports order by id')).rows});
 const paymentData=async()=>(await db.query('select data from public.payments_cloud order by id')).rows.map(r=>r.data);
 const fixture=`
 import React,{useState}from'react';import{createRoot}from'react-dom/client';import Route from './src/pages/RouteSearchPage';import Legacy from './src/pages/RouteSearchLegacyPage';
 import AppNavigation from './src/app/AppNavigation';import{useRouteMenuAlerts}from'./src/app/useRouteMenuAlerts';import{RoutePaymentReviewGate}from'./src/pages/receivablesV21/RoutePaymentReviewGate';import './src/styles.css';
 window.instanceToken=crypto.randomUUID();
 function Viewer(){const[payments,setPayments]=useState(${JSON.stringify(await paymentData())});window.setPayments=setPayments;const count=useRouteMenuAlerts('${owner}',true,payments);const Page=location.search.includes('legacy')?Legacy:Route;
 return <><AppNavigation page='route_search' canViewRouteSearch canViewLeads={false} canViewClients={false} canViewPayments={false} canViewReceivables={false} canViewIncidents={false} canViewControlUnits={false} canViewSettings={false} routeAlertCount={count} syncStatus='ok' syncErrorMessage='' lastSyncAt='' canSignOut={false} onPageChange={()=>{}} onSignOut={()=>{}}/>
 <main className='page'><Page isAdmin currentUserId='admin' dataOwnerUserId='${owner}' clients={[]} payments={payments} readOnly={false} canRemoveFromRoute/></main></>}
 function Collector(){return <RoutePaymentReviewGate owner='${owner}' identity='${ambar}' scope='ambar' config={${JSON.stringify(config)}} admin={false}><p>Cartera disponible</p></RoutePaymentReviewGate>}
 createRoot(document.getElementById('root')).render(location.search.includes('collector')?<Collector/>:<Viewer/>);`;
 const built=await build({stdin:{contents:fixture,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,outdir:'virtual',format:'iife',jsx:'automatic',loader:{'.svg':'dataurl','.png':'dataurl'},define:{'import.meta.env':'{"PROD":true,"DEV":false}'},
  plugins:[{name:'local-db-transport',setup(b){b.onResolve({filter:/lib\/supabase$/},()=>({path:'client',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({resolveDir:process.cwd(),contents:`
   import{createClient}from'@supabase/supabase-js';export const supabaseUrl='https://cycle-db.invalid';export const supabase=createClient(supabaseUrl,'synthetic',{auth:{persistSession:false,autoRefreshToken:false}});export const isSupabaseConfigured=true;export const createEphemeralSupabaseClient=()=>supabase;
   window.channels=[];window.emit=(table,payload={})=>{for(const c of window.channels)for(const h of c.handlers)if(h.table===table)h.fn(payload)};
   supabase.channel=()=>{const c={handlers:[],on(_type,filter,fn){this.handlers.push({...filter,fn});return this},subscribe(fn){window.channels.push(this);if(fn)queueMicrotask(()=>fn('SUBSCRIBED'));return this}};return c};supabase.removeChannel=async c=>{window.channels=window.channels.filter(x=>x!==c)};
  `}))}}]});
 const js=built.outputFiles.find(x=>x.path.endsWith('.js')).text,css=built.outputFiles.find(x=>x.path.endsWith('.css')).text;
 const html='<style>'+css+'</style><div id="root"></div><script>'+js.replaceAll('</script','<\\/script')+'</script>';
 browser=await chromium.launch();const context=await browser.newContext({viewport:{width:1280,height:900}}),errors=[],external=[];
 const transport=async route=>{
  requests++;const req=route.request(),url=new URL(req.url());
  if(url.origin==='http://127.0.0.1:5199')return route.fulfill({contentType:'text/html',body:html});
  if(url.hostname!=='cycle-db.invalid'){external.push(req.url());return route.abort()}
  if(url.pathname.endsWith('/rpc/read_cxc_v21_route_payment_reviews'))return route.fulfill({json:await reviews()});
  if(url.pathname.endsWith('/rpc/resolve_cxc_v21_route_payment_review')){
   if(failNext){failNext=false;return route.fulfill({status:409,json:{message:'Fallo de prueba: decisión sin guardar'}})}
   const result=await resolve(req.postDataJSON());saves++;
   if(!loseNextDecisionEvent)await Promise.all(routeViewers.map(page=>page.evaluate(()=>window.emit('cxc_v21_route_payment_decisions'))));
   return route.fulfill({json:result});
  }
  assert.equal(req.method(),'GET','No other write is permitted');
  if(url.pathname.endsWith('/active_route_items_cloud'))return route.fulfill({json:(await db.query('select * from public.active_route_items_cloud')).rows});
  if(url.pathname.endsWith('/route_payment_reports')){
   let rows=(await db.query('select * from public.route_payment_reports order by reported_at desc')).rows;
   if(url.searchParams.get('status')==='eq.review')rows=rows.filter(r=>r.status==='review');
   const filter=url.searchParams.get('or');
   if(filter){const cutoff=filter.match(/bank_confirmed_visually_at\.gte\.([^,)]+)/)?.[1];
    rows=rows.filter(r=>r.status==='review'||r.bank_confirmed_visually_at&&(!r.bank_settled_payment_id||cutoff&&Date.parse(r.bank_confirmed_visually_at)>=Date.parse(cutoff)));}
   return route.fulfill({json:rows});
  }
  if(['/route_capture_events','/route_runs','/notified_payments_cloud','/user_profiles'].some(x=>url.pathname.endsWith(x)))return route.fulfill({json:[]});
  throw Error('Unexpected request '+url.pathname);
 };
 await context.route('**/*',transport);
 const collectorContext=await browser.newContext({viewport:{width:1280,height:900}});await collectorContext.route('**/*',transport);
 const viewers=[await context.newPage(),await context.newPage()],collector=await collectorContext.newPage(),all=[...viewers,collector],tokens=[];
 routeViewers=viewers;
 debugPages=all;
 for(const page of all){page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);await page.clock.install({time:now});}
 await viewers[0].goto('http://127.0.0.1:5199/');await viewers[1].goto('http://127.0.0.1:5199/?legacy');await collector.goto('http://127.0.0.1:5199/?collector');
 for(const page of all)tokens.push(await page.evaluate(()=>window.instanceToken));
 const tab=(page,name,n)=>page.getByRole('button',{name:name+' ('+n+')',exact:true});
 const badge=page=>page.locator('.app-nav-tabs .nav-tab[href="/ruta-en-calle"] .nav-tab-badge');
 const card=page=>page.locator('.route-collection-card').filter({has:page.getByRole('heading',{name:/^C34/})});
 const dialog=collector.getByRole('dialog',{name:'Revisar pagos confirmados de tu cartera'});
 const assertPending=async()=>{for(const page of viewers){await tab(page,'Pagos por revisar',1).click();await badge(page).getByText('1',{exact:true}).waitFor();await card(page).waitFor();}await dialog.getByRole('heading',{name:'C34 Cliente de prueba'}).waitFor();};
 const assertCleared=async(remaining,removed=false)=>{
  await dialog.waitFor({state:'detached'});await collector.getByText('Cartera disponible',{exact:true}).waitFor();
  for(const page of viewers){await tab(page,'Pagos por revisar',0).waitFor();await badge(page).waitFor({state:'detached'});
   await tab(page,'Trabajo',removed?0:1).click();if(removed)await card(page).waitFor({state:'detached'});else await card(page).getByText('$'+remaining.toFixed(2),{exact:true}).waitFor();}
  assert.deepEqual(await reviews(),[]);
 };
 await assertCleared(19);
 const emit=async table=>{const data=await paymentData();for(const page of viewers)await page.evaluate(({table,data})=>{window.setPayments(data);window.emit(table)},{table,data});await collector.evaluate(table=>window.emit(table),table);};
 for(const cycle of [{amount:2,action:'keep',label:'Debe pagar más',remaining:17},{amount:2,rent:0,action:'keep',label:'Debe pagar más',remaining:17},{amount:3,action:'edit',label:'Editar instrucciones y monto',remaining:8},{amount:1.34,bank:true,action:'remove',label:'Sacar de ruta',remaining:0}]){
  await db.exec('reset role');
  if(cycle.bank)await addBank(newReport,cycle.amount,new Date().toISOString());else await addReceipt('new-'+results.length+'-'+cycle.action,cycle.amount,cycle.rent??cycle.amount);
  await db.exec('set role authenticated');
  const pending=await reviews();assert.equal(pending.length,1);assert.equal(pending[0].unitId,'C34');assert.equal(pending[0].confirmedAmount,cycle.amount);
  await emit(cycle.bank?'route_payment_reports':'payments_cloud');await assertPending();
  const before=await financial();await dialog.getByRole('button',{name:cycle.label,exact:true}).click();
  if(cycle.action==='edit')await dialog.getByLabel('Nuevo monto que falta cobrar en ruta',{exact:true}).fill('8');
  const submit=dialog.getByRole('button',{name:'Guardar decisión y continuar',exact:true});
  if(cycle.action==='keep'&&cycle.rent!==0){failNext=true;await submit.click();await dialog.getByRole('alert').waitFor();for(const page of viewers)assert.equal(await badge(page).innerText(),'1');}
  loseNextDecisionEvent=cycle.action==='edit';
  await submit.click();
  if(loseNextDecisionEvent){await dialog.waitFor({state:'detached'});for(const page of viewers)await page.clock.runFor(15_100);}
  await assertCleared(cycle.remaining,cycle.action==='remove');
  loseNextDecisionEvent=false;
  assert.deepEqual(await financial(),before,'The decision must preserve the payment records, client balances and bank reports');
  for(const page of viewers)await page.clock.runFor(15_100);
  await assertCleared(cycle.remaining,cycle.action==='remove');
  results.push({payment:cycle.amount,rent:cycle.rent??(cycle.bank?1:cycle.amount),method:cycle.bank?'bank confirmation':'receipt',decision:cycle.action,routePending:'1 → 0',sidebar:'1 → 0',remaining:cycle.remaining,delivery:cycle.action==='edit'?'15-second lost-event recovery':'realtime',noReload:true});
 }
 for(let i=0;i<all.length;i++)assert.equal(await all[i].evaluate(()=>window.instanceToken),tokens[i],'No page was reloaded');
 assert.equal(saves,4);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 const sqlFingerprints=(await db.query("select proname as name,md5(prosrc)as hash from pg_proc where pronamespace='public'::regnamespace and proname in('read_cxc_v21_route_payment_reviews','resolve_cxc_v21_route_payment_review','cxc_v21_route_payment_snapshot','cxc_v21_route_review_amounts')order by proname")).rows;
 await fs.mkdir('artifacts',{recursive:true});const report={passed:true,productionPaymentsCreated:0,database:'isolated PGlite',collector:'Ambar portfolio A/C',differentBrowserSessions:true,sqlAndForm:true,viewers:['Ruta en calle','embedded Route'],failedSaveRetainsPending:true,results,sqlFingerprints,requests};
 await fs.writeFile('artifacts/c34-payment-decision-cycle.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
} catch(error){for(const page of debugPages)console.log(JSON.stringify({url:page.url(),body:(await page.locator('body').innerText()).slice(0,1800)}));throw error;}
finally {await browser?.close();await db.close();}
