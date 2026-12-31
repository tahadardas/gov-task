// Preserve the original 89 authorization assertions while upgrading its synthetic
// transport fixtures to the stronger enrollment/epoch/signed-revocation contract.
// The two-real-peer cryptographic proof is separately in crypto-enrollment.mjs.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {readFileSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
const suffix=randomBytes(6).toString('hex'),database=`legacy_enrolled_${suffix}`;
const psql=process.env.PSQL_BIN??'/opt/homebrew/opt/postgresql@18/bin/psql';
function sql(text,db=database){const r=spawnSync(psql,['-h',process.env.PG_TEST_SOCKET??path.join(tmpdir(),'gov-task-security/pgsocket'),'-p',process.env.PG_TEST_PORT??'55439','-d',db,'-v','ON_ERROR_STOP=1'],{input:text,encoding:'utf8'});assert.equal(r.status,0,r.stderr);}
sql(`CREATE DATABASE ${database}`,'postgres');const migrations='src/Server/TaskManagement.Api/Database/Migrations';for(const f of readdirSync(migrations).filter(x=>x.endsWith('.sql')).sort())sql(readFileSync(path.join(migrations,f),'utf8'));
const roles={test_runtime:`legacy_runtime_${suffix}`,test_identity:`legacy_identity_${suffix}`,test_scheduler:`legacy_scheduler_${suffix}`};for(const [old,name] of Object.entries(roles))sql(`CREATE ROLE ${name} LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS; GRANT ${old==='test_runtime'?'rt_api':old==='test_identity'?'rt_identity':'rt_scheduler'} TO ${name};`);
process.env.PG_TEST_DB=database;let source=readFileSync('tests/Api/security.mjs','utf8');for(const [old,name] of Object.entries(roles))source=source.replaceAll(old,name);
const membershipDeclaration=source.match(/^ const workMembership=(.+);$/m);assert(membershipDeclaration,'original WORK fixture declaration drift');
source=source.replace(membershipDeclaration[0],' // WORK fixture was explicitly established immediately after assignment.');
source=source.replace("import assert from 'node:assert/strict';","import assert from 'node:assert/strict';\nimport {createRequire} from 'node:module';");
source=source.replace('const root=process.cwd();',`const root=process.cwd();
const wasm=createRequire(path.join(root,'package.json'))(path.join(root,'src/Crypto/target/wasm-bindgen-node/tm_crypto.js'));
const invoke=q=>{const r=JSON.parse(wasm.cryptoCall(JSON.stringify(q)));assert.equal(r.ok,true,JSON.stringify(r));return r;};
const trust=invoke({op:'authority.generate'});
async function fixtureEnroll(p,token){
 const key=randomBytes(32).toString('base64');const identity=invoke({op:'identity.create',key});
 assert.equal((await request('POST','/api/v1/auth/crypto/identity',{mlsPublicKey:identity.mls_key},token)).status,204);
 const now=Math.floor(Date.now()/1000),cert={device_id:p.request.deviceId,user_id:p.userId,username:p.request.userName,admin:['principal','manager'].includes(p.request.role),managed:false,mls_key:identity.mls_key,auth_key:p.request.devicePublicKey,issued_at:now-1,expires_at:now+86400};
 const credential=invoke({op:'authority.sign_cert',secret:trust.secret,cert}).credential;
 assert.equal((await request('POST',\`/api/v1/auth/crypto/devices/\${p.request.deviceId}/approve\`,{credential},fixturePrincipalToken)).status,204);
}
let fixturePrincipalToken,workMembership;
async function fixtureWorkSetup(task,manager,employee,token,employeeToken){
 fixturePrincipalToken=token;
 assert.equal((await request('POST','/api/v1/auth/crypto/authority',{publicKey:trust.public},token)).status,204);
 await fixtureEnroll(manager,token);await fixtureEnroll(employee,employeeToken);
 workMembership=${membershipDeclaration[1]};
 assert.equal((await request('POST',\`/api/v1/tasks/\${task.id}/channels/WORK/membership\`,workMembership,token)).status,200);
}
`);
source=source.replace('function request(method,url,body,token,extra={})','function rawRequest(method,url,body,token,extra={})');
source=source.replace('let server;',`async function request(method,url,body,token,extra={}){
 if(method==='POST'&&/\\/expenses(?:\\/[^/]+\\/state)?$/.test(url))body={...body,epoch:1,...(url.endsWith('/state')?{encryptedReason:body.encryptedReason??randomBytes(64).toString('base64')}:{} )};
 if(method==='POST'&&url.endsWith('/transition')&&body?.encryptedReason)body={...body,epoch:1,idempotencyKey:randomUUID()};
 if(method==='POST'&&url.endsWith('/obstacles'))body={...body,epoch:1};
 if(method==='POST'&&/\\/obstacles\\/[^/]+\\/resolve$/.test(url))body={...body,epoch:1,idempotencyKey:randomUUID()};
 if(method==='DELETE'&&url.startsWith('/api/v1/auth/devices/')){const device=url.split('/').at(-1);const signedRevocations=invoke({op:'authority.sign_revocations',secret:trust.secret,seq:1,revoked:[device]}).signed;return rawRequest('POST','/api/v1/auth/crypto/revocations',{signedRevocations},token,extra);}
 return rawRequest(method,url,body,token,extra);
}
let server;`);
source=source.replace("'owner assigns member');","'owner assigns member');\n await fixtureWorkSetup(task,manager,employee,token,employeeToken);");
// The original assertion concerns the CHAT packet. Expenses now correctly add
// separate FINANCE packets, so scope its SQL to the channel under test, not fewer rows.
source=source.replace("SELECT count(*) FROM core.packet WHERE task_id='${task.id}'","SELECT count(*) FROM core.packet WHERE task_id='${task.id}' AND channel='CHAT'");
assert(source.includes('await fixtureEnroll(manager,token)'),'fixture insertion drift');
try{await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);}catch(e){console.error(e.message);process.exitCode=1;}
