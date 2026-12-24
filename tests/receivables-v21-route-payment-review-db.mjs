import assert from 'node:assert/strict';
import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const db=new PGlite();
const owner='11111111-1111-4111-8111-111111111111', ambar='22222222-2222-4222-8222-222222222222',jose='33333333-3333-4333-8333-333333333333',yomira='44444444-4444-4444-8444-444444444444';
try{
 await db.exec(`create role authenticated;create role anon;create schema auth;create type public.app_role as enum('admin','operador','buscador');
 create function auth.uid()returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
 create table auth.users(id uuid primary key);insert into auth.users values('${owner}'),('${ambar}'),('${jose}'),('${yomira}');
 create table public.user_profiles(id uuid primary key,role public.app_role,is_active boolean default true);
 insert into public.user_profiles values('${owner}','admin',true),('${ambar}','operador',true),('${jose}','operador',true),('${yomira}','operador',true);
 create function public.current_user_role()returns public.app_role language sql stable security definer as $$select role from public.user_profiles where id=auth.uid() and is_active$$;
 create function public.has_role(role public.app_role)returns boolean language sql stable security definer as $$select public.current_user_role()=role$$;
 create function public.can_view_owner_screen(owner uuid,screen text)returns boolean language sql stable as $$select owner='${owner}'::uuid and public.current_user_role() is not null and screen='receivables'$$;
 create function public.can_edit_owner_screen(owner uuid,screen text)returns boolean language sql stable as $$select public.can_view_owner_screen(owner,screen) and current_setting('test.readonly',true) is distinct from 'true'$$;
 create table public.receivables_portfolios_cloud(user_id uuid primary key,data jsonb);
 create table public.active_route_items_cloud(user_id uuid,client_id text,data jsonb,in_custody boolean default false,updated_at timestamptz default now(),primary key(user_id,client_id));
 create table public.street_management_items_cloud(user_id uuid,client_id text,data jsonb,updated_at timestamptz default now(),primary key(user_id,client_id));
 create table public.payments_cloud(user_id uuid,id text,data jsonb,created_at timestamptz default now(),updated_at timestamptz default now(),primary key(user_id,id));
 create table public.clients_cloud(user_id uuid,id text,data jsonb);
 create table public.route_payment_reports(id uuid primary key,user_id uuid,client_id text,published_at text,status text,cash_amount numeric default 0,bank_amount numeric default 0,confirmed_cash_amount numeric default 0,confirmed_bank_amount numeric default 0,bank_confirmed_visually_at timestamptz,bank_settled_payment_id text,confirmed_payment_id text,confirmed_at timestamptz,reported_at timestamptz default now());
 create table public.route_report_payment_links(report_id uuid,user_id uuid,payment_id text,method text);
 grant select on public.active_route_items_cloud to authenticated;
 set test.uid='${ambar}';`);
 const config={version:1,collectors:[{id:'ambar',name:'Ambar',groups:['A','C'],userId:ambar},{id:'jose',name:'José',groups:['B','D'],userId:jose},{id:'yomira',name:'Yomira',groups:['E','T'],userId:yomira}]};
 await db.query('insert into public.receivables_portfolios_cloud values($1,$2)',[owner,config]);
 const time=(await db.query("select now() as stamp,now()-interval '2 days' as publication,to_char(timezone('America/Panama',now()),'YYYY-MM-DD')as today")).rows[0];
 const pub=new Date(time.publication).toISOString(),at=new Date(new Date(time.stamp).getTime()-60000).toISOString();
 const payment=async(id,unit,amount=30,rent=28)=>db.query('insert into public.payments_cloud(user_id,id,data)values($1,$2,$3)',[owner,id,{id,clientId:unit,clientUnit:unit,amountReceived:amount,appliedToRent:rent,otherChargesApplied:amount-rent,dateApplied:time.today,createdAt:at,paymentMethod:'ACH Xpress'}]);
 for(const unit of ['A03','B03','E03','T03']){
  await db.query('insert into public.active_route_items_cloud(user_id,client_id,data)values($1,$2,$3)',[owner,unit,{clientId:unit,unitId:unit,clientName:'Cliente '+unit,publishedAt:pub,routeStartedAt:pub,releaseAmount:100,comment:'Cobrar lo pendiente'}]);
  await db.query('insert into public.street_management_items_cloud(user_id,client_id,data)values($1,$2,$3)',[owner,unit,{isRouteTagged:true,supportNote:'Nota anterior',routeReleaseAmount:100}]);
  await payment('paid-'+unit,unit);
 }
 await db.query('insert into public.clients_cloud values($1,$2,$3)',[owner,'A03',{balance:800,installmentsPaid:10}]);
 const financialBefore=(await db.query('select * from public.payments_cloud order by id')).rows,clientsBefore=(await db.query('select * from public.clients_cloud')).rows;
 const sql=fs.readFileSync('supabase/migrations/20261210000100_cxc_v21_confirmed_route_payment_reviews.sql','utf8');await db.exec(sql);await db.exec(sql);
 const optionalNoteSql=fs.readFileSync('supabase/migrations/20261210000200_cxc_v21_optional_route_review_note.sql','utf8');await db.exec(optionalNoteSql);await db.exec(optionalNoteSql);
 const beforeAmounts=(await db.query('select public.read_cxc_v21_route_payment_reviews($1)as rows',[owner])).rows[0].rows;
 const amountSql=fs.readFileSync('supabase/migrations/20261210000300_cxc_v21_route_payment_amounts.sql','utf8');await db.exec(amountSql);await db.exec(amountSql);
 const afterAmounts=(await db.query('select public.read_cxc_v21_route_payment_reviews($1)as rows',[owner])).rows[0].rows;
 assert.deepEqual(afterAmounts.map(({amounts,...row})=>row),beforeAmounts,'Presentation fields must not alter existing amounts, event fingerprint or review identity');
 assert.equal(afterAmounts[0].amounts.receivedToday,30);assert.equal(afterAmounts[0].amounts.rentFromTodayPayments,28);
 const actor=async id=>{await db.exec('reset role');await db.query("select set_config('test.uid',$1,false)",[id]);await db.exec('set role authenticated')};
 const read=async()=>(await db.query('select public.read_cxc_v21_route_payment_reviews($1)as rows',[owner])).rows[0].rows;
 const save=(r,action='keep',note='Continuar cobrando el faltante',amount=null)=>db.query('select public.resolve_cxc_v21_route_payment_review($1,$2,$3,$4,$5,$6,$7,$8)as result',[owner,r.clientId,r.publishedAt,r.sourceKey,r.routeVersion,action,note,amount]);
 await actor(ambar);let rows=await read();assert.deepEqual(rows.map(r=>r.unitId),['A03']);let a=rows[0];assert.equal(a.confirmedAmount,30);assert.equal(a.remainingAmount,72);
 await actor(jose);assert.deepEqual((await read()).map(r=>r.unitId),['B03']);const b=(await read())[0];await assert.rejects(save(a),/no pertenece/);
 await actor(yomira);assert.deepEqual((await read()).map(r=>r.unitId),['E03','T03']);
 await actor(owner);assert.equal((await read()).length,4);
 await actor(ambar);await assert.rejects(save({...a,sourceKey:'stale'}),/cambió/);await assert.rejects(save({...a,routeVersion:'stale'}),/cambió/);
 await assert.rejects(save(a,'keep','x'.repeat(2001)),/2.000/);await assert.rejects(save(a,'invalid',''),/Selecciona/);await assert.rejects(save(a,'edit','Cambiar',-1),/monto/);await assert.rejects(save(a,'edit','Cambiar',1.005),/monto/);
 await assert.rejects(db.query('update public.cxc_v21_route_payment_decisions set seen_events=$1',[{}]),/permission denied/);
 // A failure after route and note updates must roll back the entire decision.
 await db.exec(`reset role;create function fail_decision()returns trigger language plpgsql as $$begin raise exception 'forced failure';end$$;create trigger fail_decision before insert on public.cxc_v21_route_payment_decisions for each row execute function fail_decision();set role authenticated`);
 await assert.rejects(save(a,'edit','Cobrar 45 de renta',45),/forced failure/);await db.exec('reset role');
 assert.equal((await db.query('select data from public.active_route_items_cloud where client_id=$1',['A03'])).rows[0].data.releaseAmount,100);
 assert.equal((await db.query('select data from public.street_management_items_cloud where client_id=$1',['A03'])).rows[0].data.supportNote,'Nota anterior');
 await db.exec('drop trigger fail_decision on public.cxc_v21_route_payment_decisions');await actor(ambar);
 await save(a,'edit','Cobrar solo 45 adicionales; llamar al llegar',45);assert.deepEqual(await read(),[]);
 await db.exec('reset role');const edited=(await db.query('select data from public.active_route_items_cloud where client_id=$1',['A03'])).rows[0].data;
 assert.equal(edited.releaseAmount,73,'28 applied to rent + 45 remaining; other charges never inflate rent');assert.equal(edited.comment,'Cobrar solo 45 adicionales; llamar al llegar');
 assert.deepEqual((await db.query('select * from public.payments_cloud order by id')).rows,financialBefore);assert.deepEqual((await db.query('select * from public.clients_cloud')).rows,clientsBefore);
 await payment('second-A03','A03',10,10);await actor(ambar);a=(await read())[0];assert.equal(a.confirmedAmount,10);assert.equal(a.remainingAmount,35);
 await db.exec('reset role');await db.query("update public.payments_cloud set data=jsonb_set(data,'{amountReceived}','11') where id='second-A03'");await actor(ambar);await assert.rejects(save(a),/cambió/);a=(await read())[0];
 await save(a,'remove','Se retiró de ruta; acordó completar mañana');assert.deepEqual(await read(),[]);await db.exec('reset role');
 const management=(await db.query('select data from public.street_management_items_cloud where client_id=$1',['A03'])).rows[0].data;
 assert.equal(management.isRouteTagged,false);assert.equal(management.routeReleaseAmount,undefined);assert(management.supportNote.includes('Nota anterior'));assert(management.supportNote.includes('mañana'));
 assert((await db.query('select data from public.active_route_items_cloud where client_id=$1',['A03'])).rows[0].data.removedAt);
 // A visually confirmed bank component stays the same event when settled into a receipt.
 await db.query('delete from public.payments_cloud where data->>\'clientId\'=\'B03\'');
 const report='55555555-5555-4555-8555-555555555555';
 await db.query("insert into public.route_payment_reports(id,user_id,client_id,published_at,status,bank_amount,confirmed_bank_amount,bank_confirmed_visually_at)values($1,$2,'B03',$3,'confirmed',30,30,$4)",[report,owner,pub,at]);
 await actor(jose);const bank=(await read())[0];assert.equal(bank.confirmedAmount,30);assert.equal(bank.amounts.receivedToday,30);assert.equal(bank.amounts.rentFromTodayPayments,30);await save(bank);assert.deepEqual(await read(),[]);
 await db.exec('reset role');await payment('bank-settled','B03');await db.query('update public.route_payment_reports set bank_settled_payment_id=$1 where id=$2',['bank-settled',report]);await db.query('insert into public.route_report_payment_links values($1,$2,$3,$4)',[report,owner,'bank-settled','bank']);
 await actor(jose);assert.deepEqual(await read(),[],'Settlement must not ask to review the same $30 twice');
 await assert.rejects(db.query('select public.cxc_v21_route_review_amounts($1,$2,$3,$4,$5,$6)',[owner,'B03',pub,{},null,time.today]),/permission denied/,'Internal breakdown must not expose another portfolio');
 // Confirmed cash can be reviewed while the bank remainder is still pending.
 await db.exec('reset role');const mixed='66666666-6666-4666-8666-666666666666';await db.query("insert into public.route_payment_reports(id,user_id,client_id,published_at,status,cash_amount,confirmed_cash_amount,bank_amount,reported_at)values($1,$2,'T03',$3,'review',20,20,30,$4)",[mixed,owner,pub,at]);
 await actor(yomira);let t=(await read()).find(r=>r.unitId==='T03');assert(t.hasUnconfirmedPart);await assert.rejects(save(t,'edit','Cambiar',10),/completamente confirmado/);await save(t);assert.equal((await read()).some(r=>r.unitId==='T03'),false);
 await db.exec('reset role');await db.query("update public.route_payment_reports set confirmed_bank_amount=30,bank_confirmed_visually_at=$1,status='confirmed' where id=$2",[at,mixed]);await actor(yomira);t=(await read()).find(r=>r.unitId==='T03');assert.equal(t.confirmedAmount,30);assert.equal(t.hasUnconfirmedPart,false);
 // All three decisions accept omitted writing and preserve earlier instructions.
 for(const example of [{unit:'A13',user:ambar,action:'keep',note:'  '},{unit:'C13',user:ambar,action:'edit',note:null,amount:45},{unit:'B13',user:jose,action:'remove',note:'\n\t'},{unit:'E13',user:yomira,action:'keep',note:''}]){
  await db.exec('reset role');const instructions='Instrucciones anteriores de ruta',supportNote=' Nota anterior\nSin duplicar ',managementComment='Instrucciones anteriores de gestión';
  await db.query('insert into public.active_route_items_cloud(user_id,client_id,data)values($1,$2,$3)',[owner,example.unit,{clientId:example.unit,unitId:example.unit,clientName:'Cliente '+example.unit,publishedAt:pub,routeStartedAt:pub,releaseAmount:100,comment:instructions}]);
  await db.query('insert into public.street_management_items_cloud(user_id,client_id,data)values($1,$2,$3)',[owner,example.unit,{isRouteTagged:true,supportNote,managementComment,routeReleaseAmount:100}]);await payment('paid-'+example.unit,example.unit);
  const paymentsBefore=(await db.query('select * from public.payments_cloud order by id')).rows;
  await actor(example.user);const review=(await read()).find(r=>r.unitId===example.unit);assert(review);const saved=await save(review,example.action,example.note,example.amount??null);assert(saved.rows[0].result.savedAt);assert.equal((await read()).some(r=>r.unitId===example.unit),false);
  await db.exec('reset role');const routeData=(await db.query('select data from public.active_route_items_cloud where client_id=$1',[example.unit])).rows[0].data,record=(await db.query('select data from public.street_management_items_cloud where client_id=$1',[example.unit])).rows[0].data;
  assert.equal(routeData.comment,instructions,'Blank writing must not erase route instructions');assert.equal(record.supportNote,supportNote,'Blank writing must not trim, duplicate or erase previous notes');assert.equal(routeData.paymentReviewHistory.at(-1).note,'');
  if(example.action==='remove'){assert(routeData.removedAt);assert.equal(record.isRouteTagged,false);}else{assert.equal(record.managementComment,managementComment);assert.equal(routeData.releaseAmount,example.action==='edit'?73:100);}
  assert.deepEqual((await db.query('select * from public.payments_cloud order by id')).rows,paymentsBefore);assert.deepEqual((await db.query('select * from public.clients_cloud')).rows,clientsBefore);
 }
 // B13 regression: historical receipts are separate from today's receipt and route target.
 await db.exec('reset role');const b13pub=new Date(new Date(at).getTime()-3*86400000).toISOString();
 await db.query('insert into public.active_route_items_cloud(user_id,client_id,data)values($1,$2,$3)',[owner,'B23',{clientId:'B23',unitId:'B23',clientName:'B13 regression',publishedAt:b13pub,routeStartedAt:b13pub,releaseAmount:402,comment:''}]);
 const receiptDates=(await db.query("select to_char(timezone('America/Panama',now())::date-2,'YYYY-MM-DD')as older,to_char(timezone('America/Panama',now())::date-1,'YYYY-MM-DD')as yesterday")).rows[0];
 for(const [id,days,amount,rent,dateApplied]of[['b13-old',2,40,36,receiptDates.older],['b13-bank',1,28.13,26,receiptDates.yesterday],['b13-today',0,40,38,time.today]]){
  await db.query('insert into public.payments_cloud(user_id,id,data)values($1,$2,$3)',[owner,id,{id,clientId:'B23',clientUnit:'B23',amountReceived:amount,appliedToRent:rent,dateApplied,createdAt:new Date(new Date(at).getTime()-days*86400000).toISOString(),paymentMethod:'Efectivo'}]);
 }
 await actor(jose);let regression=(await read()).find(r=>r.unitId==='B23');
 assert.equal(regression.confirmedAmount,108.13);assert.equal(regression.rentPaidToday,38);assert.equal(regression.remainingAmount,364);
 assert.equal(regression.amounts.receivedToday,40);assert.equal(regression.amounts.rentFromTodayPayments,38);assert.equal(regression.amounts.previousPendingAmount,68.13);
 assert.deepEqual(regression.amounts.previousPayments,[{date:receiptDates.older,amount:40},{date:receiptDates.yesterday,amount:28.13}]);
 await save(regression,'keep','');await db.exec('reset role');await payment('b13-next','B23',10,8);
 await actor(jose);regression=(await read()).find(r=>r.unitId==='B23');assert.equal(regression.confirmedAmount,10);assert.equal(regression.amounts.previousPendingAmount,0);assert.equal(regression.amounts.receivedToday,50);assert.equal(regression.amounts.rentFromTodayPayments,46);
 // C85: exercise the real settlement and the review snapshot together.
 await db.exec(`reset role;
 alter table public.route_payment_reports add column snapshot jsonb default '{}'::jsonb;
 alter table public.route_payment_reports add column bank_settled_at timestamptz;
 create table public.notified_payments_cloud(user_id uuid,id text,data jsonb);`);
 await db.exec(fs.readFileSync('supabase/110-route-bank-confirmation-timeout-fast-path.sql','utf8'));
 await db.query('insert into public.active_route_items_cloud(user_id,client_id,data)values($1,$2,$3)',[owner,'C85',{clientId:'C85',unitId:'C85',clientName:'C85 regression',publishedAt:pub,routeStartedAt:pub,releaseAmount:72,comment:'Completo no aceptar menos'}]);
 const c85report='85858585-8585-4585-8585-858585858585';
 await db.query("insert into public.route_payment_reports(id,user_id,client_id,published_at,status,bank_amount,confirmed_bank_amount,bank_confirmed_visually_at,reported_at)values($1,$2,'C85',$3,'confirmed',36.85,36.85,$4,$4)",[c85report,owner,pub,at]);
 await db.query('insert into public.payments_cloud(user_id,id,data)values($1,$2,$3)',[owner,'c85-receipt',{id:'c85-receipt',clientId:'C85',clientUnit:'C85',amountReceived:36.85,centavosAhorro:.85,appliedToRent:32,otherChargesApplied:[{amount:4}],dateApplied:time.today,fundsReceivedDate:time.today,createdAt:at,paymentMethod:'ACH Express'}]);
 await actor(ambar);let c85=(await read()).find(r=>r.unitId==='C85');
 assert.equal(c85.amounts.receivedToday,73.70);assert.equal(c85.rentPaidToday,68.85);assert.equal(c85.remainingAmount,3.15,'Reproduce the screenshot');
 await db.exec('reset role');
 const c85FinancialBefore=(await db.query('select * from public.payments_cloud order by id')).rows;
 const c85RouteBefore=(await db.query("select * from public.active_route_items_cloud where client_id='C85'")).rows;
 await db.exec(fs.readFileSync('supabase/migrations/20261212000100_route_visual_bank_gross_settlement.sql','utf8'));
 await actor(ambar);c85=(await read()).find(r=>r.unitId==='C85');
 assert.equal(c85.amounts.receivedToday,36.85);assert.equal(c85.amounts.rentFromTodayPayments,32);assert.equal(c85.rentPaidToday,32);assert.equal(c85.remainingAmount,40);
 await db.exec('reset role');
 assert.deepEqual((await db.query('select * from public.payments_cloud order by id')).rows,c85FinancialBefore);
 assert.deepEqual((await db.query("select * from public.active_route_items_cloud where client_id='C85'")).rows,c85RouteBefore,'Reconciliation preserves the route objective, instructions and history');
 await actor(yomira);
 // Reassignment is enforced by the server, including an already-open dialog.
 const oldE=(await read()).find(r=>r.unitId==='E03');await db.exec('reset role');config.collectors[0].groups.push('E');config.collectors[2].groups=['T'];await db.query('update public.receivables_portfolios_cloud set data=$1',[config]);await actor(yomira);await assert.rejects(save(oldE),/no pertenece/);assert.equal((await read()).some(r=>r.unitId==='E03'),false);
 await db.exec("reset role;set test.readonly='true'");await actor(ambar);const e=(await read())[0];await assert.rejects(save(e),/No tienes permiso/);
 await db.exec("reset role;set test.readonly='false';update public.user_profiles set is_active=false where id='"+ambar+"'");await actor(ambar);await assert.rejects(read(),/No tienes acceso/);
 await db.exec('reset role;set role anon');await assert.rejects(read(),/permission denied/);
 console.log('PASS SQL aislado: decisiones sin nota (vacía, espacios o NULL) conservan instrucciones y notas; carteras/ADMIN, banco sin duplicar, renta neta, guardado atómico y rollback, conflictos y permisos; cero escrituras remotas.');
}finally{await db.close()}
