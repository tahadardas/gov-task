// Local inventory, not a certification: unknown license metadata stays explicitly pending.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
const root=process.cwd(),components=new Map();
function run(tool,args,cwd){const p=spawnSync(tool,args,{cwd,encoding:'utf8',maxBuffer:32*1024*1024});if(p.status!==0)throw new Error(`${tool} inventory failed: ${p.stderr}`);return JSON.parse(p.stdout);}
function add(component){const id=component.purl??`${component.group??''}/${component.name}@${component.version}`;components.set(id,{...component,'bom-ref':id});}
const npm=run('npm',['sbom','--sbom-format=cyclonedx'],path.join(root,'src/Web'));
for(const c of npm.components??[])add(c);
const cargo=run(process.env.CARGO_BIN??'cargo',['metadata','--locked','--format-version','1','--all-features'],path.join(root,'src/Crypto'));
for(const c of cargo.packages){const entry={type:'library',name:c.name,version:c.version,purl:`pkg:cargo/${c.name}@${c.version}`};if(c.license)entry.licenses=[{expression:c.license.replaceAll('/',' OR ')}];else entry.properties=[{name:'govtask:license-review',value:'pending'}];add(entry);}
const assets=JSON.parse(readFileSync(path.join(root,'src/Server/TaskManagement.Api/obj/project.assets.json'),'utf8'));
for(const [id,lib]of Object.entries(assets.libraries)){if(lib.type!=='package')continue;const split=id.lastIndexOf('/');const name=id.slice(0,split),version=id.slice(split+1);const entry={type:'library',name,version,purl:`pkg:nuget/${name}@${version}`,properties:[{name:'govtask:license-review',value:'pending: verify NuGet license files'}]};if(lib.sha512)entry.hashes=[{alg:'SHA-512',content:Buffer.from(lib.sha512,'base64').toString('hex')}];add(entry);}
const gradle=readFileSync(path.join(root,'src/Android/app/gradle.lockfile'),'utf8');
for(const line of gradle.split('\n')){const m=/^([^:#]+):([^:]+):([^=]+)=/.exec(line);if(!m)continue;add({type:'library',group:m[1],name:m[2],version:m[3],purl:`pkg:maven/${m[1]}/${m[2]}@${m[3]}`,properties:[{name:'govtask:license-review',value:'pending: verify Maven POM/license files'}]});}
add({type:'file',name:'NotoSansArabic.ttf',version:'2026-12-31',hashes:[{alg:'SHA-256',content:'63111b5b2e074dd48cc67692e0a2726d86ee94c1c37fe8598257b7b4e87e869e'}],licenses:[{license:{id:'OFL-1.1'}}]});
const out=path.resolve(process.argv[2]??'artifacts/LocalLan');mkdirSync(out,{recursive:true});
const bom={bomFormat:'CycloneDX',specVersion:'1.6',serialNumber:`urn:uuid:${randomUUID()}`,version:1,metadata:{timestamp:new Date().toISOString(),component:{type:'application',name:'GovTask',version:'security-hardening-local'},properties:[{name:'govtask:scope',value:'npm installed graph + Cargo all-features metadata + API NuGet assets + Android Gradle lock inventory; compiler/OS/native binary provenance not complete'}]},components:[...components.values()].sort((a,b)=>a['bom-ref'].localeCompare(b['bom-ref']))};
writeFileSync(path.join(out,'sbom.cdx.json'),JSON.stringify(bom,null,2)+'\n');
console.log(`CycloneDX1.6 inventory: ${bom.components.length} components; license review and complete native provenance still required.`);
