import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
const result = await build({ stdin: { contents: 'export * from "./src/pages/receivablesV21/unitAttention"; export { collectionContactOverview } from "./src/pages/receivablesV21/collectionContactSummary";', resolveDir: process.cwd() }, bundle: true, write: false, platform: "node", format: "cjs", define: { 'import.meta.env': '{}' } });
const module = { exports: {} }; new Function("require", "module", "exports", result.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
const { unitAttention, collectionContactOverview } = module.exports;
const row = { id:"a",unitId:"A01",hasActiveClient:true,operationalStatus:"activo" };
const due = {status:"due",reason:"rent",amount:10,paid:0,remaining:10};
const pending = {status:"pending",supportNote:"",comment:"",updatedAt:"2026-12-09T15:00:00Z"};
const complete = {...pending,status:"contacted",supportNote:"Promete pagar mañana; volver a llamar."};
const evaluate = (patch={}) => unitAttention({row,admin:false,loaded:true,record:pending,confirmed:pending,requirement:due,today:'2026-12-09',...patch});
assert(evaluate().blocked);
const morning = {morning:{result:"contacted",updatedAt:"2026-12-09T15:00:00Z"}};
assert(!evaluate({dailyContacts:morning}).blocked,"The saved morning check unlocks with a pending result and no note");
assert(evaluate({dailyContacts:morning,contactSaves:{morning:"saving"}}).blocked,"A check being saved cannot unlock");
assert(evaluate({dailyContacts:morning,contactSaves:{morning:"error"}}).blocked,"A failed check save cannot unlock");
assert(evaluate({dailyContacts:morning,saving:true}).blocked,"The check must wait for pending management changes");
assert(evaluate({dailyContacts:morning,saveError:true}).blocked,"The check cannot bypass a management save error");
assert(evaluate({dailyContacts:morning,record:complete,confirmed:pending}).blocked,"The check cannot discard unsaved notes or results");
assert(evaluate({dailyContacts:morning,loaded:false}).blocked);
assert(evaluate({dailyContacts:{afternoon:morning.morning}}).blocked,"An afternoon check does not replace the morning check");
for (const shift of ['afternoon', 'night']) {
  assert(evaluate({shift,dailyContacts:morning}).blocked, 'A saved morning check cannot unlock ' + shift);
  assert(!evaluate({shift,dailyContacts:{[shift]:morning.morning}}).blocked, 'The selected shift unlocks after its own check is saved');
  assert(evaluate({shift,dailyContacts:{[shift]:morning.morning},contactSaves:{[shift]:'saving'}}).blocked);
  assert(evaluate({shift,dailyContacts:{[shift]:morning.morning},contactSaves:{[shift]:'error'}}).blocked);
}
assert(evaluate({record:complete,confirmed:pending}).blocked,"An optimistic result cannot unlock");
assert(evaluate({record:complete,confirmed:complete,saving:true}).blocked);
assert(evaluate({record:complete,confirmed:complete,saveError:true}).blocked);
assert(evaluate({record:complete,confirmed:complete,contactSaves:{morning:"saving"}}).blocked);
assert(evaluate({record:complete,confirmed:complete,contactSaves:{morning:"error"}}).blocked);
assert(!evaluate({record:complete,confirmed:complete}).blocked);
for (const status of ['no_answer', 'reminder', 'call_later', 'covered', 'paid']) {
  const provisional = {...complete,status};
  assert(evaluate({record:provisional,confirmed:provisional}).blocked, status + ' cannot replace the required check while collection is still due');
  assert(!evaluate({record:provisional,confirmed:provisional,dailyContacts:morning}).blocked);
}
assert(!evaluate({record:complete,confirmed:Object.fromEntries(Object.entries(complete).reverse())}).blocked,"A confirmed server response with a different JSON key order is not an unsaved draft");
assert(evaluate({record:{...complete,supportNote:"   "},confirmed:{...complete,supportNote:"   "}}).blocked);
assert(evaluate({record:complete,confirmed:complete,loaded:false}).blocked);
assert(evaluate({requirement:{...due,status:"checking"}}).blocked);
assert(!evaluate({requirement:{...due,status:"review"}}).blocked,"A payment needing review must not trap navigation in a perpetual loading state");
assert(evaluate({requirement:{...due,status:"fulfilled"}}).blocked,"An active unit that is current requires WhatsApp balance review");
const activeGps={...pending,operationalReviewChecks:{unitId:'A01',status:'activo',gpsReviewed:true,billingGroupAbsent:false,whatsAppBalancesReviewed:true,updatedAt:'2026-12-10T02:00:00Z'}};
for (const reason of ['no_balance','covered','not_due']) {
  const requirement={...due,status:'fulfilled',reason};
  assert(!evaluate({requirement,record:activeGps,confirmed:activeGps}).blocked,'Saved GPS completes a current unit: '+reason);
  assert(evaluate({requirement,record:activeGps,confirmed:pending}).blocked,'An optimistic check cannot unlock');
  assert(evaluate({requirement,record:activeGps,confirmed:activeGps,saving:true}).blocked);
  assert(evaluate({requirement,record:activeGps,confirmed:activeGps,saveError:true}).blocked);
  assert(evaluate({requirement,record:activeGps,confirmed:activeGps,today:'2026-12-10'}).blocked,'GPS must be reviewed again the next Panama business day');
  assert(evaluate({requirement,record:activeGps,confirmed:activeGps,row:{...row,unitId:'A02'}}).blocked);
  const overview=(record,date='2026-12-09')=>collectionContactOverview([row],{a:record},{},new Map(),date,new Map([['a',requirement]]));
  assert.deepEqual(overview(pending).groups.morning,['a']);
  assert.deepEqual(overview(complete).groups.morning,['a'],'Contactado does not replace a GPS review');
  assert.deepEqual(overview(activeGps).groups.morning,[]);
  assert.deepEqual(overview(activeGps,'2026-12-10').groups.morning,['a']);
  for(const group of ['pending','afternoon','night']) assert.deepEqual(overview(pending).groups[group],[],'GPS does not create a collection contact: '+group);
}
assert(evaluate({requirement:{...due,status:"fulfilled"},saveError:true}).blocked);
const route={...pending,isRouteTagged:true,supportNote:"Cobrar en ruta; cliente no responde."};
assert(evaluate({record:route,confirmed:route}).blocked,"Draft route is insufficient");
assert(!evaluate({record:route,confirmed:route,routeConfirmed:true}).blocked);
const inactive={...row,operationalStatus:"taller"};
const gps={...pending,operationalReviewChecks:{unitId:"A01",status:"taller",gpsReviewed:true,billingGroupAbsent:false,workshopConfirmed:true,updatedAt:pending.updatedAt}};
assert(!evaluate({row:inactive,record:gps,confirmed:gps}).blocked,"Taller requires only saved GPS, even with rent due and no note or contact");
for (const status of ["chapisteria", "custodia", "archivado", "provisional_rental", "otro"]) {
  const checked = {...gps,operationalReviewChecks:{...gps.operationalReviewChecks,status}};
  const currentRow = {...inactive,operationalStatus:status};
  assert.match(evaluate({row:currentRow}).reason,/GPS revisado/);
  assert(!evaluate({row:currentRow,record:checked,confirmed:checked}).blocked, status + " only requires GPS");
  assert(evaluate({row:currentRow,record:checked,confirmed:pending}).blocked);
  assert(evaluate({row:currentRow,record:checked,confirmed:checked,saveError:true}).blocked);
}
const free={...inactive,operationalStatus:"libre"};
const freeGps={...gps,operationalReviewChecks:{...gps.operationalReviewChecks,status:"libre"}};
assert(evaluate({row:free,record:freeGps,confirmed:freeGps}).blocked,"Libre still requires billing verification");
const freeReviewed={...freeGps,operationalReviewChecks:{...freeGps.operationalReviewChecks,billingGroupAbsent:true}};
assert(!evaluate({row:free,record:freeReviewed,confirmed:freeReviewed}).blocked);
const reviewed={...gps,operationalReviewChecks:{...gps.operationalReviewChecks,billingGroupAbsent:true}};
assert(!evaluate({row:inactive,record:reviewed,confirmed:reviewed}).blocked);
assert(evaluate({row:{...inactive,operationalStatus:"libre"},record:reviewed,confirmed:reviewed}).blocked,"Old state reviews cannot unlock a new state");
assert(evaluate({row:{...inactive,unitId:"A02"},record:reviewed,confirmed:reviewed}).blocked);
assert(!evaluate({admin:true,saving:true,saveError:true,loaded:false}).blocked);
for (const status of ['libre', 'taller', 'custodia', 'chapisteria', 'provisional_rental', 'otro']) {
  const currentRow = {...row,operationalStatus:status,hasActiveClient:status !== 'libre'};
  const unreviewed = collectionContactOverview([currentRow],{a:complete},{},new Map(),'2026-12-19',new Map([['a',{...due,status:'fulfilled'}]]));
  assert.deepEqual(unreviewed.groups.morning,['a'],status + ' remains in the first round regardless of Contactado, client or collection balance');
  assert.deepEqual(unreviewed.groups.afternoon,[]);
  assert.deepEqual(unreviewed.groups.night,[]);
  const checked = {...complete,operationalReviewChecks:{unitId:'A01',status,gpsReviewed:true,workshopConfirmed:true,billingGroupAbsent:status === 'libre'}};
  assert.deepEqual(collectionContactOverview([currentRow],{a:checked},{},new Map(),'2026-12-19').groups.morning,[]);
}
console.log("PASS avance: check de Mañana guardado permite avanzar con resultado Pendiente y sin nota; ADMIN, ruta y revisión conservan sus reglas; errores, borradores y guardados pendientes bloquean.");

const fulfilled = {...due,status:'fulfilled'};
const legacyGps = {...activeGps,operationalReviewChecks:{...activeGps.operationalReviewChecks,whatsAppBalancesReviewed:false}};
assert(evaluate({requirement:fulfilled,record:legacyGps,confirmed:legacyGps}).blocked,'A saved GPS check cannot replace WhatsApp review');
assert.match(evaluate({requirement:fulfilled}).reason,/WhatsApp/);
for (const status of ['taller','chapisteria','custodia','libre']) {
  const currentRow={...row,operationalStatus:status};
  const checks={unitId:'A01',status,gpsReviewed:true,billingGroupAbsent:true,workshopConfirmed:false};
  const record={...pending,operationalReviewChecks:checks};
  assert(evaluate({row:currentRow,record,confirmed:record}).blocked,status+' requires physical workshop confirmation');
  assert.match(evaluate({row:currentRow,record,confirmed:record}).reason,/taller/);
  const complete={...record,operationalReviewChecks:{...checks,workshopConfirmed:true}};
  assert(!evaluate({row:currentRow,record:complete,confirmed:complete}).blocked);
  assert(evaluate({row:currentRow,record:complete,confirmed:record}).blocked,'Unsaved workshop confirmation cannot unlock');
  const noGps={...complete,operationalReviewChecks:{...complete.operationalReviewChecks,gpsReviewed:false}};
  assert(evaluate({row:currentRow,record:noGps,confirmed:noGps}).blocked,'Workshop confirmation cannot replace GPS');
}
