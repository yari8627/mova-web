const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {loader,fakeDb}=require('./push-test-fixture.cjs');
const clockStart=Date.parse('2027-01-14T08:00:00Z');
function harness({count=1,events=1,mode='general',env:extra={},userError,deviceError,readRevoked=false,freshOptOut=false,sendAdvance=0,kind='activity',tripData=null,freshDelay=0,deliveryHook=null}={}){
 let clock=clockStart,state=null,sends=[],reads=[],ledger=new Set(),writes=0;
 class Clock extends Date { constructor(...args){super(...(args.length?args:[clock]));} static now(){return clock;} }
 const users=Array.from({length:count},(_,i)=>({id:'u'+String(i).padStart(3,'0'),email:`u${i}@test.invalid`,notificationPreference:null,pushDevices:[{id:'d'+i,userId:'u'+String(i).padStart(3,'0')}]}));
 const env={NAMI_PUSH_AUTOMATIC_MODE:mode,NAMI_PUSH_GENERAL_ENABLED:'true',NAMI_PUSH_GENERAL_ROLLOUT_PERCENT:'100',NAMI_PUSH_AUTOMATIC_PILOT_ENABLED:'true',NAMI_PUSH_PILOT_USER_ID:'u000',NAMI_PUSH_SEND_ENABLED:'true',...extra};
 const scope=loader({}, {process:{env}})('lib/push-pilot-scope.ts');
 const db={pushJobState:{
  upsert:async({create})=>{writes++;if(!state)state={checkpoint:'',cursorUserId:'',bookingStartedAt:null,...create};return state;},
  findUnique:async()=>state&&({...state}),
  updateMany:async({where,data})=>{writes++;if(!state)return{count:0};if(where.leaseUntil?.lt?!(state.leaseUntil<where.leaseUntil.lt):state.leaseUntil.getTime()!==where.leaseUntil.getTime())return{count:0};Object.assign(state,data);return{count:1};},
 },pushDevice:{deleteMany:async()=>{writes++;return{count:0};}},pushDelivery:{deleteMany:async()=>{writes++;return{count:0};},findUnique:async({where})=>ledger.has(JSON.stringify(where.deviceId_dedupeKey))?{}:null},
 $queryRaw:async query=>{const [cursor,upper,at,percent,take]=query.values;assert.equal(take,51);assert(query.sql.includes('sha256'));reads.push({where:{id:{gt:cursor}},percent,take});return users.filter(u=>u.id>cursor&&u.id<=upper&&u.pushDevices.length&&scope.inAutomaticScope(u.id,{mode:'general',percent})).slice(0,take).map(u=>({id:u.id}));},
 user:{findFirst:async()=>users.length?{id:users.map(u=>u.id).sort().at(-1)}:null,findMany:async args=>{assert.equal(args.orderBy.id,'asc');assert(args.where.pushDevices.some.session.expiresAt.gt);assert(args.include.pushDevices.where.session.expiresAt.gt);if(typeof args.where.id==='string'){reads.push(args);assert.equal(args.take,51);return users.filter(u=>u.id===args.where.id&&u.pushDevices.length);}return users.filter(u=>args.where.id.in.includes(u.id)&&u.pushDevices.length);},findUnique:async({where})=>({...users.find(u=>u.id===where.id),notificationPreference:freshOptOut?{off:true}:null})},
 trip:{findMany:async args=>{const id=args.where.OR[0].ownerId;assert(args.where.OR[1].participants.some.email.mode==='insensitive');assert.equal(args.where.OR[1].participants.some.status,'confirmed');if(userError===id)throw Error('isolated user failure');return[tripData||{id:'t'+id}];},findFirst:async args=>{clock+=freshDelay;return readRevoked?null:tripData||{id:args.where.id,fresh:true};}},
 };
 const realReminders=tripData?loader()('lib/push-reminders.ts'):null;
 const reminders=(trip,pref,now,barrier,window)=>tripData?realReminders.duePushReminders(trip,pref,now,barrier,window):pref?.off?[]:Array.from({length:events},(_,i)=>({key:`${kind}:${i}`,eventAt:now+86400000,dueAt:now,payload:{body:trip.fresh?'fresh':'stale'}}));
 const overrides={ [path.resolve('lib/prisma')]:{prisma:db},[path.resolve('lib/push-server')]:{pushConfig:()=>({})},[path.resolve('lib/push-reminders')]:{duePushReminders:reminders},[path.resolve('lib/push-delivery')]:{deliverPush:async(d,key,p)=>{if(deviceError===d.userId)throw Error('isolated device failure');if(!tripData)assert.equal(p.body,'fresh');sends.push([d.id,key]);ledger.add(JSON.stringify({deviceId:d.id,dedupeKey:key}));if(deliveryHook)await deliveryHook(d,key);clock+=typeof sendAdvance==='function'?sendAdvance(sends.length):sendAdvance;return'accepted';}}};
 const globals={process:{env},Date:Clock,console:{info(){}}};
 let run=loader(overrides,globals)('lib/push-scheduler.ts').runPushScheduler;
 return {db,env,users,reads,sends,ledger,get writes(){return writes;},get state(){return state;},get clock(){return clock;},run:(dry=false)=>run(new Clock(),dry),restart(){run=loader(overrides,globals)('lib/push-scheduler.ts').runPushScheduler;},advance:n=>clock+=n,steal(){state.leaseUntil=new Clock(clock+600000);}};
}
test('general is explicit, rollout defaults closed, kill switch blocks all modes before any write',async()=>{
 for(const env of [{NAMI_PUSH_GENERAL_ENABLED:'false'},{NAMI_PUSH_GENERAL_ROLLOUT_PERCENT:''},{NAMI_PUSH_GENERAL_ROLLOUT_PERCENT:'0'},{NAMI_PUSH_GENERAL_ROLLOUT_PERCENT:'101'},{NAMI_PUSH_GENERAL_ROLLOUT_PERCENT:'garbage'},{NAMI_PUSH_AUTOMATIC_MODE:'off'},{NAMI_PUSH_KILL_SWITCH:'true'}]){const h=harness({env});await assert.rejects(h.run(),e=>e.status===503);assert.equal(h.writes,0);assert.equal(h.reads.length,0);}
 const h=harness({mode:'pilot',env:{NAMI_PUSH_KILL_SWITCH:'true'}});await assert.rejects(h.run(true),e=>e.status===503);assert.equal(h.writes,0);
});
test('legacy pilot is still the default; neither explicit pilot nor unset mode scans other accounts',async()=>{
 for(const mode of ['pilot','']){const h=harness({count:3,mode});const r=await h.run();assert.equal(r.mode,'pilot');assert.equal(h.sends.length,1);assert.equal(h.sends[0][0],'d0');assert.equal(h.reads[0].where.id,'u000');}
});
test('multiple pages share one run, and the page budget persists a cold-restart cursor',async()=>{
 const small=harness({count:120,events:0}),r=await small.run();assert.equal(r.scanned,120);assert.equal(r.pages,3);assert.equal(small.state.cursorUserId,'');
 const h=harness({count:600,events:0});let first=await h.run();assert(first.limited);assert.equal(first.scanned,500);assert.equal(h.state.cursorUserId,'u499');h.restart();const second=await h.run();assert.equal(second.scanned,100);assert.equal(second.limited,false);assert.equal(h.state.cursorUserId,'');assert.equal(h.reads[10].where.id.gt,'u499');
});
test('500 attempt ceiling resumes inside a user, without duplicate attempts',async()=>{
 const h=harness({count:1,events:523});let r=await h.run();assert.equal(r.attempted,500);assert(r.limited);assert.equal(h.state.cursorUserId,'');assert.equal(JSON.parse(h.state.checkpoint).userId,'u000');h.restart();r=await h.run();assert.equal(r.attempted,23);assert.equal(r.limited,false);assert.equal(h.sends.length,523);assert.equal(new Set(h.sends.map(v=>JSON.stringify(v))).size,523);await h.run();assert.equal(h.sends.length,523);
});
test('read/device errors do not starve other users; reads retry on a subsequent sweep',async()=>{
 for(const options of [{userError:'u000'},{deviceError:'u000'}]){const h=harness({count:3,...options}),r=await h.run();assert.equal(r.failed,1);assert.equal(h.sends.length,2);assert(h.sends.some(([id])=>id==='d2'));await h.run();assert.equal(h.sends.length,2);}
});
test('fresh membership removal and category opt-out suppress sends',async()=>{for(const opts of [{readRevoked:true},{freshOptOut:true}]){const h=harness({count:3,...opts});await h.run();assert.equal(h.sends.length,0);}});
test('no subscriptions means no eligible user; a foreign device is skipped without blocking valid users',async()=>{
 const h=harness({count:3});h.users[0].pushDevices=[];h.users[1].pushDevices[0].userId='other';const r=await h.run();assert.equal(r.failed,1);assert.equal(h.sends.length,1);assert.equal(h.sends[0][0],'d2');
});
test('dry-run with sends disabled reads the saved page but writes nothing and invokes no sender',async()=>{
 const h=harness({count:600});await h.run();const before=JSON.stringify(h.state),writes=h.writes,sends=h.sends.length;h.env.NAMI_PUSH_SEND_ENABLED='false';const r=await h.run(true);assert.equal(r.attempted,0);assert(r.eligible>0);assert.equal(h.writes,writes);assert.equal(JSON.stringify(h.state),before);assert.equal(h.sends.length,sends);
});
test('busy and concurrent invocations share the existing pilot lease',async()=>{
 const h=harness({count:3}),results=await Promise.all([h.run(),h.run()]);assert(results.some(r=>r.busy));assert.equal(h.sends.length,3);assert.equal(h.state.id,'reminders-pilot-v1');
});
test('time budget stops scanning and persists the next item for a cold restart',async()=>{
 const h=harness({events:3,sendAdvance:41000});const r=await h.run();assert(r.limited);assert.equal(h.sends.length,1);assert(JSON.parse(h.state.checkpoint).item);h.restart();await h.run();assert.equal(h.sends.length,2);
});
test('booking activation barrier is durable and never created by dry-run',async()=>{
 const h=harness({events:0,env:{NAMI_PUSH_BOOKING_REMINDERS_ENABLED:'true'}});await h.run(true);assert.equal(h.state,null);assert.equal(h.writes,0);await h.run();assert.equal(h.state.bookingStartedAt.getTime(),clockStart);h.advance(30*60000);h.restart();await h.run();assert.equal(h.state.bookingStartedAt.getTime(),clockStart);h.advance(36*60000);const reset=await h.run();assert.equal(reset.bookingWindowReset,'interruption');assert.equal(h.state.bookingStartedAt.getTime(),h.clock);
});
test('rollout cohort is deterministic and monotonic; delivery scope never falls back from general to pilot',()=>{
 const env={NAMI_PUSH_AUTOMATIC_MODE:'general',NAMI_PUSH_GENERAL_ENABLED:'true',NAMI_PUSH_GENERAL_ROLLOUT_PERCENT:'5'},m=loader({}, {process:{env}})('lib/push-pilot-scope.ts');const ids=Array.from({length:1000},(_,i)=>'user'+i),first=ids.filter(id=>m.inAutomaticScope(id,m.automaticScope()));assert(first.length>10&&first.length<100);env.NAMI_PUSH_GENERAL_ROLLOUT_PERCENT='25';assert(first.every(id=>m.inAutomaticScope(id,m.automaticScope())));env.NAMI_PUSH_GENERAL_ENABLED='false';assert.throws(()=>m.assertAutomaticRecipient('user1'),e=>e.status===503);
});

