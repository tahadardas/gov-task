// Work-queue, filtered listing, directory and rate-limit integration on the real production host (synthetic data).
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
const env={...process.env,DOTNET_ROOT:'/opt/homebrew/opt/dotnet@10/libexec',ASPNETCORE_ENVIRONMENT:'Production',ASPNETCORE_URLS:'https://127.0.0.1:58453;http://127.0.0.1:58450',
 ConnectionStrings__TaskDb:`Host=127.0.0.1;Port=${pgport};Database=${db};Username=test_runtime;Password=${runtimePassword}`,
 ConnectionStrings__IdentityDb:`Host=127.0.0.1;Port=${pgport};Database=${db};Username=test_identity;Password=${identityPassword}`,
 ConnectionStrings__SchedulerDb:`Host=127.0.0.1;Port=${pgport};Database=${db};Username=test_scheduler;Password=${schedulerPassword}`,
 Jwt__Key:randomBytes(64).toString('base64'),Security__PublicOrigin:'https://127.0.0.1:58453',Security__KeyRingPath:path.join(dir,'keys'),
 Kestrel__Certificates__Default__Path:path.join(dir,'tls.crt'),Kestrel__Certificates__Default__KeyPath:path.join(dir,'tls.key')};
const dll=path.join(root,'src/Server/TaskManagement.Api/bin/Release/net10.0/TaskManagement.Api.dll');
const secret='JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
function identity(name,role){const kp=generateKeyPairSync('ec',{namedCurve:'prime256v1'});return {kp,request:{userName:name,displayName:'Synthetic test user',password:randomBytes(24).toString('base64'),role,totpSecret:secret,deviceId:randomUUID(),devicePublicKey:kp.publicKey.export({format:'der',type:'spki'}).toString('base64')}};}
const manager=identity('integration-manager','principal');
const boot=spawnSync(dotnet,[dll,'--bootstrap'],{env,input:JSON.stringify(manager.request),encoding:'utf8'});assert.equal(boot.status,0,boot.stderr);
const agent=new https.Agent({ca:readFileSync(path.join(dir,'tls.crt')),keepAlive:true});
function request(method,url,body,token,extra={}){return new Promise((resolve,reject)=>{const bytes=body===undefined?undefined:Buffer.isBuffer(body)?body:Buffer.from(JSON.stringify(body));const req=https.request(`https://127.0.0.1:58453${url}`,{method,agent,headers:{...(bytes?{'Content-Type':'application/json','Content-Length':bytes.length}:{}),...(token?{Authorization:`Bearer ${token}`} :{}),...extra}},res=>{const chunks=[];res.on('data',x=>chunks.push(x));res.on('end',()=>{const data=Buffer.concat(chunks);resolve({status:res.statusCode,headers:res.headers,body:data.length?(res.headers['content-type']?.includes('application/json')?JSON.parse(data.toString()):data):null});});});req.on('error',reject);if(bytes)req.write(bytes);req.end();});}
let server;
const start=()=>new Promise((resolve,reject)=>{server=spawn(dotnet,[dll],{env,cwd:path.dirname(dll),stdio:['ignore','pipe','pipe']});let output='';server.stdout.on('data',b=>{output+=b.toString();if(output.includes('Now listening on:'))resolve();});server.stderr.on('data',b=>{output+=b.toString();});server.once('exit',code=>reject(new Error(`Host exit ${code}: ${output}`)));const timeout=setTimeout(()=>reject(new Error('Host did not start: '+output)),20000);server.stdout.on('data',()=>{if(output.includes('Now listening on:'))clearTimeout(timeout);});});
const stop=()=>new Promise(resolve=>{if(!server||server.exitCode!==null)return resolve();server.once('exit',resolve);server.kill('SIGTERM');});
function totp(){const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let bits=0,value=0;const key=[];for(const c of secret){value=(value<<5)|alphabet.indexOf(c);bits+=5;if(bits>=8){bits-=8;key.push((value>>bits)&255);value&=(1<<bits)-1;}}const counter=Buffer.alloc(8);counter.writeBigInt64BE(BigInt(Math.floor(Date.now()/30000)));const hash=createHmac('sha1',Buffer.from(key)).update(counter).digest();const i=hash[19]&15;return ((hash.readUInt32BE(i)&0x7fffffff)%1000000).toString().padStart(6,'0');}
async function login(person){const q=await request('GET',`/api/v1/auth/challenge?deviceId=${person.request.deviceId}`);assert.equal(q.status,200);const result=await request('POST','/api/v1/auth/login',{...person.request,totp:totp(),challengeId:q.body.id,deviceSignature:sign('sha256',Buffer.from(q.body.challenge,'base64'),person.kp.privateKey).toString('base64'),client:'android'});assert.equal(result.status,200,JSON.stringify(result.body));return result.body.accessToken;}
let checks=0;function check(actual,expected,label){assert.equal(actual,expected,label);checks++;console.log(`PASS ${label}`);}
try{
 await start();
 const token=await login(manager);const me=(await request('GET','/api/v1/auth/me',undefined,token)).body;check(me.displayName,'Synthetic test user','/me exposes own display name');manager.userId=me.userId;
 const employee=identity('queue-employee','employee'),outsider=identity('queue-outsider','employee');
 for(const p of [employee,outsider]){const created=await request('POST','/api/v1/auth/users',p.request,token);check(created.status,201,'provision synthetic user');p.userId=created.body.id;}
 const employeeToken=await login(employee),outsiderToken=await login(outsider);
 const dir1=(await request('GET','/api/v1/auth/directory',undefined,employeeToken)).body;check(dir1.items.length,3,'directory lists enabled users');check(dir1.items.every(x=>x.role===null),true,'directory hides roles from employees');
 check((await request('GET','/api/v1/auth/directory',undefined,token)).body.items.some(x=>x.role==='principal'),true,'directory shows roles to managers');
 const tasks=[];
 for(const [ref,priority,offset] of [['Q-ALPHA-1',1,-3600000],['Q-BETA-2',4,7200000],['Q-ALPHA_3',2,86400000*3]]){
  const made=await request('POST','/api/v1/tasks',{encryptedPayload:randomBytes(64).toString('base64'),priority,dueAt:new Date(Date.now()+Math.max(offset,60000)).toISOString(),idempotencyKey:randomUUID()},token);check(made.status,201,`create ${ref}`);check(/^T-\d{4}-\d{6}$/.test(made.body.publicReference),true,'server issues a human-readable sequential reference');sql(`UPDATE core.task SET public_reference='${ref}' WHERE id='${made.body.id}'`);tasks.push({...made.body,priority,offset});
 }
 sql(`UPDATE core.task SET due_at=now()-interval '1 hour' WHERE id='${tasks[0].id}'`);
 const assigned=await request('POST',`/api/v1/tasks/${tasks[1].id}/assign`,{members:[employee.userId],expectedRevision:1},token);check(assigned.status,200,'assign one task');
 const all=(await request('GET','/api/v1/tasks',undefined,token)).body;check(all.items.length,3,'owner sees three tasks');
 const withMember=all.items.find(x=>x.id===tasks[1].id);check(withMember.memberCount,1,'list exposes visible member count');check(withMember.members[0],employee.userId,'list exposes visible member ids');check(typeof withMember.updatedAt,'string','list exposes last update');
 const byPriority=(await request('GET','/api/v1/tasks?priority=4',undefined,token)).body;check(byPriority.items.length===1&&byPriority.items[0].id===tasks[1].id,true,'server priority filter');
 const desc=(await request('GET','/api/v1/tasks?order=desc',undefined,token)).body.items.map(x=>x.dueAt);check(JSON.stringify(desc),JSON.stringify([...desc].sort().reverse()),'descending keyset order');
 const page1=(await request('GET','/api/v1/tasks?order=desc&limit=2',undefined,token)).body;const page2=(await request('GET',`/api/v1/tasks?order=desc&limit=2&afterDueAt=${encodeURIComponent(page1.nextCursor.dueAt)}&afterId=${page1.nextCursor.id}`,undefined,token)).body;check(page2.items.length,1,'descending cursor continues without overlap');check(page1.items.some(x=>x.id===page2.items[0].id),false,'no duplicate across descending pages');
 const overdue=(await request('GET','/api/v1/tasks?view=overdue',undefined,token)).body;check(overdue.items.length===1&&overdue.items[0].id===tasks[0].id,true,'overdue view across all pages');
 const awaiting=(await request('GET','/api/v1/tasks?view=awaitingReceipt',undefined,token)).body;check(awaiting.items.length===1&&awaiting.items[0].id===tasks[1].id,true,'awaiting receipt view');
 const refs=(await request('GET',`/api/v1/tasks?q=${encodeURIComponent('ALPHA_')}`,undefined,token)).body;check(refs.items.length===1&&refs.items[0].id===tasks[2].id,true,'reference search escapes LIKE wildcards');
 check((await request('GET','/api/v1/tasks?q=%25',undefined,token)).body.items.length,0,'percent is literal, not a wildcard');
 check((await request('GET','/api/v1/tasks?view=bogus',undefined,token)).status,400,'unknown view rejected');
 check((await request('GET',`/api/v1/tasks?q=${'x'.repeat(65)}`,undefined,token)).status,400,'overlong search rejected');
 check((await request('GET','/api/v1/tasks?q=Q-',undefined,outsiderToken)).body.items.length,0,'outsider search isolated by RLS');
 const empList=(await request('GET','/api/v1/tasks',undefined,employeeToken)).body;check(empList.items.length,1,'member sees only assigned task');check(empList.items[0].memberCount,1,'member sees only own membership row');
 const reminder={id:randomUUID(),runAt:new Date(Date.now()+3600000).toISOString(),kind:'scheduled'};
 check((await request('POST',`/api/v1/tasks/${tasks[1].id}/reminders`,reminder,token)).status,200,'schedule reminder');
 const rq=(await request('GET','/api/v1/queues/reminders',undefined,token)).body;check(rq.items.length===1&&rq.items[0].id===reminder.id&&rq.items[0].publicReference==='Q-BETA-2',true,'upcoming reminder queue');
 check((await request('GET','/api/v1/queues/reminders',undefined,outsiderToken)).body.items.length,0,'outsider reminder queue isolated');
 check((await request('GET','/api/v1/queues/reminders?from=2027-01-01T00:00:00Z&to=2027-06-01T00:00:00Z',undefined,token)).status,400,'reminder range bounded');
 for(const [name,t] of [['obstacles',outsiderToken],['expenses',outsiderToken],['channels',outsiderToken]])check((await request('GET',`/api/v1/queues/${name}`,undefined,t)).body.items.length,0,`${name} queue isolated for non-members`);
 check((await request('GET','/api/v1/queues/expenses?state=bogus',undefined,token)).status,400,'expense state validated');
 const latest=await request('GET','/api/v1/notifications?latest=true',undefined,token);check(latest.status,200,'latest notifications window');
 check((await request('GET','/api/v1/notifications?latest=true&after=5',undefined,token)).status,400,'latest cannot be combined with a cursor');
 const rep=(await request('GET','/api/v1/reports?period=monthly',undefined,token)).body;check(rep.breakdown.openByPriority.reduce((a,b)=>a+b,0),3,'report breakdown counts each open task once');check(rep.breakdown.phases.assigned,1,'report phase breakdown');
 const repPerson=(await request('GET',`/api/v1/reports?period=monthly&person=${employee.userId}`,undefined,token)).body;check(repPerson.breakdown.phases.assigned+repPerson.breakdown.phases.draft,1,'report filtered by participant');
 const repPriority=(await request('GET','/api/v1/reports?period=monthly&priority=4',undefined,token)).body;check(repPriority.breakdown.openByPriority[3],1,'report filtered by priority');check((await request('GET','/api/v1/reports?period=monthly&priority=9',undefined,token)).status,400,'report priority validated');
 const burst=[];for(let i=0;i<320;i++)burst.push(request('GET','/api/v1/auth/me',undefined,employeeToken));const statuses=await Promise.all(burst);
 const limited=statuses.find(x=>x.status===429);check(Boolean(limited),true,'authenticated per-user budget still limits bursts');check(Number(limited.headers['retry-after'])>0,true,'429 carries Retry-After');
 check((await request('GET','/api/v1/auth/me',undefined,token)).status,200,'another user on the same address is not throttled by that burst');
 console.log(`${checks} queue/list integration assertions passed. Synthetic data only.`);
}finally{await stop();agent.destroy();}
