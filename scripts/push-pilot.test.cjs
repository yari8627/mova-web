const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),ts=require('typescript'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');
function loader(mocks={},globals={}){
 const cache=new Map();
 function load(file){file=path.resolve(root,file);if(cache.has(file))return cache.get(file);const exports={};cache.set(file,exports);
 const requireMock=name=>{if(name in mocks)return mocks[name];if(name.startsWith('.'))return load(path.resolve(path.dirname(file),name)+'.ts');return require(name);};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,{exports,require:requireMock,Buffer,URL,Request,Response,Uint8Array,Date,console,setTimeout,clearTimeout,process:{env:{}},...globals},{filename:file});return exports;
 }return load;
}
function fixture(){const curve=crypto.createECDH('prime256v1');curve.generateKeys();return{endpoint:'https://web.push.apple.com/synthetic',expirationTime:null,keys:{p256dh:curve.getPublicKey().toString('base64url'),auth:Buffer.alloc(16,7).toString('base64url')}};}
function env(){const pair=crypto.createECDH('prime256v1');pair.generateKeys();return{NAMI_PUSH_PILOT_USER_ID:'pilot-synthetic',NAMI_PUSH_VAPID_PUBLIC_KEY:pair.getPublicKey().toString('base64url'),NAMI_PUSH_VAPID_PRIVATE_KEY:pair.getPrivateKey().toString('base64url'),NAMI_PUSH_VAPID_SUBJECT:'mailto:push@nami.test'};}
const policy=loader()('lib/push-pilot-policy.ts');
test('subscription validation accepts synthetic Apple device and rejects arbitrary hosts, properties, expired or malformed keys',()=>{
 const sub=fixture();assert.equal(policy.validatePushSubscription(sub).endpoint,sub.endpoint);
 for(const changed of [{endpoint:'https://localhost/a'},{endpoint:'https://web.push.apple.com.evil.test/a'},{endpoint:'http://web.push.apple.com/a'},{endpoint:'https://user@web.push.apple.com/a'},{expirationTime:1},{keys:{...sub.keys,auth:'x'}},{extra:'forbidden'}])assert.throws(()=>policy.validatePushSubscription({...sub,...changed}));
});
test('browser capability distinguishes iPhone Home installation, denied permission and unsupported browser',()=>{
 const base={secure:true,serviceWorker:true,push:true,notifications:true,ios:true,standalone:true,permission:'granted'};
 assert.equal(policy.browserPushState(base),'granted');assert.equal(policy.browserPushState({...base,standalone:false}),'install');assert.equal(policy.browserPushState({...base,permission:'denied'}),'denied');assert.equal(policy.browserPushState({...base,push:false}),'unsupported');assert.equal(policy.browserPushState({...base,permission:'default'}),'prompt');
});
test('configuration fails closed for absent pilot, mismatched key pair and invalid subject',()=>{
 const e=env(),load=loader({'web-push':{}},{process:{env:e}}),core=load('lib/push-pilot.ts');assert(core.pilotConfig());
 delete e.NAMI_PUSH_PILOT_USER_ID;assert.equal(core.pilotConfig(),null);e.NAMI_PUSH_PILOT_USER_ID='pilot';e.NAMI_PUSH_VAPID_SUBJECT='http://nami.test';assert.equal(core.pilotConfig(),null);e.NAMI_PUSH_VAPID_SUBJECT='mailto:push@nami.test';e.NAMI_PUSH_VAPID_PUBLIC_KEY='wrong';assert.equal(core.pilotConfig(),null);
});
test('curve is valid, tickets are single-use, scoped, expire and cool down; cold starts fail closed',()=>{
 const core=loader({'web-push':{}})('lib/push-pilot.ts');core.validatePilotCurve(fixture());assert.throws(()=>core.validatePilotCurve({...fixture(),keys:{p256dh:'A'.repeat(87)}}));
 const ticket=core.issuePilotTicket('pilot',1000);assert.equal(ticket,core.issuePilotTicket('pilot',2000));assert.throws(()=>core.consumePilotTicket('other',ticket,3000));core.consumePilotTicket('pilot',ticket,3000);assert.throws(()=>core.consumePilotTicket('pilot',ticket,3000));assert.throws(()=>core.issuePilotTicket('pilot',4000));
 const next=core.issuePilotTicket('pilot',64000);assert.throws(()=>core.consumePilotTicket('pilot',next,124000));assert.throws(()=>loader({'web-push':{}})('lib/push-pilot.ts').consumePilotTicket('pilot',next,64001));
});
test('bounded JSON rejects oversized body, non-JSON and invalid JSON',async()=>{
 const core=loader({'web-push':{}})('lib/push-pilot.ts');for(const [body,type] of [['x'.repeat(4097),'application/json'],['{}','text/plain'],['{','application/json']])await assert.rejects(()=>core.pilotBody(new Request('https://nami.test',{method:'POST',headers:{'content-type':type},body})));
 assert.equal((await core.pilotBody(new Request('https://nami.test',{method:'POST',headers:{'content-type':'application/json'},body:'{"ok":true}'}))).ok,true);
});
test('real web-push builds encrypted request locally without contacting the provider',async()=>{
 const webpush=await import('web-push'),e=env(),sub=fixture();const details=webpush.generateRequestDetails(sub,'synthetic greeting',{vapidDetails:{subject:e.NAMI_PUSH_VAPID_SUBJECT,publicKey:e.NAMI_PUSH_VAPID_PUBLIC_KEY,privateKey:e.NAMI_PUSH_VAPID_PRIVATE_KEY},TTL:300});
 assert.equal(details.endpoint,sub.endpoint);assert(details.headers.Authorization||details.headers.authorization);assert(details.body.length>0);assert(!details.body.includes(Buffer.from('synthetic greeting')));
});
test('send uses fixed greeting, finite timeout and no retry; provider acceptance is not receipt',async()=>{
 const e=env(),core=loader({'web-push':{}},{process:{env:e}})('lib/push-pilot.ts'),config=core.pilotConfig();let calls=0;
 assert.equal(await core.sendPilot(fixture(),config,async(sub,payload,opts)=>{calls++;assert.equal(JSON.parse(payload).body,'Ciao da NAMI! 🎈');assert.equal(JSON.parse(payload).url,'/');assert.equal(opts.timeout,5000);assert.equal(opts.TTL,300);return{statusCode:201};}),'accepted');assert.equal(calls,1);
 for(const [code,status] of [[410,'subscription_expired'],[403,'vapid_error'],[429,'rate_limited'],[500,'uncertain']]){let attempts=0;assert.equal(await core.sendPilot(fixture(),config,async()=>{attempts++;throw{statusCode:code,body:'private'};}),status);assert.equal(attempts,1);}
});
function routeHarness(onDelay=()=>{}){const e=env(),jobs=[],logs=[],sends=[];let user={id:e.NAMI_PUSH_PILOT_USER_ID};const load=loader({'next/server':{after:fn=>jobs.push(fn)},'../../../lib/auth':{currentUser:async()=>user},'web-push':{sendNotification:async(...args)=>{sends.push(args);return{statusCode:201};}}},{process:{env:e},setTimeout:(fn,delay)=>{assert.equal(delay,12000);onDelay(e);fn();},console:{info:s=>logs.push(s)}});return{route:load('app/api/push-pilot/route.ts'),jobs,logs,sends,e,user:v=>user=v};}
const request=(ticket,extra={},headers={})=>new Request('https://mova-web-flax.vercel.app/api/push-pilot',{method:'POST',headers:{origin:'https://mova-web-flax.vercel.app','sec-fetch-site':'same-origin','content-type':'application/json',...headers},body:JSON.stringify({ticket,subscription:fixture(),...extra})});
test('route defaults OFF, rejects anonymous and non-pilot, exposes only public key and ticket',async()=>{
 const h=routeHarness();h.user(null);assert.equal((await h.route.GET()).status,403);h.user({id:'other'});assert.equal((await h.route.GET()).status,403);h.user({id:h.e.NAMI_PUSH_PILOT_USER_ID});const result=await h.route.GET();assert.equal(result.headers.get('cache-control'),'private, no-store');assert.deepEqual(Object.keys(await result.json()).sort(),['publicKey','ticket']);delete h.e.NAMI_PUSH_PILOT_USER_ID;assert.equal((await h.route.GET()).status,404);assert.equal(h.sends.length,0);
});
test('route rejects cross-origin, custom payload and invalid subscription before scheduling',async()=>{
 const h=routeHarness(),{ticket}=await(await h.route.GET()).json();assert.equal((await h.route.POST(request(ticket,{}, {origin:'https://evil.test'}))).status,403);assert.equal((await h.route.POST(request(ticket,{message:'custom'}))).status,400);assert.equal((await h.route.POST(request(ticket,{subscription:{endpoint:'http://localhost'}}))).status,400);h.user(null);assert.equal((await h.route.POST(request(ticket))).status,403);assert.equal(h.jobs.length,0);
});
test('full synthetic API queues once, returns before sending, then logs status only',async()=>{
 const h=routeHarness(),{ticket}=await(await h.route.GET()).json();const results=await Promise.all([h.route.POST(request(ticket)),h.route.POST(request(ticket))]);assert.deepEqual(results.map(r=>r.status).sort(),[202,409]);assert.equal(h.sends.length,0);assert.equal(h.jobs.length,1);await h.jobs[0]();assert.equal(h.sends.length,1);assert.deepEqual(h.logs,['NAMI push pilot delivery','NAMI push pilot: accepted']);assert.equal((await h.route.GET()).status,429);
});
test('service worker shows fixed notification and opens only NAMI, ignoring payload links',async()=>{
 const handlers={},shown=[],opened=[];let closed=false;
 const self={location:{origin:'https://mova-web-flax.vercel.app'},addEventListener:(name,fn)=>handlers[name]=fn,registration:{showNotification:async(...args)=>shown.push(args)},clients:{matchAll:async()=>[],openWindow:async url=>opened.push(url)}};
 vm.runInNewContext(fs.readFileSync(path.join(root,'public/sw.js'),'utf8'),{self,URL});let pending;handlers.push({data:{json:()=>({body:'Ciao da NAMI! 🎈',url:'/',tag:'nami-iphone-pilot'})},waitUntil:p=>pending=p});await pending;assert.equal(shown[0][1].body,'Ciao da NAMI! 🎈');handlers.notificationclick({notification:{data:shown[0][1].data,close:()=>closed=true},waitUntil:p=>pending=p});await pending;assert(closed);assert.deepEqual(opened,['https://mova-web-flax.vercel.app/']);assert(handlers.fetch&&handlers.install&&handlers.activate);let handshake;handlers.message({data:'NAMI_PUSH_PILOT_READY',ports:[{postMessage:v=>handshake=v}]});assert.equal(handshake,'NAMI_PUSH_PILOT_READY');
});
const nodes=n=>!n||typeof n!=='object'?[]:[n,...[n.props?.children].flat(Infinity).flatMap(nodes)];
function browserHarness({permission='default',standalone=true,denied=false,fetchError=false,existingKey=null,status=200,configError=false,unsupported=false,ios=true,componentFile='app/components/push-pilot.tsx',autoRegistered=false,existingSubscription=false}={}){
 let cursor=0;const state=[],effects=[],events=[],calls=[];let sub=null;
 const react={...require('react'),useState:v=>{const i=cursor++;if(!(i in state))state[i]=v;return[state[i],v=>state[i]=v];},useRef:v=>{const i=cursor++;if(!(i in state))state[i]={current:v};return state[i];},useEffect:fn=>effects.push(fn)};
 const key=env().NAMI_PUSH_VAPID_PUBLIC_KEY;
 const subscription={options:{applicationServerKey:Buffer.from(existingKey||key,'base64url')},toJSON:()=>fixture(),unsubscribe:async()=>{events.push('unsubscribe');sub=null;return true;}};
 if(existingKey||existingSubscription)sub=subscription;
 const registration={update:async()=>events.push('update'),active:{postMessage:(v,ports)=>ports[0].reply(v)},pushManager:{getSubscription:async()=>sub,subscribe:async()=>{events.push('subscribe');sub=subscription;return sub;}}};
 const Notification={permission,requestPermission:()=>{events.push('permission');Notification.permission=denied?'denied':'granted';return Promise.resolve(Notification.permission);}};
 const load=loader({'react':react},{window:{isSecureContext:true,...(unsupported?{}:{PushManager:{}}),Notification},Notification,navigator:{userAgent:ios?'iPhone':'Desktop',platform:ios?'iPhone':'Linux',maxTouchPoints:1,serviceWorker:{register:async()=>{events.push('register');return registration;},ready:Promise.resolve(registration),getRegistration:async()=>registration}},matchMedia:()=>({matches:standalone}),atob:s=>Buffer.from(s,'base64').toString('binary'),MessageChannel:class{constructor(){this.port1={close(){}};this.port2={reply:v=>this.port1.onmessage({data:v})};}},fetch:async(url,options)=>{calls.push(options);if(options?.method==='POST'){if(fetchError)throw Error('offline');return{ok:true,status:202,json:async()=>({queued:true})};}if(configError)throw Error('offline');return{ok:status===200,status,json:async()=>({publicKey:key,ticket:'synthetic',ready:true,registered:autoRegistered})};}});
 const component=load(componentFile);const render=()=>{cursor=0;return component.default();};const find=text=>nodes(render()).find(n=>n.type==='button'&&n.props.children===text);
 return{render,find,events,calls,effects,async mount(){render();effects[0]();await new Promise(r=>setImmediate(r));},status:()=>nodes(render()).find(n=>n.props?.role==='status')?.props.children};
}
test('UI asks permission from click before registration, subscribes, queues and prevents repeat; never claims received',async()=>{
 const h=browserHarness();await h.mount();assert.equal(h.events.length,0);await h.find('Attiva notifiche').props.onClick();assert.equal(h.events[0],'permission');assert(h.events.includes('subscribe'));await h.find('Invia notifica di prova').props.onClick();assert.match(h.status(),/Richiesta acquisita/);assert.match(h.status(),/Verifica la ricezione/);assert.equal(h.calls.filter(c=>c?.method==='POST').length,1);await h.find('Invia notifica di prova').props.onClick();assert.equal(h.calls.filter(c=>c?.method==='POST').length,1);await h.find('Disattiva prova su questo dispositivo').props.onClick();assert(h.events.includes('unsubscribe'));
});
test('UI handles Home installation, denied permission and mismatched existing key without sending',async()=>{
 for(const [config,pattern] of [[{standalone:false},/Home/],[{denied:true},/non concesso/],[{existingKey:env().NAMI_PUSH_VAPID_PUBLIC_KEY},/chiave diversa/]]){const h=browserHarness(config);await h.mount();await h.find('Attiva notifiche').props.onClick();assert.match(h.status(),pattern);assert.equal(h.calls.filter(c=>c?.method==='POST').length,0);}
});
test('UI does not retry failed POST',async()=>{const h=browserHarness({fetchError:true});await h.mount();await h.find('Attiva notifiche').props.onClick();await h.find('Invia notifica di prova').props.onClick();assert.equal(h.calls.filter(c=>c?.method==='POST').length,1);assert(h.status());});

 test('panel remains visible during loading and on denied access, disabled pilot, cooldown or network error',async()=>{
   for(const [options,pattern] of [[{status:403},/account pilota/],[{status:404},/non disponibile/],[{status:429},/Attendi un minuto/],[{configError:true},/Connessione/]]){
     const h=browserHarness(options);assert.match(h.status(),/Verifica disponibilità/);await h.mount();assert.match(h.status(),pattern);assert(!h.find('Attiva notifiche'));assert.equal(h.events.length,0);
   }
 });
 test('unsupported desktop and non-installed iPhone explain requirements before any click; installed iPhone remains ready to activate',async()=>{
   for(const [options,pattern] of [[{unsupported:true,ios:false},/non sono disponibili/],[{standalone:false},/Home/],[{permission:'denied'},/Permesso negato/]]){
     const h=browserHarness(options);await h.mount();assert(h.find('Attiva notifiche'));assert.match(h.status(),pattern);assert.equal(h.events.length,0);
   }
   for(const options of [{ios:false},{ios:true,standalone:true}]){const h=browserHarness(options);await h.mount();assert(h.find('Attiva notifiche'));assert.equal(h.events.length,0);}
 });

