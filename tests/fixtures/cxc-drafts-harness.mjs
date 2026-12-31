import path from 'node:path';import {build} from 'esbuild';
export const draftActors={jose:'33333333-3333-4333-8333-333333333333',ambar:'44444444-4444-4444-8444-444444444444',yomira:'55555555-5555-4555-8555-555555555555'};
export async function createDraftHarness({realManagement=false,sundayReservations=false,allDue=false,freeReview=false,strictMode=false,allPortfolios=false,dailyStart=false}={}){
 const groups=allPortfolios?['A','B','C','D','E','T']:['A','B'];
 const contents=`import React from'react';import{createRoot}from'react-dom/client';import Page from'./src/pages/ReceivablesV21Page';import{useAccountManagementDraftBackup}from'./src/pages/receivablesV21/managementDraftBackup';import'./src/styles.css';
 const params=new URLSearchParams(location.search),actorName=params.get('actor')??'jose',actor=actorName==='ambar'?'${draftActors.ambar}':actorName==='yomira'?'${draftActors.yomira}':'${draftActors.jose}';window.fixtureActor=actor;
 window.config={version:1,collectors:[{id:'jose',name:'José',userId:'${draftActors.jose}',groups:['B','D'],emails:[]},{id:'ambar',name:'Ambar',userId:'${draftActors.ambar}',groups:${JSON.stringify(allPortfolios?['A','T']:['A','C'])},emails:[]},...(${sundayReservations}?[{id:'yomira',name:'Yomira',userId:'${draftActors.yomira}',groups:${JSON.stringify(allPortfolios?['C','E']:['E','T'])},emails:[]}]:[])]};
 const clients=${JSON.stringify(groups)}.flatMap(group=>Array.from({length:9},(_,i)=>{const unitId=group+String(i+1).padStart(2,'0');return{id:unitId==='B07'&&params.has('rekey')?'new-B07-client':unitId,unitId,name:'Cliente '+unitId,status:${freeReview}&&unitId==='B03'?'libre':'activo',frequency:'monthly',rentAmount:100,balance:${allDue}||unitId==='B04'?100:0,advanceBalance:0,savings:0,otherCharges:[],installmentsAgreed:12,installmentsIssued:6,installmentsPaid:${allDue}||unitId==='B04'?5:6,installmentsRemaining:unitId==='B04'?7:6,createdAt:'2026-01-01T12:00:00Z'}}));
 function BackupOnly(){useAccountManagementDraftBackup('owner',actor,!params.has('readonly'));return <p>Otra pantalla de la aplicación</p>}
 const fixtureRoot=createRoot(document.getElementById('root'));window.fixtureUnmount=()=>fixtureRoot.unmount();
 const fixtureView=params.has('backupOnly')?<BackupOnly/>:<div className='cxc-v21-production'><Page requireDailyManagementStart={${dailyStart}} dataOwnerUserId='owner' readOnly={params.has('readonly')} clients={clients} payments={[]} routePermissions={{currentUserId:actor,isAdmin:params.has('admin')}} lateFeeSettings={{active:false,dailyAmount:0,chargeLabel:'Mora',selectedUnits:[]}}/></div>;
 fixtureRoot.render(${strictMode?'<React.StrictMode>{fixtureView}</React.StrictMode>':'fixtureView'});`;
 const bundle=await build({stdin:{contents,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,outdir:'virtual',format:'iife',jsx:'automatic',define:{'import.meta.env':'{"PROD":true,"DEV":false}'},loader:{'.png':'dataurl','.svg':'dataurl'},plugins:[{name:'draft-fixture',setup(b){
  b.onResolve({filter:/navigationCloudData$/},()=>({path:'navigation',namespace:'fixture'}));b.onResolve({filter:/RoutePaymentReviewGate$/},()=>({path:'gate',namespace:'fixture'}));b.onResolve({filter:/managementActivityData$/},()=>({path:'activity',namespace:'fixture'}));b.onResolve({filter:/cloudData$/},()=>({path:'data',namespace:'fixture'}));b.onResolve({filter:/cloudClient$/},()=>({path:'client',namespace:'fixture'}));b.onResolve({filter:/useCollectorPortfolios$/},()=>({path:'portfolios',namespace:'fixture'}));b.onResolve({filter:/lib\/supabase$/},()=>({path:'supabase',namespace:'fixture'}));
  b.onLoad({filter:/.*/,namespace:'fixture'},({path:p})=>({resolveDir:process.cwd(),contents:p==='navigation'?`
   async function call(kind,payload,signal){const r=await fetch('/fixture/nav/'+kind,{method:'POST',body:JSON.stringify(payload),signal});return r.json()}
   export const readNavigation=(context,signal)=>call('read',{context},signal);export const saveNavigation=(context,key,value,revision)=>call('save',{context,key,value,revision});export const completeNavigation=(context,completion)=>call('complete',{context,completion});
  `:p==='gate'?`export function RoutePaymentReviewGate({children}){return children}`:p==='portfolios'?`export function useCollectorPortfolios(){return{data:window.config,revision:1,status:'ready',mode:'cloud'}}`:p==='supabase'?`
   export const supabaseUrl='https://fixture.supabase.co',supabaseAnonKey='fixture',isSupabaseConfigured=true;export const createEphemeralSupabaseClient=()=>null;
   export const supabase={rpc(name,args){if(name!=='publish_prepared_route_item_with_confirmation')throw Error('Unexpected mutation '+name);return{abortSignal(signal){return fetch('/fixture/publication',{method:'POST',body:JSON.stringify(args),signal}).then(async r=>({data:await r.json(),error:null}))}}},channel(){const c={on(event,filter,callback){(window.fixtureSignals??=[]).push({table:filter.table,callback});return c},subscribe(){return c}};return c},removeChannel(){return Promise.resolve()}};
  `:p==='activity'?`
   export const OTHER_MANAGEMENT='Hay una gestión en curso en otro equipo. Espera a que termine y guarde sus cambios para limpiar.';
   async function call(kind,body){const r=await fetch('/fixture/'+kind,{method:'POST',body:JSON.stringify(body)}),v=await r.json();if(!r.ok)throw v;return v}
   export const updateManagementActivity=(owner,portfolio,session,active,generation)=>call('activity',{owner,portfolio,session,active,generation});
   ${realManagement ? `export {saveProtectedManagement} from ${JSON.stringify(path.resolve('src/pages/receivablesV21/managementActivityData.ts'))};` : `export const saveProtectedManagement=async(session,previous,next)=>({applied:await call('management',{session,previous,next})});`}
   ${realManagement ? `export {saveProtectedContact} from ${JSON.stringify(path.resolve('src/pages/receivablesV21/managementActivityData.ts'))};` : `export const saveProtectedContact=(session,clientId,date,shift,result,expected)=>call('contact',{session,clientId,date,shift,result,expected});`}
  `:p==='data'?`
   export * from ${JSON.stringify(path.resolve('src/cloudData.ts'))};export async function loadControlUnits(){return []}export const loadCloudStreetManagement=()=>fetch('/fixture/records').then(r=>r.json());export const loadCloudDailyContactAttempts=()=>fetch('/fixture/contacts').then(r=>r.json());export const loadCloudActiveRouteItems=()=>fetch('/fixture/routes').then(r=>r.json());export async function loadCloudCollectionClosures(){return {}}export async function loadCloudLatestPaymentsForReceivableTargets(){return []}export async function syncCloudStreetManagementDelta(){throw Error('Unguarded management write')}
  `:`
   export{PAGE_SIZE,withCloudRetry,dedupeLoad,hasRowChanged}from ${JSON.stringify(path.resolve('src/cloud/cloudClient.ts'))};
   export function getCloudClient(){return{rpc(name,args){if(name==='read_cxc_v21_payment_snapshot')return{abortSignal(){return Promise.resolve({data:{version:1,owner:args.p_user_id,dateFrom:args.p_date_from,dateTo:args.p_today,commitments:args.p_commitments,payments:[],total:0},error:null})}};
    if(name==='read_payment_history_page')return{abortSignal(){return Promise.resolve({data:{payments:[],total:0},error:null})}};
    if(name==='clear_cxc_v21_portfolio_management_protected')return fetch('/fixture/rpc/'+name,{method:'POST',body:JSON.stringify(args)}).then(async r=>{const v=await r.json();return r.ok?{data:v,error:null}:{data:null,error:v}});
    if(['read_cxc_v21_daily_start','start_cxc_v21_collection_day','prepare_cxc_v21_management_session','read_cxc_sunday_unit_reservations','update_cxc_sunday_unit_reservation','advance_cxc_sunday_unit_reservation','read_cxc_v21_management_drafts','save_cxc_v21_management_draft'].includes(name))return{abortSignal(signal){return fetch('/fixture/rpc/'+name,{method:'POST',body:JSON.stringify(name.includes('sunday_unit_reservation')||name==='prepare_cxc_v21_management_session'?{...args,__actor:window.fixtureActor}:args),signal}).then(async r=>{const v=await r.json();return r.ok?{data:v,error:null}:{data:null,error:v}})}};
    if(name==='save_cxc_v21_contact_checked')return{abortSignal(signal){return fetch('/fixture/protected-contact',{method:'POST',body:JSON.stringify(args),signal}).then(async r=>{const v=await r.json();return r.ok?{data:v,error:null}:{data:null,error:v}})}};
    if(['save_cxc_v21_management_protected','save_cxc_v21_management_and_publish_route','save_cxc_v21_management_and_publish_routes'].includes(name))return{abortSignal(signal){return fetch('/fixture/protected-management',{method:'POST',body:JSON.stringify(args),signal}).then(async r=>{const v=await r.json();return r.ok?{data:v,error:null}:{data:null,error:v}})}};
    throw Error('Unexpected RPC '+name)},from(table){if(table!=='street_management_items_cloud')throw Error('Unexpected table '+table);const q={select(){return q},eq(){return q},in(key,ids){q.ids=ids;return q},abortSignal(signal){return fetch('/fixture/management-read',{method:'POST',body:JSON.stringify({ids:q.ids}),signal}).then(async r=>({data:await r.json(),error:null}))}};return q}}}
  `}));
 }}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text,html='<meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style><div id="root"></div><script>'+js.replaceAll('</script','<\\/script')+'</script>';
 const state={drafts:new Map(),preferences:new Map(),sessions:new Map(),records:{},generation:{all:0,scope:0},holdManagement:false,heldManagement:[],holdContacts:false,heldContacts:[],draftsOffline:false,managementWrites:[],publications:[],contacts:[],contactRows:new Map(),backupWrites:0,forbidden:[],errors:[],leases:new Map(),reservationNow:Date.parse('2026-12-20T15:00:00Z'),reservationOffline:false,reservationCalls:[],holdReservationClaims:false,heldReservationClaims:[],advanceCalls:[],holdAdvance:false,heldAdvance:[],loseAdvanceResponse:false};
 const stamp='2026-12-18T12:00:00Z';for(const group of groups)for(let i=1;i<=9;i++)state.records[group+String(i).padStart(2,'0')]={status:'contacted',updatedAt:stamp,comment:'',supportNote:'Inicio',dailyContactAttemptsByDate:{'2026-12-18':{morning:{result:'contacted',updatedAt:stamp}}}};
 state.lifecycle=new Map();state.preparations=[];state.prepareOffline=false;state.losePrepareResponse=false;
 state.routeRows=[];
 const prefix=c=>JSON.stringify([c.owner,c.actor,c.portfolio]);
 async function attach(context){
  context.on('page',p=>p.on('pageerror',e=>state.errors.push(e.message)));
  await context.route('**/*',async route=>{const url=new URL(route.request().url());if(url.pathname==='/draft-test')return route.fulfill({contentType:'text/html',body:html});
   if(url.pathname==='/fixture/records')return route.fulfill({json:state.records});if(!url.pathname.startsWith('/fixture/')){state.forbidden.push(url.href);return route.abort()}
   if(url.pathname==='/fixture/contacts')return route.fulfill({json:[...state.contactRows.values()]});
   if(url.pathname==='/fixture/routes')return route.fulfill({json:state.routeRows});
   const p=route.request().postDataJSON();
   if(url.pathname==='/fixture/management-read')return route.fulfill({json:p.ids.filter(id=>state.records[id]).map(id=>({client_id:id,data:state.records[id]}))});
   if(url.pathname==='/fixture/protected-management'){
    state.managementWrites.push(structuredClone(p));
    if(state.holdManagement){state.heldManagement.push({p,route,protected:true});return;}
    for(const change of p.p_changes){
     if(JSON.stringify(change.expected)!==JSON.stringify(state.records[change.id]??null))return route.fulfill({status:409,json:{code:'40001',message:'La gestión cambió; reintenta el guardado.'}});
    }
    for(const change of p.p_changes){if(change.data===null)delete state.records[change.id];else state.records[change.id]=change.data;}
    if(p.p_routes){const rows=p.p_routes.map(preparation=>{state.publications.push({p_user_id:p.p_user_id,p_item:preparation.item,p_expected_updated_at:preparation.expectedUpdatedAt});return{client_id:preparation.item.clientId,data:preparation.item,in_custody:false,custody_since:null,custody_changed_at:null}});return route.fulfill({json:rows});}
    if(p.p_item){state.publications.push({p_user_id:p.p_user_id,p_item:p.p_item,p_expected_updated_at:p.p_expected_updated_at});return route.fulfill({json:{client_id:p.p_item.clientId,data:p.p_item,in_custody:false,custody_since:null,custody_changed_at:null}});}
    return route.fulfill({json:null});
   }
   if(url.pathname==='/fixture/publication'){
    state.publications.push(p);return route.fulfill({json:{client_id:p.p_item.clientId,data:p.p_item,in_custody:false,custody_since:null,custody_changed_at:null}});
   }
   if(url.pathname==='/fixture/activity'){
    if(p.active===true&&JSON.stringify(p.generation)!==JSON.stringify(state.generation))return route.fulfill({status:409,json:{code:'40001',message:'La gestión se reinició en otro equipo.'}});
    if(p.active!==null)state.sessions.set(p.session,{active:p.active,portfolio:p.portfolio});return route.fulfill({json:{blocked:[...state.sessions].some(([id,v])=>id!==p.session&&v.active&&v.portfolio===p.portfolio),generation:state.generation,expiresAt:p.active?new Date(Date.now()+120000).toISOString():null}});
   }
   if(url.pathname==='/fixture/management'){
    state.managementWrites.push(structuredClone(p));if(state.holdManagement){state.heldManagement.push({p,route});return;}
    for(const[id,value]of Object.entries(p.next))if(JSON.stringify(value)!==JSON.stringify(p.previous[id]))state.records[id]=value;
    return route.fulfill({json:Object.fromEntries(Object.keys(p.next).map(id=>[id,state.records[id]??null]))});
   }
   if(url.pathname==='/fixture/protected-contact'){
    state.contacts.push(p);if(state.holdContacts){state.heldContacts.push({p,route,protected:true});return;}
    const key=p.p_client_id+p.p_date+p.p_shift,old=state.contactRows.get(key);
    if(old&&old.result!==p.p_result&&(!p.p_expected||old.result!==p.p_expected.result||Date.parse(old.updatedAt)!==Date.parse(p.p_expected.updatedAt)))return route.fulfill({status:409,json:{code:'40001',message:'El check cambió en otra pestaña.'}});
    if(!old&&p.p_expected)return route.fulfill({status:409,json:{code:'40001',message:'El check cambió en otra pestaña.'}});
    const row=old?.result===p.p_result?old:{userId:p.p_user_id,clientId:p.p_client_id,contactDate:p.p_date,shift:p.p_shift,result:p.p_result,updatedAt:new Date().toISOString()};state.contactRows.set(key,row);
    return route.fulfill({json:{user_id:row.userId,client_id:row.clientId,contact_date:row.contactDate,shift:row.shift,result:row.result,updated_at:row.updatedAt}});
   }
   if(url.pathname==='/fixture/contact'){state.contacts.push(p);if(state.holdContacts){state.heldContacts.push({p,route});return;}const row={userId:'owner',clientId:p.clientId,contactDate:p.date,shift:p.shift,result:p.result,updatedAt:new Date().toISOString()};state.contactRows.set(p.clientId+p.date+p.shift,row);return route.fulfill({json:row})}
   if(url.pathname.startsWith('/fixture/nav/')){
    const c=p.context,keyPrefix=prefix(c);if(url.pathname.endsWith('/read'))return route.fulfill({json:[...state.preferences].filter(([key])=>key.startsWith(keyPrefix)).map(([,v])=>v)});
    if(url.pathname.endsWith('/complete')){for(const[key,value]of [['view',p.completion.view],[p.completion.key,p.completion.selection]]){const k=keyPrefix+key;state.preferences.set(k,{key,value,revision:(state.preferences.get(k)?.revision??0)+1})}return route.fulfill({json:{applied:true,rows:[...state.preferences].filter(([key])=>key.startsWith(keyPrefix)).map(([,v])=>v)}})}
    const k=keyPrefix+p.key,old=state.preferences.get(k);if((old?.revision??0)!==p.revision)return route.fulfill({json:{saved:false,row:old}});const row={key:p.key,value:p.value,revision:p.revision+1};state.preferences.set(k,row);return route.fulfill({json:{saved:true,row}});
   }
   if(url.pathname.startsWith('/fixture/rpc/')){
    if(url.pathname.endsWith('/prepare_cxc_v21_management_session')){
     state.preparations.push(structuredClone(p));
     if(state.prepareOffline)return route.fulfill({status:503,json:{code:'offline',message:'No se pudo preparar la gestión'}});
     const key=p.__actor+'|'+p.p_session_id,previous=state.lifecycle.get(key);
     if(previous?.epoch>p.p_epoch)return route.fulfill({status:409,json:{code:'55000',message:'La sesión se recuperó en otra pantalla'}});
     if(previous?.epoch!==p.p_epoch||previous.retired){
      state.lifecycle.set(key,{epoch:p.p_epoch,retired:false});
      for(const[unit,row]of state.leases)if(row.actor_id===p.__actor){
       const oldKey=row.actor_id+'|'+row.session_id;
       if(!state.lifecycle.has(oldKey))state.lifecycle.set(oldKey,{epoch:0,retired:true});
       if(row.session_id===p.p_session_id||state.lifecycle.get(oldKey).retired){state.leases.delete(unit);state.sessions.delete(row.session_id);}
      }
     }
     if(state.losePrepareResponse){state.losePrepareResponse=false;return route.fulfill({status:503,json:{code:'offline',message:'Se perdió la confirmación'}});}
     return route.fulfill({json:{prepared:true,epoch:p.p_epoch}});
    }
    if(url.pathname.endsWith('cxc_sunday_unit_reservations')||url.pathname.endsWith('cxc_sunday_unit_reservation')){
     state.reservationCalls.push(p);
     if(state.reservationOffline)return route.fulfill({status:503,json:{message:'Sin conexión para renovar la reserva',code:'offline'}});
     const now=state.reservationNow,serverNow=new Date(now).toISOString();
     if(url.pathname.endsWith('read_cxc_sunday_unit_reservations'))return route.fulfill({json:{serverNow,reservations:[...state.leases.values()].filter(row=>Date.parse(row.expires_at)>now)}});
     if(url.pathname.endsWith('advance_cxc_sunday_unit_reservation')){
      state.advanceCalls.push(structuredClone(p));
      const previous=[...state.leases.values()].find(row=>row.actor_id===p.__actor&&row.session_id===p.p_session_id&&Date.parse(row.expires_at)>now);
      let reservation=previous&&previous.lease_id!==p.p_previous_reservation_id&&p.p_candidate_client_ids.includes(previous.client_id)?previous:null;
      if(previous&&previous.lease_id!==p.p_previous_reservation_id&&!reservation)return route.fulfill({status:409,json:{code:'55P03',message:'Esta sesión ya está trabajando otro auto.'}});
      if(!reservation){
       for(const[key,row]of state.leases)if(row.actor_id===p.__actor&&row.session_id===p.p_session_id&&row.lease_id===p.p_previous_reservation_id)state.leases.delete(key);
       for(const client of p.p_candidate_client_ids){
        const key=client.toUpperCase(),held=state.leases.get(key);
        if(held&&Date.parse(held.expires_at)>now&&(held.actor_id!==p.__actor||held.session_id!==p.p_session_id))continue;
        const names={[draftActors.jose]:'José',[draftActors.ambar]:'Ambar',[draftActors.yomira]:'Yomira'};
        reservation={unit_key:key,client_id:client,actor_id:p.__actor,session_id:p.p_session_id,lease_id:crypto.randomUUID(),collector_name:names[p.__actor],expires_at:new Date(now+300000).toISOString()};state.leases.set(key,reservation);break;
       }
      }
      const result={status:reservation?'moved':'none',reservation,serverNow};
      if(state.holdAdvance){state.heldAdvance.push({route,result});return;}
      if(state.loseAdvanceResponse){state.loseAdvanceResponse=false;return route.fulfill({status:503,json:{message:'Se perdió la confirmación del avance',code:'offline'}});}
      return route.fulfill({json:result});
     }
     const key=p.p_client_id.toUpperCase(),old=state.leases.get(key),owned=old?.actor_id===p.__actor&&old?.session_id===p.p_session_id;
     let granted=false,reservation=old&&Date.parse(old.expires_at)>now?old:null;
     if(p.p_action==='release'){if(owned&&old.lease_id===p.p_reservation_id)state.leases.delete(key);reservation=null;}
     else if(p.p_action==='renew'){
      if(owned&&old.lease_id===p.p_reservation_id&&Date.parse(old.expires_at)>now){reservation={...old,expires_at:new Date(now+300000).toISOString()};state.leases.set(key,reservation);granted=true;}
     }else if(!reservation||owned){
      if([...state.leases.values()].some(row=>row.actor_id===p.__actor&&row.session_id===p.p_session_id&&row.unit_key!==key&&Date.parse(row.expires_at)>now))return route.fulfill({status:409,json:{code:'55P03',message:'Libera el auto anterior antes de reservar otro'}});
      const names={[draftActors.jose]:'José',[draftActors.ambar]:'Ambar',[draftActors.yomira]:'Yomira'};
      reservation={unit_key:key,client_id:p.p_client_id,actor_id:p.__actor,session_id:p.p_session_id,lease_id:owned&&reservation?old.lease_id:crypto.randomUUID(),collector_name:names[p.__actor],expires_at:new Date(now+300000).toISOString()};state.leases.set(key,reservation);granted=true;
     }
     const result={serverNow,granted,reservation};
     if(p.p_action==='claim'&&state.holdReservationClaims){state.heldReservationClaims.push({route,result});return;}
     return route.fulfill({json:result});
    }
    if(state.draftsOffline)return route.fulfill({status:503,json:{message:'Respaldo temporalmente sin conexión',code:'offline'}});
    if(url.pathname.endsWith('/read_cxc_v21_management_drafts'))return route.fulfill({json:[...state.drafts.values()].filter(v=>v.owner===p.p_user_id&&v.actor===p.p_actor_id&&v.portfolio===p.p_portfolio_id)});
    if(url.pathname.endsWith('/save_cxc_v21_management_draft')){
     state.backupWrites++;const k=JSON.stringify([p.p_user_id,p.p_actor_id,p.p_draft_id]),old=state.drafts.get(k),applied=!old||old.sequence<p.p_sequence;
     if(applied){state.drafts.set(k,{id:p.p_draft_id,owner:p.p_user_id,actor:p.p_actor_id,portfolio:p.p_portfolio_id,sequence:p.p_sequence,done:p.p_done,data:p.p_done?{}:p.p_data,updatedAt:new Date().toISOString()});if(p.p_done)for(const source of p.p_sources){const sk=JSON.stringify([p.p_user_id,p.p_actor_id,source.id]),row=state.drafts.get(sk);if(row?.sequence===source.sequence)state.drafts.set(sk,{...row,done:true,data:{}})}}
     return route.fulfill({json:{applied,row:state.drafts.get(k)}});
    }
   }
   state.forbidden.push(url.href);return route.abort();
  });
 }
 return{state,attach};
}
