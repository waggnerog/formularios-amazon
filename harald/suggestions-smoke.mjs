import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync('harald/roteiros/roteiros.js','utf8');
const block=source.slice(source.indexOf('const visitLimit'),source.indexOf('const visitCount'));
const {validSelection}=new Function('routeDays',block+';return {validSelection};')(['Seg','Ter','Qua','Qui','Sex']);
for(const [visits,days,expected] of [
 [2,[1,3],true],[2,[1],false],[2,[1,2,3],false],[2,[1,1],false],
 [2,['1',3],false],[2,[1,6],false],[2,[null,3],false],[2,null,false],
 [0,[],true],[0,[1],false],[null,[],false],['',[],false],['2',[1,3],false]
])assert.equal(validSelection({visits},days),expected,JSON.stringify({visits,days}));
console.log('Sugestões: frequência exata, zero e seleções inválidas OK.');

const adminBlock=source.slice(source.indexOf('const adminCollator'),source.indexOf('const isTestSuggestion'));
const {adminSorted,adminMatches,collectAdminPages}=new Function(adminBlock+';return {adminSorted,adminMatches,collectAdminPages};')();
const sample=[{id:3,promoter:"Zélia",submitted_at:"2026-12-01",stores:[]},{id:1,promoter:"Álvaro Costa",submitted_at:"2026-11-30",stores:[{name:"Atacadão São José",city:"Porto Alegre",uf:"RS",sector:"GH2-RS-022"}]},{id:2,promoter:"Álvaro Costa",submitted_at:"2026-12-02",stores:[]}];
assert.deepEqual(adminSorted(sample,"",true).map(x=>x.id),[2,1,3]);assert.deepEqual(adminSorted(sample,"alvaro rs",true).map(x=>x.id),[1]);assert.deepEqual(adminSorted(sample,"atacadao sao jose",true).map(x=>x.id),[1]);assert.deepEqual(adminSorted(sample,"gh2rs022",true).map(x=>x.id),[1]);assert.deepEqual(adminSorted([{name:"Zélia",sectors:null},{name:"Álvaro Costa",sectors:"GH2-RS-022"}],"alvaro rs",false).map(x=>x.name),["Álvaro Costa"]);
const first=Array.from({length:50},(_,i)=>({id:100-i}));const second=[{id:51},{id:50}];const calls=[];const all=await collectAdminPages(async before=>{calls.push(before);return before===undefined?first:second;});assert.equal(all.length,51);assert.deepEqual(calls,[undefined,51]);await assert.rejects(collectAdminPages(async()=>first));assert.equal(await collectAdminPages(async()=>first,()=>false),null);
assert.ok(source.includes('input.addEventListener("input",event=>{if(!event.isComposing)apply();})'));assert.ok(source.includes('filter=input.value;clear.hidden=!filter;updateAdminList();'));console.log('Coordenação: ordenação A–Z, busca sem acentos e com termos combinados, paginação completa e proteção contra cursor repetido OK.');

// Resolver PDVs oficiais e separar os ambientes, preservando dias.
const exportSource=readFileSync('harald/roteiros/involves.js','utf8');
const windowStub={};new Function('window',exportSource)(windowStub);
const exporter=windowStub.haraldInvolves;
const resolveBlock=source.slice(source.indexOf('function resolveInvolvesItems('),source.indexOf('async function currentInvolvesCatalog('));
const resolve=new Function(resolveBlock+';return resolveInvolvesItems;')();
const fixture=[{id:1,promoter:"Pessoa A",stores:[{name:"Loja A",sector:"GH2-SP-001",days:[1,3],visits:2},{name:"Loja B",sector:"GH2-SP-001",days:[2],visits:1}]},{id:2,promoter:"Pessoa B",stores:[{name:"Loja C",sector:"GH2-SP-002",days:[4],visits:1}]}];
const catalog=[{model:"HORISTA",status:"ATIVO",promoter:"Pessoa A",sector:"GH2-SP-001",store:"Loja A",involves_name:"123 - LOJA A OFICIAL",code:"123",visits:2},{model:"HORISTA",status:"ATIVO",promoter:"Pessoa A",sector:"GH2-SP-001",store:"Loja B",involves_name:"456 - LOJA B OFICIAL",code:"456",visits:1},{model:"HORISTA",status:"ATIVO",promoter:"Pessoa B",sector:"GH2-SP-002",store:"Loja C",involves_name:"789 - LOJA C OFICIAL",code:"789",visits:1}];
const one=exporter.buildRows(resolve([fixture[0]],catalog,"Padrão"));assert.equal(one.length,1);assert.equal(one[0][0],"Pessoa A");assert.equal(one[0][6],"123 - LOJA A OFICIAL");assert.equal(one[0].length,28);assert.equal(one[0].slice(21).filter(Boolean).length,2);
assert.equal(exporter.buildRows(resolve(fixture,catalog,"Sazonal")).length,2);
assert.throws(()=>resolve(fixture,[]));assert.throws(()=>resolve(fixture,[...catalog,catalog[0]]));
assert.equal(fixture[0].stores[0].name,"Loja A");
console.log('PDVs oficiais, isolamento individual, frequência, ambientes e bloqueio de ambiguidades OK.');

/* The current export and CSV share the latest-by-CPF RPC; history is never discarded. */
const latestBlock=source.slice(source.indexOf('const isTestSuggestion'),source.indexOf('function notice('));
const latestFixture=Array.from({length:55},(_,i)=>({id:100-i,promoter:'Pessoa '+i,stores:[{sector:i===54?'TESTE':'GH2-SP-001',days:[1]}],current_access:i<50,archived_at:i===5?'2026-12-07T00:00:00Z':null}));
const latestCalls=[];
const {latestSuggestions,canExportLatest}=new Function('collectAdminPages','request',latestBlock+';return {latestSuggestions,canExportLatest};')(collectAdminPages,async(action,data)=>{assert.equal(action,'admin_latest');latestCalls.push(data);return {submissions:data.before===undefined?latestFixture.slice(0,50):latestFixture.slice(50)};});
const latestItems=await latestSuggestions();
assert.equal(latestItems.length,55);assert.deepEqual(latestCalls,[{}, {before:51}]);assert.equal(latestItems.filter(canExportLatest).length,50);assert.ok(canExportLatest(latestItems[5]));assert.equal(canExportLatest(latestItems[54]),false);
assert.ok(source.includes('request("admin_latest", {id:String(id)})'));assert.ok(source.includes('const all = (await latestSuggestions()).filter(canExportLatest);'));assert.ok(source.includes('tab==="history"?"admin_history":"admin_latest"'));assert.ok(!source.includes('name="period"'));
console.log('Última sugestão: paginação, arquivo anterior, vínculo atual, individual, CSV e Histórico OK.');
