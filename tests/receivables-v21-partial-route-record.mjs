import assert from 'node:assert/strict';
import {build} from 'esbuild';

const bundle=await build({stdin:{contents:`export {saveProtectedManagement} from './src/pages/receivablesV21/managementActivityData';export {parseCollectionStatusMapFromStorage} from './src/pages/receivablesV21/receivablesPageRules';`,resolveDir:process.cwd()},bundle:true,write:false,format:'esm',platform:'node',plugins:[{name:'partial-record-fixture',setup(b){
 b.onResolve({filter:/cloudClient$/},()=>({path:'client',namespace:'fixture'}));
 b.onResolve({filter:/cloudData$/},()=>({path:'rows',namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:path==='client'?'export const getCloudClient=()=>globalThis.activityClient':'export const cloudDailyContactAttemptFromRow=row=>row;'}));
}}]});
const {saveProtectedManagement,parseCollectionStatusMapFromStorage:parse}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const stamp='2026-12-26T22:53:06.788Z',now='2026-12-27T03:42:00.000Z';
const partial={updatedAt:stamp,routeUrgency:'normal',isRouteTagged:false,contactOutcomes:[],managementComment:'',supportNoteUpdatedAt:stamp};
const preparation={updatedAt:now,routeUrgency:'very_urgent',isRouteTagged:true,routeTaggedAt:now,managementType:'cobrar_o_quitar',routeAssignment:'PTY',managementAmount:44,managementComment:'',routeReleaseAmount:44,managementUpdatedAt:now,routeReleaseUpdatedAt:now,routeUrgencyUpdatedAt:now,routeAssignmentUpdatedAt:now};
assert.equal(parse(JSON.stringify({C54:partial})).C54?.status,'unassigned','A saved route-removal record must remain readable without status');
assert.equal(parse(JSON.stringify({C43:preparation})).C43?.status,'pending','A confirmed active preparation must remain tagged after reload/realtime');
assert.equal(parse(JSON.stringify({C43:preparation})).C43.isRouteTagged,true);
for(const fields of [{managementComment:''},{routeUrgency:'normal'},{routeTaggedAt:stamp},{supportNoteUpdatedAt:stamp},{operationalReviewedAt:stamp},{supportNote:'Nota guardada'},{contactTime:'6:30 PM'},{paymentPromiseDate:'2026-12-28'}]){
 const parsed=parse(JSON.stringify({partial:{updatedAt:stamp,...fields}})).partial;
 assert.equal(parsed?.status,'unassigned','Other confirmed partial management fields must survive the next read');
 for(const [key,value]of Object.entries(fields))assert.equal(parsed[key],value);
}
for(const value of [null,[],{updatedAt:stamp},{...partial,status:'invalid'}])assert.deepEqual(parse(JSON.stringify({invalid:value})),{},'Malformed records and explicit invalid statuses remain excluded');
for(const [actionType,status]of [['cobrar','reminder'],['quitarOCobrar','call_later']])assert.equal(parse(JSON.stringify({legacy:{...partial,actionType}})).legacy.status,status);

for(const [actor,id]of [['ambar','A04'],['jose','B04'],['yomira','C54']]){
 let current={...partial,untouchedAudit:'preserve'},calls=[];
 globalThis.activityClient={from(table){assert.equal(table,'street_management_items_cloud');const q={select(){return q},eq(){return q},in(){return q},abortSignal(){return Promise.resolve({data:[{client_id:id,data:structuredClone(current)}],error:null})}};return q},rpc(name,args){calls.push(structuredClone(args));assert.equal(name,'save_cxc_v21_management_and_publish_route');return{abortSignal(){current=structuredClone(args.p_changes[0].data);return Promise.resolve({data:{client_id:id,data:args.p_item},error:null})}}}};
 const previous=parse(JSON.stringify({[id]:current})),desired={...previous[id],...preparation,status:'pending',routeReleaseAmount:74,managementAmount:74};
 const result=await saveProtectedManagement({owner:'owner',portfolio:actor,session:'isolated',generation:{all:0,scope:10}},previous,{[id]:desired},{item:{clientId:id,unitId:id,releaseAmount:74},expectedUpdatedAt:now});
 assert.equal(calls.length,1,'One confirmation makes one atomic save');
 assert.deepEqual(calls[0].p_changes[0].expected,{...partial,untouchedAudit:'preserve'},'CAS uses the exact original JSON');
 assert.equal(current.status,'pending','The saved route always includes a readable collection status');
 assert.equal(current.untouchedAudit,'preserve');assert.equal(result.applied[id].isRouteTagged,true);
 assert.equal(parse(JSON.stringify({[id]:current}))[id].routeReleaseAmount,74);
 const beforeConflict=calls.length,stale=parse(JSON.stringify({[id]:current}));current={...current,routeAssignment:'WC'};
 await assert.rejects(saveProtectedManagement({owner:'owner',portfolio:actor,session:'isolated',generation:{all:0,scope:10}},stale,{[id]:{...stale[id],routeAssignment:'CL'}}),e=>e.code==='CXC_WRITE_CONFLICT');
 assert.equal(calls.length,beforeConflict,'A real concurrent route edit cannot be overwritten');
 console.log('PASS '+actor+': partial record, first atomic publication, exact CAS, canonical status, preserved fields and real-conflict rejection');
}

// A note edit that leaves the inferred status unchanged must also make the
// stored top-level record complete, without writing unchanged default fields.
let saved;
globalThis.activityClient={from(){const q={select(){return q},eq(){return q},in(){return q},abortSignal(){return Promise.resolve({data:[{client_id:'C54',data:partial}],error:null})}};return q},rpc(name,args){assert.equal(name,'save_cxc_v21_management_protected');saved=args.p_changes[0].data;return{abortSignal(){return Promise.resolve({error:null})}}}};
const previous=parse(JSON.stringify({C54:partial}));
await saveProtectedManagement({owner:'owner',portfolio:'yomira',session:'isolated',generation:{all:0,scope:10}},previous,{C54:{...previous.C54,supportNote:'Nota conservada',supportNoteUpdatedAt:now,updatedAt:now}});
assert.equal(saved.status,'unassigned');assert.equal(saved.supportNote,'Nota conservada');assert.equal(Object.hasOwn(saved,'comment'),false);
console.log('PASS unchanged inferred status is materialized on the next protected save; no remote requests');
