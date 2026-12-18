import assert from 'node:assert/strict';import {build}from'esbuild';
const result=await build({entryPoints:['src/pages/receivablesV21/navigationSync.ts'],bundle:true,write:false,platform:'node',format:'esm'});
const {createNavigationSync}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
const cache=new Map();globalThis.localStorage={getItem:k=>cache.get(k)??null,setItem:(k,v)=>cache.set(k,v),removeItem:k=>cache.delete(k)};globalThis.sessionStorage={removeItem(){}};globalThis.window={dispatchEvent(){}};
const context={owner:'owner',actor:'jose',date:'2026-12-18',portfolio:'jose'},key='daily-view',slot='selection:morning';
const row=(revision,id)=>({key:slot,revision,value:{group:'morning',rowId:id,rowIds:['B01','B02','B03','B04','B05','B06','B07']}});
let snapshot=[row(1,'B01')],busy=true;const applied=[],writes=[],states=[];
const sync=createNavigationSync(context,key,{read:async()=>structuredClone(snapshot),save:(context,key,value,revision)=>new Promise((resolve,reject)=>writes.push({key,value,revision,resolve,reject}))},s=>states.push(s),{canApply:()=>!busy,apply:rows=>applied.push(rows)});
const signal=new AbortController().signal,tick=()=>new Promise(resolve=>setImmediate(resolve));
await sync.start(signal);assert.equal(JSON.parse(cache.get(key+':'+slot)).rowId,'B01');
snapshot=[row(2,'B02')];await sync.refresh(signal);snapshot=[row(3,'B03')];await sync.refresh(signal);
assert.equal(applied.length,0);assert.equal(JSON.parse(cache.get(key+':'+slot)).rowId,'B01','Remote changes do not touch an active form or its cache');
busy=false;sync.resume();assert.equal(applied.length,1);assert.equal(applied[0][0].value.rowId,'B03','Only the latest deferred revision is applied');
sync.changed(key+':'+slot,row(3,'B03').value);await tick();assert.equal(writes.length,0,'Applying a remote cursor cannot echo it');
snapshot=[row(2,'B02')];await sync.refresh(signal);assert.equal(applied.length,1,'An out-of-order response never rewinds the cursor');
sync.changed(key+':'+slot,row(3,'B04').value);await tick();assert.equal(writes[0].revision,3);
snapshot=[row(4,'B05')];await sync.refresh(signal);assert.equal(applied.length,1,'A read waits while a local navigation save is in flight');
writes[0].resolve({saved:false,row:row(4,'B05')});await tick();assert.equal(applied.at(-1)[0].value.rowId,'B05');assert.equal(writes.length,1,'A rejected stale move is not silently re-sent');
sync.changed(key+':'+slot,row(4,'B06').value);await tick();sync.changed(key+':'+slot,row(4,'B07').value);writes[1].reject(Error('offline'));await tick();
assert.equal(states.at(-1),'error');sync.retry();await tick();assert.equal(writes[2].value.rowId,'B07','Network recovery sends the newest local move');assert.equal(writes[2].revision,4);
writes[2].resolve({saved:true,row:row(5,'B07')});await tick();snapshot=[row(4,'B05')];await sync.refresh(signal);assert.equal(applied.at(-1)[0].value.rowId,'B05');
sync.stop();snapshot=[row(6,'B02')];await sync.refresh(signal);assert.equal(applied.length,2,'Detached accounts and views ignore later responses');
let finishIntent=null,finishBusy=true,finishSnapshot=[row(9,'B01')];const finishCalls=[],finishApplied=[],ordinary=[];
const finishing=createNavigationSync(context,'finished-view',{
 read:async()=>structuredClone(finishSnapshot),save:async(...args)=>{ordinary.push(args);throw Error('Unexpected passive overwrite');},
 complete:(context,completion)=>new Promise((resolve,reject)=>finishCalls.push({completion,resolve,reject}))
},()=>{},{canApply:()=>!finishBusy,apply:rows=>finishApplied.push(rows),completion:()=>finishIntent,
 completed:id=>{assert.equal(JSON.parse(cache.get('finished-view')).resetId,'clear-during-edit','The completion ACK observes the hydrated reset metadata before notifying the workspace');if(finishIntent?.id===id)finishIntent=null}});
await finishing.start(signal);finishSnapshot=[row(10,'B20')];await finishing.refresh(signal);
finishIntent={id:'last-confirmed-work',key:slot,view:{search:'',contactFilter:'morning'},selection:row(9,'B07').value};finishBusy=false;finishing.resume();await tick();
assert.equal(finishCalls.length,1);assert.equal(finishApplied.length,0,'Finishing local work takes priority over an older deferred remote position');
finishCalls[0].resolve({applied:true,rows:[{key:'view',revision:11,value:{search:'',contactFilter:'morning',resetId:'clear-during-edit'}},row(11,'B07')]});await tick();assert.equal(JSON.parse(cache.get('finished-view:'+slot)).rowId,'B07');assert.equal(finishApplied.length,0);
finishing.changed('finished-view:'+slot,row(11,'B07').value);await tick();assert.equal(ordinary.length,0,'A completion ACK is not echoed as ordinary navigation');
finishIntent={id:'same-event-on-retry',key:slot,view:{search:'',contactFilter:'morning'},selection:row(11,'B08').value};finishing.resume();await tick();finishCalls[1].reject(Error('Response lost'));await tick();
finishSnapshot=[row(13,'B20')];await finishing.refresh(signal);assert.equal(finishApplied.length,0,'An uncertain completion holds incoming changes until retry confirms its outcome');
finishing.retry();await tick();assert.equal(finishCalls[2].completion.id,'same-event-on-retry');finishCalls[2].resolve({applied:false,rows:[row(13,'B20')]});await tick();
assert.equal(finishApplied.at(-1)[0].value.rowId,'B20','An idempotent retry follows a finish that was confirmed later, without reclaiming priority');finishing.stop();
console.log('PASS live navigation state: newest deferred revision, no editing-cache mutation, no echo or rewind, stale write conflict, pending-write protection, latest retry and account/view cleanup.');