const reminders=loader()('lib/push-reminders.ts');
function trip(date='2027-01-15',time='10:00',coordinates=[41.9,12.5]){return{id:'t',name:'Roma',startDate:new Date(date+'T12:00Z'),endDate:new Date(date+'T12:00Z'),archivedAt:null,activities:[{id:'a',bookingId:'b',bookingEvent:'start',day:1,time,title:'Volo',latitude:coordinates[0],longitude:coordinates[1],done:false},{id:'museum',day:1,time:'12:00',title:'Museo',latitude:coordinates[0],longitude:coordinates[1],done:false}],bookings:[{id:'b',title:'Volo',source:'manual',status:'confirmed',type:'flight',startDate:new Date(date+'T'+time+'Z')}]};}
const bookingDue=(t,now,barrier=0,pref=null)=>reminders.duePushReminders(t,pref,Date.parse(now),barrier).filter(r=>r.key.startsWith('booking:'));
test('bookings use exactly a three-hour threshold, bounded lateness, stable legacy key and approved text',()=>{
 const t=trip();for(const now of ['2027-01-15T06:00Z','2027-01-15T06:15Z','2027-01-15T06:30Z']){const due=bookingDue(t,now);assert.equal(due.length,1);assert.equal(due[0].dueAt,Date.parse('2027-01-15T06:00Z'));assert.equal(due[0].key,'booking:b:2027-01-15');assert.equal(due[0].payload.body,'Un appuntamento da non perdere! 🎫 Tra 3 ore ti aspetta Volo.');}
 for(const now of ['2027-01-14T06:00Z','2027-01-15T05:59:59Z','2027-01-15T06:35:01Z','2027-01-15T09:00Z'])assert.equal(bookingDue(t,now).length,0);
 assert.equal(bookingDue(t,'2027-01-15T06:05Z',Date.parse('2027-01-15T06:01Z')).length,0);
 assert.equal(bookingDue(t,'2027-01-15T06:05Z',0,{tripReminders:true,activityReminders:true,bookingUpdates:false}).length,0);
});
test('manual booking clock is interpreted in destination zone across summer, winter and DST transitions',()=>{
 for(const [date,utc] of [['2027-01-15','06:00'],['2027-07-15','05:00'],['2027-03-28','05:00'],['2027-10-31','06:00']])assert.equal(bookingDue(trip(date),date+'T'+utc+'Z').length,1);
 for(const date of ['2027-03-28','2027-10-31'])assert.equal(bookingDue(trip(date,'02:30'),date+'T00:00Z').length,0);
});
test('exact imported offset works across local midnight with no inferred destination zone',()=>{
 const t=trip();t.activities=[];t.bookings[0]={...t.bookings[0],source:'email',notes:'Orari origine Gmail: 2027-01-15T01:00+09:00',startDate:new Date('2027-01-14T16:00Z')};const due=bookingDue(t,'2027-01-14T13:00Z');assert.equal(due.length,1);assert.equal(due[0].eventAt,Date.parse('2027-01-14T16:00Z'));
});
test('date-only, missing coordinates, mismatched manual clocks, done and generic bounds are excluded',()=>{
 for(const change of [t=>t.activities[0].time='',t=>t.activities[0].time='00:00',t=>t.activities[0].latitude=null,t=>t.activities[0].done=true,t=>t.activities[0].time='11:00',t=>t.bookings[0].notes='Limiti orari origine Gmail (non appuntamenti): 2027-01-15T10:00+01:00']){const t=trip();change(t);assert.equal(bookingDue(t,'2027-01-15T06:00Z').length,0);}
 const t=trip();t.bookings[0]={...t.bookings[0],source:'email',notes:'Orari origine Gmail: 2027-01-15',startDate:new Date('2027-01-15T00:00Z')};assert.equal(bookingDue(t,'2027-01-14T21:00Z').length,0);
});
test('activities require opt-in and retain exact approved text; saved all-false preferences never re-enable',()=>{
 const t=trip(),now=Date.parse('2027-01-14T09:00Z');assert(!reminders.duePushReminders(t,null,now).some(r=>r.key.startsWith('activity:')));const due=reminders.duePushReminders(t,{tripReminders:false,bookingUpdates:false,activityReminders:true},now);assert.equal(due.length,1);assert.equal(due[0].payload.body,'Domani si esplora! 🗺️ Ti aspetta Museo. Scopri i dettagli del tuo itinerario.');assert.equal(reminders.duePushReminders(t,{tripReminders:false,bookingUpdates:false,activityReminders:false},now).length,0);
});

