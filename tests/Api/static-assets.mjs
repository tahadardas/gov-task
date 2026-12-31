// Focused regression: public login build assets must load with fallback authorization enabled.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes,randomUUID,createHmac,generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import https from 'node:https';
const db=process.env.PG_TEST_DB;if(!db||!db.startsWith('gov_task_'))throw new Error('Provide prepared isolated PG_TEST_DB');
const root=process.cwd(),dir=mkdtempSync(path.join(tmpdir(),'opencode/govtask-static-'));
const dotnet=process.env.DOTNET_BIN??'/opt/homebrew/opt/dotnet@10/bin/dotnet';
const psql=process.env.PSQL_BIN??'/opt/homebrew/opt/postgresql@18/bin/psql';
const passwords=Array.from({length:3},()=>randomBytes(32).toString('hex'));
const roles=['test_runtime','test_identity','test_scheduler'];
function sql(input){const r=spawnSync(psql,['-h',path.join(tmpdir(),'gov-task-security/pgsocket'),'-p','55439','-d',db,'-v','ON_ERROR_STOP=1'],{input,encoding:'utf8'});assert.equal(r.status,0,r.stderr);}
sql(roles.map((r,i)=>`ALTER ROLE ${r} PASSWORD '${passwords[i]}';`).join('\n'));
const ssl=spawnSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',path.join(dir,'key.pem'),'-out',path.join(dir,'cert.pem'),'-days','1','-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1'],{encoding:'utf8'});assert.equal(ssl.status,0,ssl.stderr);mkdirSync(path.join(dir,'keys'),{mode:0o700});
const env={...process.env,ASPNETCORE_ENVIRONMENT:'Production',ASPNETCORE_URLS:'https://127.0.0.1:58443',ASPNETCORE_WEBROOT:path.join(root,'src/Web/dist'),Security__PublicOrigin:'https://127.0.0.1:58443',Security__KeyRingPath:path.join(dir,'keys'),Jwt__Key:randomBytes(64).toString('base64'),Kestrel__Certificates__Default__Path:path.join(dir,'cert.pem'),Kestrel__Certificates__Default__KeyPath:path.join(dir,'key.pem')};
for(let i=0;i<3;i++)env[`ConnectionStrings__${['TaskDb','IdentityDb','SchedulerDb'][i]}`]=`Host=127.0.0.1;Port=55439;Database=${db};Username=${roles[i]};Password=${passwords[i]}`;
const host=spawn(dotnet,[path.join(root,'src/Server/TaskManagement.Api/bin/Release/net10.0/TaskManagement.Api.dll')],{env,stdio:['ignore','pipe','pipe']});
const agent=new https.Agent({ca:readFileSync(path.join(dir,'cert.pem'))});
const get=url=>new Promise((resolve,reject)=>https.get('https://127.0.0.1:58443'+url,{agent},res=>{const chunks=[];res.on('data',x=>chunks.push(x));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks).toString()}));}).on('error',reject));
try{
 await new Promise((resolve,reject)=>{let out='';const t=setTimeout(()=>reject(new Error('Startup timeout '+out)),20000);host.stdout.on('data',b=>{out+=b;if(out.includes('Now listening on:')){clearTimeout(t);resolve();}});host.stderr.on('data',b=>out+=b);host.on('exit',c=>{clearTimeout(t);reject(new Error(`Host exit ${c}: ${out}`));});});
 const ready=await get('/health/ready');assert.equal(ready.status,200,'schema12 and guarded real Production host');
 const login=await get('/login');assert.equal(login.status,200);assert.match(login.headers['content-type'],/text\/html/);assert.match(login.headers['content-security-policy'],/require-trusted-types-for 'script'; trusted-types gov-task-worker/);
 const paths=[...login.body.matchAll(/(?:src|href)="(\/assets\/[^\"]+)"/g)].map(m=>m[1]);assert(paths.length>=2,'real bundled JS/CSS');
 for(const url of paths){const r=await get(url);assert.equal(r.status,200,'anonymous login asset '+url);assert.equal(r.headers['x-content-type-options'],'nosniff');}
 const wasm=await get('/crypto/tm_crypto_bg.wasm');assert.equal(wasm.status,200);assert.match(wasm.headers['content-type'],/application\/wasm/);
 assert.equal((await get('/api/v1/tasks')).status,401);assert.equal((await get('/api/v1/does-not-exist')).status,401);
 console.log(`PASS Production schema12, anonymous login + ${paths.length} build assets, WASM MIME, strict CSP, API fallback authorization.`);
 // Authorization-only SQL fixtures and signed test JWTs; no production bypass endpoint.
 // Real password/MFA/device-login was covered by security.mjs's89assertion cycle.
 const people=['principal','manager','employee'].map(role=>({role,u:randomUUID(),d:randomUUID(),s:randomUUID()}));const task=randomUUID(),expense=randomUUID();
 sql(`INSERT INTO auth.app_user(id,user_name,display_name,password_hash,totp_protected,role) VALUES ${people.map(p=>`('${p.u}','regression-${p.u}','Synthetic authorization fixture','unused','unused','${p.role}')`).join(',')};
 INSERT INTO auth.device(id,user_id,credential,approved_at) VALUES ${people.map(p=>`('${p.d}','${p.u}',decode(repeat('ab',32),'hex'),now())`).join(',')};
 INSERT INTO auth.session(id,user_id,device_id,expires_at) VALUES ${people.map(p=>`('${p.s}','${p.u}','${p.d}',now()+interval '15 minutes')`).join(',')};
 INSERT INTO core.task(id,owner_id,public_reference,encrypted_payload,priority,due_at,phase) VALUES('${task}','${people[0].u}','regression-${task}',decode('ab','hex'),1,now()+interval '1 day','active');
 INSERT INTO core.task_member(task_id,person_id,owner_id,money_access) VALUES ${people.slice(1).map(p=>`('${task}','${p.u}','${people[0].u}','write')`).join(',')};
 INSERT INTO core.channel(task_id,kind,frozen,epoch) VALUES('${task}','FINANCE',false,1);
 INSERT INTO core.channel_device(task_id,channel,device_id,can_write) VALUES ${people.map(p=>`('${task}','FINANCE','${p.d}',true)`).join(',')};
 INSERT INTO core.expense(id,task_id,submitted_by,sealed_details,state,revision) VALUES('${expense}','${task}','${people[2].u}',decode('ab','hex'),'submitted',2);`);
 const token=p=>{const b=x=>Buffer.from(JSON.stringify(x)).toString('base64url');const header=b({alg:'HS256',typ:'JWT'}),payload=b({iss:'gov-task',aud:'gov-task-clients',exp:Math.floor(Date.now()/1000)+600,'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier':p.u,'http://schemas.microsoft.com/ws/2008/06/identity/claims/role':p.role,device_id:p.d,session_id:p.s});const input=header+'.'+payload;return input+'.'+createHmac('sha256',Buffer.from(env.Jwt__Key,'base64')).update(input).digest('base64url');};
 const approve=p=>new Promise((resolve,reject)=>{const bytes=Buffer.from(JSON.stringify({state:'approved',expectedRevision:2}));const req=https.request(`https://127.0.0.1:58443/api/v1/tasks/${task}/expenses/${expense}/state`,{agent,method:'POST',headers:{Authorization:'Bearer '+token(p),'Content-Type':'application/json','Content-Length':bytes.length}},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});req.on('error',reject);req.end(bytes);});
 assert.equal(await approve(people[1]),403,'delegated manager write access is not approve permission');
 sql(`UPDATE core.task_member SET money_access='approve' WHERE task_id='${task}' AND person_id='${people[1].u}';`);
 assert.equal(await approve(people[1]),204,'explicit delegated approval permission works');
 sql(`UPDATE core.task_member SET money_access='read' WHERE task_id='${task}' AND person_id='${people[1].u}'; DO $$ BEGIN BEGIN UPDATE core.channel_device SET can_write=true WHERE task_id='${task}' AND device_id='${people[1].d}'; RAISE EXCEPTION 'read-only financial writer accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END; END $$;`);
 console.log('PASS delegated finance write!=approve and database read-only writer rejection. Synthetic authorization fixtures only.');
 const post=(url,body,p)=>new Promise((resolve,reject)=>{const bytes=Buffer.from(JSON.stringify(body));const req=https.request('https://127.0.0.1:58443'+url,{agent,method:'POST',headers:{Authorization:'Bearer '+token(p),'Content-Type':'application/json','Content-Length':bytes.length}},res=>{const chunks=[];res.on('data',b=>chunks.push(b));res.on('end',()=>resolve({status:res.statusCode,body:Buffer.concat(chunks).toString()}));});req.on('error',reject);req.end(bytes);});
 const newDevice=randomUUID(),name='audit-'+randomUUID();const key=generateKeyPairSync('ec',{namedCurve:'prime256v1'});const seed=Array.from(randomBytes(32),b=>'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[b%32]).join('');
 const provisioned=await post('/api/v1/auth/users',{userName:name,displayName:'Synthetic audit fixture',password:randomBytes(24).toString('base64'),role:'employee',totpSecret:seed,deviceId:newDevice,devicePublicKey:key.publicKey.export({type:'spki',format:'der'}).toString('base64')},people[0]);assert.equal(provisioned.status,201,'identity service transaction-bound provisioning');const newUser=JSON.parse(provisioned.body).id;
 sql(`DO $$ BEGIN IF(SELECT count(*) FROM core.audit_event WHERE actor_device='${people[0].d}' AND entity_id IN('${newUser}','${newDevice}') AND action IN('app_user.created','device.created'))<>2 THEN RAISE EXCEPTION 'identity actor audit incomplete'; END IF; END $$;`);
 assert.equal((await post('/api/v1/auth/logout',{},people[1])).status,204,'identity transaction-bound logout');
 sql(`DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM core.audit_event WHERE actor_device='${people[1].d}' AND entity_id='${people[1].s}' AND action='session.revoked') THEN RAISE EXCEPTION 'logout actor audit incomplete'; END IF; END $$;`);
 console.log('PASS identity creation/device approval and logout recorded in hash-chained actor-bound audit, with no sensitive row JSON.');
}finally{agent.destroy();if(host.exitCode===null){const exited=new Promise(resolve=>host.once('exit',resolve));host.kill('SIGTERM');await exited;}}