test('safe delivery metadata distinguishes Apple HTTP rejection, acceptance, timeout, network and unknown without leaking values',async()=>{
 const logs=[],core=loader({'web-push':{}},{console:{info:(label,data)=>logs.push({label,...data})}})('lib/push-pilot.ts');
 const config={pilot:'synthetic',publicKey:'synthetic',privateKey:'sensitive-private',subject:'https://nami.test'};
 const cases=[{status:201,outcome:'accepted',category:'http',httpStatus:201},{error:{statusCode:400,body:'sensitive-body',endpoint:'sensitive-endpoint'},outcome:'rejected',category:'http',httpStatus:400},{error:{statusCode:503},outcome:'rejected',category:'http',httpStatus:503},{error:{message:'Socket timeout'},outcome:'timeout',category:'timeout',httpStatus:null},{error:{code:'ETIMEDOUT'},outcome:'timeout',category:'timeout',httpStatus:null},{error:{code:'ECONNRESET'},outcome:'unknown',category:'network',httpStatus:null},{error:{message:'sensitive-message',code:'sensitive-code'},outcome:'unknown',category:'unclassified',httpStatus:null}];
 for(const c of cases){const result=await core.sendPilot(fixture(),config,async()=>{if(c.error)throw c.error;return{statusCode:c.status};});const log=logs.at(-1);assert.equal(log.outcome,c.outcome);assert.equal(log.category,c.category);assert.equal(log.httpStatus,c.httpStatus);assert(log.durationMs>=0);assert(!JSON.stringify(log).includes('sensitive'));if(c.error && ![401,403,404,410,429].includes(c.error.statusCode))assert.equal(result,'uncertain');}
});