function prefsHarness(saved=null){let record=saved,writes=0;const db={notificationPreference:{findUnique:async()=>record,upsert:async({create,update})=>{writes++;record=record?{...record,...update}:create;return record;}}};const route=loader({'next/server':{NextResponse:{json:(v,o)=>Response.json(v,o)}},[path.resolve('lib/auth')]:{currentUser:async()=>({id:'u'})},[path.resolve('lib/prisma')]:{prisma:db}})('app/api/notification-preferences/route.ts');return{route,get record(){return record;},get writes(){return writes;}};}
const patch=body=>new Request('https://nami.test/api/notification-preferences',{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
test('missing preferences return ON/ON/OFF without writes; first save supplies new defaults',async()=>{
 const h=prefsHarness(),p=await(await h.route.GET()).json();assert.equal(h.writes,0);assert.equal(p.tripReminders,true);assert.equal(p.bookingUpdates,true);assert.equal(p.activityReminders,false);await h.route.PATCH(patch({tripReminders:false}));assert.equal(h.record.tripReminders,false);assert.equal(h.record.bookingUpdates,true);assert.equal(h.record.activityReminders,false);
});
test('saved true/false values and timings survive GET and partial PATCH; malformed booleans cannot opt in',async()=>{
 const original={tripReminders:false,bookingUpdates:false,activityReminders:true,reminderDaysBefore:14,activityHoursBefore:48},h=prefsHarness(original);assert.deepEqual(await(await h.route.GET()).json(),original);await h.route.PATCH(patch({expenseUpdates:false}));assert.deepEqual(h.record,{...original,expenseUpdates:false});for(const value of ['false',1,null])assert.equal((await h.route.PATCH(patch({tripReminders:value}))).status,400);assert.equal(h.record.tripReminders,false);
});
test('global migration is additive, changes only future preference defaults and keeps ledger intact',()=>{
 const sql=fs.readFileSync('docs/proposals/push-global.sql','utf8');assert(sql.includes('ADD COLUMN "checkpoint"'));assert(sql.includes('ADD COLUMN "bookingStartedAt"'));assert(sql.includes('SET DEFAULT false'));assert(!/\b(?:UPDATE|DELETE|TRUNCATE|DROP)\s+"/i.test(sql));assert(!sql.includes('ALTER TABLE "PushDelivery"'));
});

test('general delivery authorizes a non-pilot registered device; revocation after claim prevents transport',async()=>{
 for(const revoke of [false,true]){
  const f=fakeDb(),store=new(loader()('lib/push-store.ts').PushStore)(f.db),hash=loader()('lib/push-crypto.ts').pushHash;
  const row={id:hash('b:ep'),userId:'b',deviceHash:'token',endpointHash:'ep',fingerprint:'fp',ciphertext:'sealed',keyVersion:1};await store.register({userId:'b',sessionId:'sb'},row);
  let calls=0;const create=f.db.pushDelivery.create;f.db.pushDelivery.create=async args=>{const result=await create(args);if(revoke)f.devices.splice(0);return result;};
  const subscription={endpoint:'https://web.push.apple.com/synthetic',keys:{p256dh:'A'.repeat(87),auth:'A'.repeat(22)}};
  const load=loader({[path.resolve('lib/prisma')]:{prisma:f.db},[path.resolve('lib/push-server')]:{pushConfig:()=>({cipher:{open:()=>subscription}})},[path.resolve('lib/push-transport')]:{transportPush:async()=>{calls++;return'accepted';}}},{process:{env:{NAMI_PUSH_AUTOMATIC_MODE:'general',NAMI_PUSH_GENERAL_ENABLED:'true',NAMI_PUSH_GENERAL_ROLLOUT_PERCENT:'100',NAMI_PUSH_SEND_ENABLED:'true',NAMI_PUSH_PILOT_USER_ID:'a'}}});
  const result=await load('lib/push-delivery.ts').deliverPush(row,'activity:new',{});assert.equal(result,revoke?'revoked':'accepted');assert.equal(calls,revoke?0:1);assert.equal(f.deliveries.length,1);
 }
});
test('expired encrypted subscription is removed before claim and never transported',async()=>{
 const f=fakeDb(),store=new(loader()('lib/push-store.ts').PushStore)(f.db),hash=loader()('lib/push-crypto.ts').pushHash,row={id:hash('a:ep'),userId:'a',deviceHash:'token',endpointHash:'ep',fingerprint:'fp',ciphertext:'sealed',keyVersion:1};await store.register({userId:'a',sessionId:'sa'},row);
 const load=loader({[path.resolve('lib/prisma')]:{prisma:f.db},[path.resolve('lib/push-server')]:{pushConfig:()=>({cipher:{open:()=>({expirationTime:Date.now()-1})}})},[path.resolve('lib/push-transport')]:{transportPush:()=>{throw Error('must not send');}}},{process:{env:{NAMI_PUSH_AUTOMATIC_PILOT_ENABLED:'true',NAMI_PUSH_PILOT_USER_ID:'a',NAMI_PUSH_SEND_ENABLED:'true'}}});assert.equal(await load('lib/push-delivery.ts').deliverPush(row,'event',{}),'expired');assert.equal(f.devices.length,0);assert.equal(f.deliveries.length,0);
});
test('lost lease fences the next send and cannot release the successor lease',async()=>{
 const h=harness({events:3});const update=h.db.pushJobState.updateMany;let saved=0;
 h.db.pushJobState.updateMany=async args=>{if(args.data.checkpoint&&++saved===4)h.steal();return update(args);};
 await assert.rejects(h.run(),e=>e.status===503);assert.equal(h.sends.length,1);assert(h.state.leaseUntil.getTime()>clockStart+300000);
});
test('future booking thresholds remain eligible after activation, old thresholds never catch up',()=>{
 const t=trip(),at=Date.parse('2027-01-15T06:00Z');assert.equal(bookingDue(t,'2027-01-15T06:10Z',at-1).length,1);assert.equal(bookingDue(t,'2027-01-15T06:10Z',at+1).length,0);
});

test('booking cadence gate defaults OFF even with saved category ON; explicit activation enables candidates',async()=>{
 const off=harness({kind:'booking'});await off.run();assert.equal(off.sends.length,0);assert.equal(off.state.bookingStartedAt,null);
 const on=harness({kind:'booking',env:{NAMI_PUSH_BOOKING_REMINDERS_ENABLED:'true'}});await on.run();assert.equal(on.sends.length,1);
});
test('real scheduler skips the first overdue booking but delivers a future threshold once after restart',async()=>{
 const t=trip(),options={tripData:t,env:{NAMI_PUSH_BOOKING_REMINDERS_ENABLED:'true'}};
 const late=harness(options);late.advance(22*3600000+10*60000);await late.run();assert.equal(late.sends.length,0);
 const early=harness(options);await early.run();assert.equal(early.sends.length,1);early.advance(22*3600000);early.restart();await early.run();assert.equal(early.sends.length,2);assert.equal(early.sends[1][1],'booking:b:2027-01-15');await early.run();assert.equal(early.sends.length,2);
});
test('departure uses destination evidence and never an outbound transport origin alone',()=>{
 const t=trip();t.activities[0].latitude=40.71;t.activities[0].longitude=-74;
 assert.equal(reminders.tripZone(t),'Europe/Rome');t.activities=t.activities.slice(0,1);assert.equal(reminders.tripZone(t),'');assert.equal(reminders.duePushReminders(t,null,Date.parse('2027-01-14T08:00Z')).length,0);
});

test('booking keys remain compatible with the legacy ledger across destination-zone evidence changes',()=>{
 const t=trip();t.activities=[{...t.activities[0],bookingId:'other',latitude:40.71,longitude:-74}];t.bookings[0]={...t.bookings[0],source:'email',notes:'Orari origine Gmail: 2027-01-15T00:00Z',startDate:new Date('2027-01-15T00:00Z')};assert.equal(reminders.tripZone(t),'');const due=bookingDue(t,'2027-01-14T21:00Z');assert.equal(due.length,1);assert.equal(due[0].key,'booking:b:2027-01-14');
});

test('manual hotel check-in policy has no certainty metadata and is excluded even with coordinates',()=>{const t=trip();t.bookings[0].type='hotel';t.bookings[0].notes='Check-in dalle 10:00 alle 18:00';assert.equal(bookingDue(t,'2027-01-15T06:00Z').length,0);});

test('50 and 51 users finish without an empty reset invocation; no user is skipped across send limits',async()=>{
 for(const count of [50,51,121]){
  const empty=harness({count,events:0}),r=await empty.run();assert.equal(r.scanned,count);assert.equal(r.pages,Math.ceil(count/50));assert.equal(r.limited,false);assert.equal(empty.state.cursorUserId,'');
  const h=harness({count});let steps=0,result;do{result=await h.run();h.restart();assert(++steps<12);}while(result.limited);assert.equal(h.sends.length,count);assert.equal(new Set(h.sends.map(v=>v[0])).size,count);await h.run();assert.equal(h.sends.length,count);
 }
});
test('out-of-cohort users do not consume application pages or delay selected users',async()=>{
 const h=harness({count:600,env:{NAMI_PUSH_GENERAL_ROLLOUT_PERCENT:'5'}}),scope=loader({}, {process:{env:h.env}})('lib/push-pilot-scope.ts');const expected=h.users.filter(u=>scope.inAutomaticScope(u.id,scope.automaticScope())).map(u=>u.pushDevices[0].id);let result;do{result=await h.run();}while(result.limited);assert.equal(h.sends.map(x=>x[0]).sort().join(','),expected.sort().join(','));assert(expected.length<50);assert(h.reads.every(r=>r.percent===5));
});
test('a frozen audience upper bound prevents a growing tail from making a sweep endless',async()=>{
 const h=harness({count:600,events:0});let r=await h.run();assert.equal(r.scanned,500);assert.equal(JSON.parse(h.state.checkpoint).audienceThrough,'u599');h.users.push({id:'z-new',email:'new@nami.invalid',notificationPreference:null,pushDevices:[{id:'d-new',userId:'z-new'}]});h.restart();r=await h.run();assert.equal(r.scanned,100);assert.equal(r.limited,false);r=await h.run();assert.equal(r.scanned,500);r=await h.run();assert.equal(r.scanned,101);assert.equal(r.limited,false);
});
test('candidate crossing the selection end during fresh authorization remains valid within bounded dispatch grace',async()=>{
 const h=harness({tripData:trip(),freshDelay:3000,env:{NAMI_PUSH_BOOKING_REMINDERS_ENABLED:'true'}});h.advance(Date.parse('2027-01-15T05:59:59Z')-h.clock);await h.run();h.advance(Date.parse('2027-01-15T06:34:58Z')-h.clock);const r=await h.run();assert.equal(r.attempted,1);assert.equal(h.sends.length,1);assert.equal(h.sends[0][1],'booking:b:2027-01-15');assert(h.clock>Date.parse('2027-01-15T06:35Z'));
});
test('jittered healthy invocations cover persistent intervals once, while an outage advances the no-backfill barrier',async()=>{
 const h=harness({tripData:trip(),env:{NAMI_PUSH_BOOKING_REMINDERS_ENABLED:'true'}});h.advance(Date.parse('2027-01-15T05:50Z')-h.clock);await h.run();h.advance(29*60000);await h.run();assert.equal(h.sends.length,1);h.advance(24*60000);h.restart();await h.run();assert.equal(h.sends.length,1);
 const outage=harness({tripData:trip(),env:{NAMI_PUSH_BOOKING_REMINDERS_ENABLED:'true'}});outage.advance(Date.parse('2027-01-15T05:50Z')-outage.clock);await outage.run();outage.advance(36*60000);const r=await outage.run();assert.equal(r.bookingWindowReset,'interruption');assert.equal(outage.sends.length,0);assert.equal(outage.state.bookingStartedAt.getTime(),outage.clock);
});
test('a new deployment discards old selection intervals without clearing delivery deduplication',async()=>{
 const h=harness({tripData:trip(),env:{NAMI_PUSH_BOOKING_REMINDERS_ENABLED:'true',VERCEL_DEPLOYMENT_ID:'dpl_first'}});h.advance(Date.parse('2027-01-15T05:55Z')-h.clock);await h.run();h.advance(15*60000);h.env.VERCEL_DEPLOYMENT_ID='dpl_next';h.restart();const r=await h.run();assert.equal(r.bookingWindowReset,'deployment');assert.equal(h.sends.length,0);assert.equal(h.state.bookingStartedAt.getTime(),h.clock);
 const sent=harness({events:1,env:{VERCEL_DEPLOYMENT_ID:'dpl_first'}});await sent.run();sent.env.VERCEL_DEPLOYMENT_ID='dpl_next';await sent.run();assert.equal(sent.sends.length,1);
});
test('production bookings fail closed without deployment identity, before database writes',async()=>{const h=harness({env:{NODE_ENV:'production',NAMI_PUSH_BOOKING_REMINDERS_ENABLED:'true'}});await assert.rejects(h.run(),e=>e.status===503);assert.equal(h.writes,0);});
test('frozen candidate cannot become arbitrarily late or survive past the actual booking start',()=>{
 const window={from:Date.parse('2027-01-15T05:55Z'),through:Date.parse('2027-01-15T06:29:58Z')},t=trip();const count=at=>reminders.duePushReminders(t,null,Date.parse(at),window.from,window).filter(r=>r.key.startsWith('booking:')).length;
 assert.equal(count('2027-01-15T06:30:01Z'),1);assert.equal(count('2027-01-15T06:45:00Z'),1);assert.equal(count('2027-01-15T06:45:00.001Z'),0);assert.equal(count('2027-01-15T09:00:00Z'),0);
});
test('frozen selection survives restart and later threshold crossings are deferred to the next sweep',async()=>{
 const h=harness({count:3,events:523});await h.run();const first=JSON.parse(h.state.checkpoint);h.advance(20*60000);h.restart();await h.run();const next=JSON.parse(h.state.checkpoint);assert.equal(next.from,first.from);assert.equal(next.through,first.through);assert.equal(h.sends.length,1000);assert.equal(new Set(h.sends.map(x=>JSON.stringify(x))).size,1000);
});
test('provider retry never starts a new HTTP attempt beyond the dispatch deadline',async()=>{
 let clock=1000,calls=0;class Clock extends Date{static now(){return clock;}}const transport=loader({}, {Date:Clock})('lib/push-transport.ts').transportPush;
 const result=await transport({}, {}, {}, async()=>{calls++;clock=2001;throw{statusCode:429,headers:{'retry-after':'0'}};},2000);assert.equal(result,'outside_window');assert.equal(calls,1);
});

test('delay after a claim cannot start transport beyond the persisted booking deadline',async()=>{
 let clock=1000,calls=0;class Clock extends Date{constructor(...a){super(...(a.length?a:[clock]));}static now(){return clock;}}
 const f=fakeDb(),hash=loader()('lib/push-crypto.ts').pushHash,store=new(loader()('lib/push-store.ts').PushStore)(f.db),row={id:hash('a:ep'),userId:'a',deviceHash:'token',endpointHash:'ep',fingerprint:'fp',ciphertext:'sealed',keyVersion:1};await store.register({userId:'a',sessionId:'sa'},row);
 const create=f.db.pushDelivery.create;f.db.pushDelivery.create=async args=>{const r=await create(args);clock=2001;return r;};
 const load=loader({[path.resolve('lib/prisma')]:{prisma:f.db},[path.resolve('lib/push-server')]:{pushConfig:()=>({cipher:{open:()=>({endpoint:'https://web.push.apple.com/synthetic',keys:{p256dh:'A'.repeat(87),auth:'A'.repeat(22)}})}})},[path.resolve('lib/push-transport')]:{transportPush:async()=>{calls++;return'accepted';}}},{Date:Clock,process:{env:{NAMI_PUSH_AUTOMATIC_PILOT_ENABLED:'true',NAMI_PUSH_PILOT_USER_ID:'a',NAMI_PUSH_SEND_ENABLED:'true'}}});
 assert.equal(await load('lib/push-delivery.ts').deliverPush(row,'booking:deadline',{},undefined,2000),'outside_window');assert.equal(calls,0);assert.equal(f.deliveries[0].state,'outside_window');
});
test('an actually advanced daily calendar still suppresses stale departure/activity reminders',async()=>{
 const t=trip();t.bookings=[];t.activities=t.activities.filter(a=>!a.bookingId);const h=harness({tripData:t,freshDelay:3000});h.advance(Date.parse('2027-01-14T22:59:58Z')-h.clock);await h.run();assert.equal(h.sends.length,0);
});

test('new booking thresholds with earlier sort keys are processed in the next window after a partial-user resume',async()=>{
 const t=trip();t.activities=t.activities.filter(a=>!a.bookingId);const base={...t.bookings[0],source:'email',startDate:new Date('2027-01-15T09:00Z'),notes:'Orari origine Gmail: 2027-01-15T10:00+01:00'};t.bookings=Array.from({length:25},(_,i)=>({...base,id:'m'+String(i).padStart(2,'0')}));
 const h=harness({tripData:t,sendAdvance:n=>n===20?41000:0,env:{NAMI_PUSH_BOOKING_REMINDERS_ENABLED:'true'}});h.advance(Date.parse('2027-01-15T05:59:50Z')-h.clock);await h.run();h.advance(10000);let r=await h.run();assert(r.limited);assert.equal(h.sends.length,20);
 t.bookings.push({...base,id:'a-new',startDate:new Date('2027-01-15T09:15Z'),notes:'Orari origine Gmail: 2027-01-15T10:15+01:00'});h.advance(15*60000);h.restart();r=await h.run();assert.equal(h.sends.length,25);assert.equal(r.limited,false);assert(!h.sends.some(([,key])=>key.startsWith('booking:a-new:')));await h.run();assert.equal(h.sends.length,26);assert(h.sends.some(([,key])=>key==='booking:a-new:2027-01-15'));assert.equal(new Set(h.sends.map(v=>JSON.stringify(v))).size,26);
});

test('at most four transports overlap, and persisted progress never passes unsettled sends',async()=>{
 let active=0,maximum=0,batches=0,release=[];let h;
 h=harness({count:8,deliveryHook:()=>new Promise(resolve=>{active++;maximum=Math.max(maximum,active);release.push(()=>{active--;resolve();});if(release.length===4){if(batches++===0){assert.equal(h.state.cursorUserId,'');assert.equal(JSON.parse(h.state.checkpoint).userId,'');}const batch=release;release=[];queueMicrotask(()=>batch.forEach(fn=>fn()));}})});
 const r=await h.run();assert.equal(r.attempted,8);assert.equal(maximum,4);assert.equal(active,0);assert.equal(h.state.leaseUntil.getTime(),0);assert.equal(JSON.parse(h.state.checkpoint).complete,true);
});
test('lease loss drains active sends before rejecting and never releases the successor lease',async()=>{
 let release,started;const began=new Promise(r=>started=r);let finished=false;
 const h=harness({count:2,deliveryHook:()=>new Promise(resolve=>{release=()=>{finished=true;resolve();};started();})});const job=h.run();await began;h.steal();setTimeout(()=>release(),10);await assert.rejects(job,e=>e.status===503);assert(finished);assert.equal(h.sends.length,1);assert(h.state.leaseUntil.getTime()>clockStart+300000);assert.equal(h.state.cursorUserId,'');
});
test('kill switch stops new dispatches after draining the current bounded group',async()=>{
 let release=[];let h;h=harness({count:10,deliveryHook:()=>new Promise(resolve=>{release.push(resolve);if(release.length===4){h.env.NAMI_PUSH_KILL_SWITCH='true';const batch=release;release=[];queueMicrotask(()=>batch.forEach(fn=>fn()));}})});await assert.rejects(h.run(),e=>e.status===503);assert.equal(h.sends.length,4);assert.equal(h.state.leaseUntil.getTime(),0);
});
test('batch cleanup failure falls back per user and preserves failure isolation',async()=>{
 const h=harness({count:3});h.db.pushDevice.deleteMany=async({where})=>{if(typeof where.userId==='object'||where.userId==='u000')throw Error('cleanup failure');return{count:0};};const r=await h.run();assert.equal(r.failed,1);assert.equal(h.sends.length,2);
});
