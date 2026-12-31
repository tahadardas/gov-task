// Integration tests: real production host, PostgreSQL and TLS. No test token endpoint.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, generateKeyPairSync, sign, createHmac } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import https from 'node:https';
import http from 'node:http';

const root=process.cwd();
const dotnet=process.env.DOTNET_BIN??'/opt/homebrew/opt/dotnet@10/bin/dotnet';
const psql=process.env.PSQL_BIN??'/opt/homebrew/opt/postgresql@18/bin/psql';
const socket=process.env.PG_TEST_SOCKET??path.join(tmpdir(),'gov-task-security/pgsocket');
const pgport=process.env.PG_TEST_PORT??'55439';
const db=process.env.PG_TEST_DB??'gov_task_test';
const dir=mkdtempSync(path.join(tmpdir(),'gov-task-api-'));
const sql=text=>{const p=spawnSync(psql,['-h',socket,'-p',pgport,'-d',db,'-v','ON_ERROR_STOP=1','-At'],{input:text,encoding:'utf8'});assert.equal(p.status,0,p.stderr);return p.stdout.trim();};
// The isolated DB must have migrations and no existing identities.
assert.equal(sql('SELECT count(*) FROM auth.app_user'),'0','use a fresh test DB');
const runtimePassword=randomBytes(32).toString('hex');const identityPassword=randomBytes(32).toString('hex');
const schedulerPassword=randomBytes(32).toString('hex');sql(`ALTER ROLE test_runtime PASSWORD '${runtimePassword}'; ALTER ROLE test_identity PASSWORD '${identityPassword}'; ALTER ROLE test_scheduler PASSWORD '${schedulerPassword}';`);
mkdirSync(path.join(dir,'keys'),{mode:0o700});
const openssl=spawnSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',path.join(dir,'tls.key'),'-out',path.join(dir,'tls.crt'),'-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost,IP:127.0.0.1'],{encoding:'utf8'});assert.equal(openssl.status,0,openssl.stderr);
const env={...process.env,DOTNET_ROOT:'/opt/homebrew/opt/dotnet@10/libexec',ASPNETCORE_ENVIRONMENT:'Production',ASPNETCORE_URLS:'https://127.0.0.1:58443;http://127.0.0.1:58440',
 ConnectionStrings__TaskDb:`Host=127.0.0.1;Port=${pgport};Database=${db};Username=test_runtime;Password=${runtimePassword}`,
 ConnectionStrings__IdentityDb:`Host=127.0.0.1;Port=${pgport};Database=${db};Username=test_identity;Password=${identityPassword}`,
 ConnectionStrings__SchedulerDb:`Host=127.0.0.1;Port=${pgport};Database=${db};Username=test_scheduler;Password=${schedulerPassword}`,
 Jwt__Key:randomBytes(64).toString('base64'),Security__PublicOrigin:'https://127.0.0.1:58443',Security__KeyRingPath:path.join(dir,'keys'),
 Kestrel__Certificates__Default__Path:path.join(dir,'tls.crt'),Kestrel__Certificates__Default__KeyPath:path.join(dir,'tls.key')};
