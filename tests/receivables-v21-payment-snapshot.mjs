import assert from 'node:assert/strict';
import { build } from 'esbuild';

const built = await build({entryPoints:['src/pages/receivablesV21/paymentSnapshotData.ts'],bundle:true,write:false,platform:'node',format:'esm',
  plugins:[{name:'controlled-api',setup(b){
    b.onResolve({filter:/cloudClient$/},()=>({path:'cloud',namespace:'fixture'}));
    b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export function getCloudClient(){return globalThis.snapshotClient}'}));
  }}]});
const {loadReceivablesPaymentSnapshot:load}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
const commitments=[{clientId:'monthly',from:'2026-11-20',to:'2026-12-06'}];
const payments=Array.from({length:1150},(_,i)=>({id:`payment-${i}`,clientId:`client-${i%470}`,dateApplied:'2026-12-12',amountReceived:35,appliedToRent:30,otherChargesApplied:[{label:'Cargo',amount:5}]}));
payments.push({id:'older',clientId:'monthly',dateApplied:'2026-11-25',amountReceived:20});
const response=()=>({version:1,owner:'owner',dateFrom:'2026-12-07',dateTo:'2026-12-12',commitments:[{to:'2026-12-06',from:'2026-11-20',clientId:'monthly'}],total:payments.length,payments});
let requests=[];
function api(handler){requests=[];globalThis.snapshotClient={rpc(name,args){requests.push({name,args});return{abortSignal(signal){return handler(name,args,signal)}}}};}
const read=signal=>load('owner','2026-12-07','2026-12-12',commitments,signal??new AbortController().signal);
api(()=>Promise.resolve({data:response(),error:null,status:200}));
assert.deepEqual(await read(),payments);
assert.equal(requests.length,1,'All 1151 weekly/older payments need one snapshot, not 12 pages plus per-client reads');
for(const patch of [{owner:'foreign'},{dateFrom:'2026-12-08'},{commitments:[]},{total:0},
  {total:2,payments:[payments[0],payments[0]]},{total:1,payments:[{...payments[0],dateApplied:'2026-11-01'}]},
  {total:1,payments:[{...payments[0],id:''}]}]){
  api(()=>Promise.resolve({data:{...response(),...patch},error:null,status:200}));
  await assert.rejects(read());assert.equal(requests.length,1);
}
api(()=>Promise.resolve({data:null,error:{code:'42501',message:'Access denied'},status:403}));
await assert.rejects(read(),e=>e.code==='42501');assert.equal(requests.length,1,'Permissions must never fall back or appear as zero payments');
api(()=>Promise.resolve(requests.length===1?{data:null,error:{code:'57014',message:'timeout'},status:500}:{data:response(),error:null,status:200}));
assert.deepEqual(await read(),payments);assert.equal(requests.length,2);

// A missing migration uses only the established authorized history RPC.
api((name,args)=>{
  if(name==='read_cxc_v21_payment_snapshot')return Promise.resolve({data:null,error:{code:'PGRST202',message:'Not installed'},status:404});
  assert.equal(name,'read_payment_history_page');
  const selected=payments.filter(p=>p.dateApplied>=args.p_filters.dateFrom&&p.dateApplied<=args.p_filters.dateTo&&(!args.p_filters.clientId||p.clientId===args.p_filters.clientId));
  return Promise.resolve({data:{payments:selected.slice(args.p_offset,args.p_offset+args.p_limit),total:selected.length},error:null,status:200});
});
assert.deepEqual(new Set((await read()).map(p=>p.id)),new Set(payments.map(p=>p.id)));
assert.equal(requests.filter(r=>r.name==='read_payment_history_page').length,13);
api((_name,_args,signal)=>new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true})));
const controller=new AbortController(),pending=read(controller.signal);
controller.abort();await assert.rejects(pending,{name:'AbortError'});assert.equal(requests.length,1);
const cancelled=new AbortController();cancelled.abort();api(()=>assert.fail('Already aborted read reached the network'));
await assert.rejects(read(cancelled.signal),{name:'AbortError'});
console.log('PASS one complete snapshot for 1151 payments, metadata/client/date/duplicate validation, permission failure, timeout retry, rollout fallback and cancellation.');
