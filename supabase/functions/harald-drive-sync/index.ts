import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import * as XLSX from 'npm:xlsx@0.18.5';

const projectUrl = Deno.env.get('SUPABASE_URL') || '';
let serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
if (!serviceKey) {
  try { serviceKey = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}').default || ''; } catch { /* empty */ }
}
const headers: Record<string,string> = {'apikey':serviceKey,'Content-Type':'application/json'};
if (serviceKey.startsWith('eyJ')) headers.Authorization = `Bearer ${serviceKey}`;
const result=(body:unknown,status=200)=>new Response(JSON.stringify(body),{
  status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}
});
const hash=async (bytes:BufferSource)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
  b=>b.toString(16).padStart(2,'0')).join('');
const str=(v:unknown)=>v==null?'':String(v).trim();
const cell=(v:unknown)=>v instanceof Date?v.toISOString():v==null?null:v;

Deno.serve(async request=>{
  if(request.method!=='POST') return result({error:'Método inválido'},405);
  if(!projectUrl||!serviceKey) return result({error:'Serviço indisponível'},503);
  const token=request.headers.get('x-harald-drive-token')||'';
  if(!/^[a-f0-9]{64}$/.test(token)) return result({error:'Não autorizado'},401);
  const configResponse=await fetch(`${projectUrl}/rest/v1/harald_drive_sync_config?select=drive_file_id,token_sha256,last_sha256&id=eq.1`,{headers});
  if(!configResponse.ok) return result({error:'Configuração indisponível'},503);
  const config=(await configResponse.json())[0];
  if(!config||await hash(new TextEncoder().encode(token))!==config.token_sha256)
    return result({error:'Não autorizado'},401);
  const update=async (fields:Record<string,unknown>)=>{
    await fetch(`${projectUrl}/rest/v1/harald_drive_sync_config?id=eq.1`,{
      method:'PATCH',headers:{...headers,Prefer:'return=minimal'},body:JSON.stringify({...fields,last_checked_at:new Date().toISOString()})
    });
  };
  try {
    const id=config.drive_file_id;
    if(!/^[A-Za-z0-9_-]{20,80}$/.test(id)) throw Error('ID da origem inválido');
    const url=`https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`;
    const fetched=await fetch(url,{signal:AbortSignal.timeout(25000),redirect:'follow'});
    const bytes=await fetched.arrayBuffer();
    if(!fetched.ok||bytes.byteLength<10000||bytes.byteLength>5000000||
      new Uint8Array(bytes)[0]!==0x50||new Uint8Array(bytes)[1]!==0x4b)
      throw Error(`Download do Drive indisponível (HTTP ${fetched.status}, ${bytes.byteLength} bytes)`);
    const checksum=await hash(bytes);
    if(checksum===config.last_sha256){await update({last_error:null});return result({ok:true,unchanged:true,sha256:checksum});}
    const book=XLSX.read(new Uint8Array(bytes),{type:'array',cellDates:true});
    const sheet=book.Sheets['detalhado'];
    if(!sheet) throw Error('Aba detalhado ausente');
    const table=XLSX.utils.sheet_to_json<unknown[]>(sheet,{header:1,defval:null,blankrows:true,raw:true});
    if(str(table[0]?.[6])!=='SETOR'||str(table[0]?.[9])!=='MODELO'||str(table[0]?.[27])!=='STATUS')
      throw Error('Cabeçalho inesperado na aba detalhado');
    const rows=table.slice(1).flatMap((r,i)=>{
      if(!str(r[6])||!str(r[9]))return [];
      const visitDays=r.slice(16,23).flatMap((v,j)=>str(v)?[j]:[]);
      const involves=str(r[10]);
      return [{
        source_row:i+2,sector_code:str(r[6]),store_name:str(r[5]),involves_name:involves,
        involves_code:/^\d+/.exec(involves)?.[0]||null,
        city:str(r[1]),state_code:str(r[0]),priority:str(r[2]),admission:cell(r[3])?.toString()||null,
        start_forecast:cell(r[4])?.toString()||null,model:str(r[9]),modal:str(r[7]),
        chain:str(r[11]),banner:str(r[12]),channel:str(r[13]),
        store_address:[str(r[14]),str(r[15])].filter(Boolean).join(' '),
        weekly_visits:Number(r[23]||0),days:visitDays,promoter_name:str(r[26]),
        status:str(r[27]),agency:str(r[28]),
        source_cells:Object.fromEntries(r.slice(0,29).map((v,j)=>[j+1,cell(v)]))
      }];
    });
    const horistas=rows.filter(r=>r.model==='HORISTA').length;
    if(rows.length<500||horistas<250) throw Error(`Cobertura insuficiente: ${rows.length}/${horistas}`);
    const publish=await fetch(`${projectUrl}/rest/v1/rpc/harald_publish_drive_attendance`,{
      method:'POST',headers:{...headers,Prefer:'return=representation'},
      body:JSON.stringify({p_sha256:checksum,p_rows:rows,p_metadata:{file_name:'Base_atendimento_HARALD.xlsx'}})
    });
    const answer=await publish.json().catch(()=>({}));
    if(!publish.ok) throw Error(`Validação da base falhou: ${answer.message||publish.status}`);
    return result(answer);
  } catch(e) {
    const message=e instanceof Error?e.message:'Erro de sincronização';
    await update({last_error:message.slice(0,500)});
    console.error('HARALD Drive sync:',message);
    return result({ok:false,error:message},422);
  }
});
