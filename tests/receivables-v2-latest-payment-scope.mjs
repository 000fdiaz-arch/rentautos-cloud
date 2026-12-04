import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {build} from 'esbuild';

// Run the actual page's lookup selection and effect with the actual cloud
// loader, replacing only the network client with a read-only RPC fixture.
const source = ts.createSourceFile('page.tsx', fs.readFileSync('src/pages/ReceivablesV2Page.tsx', 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const callbacks = new Map();
let loadEffect;
function visit(node) {
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.isCallExpression(node.initializer) && node.initializer.expression.getText(source) === 'useMemo') {
    callbacks.set(node.name.text, node.initializer.arguments[0].getText(source));
  }
  if (ts.isCallExpression(node) && node.expression.getText(source) === 'useEffect' && node.arguments[0]?.getText(source).includes('const loadLatestPayments =')) loadEffect = node.arguments[0].getText(source);
  ts.forEachChild(node, visit);
}
visit(source);
assert.ok(loadEffect);
const bundled = await build({stdin:{resolveDir:process.cwd(), contents:`export * from './src/cloud/paymentCloudData';export * from './src/receivablesV2';export * from './src/receivablesV2CollectorAccess';`},bundle:true,platform:'node',format:'cjs',write:false,
  plugins:[{name:'network-fixture',setup(builder){
    builder.onResolve({filter:/^\.\/cloudClient$/},()=>({path:'fixture',namespace:'network'}));
    builder.onLoad({filter:/.*/,namespace:'network'},()=>({contents:`export const getCloudClient=()=>globalThis.fixtureCloud;export const PAGE_SIZE=1000;export const withCloudRetry=task=>task();export const hasRowChanged=()=>false;export const dedupeLoad=(key,task)=>task();`,loader:'js'}));
  }}]});
const module = {exports:{}};
let fail = false;
const requests = [];
const fixturePayments = ['C01','D01','E01','T01','A01','B01'].map((unit,index)=>({id:'p'+unit,clientId:unit,clientUnit:unit,clientName:'Cliente '+unit,clientCedula:unit.slice(1),dateApplied:'2026-11-'+(25+index),createdAt:'2026-11-30T12:00:00Z',amountReceived:25,appliedToRent:25,paymentMethod:'Efectivo'}));
// T01's receipt uses an older client ID but the same unit and identity.
fixturePayments[3].clientId = 'old-T01';
const fixtureCloud = {async rpc(name,args){
  requests.push({name,owner:args.p_owner_user_id});
  return {data:fail ? null : fixturePayments.map(payment=>({client_id:payment.clientUnit,data:payment})),error:fail ? {message:'Network unavailable'} : null};
},from(){throw Error('The authoritative read RPC should be sufficient');}};
const context = vm.createContext({module,exports:module.exports,fixtureCloud,Date,Intl,console});
vm.runInContext(bundled.outputFiles[0].text, context);
Object.assign(context,module.exports);
const makeClient = unit => ({id:unit,unitId:unit,name:'Cliente '+unit,cedula:unit.slice(1),status:'activo',balance:50,rentAmount:25,frequency:'weekly',installmentsAgreed:100,installmentsPaid:2,installmentsRemaining:98,otherCharges:[],advanceBalance:0,savings:0,createdAt:'2026-01-01T12:00:00Z',lastChargeDate:'2026-11-30'});
const clients = [...['C01','D01','E01','T01','A01','B01'].map(makeClient),{...makeClient('C02'),archivedAt:'2026-11-20'}, {...makeClient('D02'),status:'archivado'}];
const evaluate = code => vm.runInContext(ts.transpile(`(${code})()`,{target:ts.ScriptTarget.ES2022}),context);
for (const [isAdmin,collector,expected] of [
  [true,null,'C01,D01,E01,T01,A01,B01'],[true,'collector-1','C01,D01,E01,T01,A01,B01'],
  [true,'collector-2','C01,D01,E01,T01,A01,B01'],[false,'collector-1','C01,E01,A01'],
  [false,'collector-2','D01,T01,B01'],[false,null,'']
]) {
  Object.assign(context,{clients,activeCollector:collector,routePermissions:{isAdmin}});
  context.collectorScopedClients = evaluate(callbacks.get('collectorScopedClients'));
  const targets = evaluate(callbacks.get('activeReceivableLookupTargets'));
  assert.equal(targets.map(target=>target.clientId).join(','),expected);
  let supplemental = [], status, timer;
  const key = JSON.stringify(['owner',targets]);
  Object.assign(context,{
    activeReceivableLookupTargets:targets,dataOwnerUserId:'owner',latestPaymentsLookupKey:key,
    affectedLatestPaymentTokenRef:{current:new Map()},
    setSupplementalLastPayments:update=>{supplemental=typeof update==='function'?update(supplemental):update;},
    setLatestPaymentsLoad:value=>{status=value;},
    measureReceivablesAsync:(label,task)=>task(),
    window:{setTimeout:callback=>{timer=callback;return 1;},clearTimeout:()=>{timer=null;}},
    console:{error(){}},
  });
  const before = requests.length;
  const cleanup = evaluate(loadEffect);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(status.status,'ready');
  if (!targets.length) {
    assert.equal(requests.length,before,'An operator without a collector must not query all portfolios');
    continue;
  }
  assert.equal(requests[before].name,'latest_payments_for_active_receivables');
  assert.equal(requests[before].owner,'owner');
  assert.equal(supplemental.length,targets.length);
  const ledger = module.exports.buildReceivableRows(clients.filter(client=>targets.some(target=>target.clientId===client.id)),supplemental,new Date('2026-11-30T17:00:00Z'));
  assert.equal(ledger.filter(row=>row.lastPaymentDate).length,targets.length,'Database receipts must reach every visible portfolio, including historical IDs');
  cleanup();
  fail = true;
  const cancelFailed = evaluate(loadEffect);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(status.status,'error','Read failure must not be treated as a successful empty result');
  assert.ok(timer,'Transient failures are retried');
  cancelFailed();
  fail = false;
  const cancelRetry = evaluate(loadEffect);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(status.status,'ready');
  cancelRetry();
}
console.log('PASS admin without/with either collector queries all portfolios; operators stay scoped; actual RPC loader hydrates ledger dates and matches historical identities; failures and retries are explicit. No database writes.');