test('Apple reason is parsed only from bounded JSON with exact allowlist; raw data never logged',async()=>{
 const logs=[],core=loader({'web-push':{}},{console:{info:(label,data)=>logs.push(data)}})('lib/push-pilot.ts');
 for(const reason of ['BadTtl','BadUrgency','BadWebPushRequest','BadWebPushTopic','VapidPkHashMismatch'])assert.equal(core.safeApplePushReason(JSON.stringify({reason,private:'sensitive'})),reason);
 for(const body of ['invalid','null','{}',JSON.stringify({reason:'sensitive-endpoint'}),JSON.stringify({reason:{value:'BadTtl'}}),' '.repeat(4097),{reason:'BadTtl'}])assert.equal(core.safeApplePushReason(body),null);
 const config={pilot:'synthetic',publicKey:'synthetic',privateKey:'sensitive',subject:'https://nami.test'};
 await core.sendPilot(fixture(),config,async()=>{throw{statusCode:400,body:JSON.stringify({reason:'BadWebPushRequest',token:'sensitive'})};});assert.equal(logs.at(-1).appleReason,'BadWebPushRequest');assert(!JSON.stringify(logs).includes('sensitive'));
 await core.sendPilot({...fixture(),endpoint:'https://fcm.googleapis.com/synthetic'},config,async()=>{throw{statusCode:400,body:'{"reason":"BadTtl"}'};});assert.equal(logs.at(-1).appleReason,null);
});

