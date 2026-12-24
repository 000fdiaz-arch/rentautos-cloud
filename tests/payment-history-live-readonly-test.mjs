import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { loadDotEnv } from '../scripts/migration-common.mjs';

// HTTP checks never register, update, delete, or share a real payment.
const env=loadDotEnv('.env');
const origin=new URL(env.VITE_SUPABASE_URL).origin;
let reads=0;
const transport=async(input,init)=>{
  const url=new URL(typeof input==='string'?input:input.url);
  const method=(init?.method??'GET').toUpperCase();
  const permitted=(method==='GET' && ['/rest/v1/payments_cloud'].includes(url.pathname)) ||
    (method==='POST' && ['/rest/v1/rpc/read_payment_history_page','/rest/v1/rpc/read_payment_history_summary'].includes(url.pathname));
  assert.ok(url.origin===origin&&permitted,'Production verification must only issue whitelisted reads');
  reads++;
  return fetch(input,{...init,signal:AbortSignal.timeout(30000)});
};
const db=createClient(origin,env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:transport}});
const {data:owners,error:ownerError}=await db.from('payments_cloud').select('user_id').limit(1);
if(ownerError)throw ownerError;
const owner=owners[0].user_id;
const date=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Panama',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const times=[];
let first;
for(let i=0;i<3;i++){
  const start=performance.now();
  const {data,error}=await db.rpc('read_payment_history_page',{p_user_id:owner,p_today:date,p_filters:{sort:'date',direction:'desc'},p_offset:0,p_limit:25});
  if(error)throw error;
  assert.equal(data.payments.length,25);
  const bytes=Buffer.byteLength(JSON.stringify(data));assert.ok(bytes<100000,'First page should transfer KB, not the full history');
  times.push({ms:Math.round(performance.now()-start),bytes});first=data;
}
const {data:original,error:originalError}=await db.from('payments_cloud').select('id,data').eq('user_id',owner).in('id',first.payments.map(p=>p.id));
if(originalError)throw originalError;
const originals=new Map(original.map(row=>[row.id,row.data]));
for(const row of first.payments)assert.deepEqual(row,originals.get(row.id),'Every original payment field must remain unchanged');
const {data:second,error:secondError}=await db.rpc('read_payment_history_page',{p_user_id:owner,p_today:date,p_filters:{},p_offset:25,p_limit:25});
if(secondError)throw secondError;
assert.equal(second.payments.length,25);
assert.equal(new Set([...first.payments,...second.payments].map(p=>p.id)).size,50,'No repeated receipts across first two pages');
const summaryStart=performance.now();
const {data:summary,error:summaryError}=await db.rpc('read_payment_history_summary',{p_user_id:owner,p_today:date});
if(summaryError)throw summaryError;
assert.ok(summary.pending+summary.sent>=first.total,'Summary covers all receipts');
const result={passed:true,readOnly:true,databaseHost:new URL(origin).hostname,totalPayments:first.total,pageSize:25,firstPage:times,
  summaryMs:Math.round(performance.now()-summaryStart),summaryBytes:Buffer.byteLength(JSON.stringify(summary)),
  twoPagesUnique:true,originalFieldsIdentical:true,allowedReadRequests:reads};
fs.mkdirSync('tmp/payment-history-release',{recursive:true});fs.writeFileSync('tmp/payment-history-release/live-http-results.json',JSON.stringify(result,null,2));
console.log(JSON.stringify(result));
