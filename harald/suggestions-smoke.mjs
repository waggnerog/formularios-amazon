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