test('pilot actual web-push request omits Topic and preserves VAPID subject and encrypted greeting',async()=>{
 const webpush=await import('web-push'),e=env(),core=loader({'web-push':{}},{process:{env:e},console:{info(){}}})('lib/push-pilot.ts'),config=core.pilotConfig();let built=0;
 const result=await core.sendPilot(fixture(),config,async(sub,payload,options)=>{
   assert.equal(Object.hasOwn(options,'topic'),false);
   assert.equal(options.vapidDetails.subject,e.NAMI_PUSH_VAPID_SUBJECT);
   assert.equal(JSON.parse(payload).body,'Ciao da NAMI! 🎈');
   const request=webpush.generateRequestDetails(sub,payload,options);
   assert.equal(Object.keys(request.headers).some(key=>key.toLowerCase()==='topic'),false);
   assert.equal(request.headers.TTL,300);assert.equal(request.headers.Urgency,'high');
   assert(request.headers.Authorization);assert(request.body.length>0);built++;return{statusCode:201};
 });assert.equal(result,'accepted');assert.equal(built,1);
});

test('automatic reminder enable reuses current subscription and explicit disable does not unsubscribe pilot',async()=>{
 const h=browserHarness({componentFile:'app/components/push-reminders.tsx',existingSubscription:true});await h.mount();assert.equal(h.events.length,0);await h.find('Attiva promemoria su questo dispositivo').props.onClick();assert.equal(h.events[0],'permission');assert(!h.events.includes('subscribe'));assert.equal(h.calls.filter(c=>c?.method==='POST').length,1);const body=JSON.parse(h.calls.find(c=>c?.method==='POST').body);assert(body.endpoint);assert(!('ticket'in body));await h.find('Disattiva promemoria su questo dispositivo').props.onClick();assert.equal(h.calls.filter(c=>c?.method==='DELETE').length,1);assert(!h.events.includes('unsubscribe'));
});
test('automatic reminders iPhone Home and denied permission block registration',async()=>{
 for(const opts of [{standalone:false},{permission:'denied'}]){const h=browserHarness({...opts,componentFile:'app/components/push-reminders.tsx'});await h.mount();await h.find('Attiva promemoria su questo dispositivo').props.onClick();assert.equal(h.calls.filter(c=>c?.method==='POST').length,0);assert(h.status());}
});


