import assert from 'node:assert/strict';
import {build}from'esbuild';import{chromium}from'playwright';
const env={DEV:false,PROD:true,VITE_SUPABASE_URL:'https://review-fixture.supabase.co',VITE_SUPABASE_ANON_KEY:'public-fixture-key'};
const bundle=await build({stdin:{contents:`import * as api from './src/pages/receivablesV21/routePaymentReviewData';window.api=api;`,resolveDir:process.cwd()},bundle:true,write:false,format:'iife',define:{'import.meta.env':JSON.stringify(env)}});
const row={clientId:'client-A03',unitId:'A03',name:'Cliente A03',publishedAt:'2026-12-10T10:00:00Z',routeVersion:'v1',sourceKey:'source1',confirmedAmount:30,lastConfirmedAt:'2026-12-10T11:00:00Z',rentPaidToday:28,releaseAmount:100,remainingAmount:72,instructions:'Cobrar lo pendiente',hasUnconfirmedPart:false};
const browser=await chromium.launch();
try{
 const page=await browser.newPage();const calls=[],unexpected=[],errors=[];let mode='ok';page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>{const u=new URL(r.request().url());if(u.pathname==='/adapter')return r.fulfill({contentType:'text/html',body:'<script>'+bundle.outputFiles[0].text.replaceAll('</script','<\\/script')+'</script>'});
 if(u.hostname==='review-fixture.supabase.co'&&u.pathname.startsWith('/rest/v1/rpc/')){const name=u.pathname.split('/').pop(),body=r.request().postDataJSON();calls.push({name,body});
 const data=name==='read_cxc_v21_route_payment_reviews'?[row]:mode==='badAck'?{savedAt:'now'}:mode==='stale'?{code:'40001',message:'El pago o la ruta cambió'}:{action:body.p_action,clientId:body.p_client_id,publishedAt:body.p_published_at,savedAt:'2026-12-10T12:00:00Z'};
 return r.fulfill({status:mode==='stale'?409:200,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(data)});}
 unexpected.push(r.request().url());return r.abort();});
 await page.goto('http://127.0.0.1:5174/adapter');
 const read=await page.evaluate(()=>window.api.readRoutePaymentReviews('owner',new AbortController().signal));assert.deepEqual(read,[row]);
 const save=decision=>page.evaluate(async({review,decision})=>{try{await window.api.saveRoutePaymentDecision('owner',review,decision);return{ok:true};}catch(e){return{ok:false,message:e.message,code:e.code};}},{review:row,decision});
 assert.deepEqual(await save({action:'edit',note:'  Cobrar 45 adicionales  ',remainingAmount:45}),{ok:true});
 assert.deepEqual(calls.at(-1),{name:'resolve_cxc_v21_route_payment_review',body:{p_user_id:'owner',p_client_id:row.clientId,p_published_at:row.publishedAt,p_source_key:'source1',p_route_version:'v1',p_action:'edit',p_note:'Cobrar 45 adicionales',p_remaining_amount:45}});
 for(const action of['keep','remove'])for(const note of['Decisión confirmada','  ']){assert((await save({action,note})).ok);assert.equal(calls.at(-1).body.p_remaining_amount,null);assert.equal(calls.at(-1).body.p_note,note.trim());}
 assert((await save({action:'edit',note:'',remainingAmount:45})).ok);assert.equal(calls.at(-1).body.p_note,'');
 const before=calls.length;assert.equal((await save({action:'edit',note:'Cambio inválido',remainingAmount:-1})).ok,false);assert.equal(calls.length,before,'Reject invalid amounts before writing');
 mode='badAck';assert.equal((await save({action:'keep',note:'Mantener'})).ok,false,'An incomplete response cannot unlock the modal');
 mode='stale';const stale=await save({action:'remove',note:'Retirar'});assert.equal(stale.ok,false);assert.equal(stale.code,'40001');
 assert.equal(await page.evaluate(()=>localStorage.length),0,'Production decisions never use the local copy, even on localhost');
 assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);
 console.log('PASS production adapter: actual Supabase RPC transport, owner/version/source, three decisions, net remaining amount, explicit acknowledgement, conflict rejection and zero local copy or real requests.');
}finally{await browser.close();}
