
create or replace function harald_route.manage_access(action text,data jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $fn$
declare
 actor uuid:=auth.uid(); q text:=btrim(coalesce(data->>'query','')); doc text:=regexp_replace(coalesce(data->>'cpf',''),'[^0-9]','','g');
 person text:=btrim(regexp_replace(coalesce(data->>'name',''),'\s+',' ','g'));
 rows jsonb:=data->'rows'; item jsonb; c public.harald_horista_console_rows%rowtype; p public.harald_horista_private_rows%rowtype;
 ver text:='access-repair:'||gen_random_uuid()::text; old_cpfs text[]:=array[]::text[]; n integer; total integer; digit integer; i integer; j integer;
begin
 if actor is null or not exists(select 1 from public.harald_members where user_id=actor and role='admin') then return '{"error":"Acesso restrito à coordenação."}'; end if;
 if data is null or octet_length(data::text)>24000 then return '{"error":"Dados acima do limite."}'; end if;
 if action='lookup' then
  if length(q)<3 or length(q)>120 then return '{"error":"Digite o setor completo ou pelo menos três letras do nome."}'; end if;
  return jsonb_build_object('source',(select jsonb_build_object('file',file_name,'updated_at',source_modified_at) from public.harald_horista_source_state where source_key='controle_operacional_horistas'),
   'rows',coalesce((select jsonb_agg(to_jsonb(r) order by r.sector,r.store) from (
    select cr.source_version as version,cr.source_row as ref,
     md5(to_jsonb(cr)::text||case when pr.source_version is null then '' else to_jsonb(pr)::text end) as revision,
     cr.sector_code as sector,cr.store_name as store,cr.promoter_name as name,pr.cpf,
     exists(select 1 from harald_route.verified_stores v where v.source_version=cr.source_version and v.source_row=cr.source_row) as linked
    from public.harald_horista_console_rows cr left join public.harald_horista_private_rows pr using(source_version,source_row)
    where cr.is_current and cr.model='HORISTA' and cr.sector_code like 'GH2-%'
     and (upper(cr.sector_code)=upper(q) or position(lower(q) in lower(coalesce(cr.promoter_name,'')))>0
      or (length(regexp_replace(q,'[^0-9]','','g'))=11 and regexp_replace(pr.cpf,'[^0-9]','','g')=regexp_replace(q,'[^0-9]','','g')))
    order by cr.sector_code,cr.store_name limit 50
   ) r),'[]'::jsonb));
 end if;
 if action is null or action not in ('repair','unlock') then return '{"error":"Ação inválida."}'; end if;
 if doc !~ '^[0-9]{11}$' or doc ~ '^([0-9])\1{10}$' then return '{"error":"Informe um CPF válido com 11 números."}'; end if;
 for j in 10..11 loop
  total:=0;
  for i in 1..j-1 loop total:=total+substring(doc,i,1)::integer*(j+1-i); end loop;
  digit:=(total*10)%11; if digit=10 then digit:=0; end if;
  if digit<>substring(doc,j,1)::integer then return '{"error":"Os dígitos verificadores do CPF não conferem."}'; end if;
 end loop;
 if action='unlock' then
  select min(promoter_name) into person from harald_route.verified_stores where cpf=doc;
  if person is null then return '{"error":"Este CPF ainda não tem lojas liberadas. Confira o cadastro e os vínculos."}'; end if;
  delete from harald_route.attempts where bucket=extensions.digest(doc,'sha256');
  insert into public.harald_timeline(target_type,target_key,event_type,description,created_by)
   values('promoter',person,'other','Tentativas de acesso desbloqueadas pela coordenação.',actor);
  return '{"ok":true}';
 end if;
 if length(person)<5 or length(person)>150 then return '{"error":"Informe o nome completo conforme a ficha."}'; end if;
 if jsonb_typeof(rows) is distinct from 'array' then return '{"error":"Selecione as lojas do promotor."}'; end if;
 if jsonb_array_length(rows) not between 1 and 50 then return '{"error":"Selecione de 1 a 50 lojas."}'; end if;
 if (select count(distinct(r->>'version',r->>'ref')) from jsonb_array_elements(rows) r)<>jsonb_array_length(rows) then return '{"error":"Seleção com lojas repetidas."}'; end if;
 perform 1 from public.harald_horista_source_state where source_key='controle_operacional_horistas' for update;
 for item in select value from jsonb_array_elements(rows) loop
  select * into c from public.harald_horista_console_rows where source_version=item->>'version' and source_row::text=item->>'ref' and is_current and model='HORISTA' and sector_code like 'GH2-%' for update;
  if not found then return '{"error":"A base mudou. Consulte novamente antes de salvar."}'; end if;
  select * into p from public.harald_horista_private_rows where source_version=c.source_version and source_row=c.source_row for update;
  if md5(to_jsonb(c)::text||case when p.source_version is null then '' else to_jsonb(p)::text end) is distinct from item->>'revision' then return '{"error":"O cadastro mudou. Consulte novamente antes de salvar."}'; end if;
  if (nullif(btrim(c.promoter_name),'') is not null and lower(btrim(c.promoter_name))<>lower(person))
    or (nullif(btrim(p.promoter_name),'') is not null and lower(btrim(p.promoter_name))<>lower(person)) then
   return '{"error":"Uma loja pertence a outro promotor. Substituições devem ser feitas na planilha oficial."}';
  end if;
  if p.cpf is not null then old_cpfs:=array_append(old_cpfs,regexp_replace(p.cpf,'[^0-9]','','g')); end if;
 end loop;
 if exists(select 1 from public.harald_horista_private_rows where is_current and regexp_replace(cpf,'[^0-9]','','g')=doc and lower(btrim(promoter_name))<>lower(person)) then return '{"error":"Este CPF está associado a outro nome. Confira a ficha."}'; end if;
 if exists(select 1 from public.harald_horista_console_rows cr join public.harald_horista_private_rows pr using(source_version,source_row)
  where cr.is_current and pr.is_current and lower(btrim(cr.promoter_name))=lower(person) and regexp_replace(pr.cpf,'[^0-9]','','g')<>doc
  and not exists(select 1 from jsonb_array_elements(rows) r where r->>'version'=cr.source_version and r->>'ref'=cr.source_row::text)) then
  return '{"error":"Selecione todas as lojas do promotor para corrigir o CPF em conjunto."}';
 end if;
 for item in select value from jsonb_array_elements(rows) loop
  select * into c from public.harald_horista_console_rows where source_version=item->>'version' and source_row::text=item->>'ref';
  select * into p from public.harald_horista_private_rows where source_version=c.source_version and source_row=c.source_row;
  update public.harald_horista_console_rows set is_current=false where source_version=c.source_version and source_row=c.source_row;
  update public.harald_horista_private_rows set is_current=false where source_version=c.source_version and source_row=c.source_row;
  insert into public.harald_horista_console_rows select (jsonb_populate_record(null::public.harald_horista_console_rows,to_jsonb(c)||jsonb_build_object('source_version',ver,'promoter_name',person,'is_current',true,'published_at',now()))).*;
  insert into public.harald_horista_private_rows select (jsonb_populate_record(null::public.harald_horista_private_rows,coalesce(to_jsonb(p),'{}'::jsonb)||jsonb_build_object('source_version',ver,'source_row',c.source_row,'sector_code',c.sector_code,'promoter_name',person,'cpf',doc,'is_current',true,'published_at',now()))).*;
 end loop;
 select count(*) into n from harald_route.verified_stores where cpf=doc and source_version=ver;
 if n<>jsonb_array_length(rows) then raise exception 'Não foi possível validar todas as lojas. Nenhuma alteração foi aplicada. Confira CNPJ e duplicidades na fonte.'; end if;
 delete from harald_route.attempts where bucket=extensions.digest(doc,'sha256');
 delete from harald_route.sessions where cpf=any(old_cpfs) or cpf=doc;
 update public.harald_horista_source_state set
  filled_sector_count=(select count(distinct sector_code) from public.harald_horista_console_rows where is_current and nullif(btrim(promoter_name),'') is not null),
  promoter_count=(select count(distinct lower(btrim(promoter_name))) from public.harald_horista_console_rows where is_current and nullif(btrim(promoter_name),'') is not null),
  quality=quality||jsonb_build_object('last_manual_access_repair',jsonb_build_object('version',ver,'at',now(),'stores',n)) where source_key='controle_operacional_horistas';
 insert into public.harald_timeline(target_type,target_key,event_type,description,metadata,created_by)
  values('promoter',person,'other','Vínculos de acesso conferidos pela coordenação. Histórico anterior preservado.',
   jsonb_build_object('version',ver,'stores',n,'previous_rows',(select jsonb_agg(r-'revision') from jsonb_array_elements(rows) r)),actor);
 return jsonb_build_object('ok',true,'stores',n,'message','Acesso liberado. Mantenha a mesma correção na planilha oficial para preservá-la na próxima sincronização.');
end $fn$;
revoke all on function harald_route.manage_access(text,jsonb) from public,anon;
grant execute on function harald_route.manage_access(text,jsonb) to authenticated;
create or replace function public.harald_manage_route_access(action text,data jsonb default '{}'::jsonb)
returns jsonb language sql security invoker set search_path=pg_catalog as $fn$ select harald_route.manage_access(action,data) $fn$;
revoke all on function public.harald_manage_route_access(text,jsonb) from public,anon;
grant execute on function public.harald_manage_route_access(text,jsonb) to authenticated;