test('global kill switch blocks manual GET and POST without queuing or sending',async()=>{
 const h=routeHarness(),{ticket}=await(await h.route.GET()).json();
 h.e.NAMI_PUSH_KILL_SWITCH='true';
 assert.equal((await h.route.GET()).status,503);
 assert.equal((await h.route.POST(request(ticket))).status,503);
 assert.equal(h.jobs.length,0);assert.equal(h.sends.length,0);
});
test('global kill switch activated during the 12 second wait suppresses queued manual send',async()=>{
 const h=routeHarness(e=>{e.NAMI_PUSH_KILL_SWITCH='true';}),{ticket}=await(await h.route.GET()).json();
 assert.equal((await h.route.POST(request(ticket))).status,202);
 await h.jobs[0]();assert.equal(h.sends.length,0);
 assert.deepEqual(h.logs,['NAMI push pilot: suspended']);
});
test('manual sender rechecks kill switch even with config captured before suspension',async()=>{
 const e=env(),core=loader({'web-push':{}},{process:{env:e}})('lib/push-pilot.ts'),config=core.pilotConfig();let calls=0;
 e.NAMI_PUSH_KILL_SWITCH='true';
 assert.equal(await core.sendPilot(fixture(),config,async()=>{calls++;return{statusCode:201};}),'suspended');
 assert.equal(calls,0);
});
test('general OFF and global kill switch released during wait allow only authorized pilot',async()=>{
 const h=routeHarness(e=>{e.NAMI_PUSH_KILL_SWITCH='false';});
 h.e.NAMI_PUSH_GENERAL_ENABLED='false';h.e.NAMI_PUSH_GENERAL_ROLLOUT_PERCENT='0';h.e.NAMI_PUSH_KILL_SWITCH='false';
 h.user({id:'other'});assert.equal((await h.route.POST(request('invalid'))).status,403);assert.equal(h.jobs.length,0);
 h.user({id:h.e.NAMI_PUSH_PILOT_USER_ID});const {ticket}=await(await h.route.GET()).json();
 assert.equal((await h.route.POST(request(ticket))).status,202);
 h.e.NAMI_PUSH_KILL_SWITCH='true';await h.jobs[0]();assert.equal(h.sends.length,1);
});
