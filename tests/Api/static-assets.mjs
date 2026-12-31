// Focused regression: public login build assets must load with fallback authorization enabled.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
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
const sql=spawnSync(psql,['-h',path.join(tmpdir(),'gov-task-security/pgsocket'),'-p','55439','-d',db,'-v','ON_ERROR_STOP=1'],{input:roles.map((r,i)=>`ALTER ROLE ${r} PASSWORD '${passwords[i]}';`).join('\n'),encoding:'utf8'});assert.equal(sql.status,0,sql.stderr);
const ssl=spawnSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',path.join(dir,'key.pem'),'-out',path.join(dir,'cert.pem'),'-days','1','-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1'],{encoding:'utf8'});assert.equal(ssl.status,0,ssl.stderr);mkdirSync(path.join(dir,'keys'),{mode:0o700});
const env={...process.env,ASPNETCORE_ENVIRONMENT:'Production',ASPNETCORE_URLS:'https://127.0.0.1:58443',ASPNETCORE_WEBROOT:path.join(root,'src/Web/dist'),Security__PublicOrigin:'https://127.0.0.1:58443',Security__KeyRingPath:path.join(dir,'keys'),Jwt__Key:randomBytes(64).toString('base64'),Kestrel__Certificates__Default__Path:path.join(dir,'cert.pem'),Kestrel__Certificates__Default__KeyPath:path.join(dir,'key.pem')};
for(let i=0;i<3;i++)env[`ConnectionStrings__${['TaskDb','IdentityDb','SchedulerDb'][i]}`]=`Host=127.0.0.1;Port=55439;Database=${db};Username=${roles[i]};Password=${passwords[i]}`;
const host=spawn(dotnet,[path.join(root,'src/Server/TaskManagement.Api/bin/Release/net10.0/TaskManagement.Api.dll')],{env,stdio:['ignore','pipe','pipe']});
const agent=new https.Agent({ca:readFileSync(path.join(dir,'cert.pem'))});
const get=url=>new Promise((resolve,reject)=>https.get('https://127.0.0.1:58443'+url,{agent},res=>{const chunks=[];res.on('data',x=>chunks.push(x));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks).toString()}));}).on('error',reject));
try{
 await new Promise((resolve,reject)=>{let out='';const t=setTimeout(()=>reject(new Error('Startup timeout '+out)),20000);host.stdout.on('data',b=>{out+=b;if(out.includes('Now listening on:')){clearTimeout(t);resolve();}});host.stderr.on('data',b=>out+=b);host.on('exit',c=>{clearTimeout(t);reject(new Error(`Host exit ${c}: ${out}`));});});
 const ready=await get('/health/ready');assert.equal(ready.status,200,'schema10 and guarded real Production host');
 const login=await get('/login');assert.equal(login.status,200);assert.match(login.headers['content-type'],/text\/html/);assert.match(login.headers['content-security-policy'],/require-trusted-types-for 'script'; trusted-types gov-task-worker/);
 const paths=[...login.body.matchAll(/(?:src|href)="(\/assets\/[^\"]+)"/g)].map(m=>m[1]);assert(paths.length>=2,'real bundled JS/CSS');
 for(const url of paths){const r=await get(url);assert.equal(r.status,200,'anonymous login asset '+url);assert.equal(r.headers['x-content-type-options'],'nosniff');}
 const wasm=await get('/crypto/tm_crypto_bg.wasm');assert.equal(wasm.status,200);assert.match(wasm.headers['content-type'],/application\/wasm/);
 assert.equal((await get('/api/v1/tasks')).status,401);assert.equal((await get('/api/v1/does-not-exist')).status,401);
 console.log(`PASS Production schema10, anonymous login + ${paths.length} build assets, WASM MIME, strict CSP, API fallback authorization.`);
}finally{agent.destroy();if(host.exitCode===null){const exited=new Promise(resolve=>host.once('exit',resolve));host.kill('SIGTERM');await exited;}}