const dll=path.join(root,'src/Server/TaskManagement.Api/bin/Release/net10.0/TaskManagement.Api.dll');
const secret='JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
function identity(name,role){const kp=generateKeyPairSync('ec',{namedCurve:'prime256v1'});return {kp,request:{userName:name,displayName:'Synthetic test user',password:randomBytes(24).toString('base64'),role,totpSecret:secret,deviceId:randomUUID(),devicePublicKey:kp.publicKey.export({format:'der',type:'spki'}).toString('base64')}};}
const manager=identity('integration-manager','principal');
const boot=spawnSync(dotnet,[dll,'--bootstrap'],{env,input:JSON.stringify(manager.request),encoding:'utf8'});assert.equal(boot.status,0,boot.stderr);
const agent=new https.Agent({ca:readFileSync(path.join(dir,'tls.crt')),keepAlive:true});
function request(method,url,body,token,extra={}){return new Promise((resolve,reject)=>{const bytes=body===undefined?undefined:Buffer.isBuffer(body)?body:Buffer.from(JSON.stringify(body));const req=https.request(`https://127.0.0.1:58443${url}`,{method,agent,headers:{...(bytes?{'Content-Type':'application/json','Content-Length':bytes.length}:{}),...(token?{Authorization:`Bearer ${token}`} :{}),...extra}},res=>{const chunks=[];res.on('data',x=>chunks.push(x));res.on('end',()=>{const data=Buffer.concat(chunks);resolve({status:res.statusCode,headers:res.headers,body:data.length?(res.headers['content-type']?.includes('application/json')?JSON.parse(data.toString()):data):null});});});req.on('error',reject);if(bytes)req.write(bytes);req.end();});}
let server;
const start=()=>new Promise((resolve,reject)=>{server=spawn(dotnet,[dll],{env,cwd:path.dirname(dll),stdio:['ignore','pipe','pipe']});let output='';server.stdout.on('data',b=>{output+=b.toString();if(output.includes('Now listening on:'))resolve();});server.stderr.on('data',b=>{output+=b.toString();});server.once('exit',code=>reject(new Error(`Host exit ${code}: ${output}`)));const timeout=setTimeout(()=>reject(new Error('Host did not start: '+output)),20000);server.stdout.on('data',()=>{if(output.includes('Now listening on:'))clearTimeout(timeout);});});
const stop=()=>new Promise(resolve=>{if(!server||server.exitCode!==null)return resolve();server.once('exit',resolve);server.kill('SIGTERM');});
function totp(){const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let bits=0,value=0;const key=[];for(const c of secret){value=(value<<5)|alphabet.indexOf(c);bits+=5;if(bits>=8){bits-=8;key.push((value>>bits)&255);value&=(1<<bits)-1;}}const counter=Buffer.alloc(8);counter.writeBigInt64BE(BigInt(Math.floor(Date.now()/30000)));const hash=createHmac('sha1',Buffer.from(key)).update(counter).digest();const i=hash[19]&15;return ((hash.readUInt32BE(i)&0x7fffffff)%1000000).toString().padStart(6,'0');}
async function login(person){const q=await request('GET',`/api/v1/auth/challenge?deviceId=${person.request.deviceId}`);assert.equal(q.status,200);const result=await request('POST','/api/v1/auth/login',{...person.request,totp:totp(),challengeId:q.body.id,deviceSignature:sign('sha256',Buffer.from(q.body.challenge,'base64'),person.kp.privateKey).toString('base64'),client:'android'});assert.equal(result.status,200,JSON.stringify(result.body));return result.body.accessToken;}
let checks=0;function check(actual,expected,label){assert.equal(actual,expected,label);checks++;console.log(`PASS ${label}`);}
try{
 await start();check((await request('GET','/health/live')).status,200,'liveness');check((await request('GET','/health/ready')).status,200,'readiness schema');
 const spoofed=await new Promise((resolve,reject)=>{const req=http.request('http://127.0.0.1:58440/api/v1/auth/csrf',{headers:{Host:'127.0.0.1:58443','X-Forwarded-Proto':'https'}},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});req.on('error',reject);req.end();});check(spoofed,400,'untrusted forwarded proto cannot bypass HTTPS');
 check((await request('GET','/api/v1/tasks')).status,401,'anonymous task listing denied');
 check((await request('POST','/api/v1/auth/local-token',{})).status,401,'local-token absent behind fallback auth');
 const unapprovedDevice=identity('unused','employee');const badChallenge=await request('GET',`/api/v1/auth/challenge?deviceId=${unapprovedDevice.request.deviceId}`);
 check((await request('POST','/api/v1/auth/login',{...manager.request,deviceId:unapprovedDevice.request.deviceId,client:'android',totp:totp(),challengeId:badChallenge.body.id,deviceSignature:sign('sha256',Buffer.from(badChallenge.body.challenge,'base64'),unapprovedDevice.kp.privateKey).toString('base64')})).status,401,'correct password and MFA do not approve a new device');
 const token=await login(manager);const managerMe=(await request('GET','/api/v1/auth/me',undefined,token)).body;check(managerMe.role,'principal','real password + MFA + device signature login');manager.userId=managerMe.userId;
 const employee=identity('integration-employee','employee'),outsider=identity('integration-outsider','employee');
 for(const p of [employee,outsider]){const created=await request('POST','/api/v1/auth/users',p.request,token);check(created.status,201,'manager provisions user and explicit device');p.userId=created.body.id;}
 const employeeToken=await login(employee),outsiderToken=await login(outsider);
 const web=identity('integration-web','employee');check((await request('POST','/api/v1/auth/users',web.request,token)).status,201,'web account explicitly provisioned');
 const csrf=await request('GET','/api/v1/auth/csrf');let cookies=csrf.headers['set-cookie'].map(x=>x.split(';')[0]).join('; ');
 const webChallenge=await request('GET',`/api/v1/auth/challenge?deviceId=${web.request.deviceId}`);
 const webProof={...web.request,totp:totp(),challengeId:webChallenge.body.id,deviceSignature:sign('sha256',Buffer.from(webChallenge.body.challenge,'base64'),web.kp.privateKey).toString('base64'),client:'web'};
 const webLogin=await request('POST','/api/v1/auth/login',webProof,undefined,{Cookie:cookies,'X-CSRF-Token':csrf.body.token,Origin:env.Security__PublicOrigin});check(webLogin.status,200,'web CSRF protected cookie login');
 const authCookie=webLogin.headers['set-cookie'].find(x=>x.startsWith('__Host-GovTask='));check(authCookie.includes('httponly')&&authCookie.includes('secure')&&authCookie.includes('samesite=strict'),true,'Secure HttpOnly Strict cookie');cookies+='; '+authCookie.split(';')[0];
 check((await request('GET','/api/v1/auth/me',undefined,undefined,{Cookie:cookies})).status,200,'cookie session authenticates');
 check((await request('POST','/api/v1/auth/logout',{},undefined,{Cookie:cookies})).status,400,'cookie write without CSRF denied');
 const signedCsrf=await request('GET','/api/v1/auth/csrf',undefined,undefined,{Cookie:cookies});check((await request('POST','/api/v1/auth/logout',{},undefined,{Cookie:cookies,'X-CSRF-Token':signedCsrf.body.token})).status,204,'CSRF validated logout revokes session');
 check((await request('GET','/api/v1/auth/me',undefined,undefined,{Cookie:cookies})).status,401,'logged-out cookie cannot be reused');
 check((await request('GET',`/api/v1/auth/challenge?deviceId=${web.request.deviceId}`)).status,429,'login/challenge endpoint rate limit');
 check((await request('GET','/api/v1/openapi/v1.json',undefined,employeeToken)).status,403,'OpenAPI restricted to manager');
 const openapi=await request('GET','/api/v1/openapi/v1.json',undefined,token);check(openapi.status,200,'OpenAPI generated from actual routes');check(Boolean(openapi.body.paths['/api/v1/tasks']),true,'OpenAPI includes task contract');
 const create={encryptedPayload:randomBytes(64).toString('base64'),priority:3,dueAt:new Date(Date.now()+86400000).toISOString(),idempotencyKey:randomUUID()};
 const made=await request('POST','/api/v1/tasks',create,token);check(made.status,201,'durable task create');const task=made.body;
 const again=await request('POST','/api/v1/tasks',create,token);check(again.body.id,task.id,'idempotent create same entity');
 check((await request('POST','/api/v1/tasks',{...create,priority:2},token)).status,409,'idempotency payload mismatch denied');
 check((await request('POST','/api/v1/tasks',{...create,idempotencyKey:randomUUID()},employeeToken)).status,403,'employee creation denied');
 check((await request('GET',`/api/v1/tasks/${task.id}`,undefined,outsiderToken)).status,404,'BOLA outsider read denied');
 check((await request('GET','/api/v1/tasks',undefined,outsiderToken)).body.items.length,0,'outsider keyset list isolated');
 const assigned=await request('POST',`/api/v1/tasks/${task.id}/assign`,{members:[employee.userId],expectedRevision:1},token);check(assigned.status,200,'owner assigns member');
 check((await request('POST',`/api/v1/tasks/${task.id}/acknowledge`,{expectedRevision:2},token)).status,409,'owner cannot acknowledge on employee behalf');
 check((await request('POST',`/api/v1/tasks/${task.id}/acknowledge`,{expectedRevision:1},employeeToken)).status,409,'stale revision rejected');
 const ack=await request('POST',`/api/v1/tasks/${task.id}/acknowledge`,{expectedRevision:2},employeeToken);check(ack.status,200,'employee confirms own receipt');
 check(sql(`SELECT count(*) FROM core.task_member WHERE task_id='${task.id}' AND person_id='${employee.userId}' AND acknowledged_at IS NOT NULL`),'1','ack persisted to individual membership');
 check((await request('POST',`/api/v1/tasks/${task.id}/transition`,{phase:4,expectedRevision:3},employeeToken)).status,409,'employee cannot close or skip review');
 check((await request('POST',`/api/v1/tasks/${task.id}/transition`,{phase:3,expectedRevision:3,encryptedReason:null},employeeToken)).status,200,'employee submits task for review');
 check((await request('POST',`/api/v1/tasks/${task.id}/transition`,{phase:2,expectedRevision:4,encryptedReason:null},token)).status,400,'return from review requires recorded reason');
 check((await request('POST',`/api/v1/tasks/${task.id}/transition`,{phase:2,expectedRevision:4,encryptedReason:randomBytes(64).toString('base64')},token)).status,200,'owner returns task with encrypted reason');
 const reminder={id:randomUUID(),runAt:new Date(Date.now()+3600000).toISOString(),kind:'scheduled'};
 check((await request('POST',`/api/v1/tasks/${task.id}/reminders`,reminder,employeeToken)).status,200,'persistent reminder created');
 check((await request('POST',`/api/v1/tasks/${task.id}/reminders`,reminder,employeeToken)).status,200,'reminder retry idempotent');
 sql(`UPDATE jobs.reminder SET run_at=now()-interval '1 second' WHERE id='${reminder.id}'; SET ROLE test_scheduler; SELECT jobs.dispatch_due(100); SELECT jobs.dispatch_due(100);`);
 check(sql(`SELECT count(*) FROM jobs.outbox WHERE reminder_id='${reminder.id}'`),'1','scheduler duplicate prevention');
 check((await request('GET','/api/v1/notifications',undefined,employeeToken)).body.items[0].message,'لديك تحديث جديد','notification generic persisted outbox');
 // The server relays opaque MLS commits; these fixtures test transport authorization, not MLS validity.
 const workMembership={id:randomUUID(),baseEpoch:0,devices:[manager.request.deviceId,employee.request.deviceId],writers:[manager.request.deviceId,employee.request.deviceId],commit:randomBytes(64).toString('base64'),welcome:randomBytes(64).toString('base64')};
 check((await request('POST',`/api/v1/tasks/${task.id}/channels/WORK/membership`,workMembership,token)).status,200,'explicit WORK membership durable commit transport');
 check((await request('POST',`/api/v1/tasks/${task.id}/channels/WORK/membership`,workMembership,token)).status,200,'membership retry idempotent');
 check((await request('POST',`/api/v1/tasks/${task.id}/channels/WORK/membership`,{...workMembership,id:randomUUID()},employeeToken)).status,403,'employee cannot modify MLS roster');
 check((await request('POST',`/api/v1/tasks/${task.id}/channels/RESTRICTED/membership`,{...workMembership,id:randomUUID()},token)).status,403,'unmanaged devices excluded from RESTRICTED');
 const obstacle={id:randomUUID(),encryptedDescription:randomBytes(64).toString('base64'),severity:3,followUpAt:null};
 check((await request('POST',`/api/v1/tasks/${task.id}/obstacles`,obstacle,employeeToken)).status,200,'encrypted obstacle stored');
 check((await request('POST',`/api/v1/tasks/${task.id}/obstacles/${obstacle.id}/resolve`,{encryptedResolution:randomBytes(64).toString('base64'),expectedRevision:1},token)).status,204,'manager resolves obstacle without modifying due date');
 const file=randomBytes(36);file.write('TMA2');file.writeBigUInt64BE(1n,11);const fileId=randomUUID();const attachmentUrl=`/api/v1/tasks/${task.id}/channels/WORK/attachments/${fileId}`;
 check((await request('POST',attachmentUrl+'?epoch=1',file,employeeToken,{'Content-Type':'application/octet-stream'})).status,200,'versioned ciphertext attachment stored');
 check((await request('POST',attachmentUrl+'?epoch=1',file,employeeToken,{'Content-Type':'application/octet-stream'})).status,200,'attachment retry idempotent');
 check((await request('GET',attachmentUrl,undefined,token)).body.equals(file),true,'encrypted attachment streamed intact');
 check((await request('GET',attachmentUrl,undefined,outsiderToken)).status,404,'attachment BOLA denied');
 check((await request('POST',`/api/v1/tasks/${task.id}/channels/WORK/attachments/${randomUUID()}?epoch=1`,Buffer.alloc(26214401),employeeToken,{'Content-Type':'application/octet-stream'})).status,413,'encrypted attachment exceeding25MiB denied');
 check(new Date((await request('GET',`/api/v1/tasks/${task.id}`,undefined,token)).body.dueAt).getTime(),new Date(create.dueAt).getTime(),'obstacle did not automatically change due date');
 const dueReminder={id:randomUUID(),runAt:new Date(Date.parse(create.dueAt)-3600000).toISOString(),kind:'due'};await request('POST',`/api/v1/tasks/${task.id}/reminders`,dueReminder,employeeToken);
 const updated=await request('PUT',`/api/v1/tasks/${task.id}`,{priority:3,dueAt:new Date(Date.parse(create.dueAt)+3600000).toISOString(),expectedRevision:5,encryptedPayload:null},token);check(updated.status,200,'owner edits deadline with revision');
 check(sql(`SELECT count(*) FROM jobs.reminder WHERE id='${dueReminder.id}' AND cancelled_at IS NOT NULL`),'1','old deadline reminder cancelled atomically');
 check(sql(`SELECT count(*) FROM jobs.reminder WHERE task_id='${task.id}' AND kind='due' AND cancelled_at IS NULL`),'1','new deadline reminder rescheduled atomically');
 check((await request('GET',`/api/v1/tasks/${task.id}/expenses`,undefined,employeeToken)).status,404,'WORK member cannot read FINANCE');
 check((await request('POST',`/api/v1/tasks/${task.id}/packets`,{channel:'FINANCE',kind:'application',epoch:0,sequence:1,ciphertextBase64:randomBytes(64).toString('base64'),idempotencyKey:randomUUID()},employeeToken)).status,404,'employee without FINANCE membership cannot send financial packet');
 check((await request('PUT',`/api/v1/tasks/${task.id}/members/${employee.userId}/finance`,{access:'write'},token)).status,204,'explicit finance permission assignment');
 check((await request('POST',`/api/v1/tasks/${task.id}/channels/FINANCE/membership`,{...workMembership,id:randomUUID()},token)).status,200,'explicit separately-authorized FINANCE roster');
 const expense={id:randomUUID(),encryptedDetails:randomBytes(64).toString('base64')};
 check((await request('POST',`/api/v1/tasks/${task.id}/expenses`,expense,employeeToken)).status,200,'encrypted expense created');
 check((await request('POST',`/api/v1/tasks/${task.id}/expenses`,expense,employeeToken)).status,200,'expense create idempotent');
 check(sql(`SELECT count(*) FROM core.expense WHERE id='${expense.id}'`),'1','expense not duplicated');
 check((await request('POST',`/api/v1/tasks/${task.id}/expenses/${expense.id}/state`,{state:'submitted',expectedRevision:1},employeeToken)).status,204,'expense submitted');
 check((await request('POST',`/api/v1/tasks/${task.id}/expenses/${expense.id}/state`,{state:'approved',expectedRevision:2},employeeToken)).status,403,'employee self-approval forbidden');
 const approvals=await Promise.all([1,2].map(()=>request('POST',`/api/v1/tasks/${task.id}/expenses/${expense.id}/state`,{state:'approved',expectedRevision:2},token)));
 check(approvals.filter(x=>x.status===204).length,1,'simultaneous expense approval exactly once');
 check(sql(`SELECT count(*) FROM core.expense_event WHERE expense_id='${expense.id}' AND to_state='approved'`),'1','approval history not duplicated');
 check((await request('POST',`/api/v1/tasks/${task.id}/expenses/${expense.id}/state`,{state:'paid',expectedRevision:3},token)).status,204,'payment event durable');
 check((await request('POST',`/api/v1/tasks/${task.id}/expenses/${expense.id}/state`,{state:'paid',expectedRevision:3},token)).status,403,'duplicate payment blocked');
 const ownExpense={id:randomUUID(),encryptedDetails:randomBytes(64).toString('base64')};await request('POST',`/api/v1/tasks/${task.id}/expenses`,ownExpense,token);await request('POST',`/api/v1/tasks/${task.id}/expenses/${ownExpense.id}/state`,{state:'submitted',expectedRevision:1},token);
 check((await request('POST',`/api/v1/tasks/${task.id}/expenses/${ownExpense.id}/state`,{state:'approved',expectedRevision:2},token)).status,403,'manager cannot approve own expense');
 check((await request('GET','/api/v1/reports?period=weekly',undefined,employeeToken)).status,403,'report access requires explicit manager permission');
 check((await request('GET','/api/v1/reports?period=weekly',undefined,token)).status,200,'Damascus metadata report');
 // Transport fixture grants only CHAT; it is not an MLS interoperability assertion.
 sql(`INSERT INTO core.channel_device(task_id,channel,device_id,can_write) VALUES('${task.id}','CHAT','${employee.request.deviceId}',true); UPDATE core.channel SET frozen=false,epoch=1 WHERE task_id='${task.id}' AND kind='CHAT';`);
 const packet={channel:'CHAT',kind:'application',epoch:1,sequence:1,ciphertextBase64:randomBytes(64).toString('base64'),idempotencyKey:randomUUID()};
 const sent=await request('POST',`/api/v1/tasks/${task.id}/packets`,packet,employeeToken);check(sent.status,200,'packet persisted before success');
 check(sql(`SELECT count(*) FROM core.packet WHERE task_id='${task.id}'`),'1','packet durable row');
 check(sql(`SELECT count(*) FROM jobs.outbox WHERE packet_id='${sent.body.id}'`),'1','packet transactional outbox persisted');
 check((await request('POST',`/api/v1/tasks/${task.id}/packets`,packet,employeeToken)).body.id,sent.body.id,'packet retry not duplicated');
 check((await request('POST',`/api/v1/tasks/${task.id}/packets`,{...packet,epoch:0,idempotencyKey:randomUUID()},employeeToken)).status,409,'stale epoch denied');
 check((await request('GET',`/api/v1/tasks/${task.id}/packets?channel=CHAT`,undefined,outsiderToken)).status,404,'packet BOLA denied');
 await stop();await start();check((await request('GET',`/api/v1/tasks/${task.id}`,undefined,token)).body.revision,6,'task survives server restart');
 check((await request('GET','/api/v1/tasks?limit=101',undefined,token)).status,400,'pagination bounded');
 check((await request('GET','/api/v1/tasks',undefined,token,{Origin:'https://evil.invalid'})).status,403,'foreign Origin denied');
 check(sql("SELECT count(*) FROM core.audit_event WHERE event_hash IS NOT NULL AND octet_length(event_hash)=32")!=='0',true,'tamper-evident audit chain populated');
 check(sql("SELECT count(*) FROM (SELECT previous_hash,lag(event_hash) OVER(ORDER BY id) AS prior FROM core.audit_event WHERE event_hash IS NOT NULL) a WHERE prior IS NOT NULL AND previous_hash<>prior"),'0','audit hash chain continuity');
 check((await request('DELETE',`/api/v1/auth/devices/${employee.request.deviceId}`,undefined,token)).status,204,'manager revokes device');
 check((await request('GET','/api/v1/tasks',undefined,employeeToken)).status,401,'revoked session immediately denied');
 check(sql(`SELECT frozen FROM core.channel WHERE task_id='${task.id}' AND kind='CHAT'`),'t','revocation freezes affected channel');
 check((await request('POST',`/api/v1/tasks/${task.id}/packets`,{...packet,channel:'WORK',idempotencyKey:randomUUID()},token)).status,409,'remaining manager cannot write until rekey');
 check((await request('POST',`/api/v1/tasks/${task.id}/channels/WORK/membership`,{...workMembership,id:randomUUID(),baseEpoch:1},token)).status,403,'revoked device cannot rejoin roster');
 check((await request('POST',`/api/v1/tasks/${task.id}/channels/WORK/membership`,{...workMembership,id:randomUUID(),baseEpoch:1,devices:[manager.request.deviceId],writers:[manager.request.deviceId]},token)).status,200,'explicit member removal commit resumes updated epoch');
 check((await request('POST',`/api/v1/tasks/${task.id}/packets`,{...packet,channel:'WORK',epoch:2,idempotencyKey:randomUUID()},token)).status,200,'new epoch packet persisted');
 check((await request('GET',`/api/v1/tasks/${task.id}/packets?channel=WORK`,undefined,employeeToken)).status,401,'revoked device cannot synchronize new packets');
 console.log(`${checks} integration assertions passed. Test data is synthetic; no E2EE claim.`);
 writeFileSync(path.join(dir,'results.json'),JSON.stringify({checks,date:new Date().toISOString(),database:db},null,2));
}finally{await stop();agent.destroy();}
