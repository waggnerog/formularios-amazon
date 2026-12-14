create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

create table if not exists public.harald_drive_sync_config (
  id integer primary key default 1 check (id=1),
  drive_file_id text not null,
  token_sha256 text not null check (token_sha256 ~ '^[0-9a-f]{64}$'),
  last_checked_at timestamptz,
  last_success_at timestamptz,
  last_error text,
  last_sha256 text,
  updated_at timestamptz not null default now()
);
alter table public.harald_drive_sync_config enable row level security;
revoke all on public.harald_drive_sync_config from anon, authenticated;

do $$
declare v_token text;
begin
  if not exists(select 1 from public.harald_drive_sync_config where id=1) then
    v_token:=encode(gen_random_bytes(32),'hex');
    insert into public.harald_drive_sync_config(id,drive_file_id,token_sha256)
      values(1,'1cpQ2mNn-9c2neXJ2Ev7r5_48zvIiwQWF',encode(digest(v_token,'sha256'),'hex'));
    perform vault.create_secret(v_token,'harald_drive_sync_token');
  end if;
end $$;

create or replace function public.harald_publish_drive_attendance(
  p_sha256 text,p_rows jsonb,p_metadata jsonb default '{}'::jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_count int; v_horista int; v_fixed int; v_sectors int; v_old int;
  v_prev text; v_match text; v_changed int;
begin
  perform pg_catalog.pg_advisory_xact_lock(164135,20261214);
  if p_sha256 !~ '^[0-9a-f]{64}$' or jsonb_typeof(p_rows)<>'array' then
    raise exception 'Arquivo ou checksum inválido';
  end if;
  v_count:=jsonb_array_length(p_rows);
  select count(*), count(*) filter(where model='HORISTA'),
         count(*) filter(where model<>'HORISTA'),
         count(distinct sector_code) filter(where model='HORISTA')
    into v_count,v_horista,v_fixed,v_sectors
  from jsonb_to_recordset(p_rows) as x(sector_code text,model text);
  if v_count<500 or v_count>900 or v_horista<250 or v_horista>500 or v_fixed<200 or v_sectors<150 then
    raise exception 'Cobertura incompleta: total %, horistas %, fixos %, setores %',v_count,v_horista,v_fixed,v_sectors;
  end if;
  select s.row_count,s.source_version into v_old,v_prev
    from public.harald_attendance_sources s where s.is_current for update;
  if v_old is not null and abs(v_count-v_old)>greatest(30,round(v_old*0.1)::int) then
    raise exception 'Mudança de cobertura acima de 10%%: % para %',v_old,v_count;
  end if;
  if exists(select 1 from jsonb_to_recordset(p_rows) x(source_row int,sector_code text,store_name text,involves_name text,model text,weekly_visits int,days int[],status text)
    where x.source_row<2 or x.sector_code !~ '^GH[0-9]+-[A-Z]{2}-[0-9]{3}$'
      or nullif(trim(x.store_name),'') is null or nullif(trim(x.involves_name),'') is null
      or x.model not in ('HORISTA','FULLTIME','PARTTIME')
      or x.status not in ('ATIVO','VAGA OPEN','EM ADMISSÃO','CONTRATADO','DESLIGADO')
      or x.weekly_visits not between 0 and 7 or cardinality(x.days)<>x.weekly_visits
  ) then raise exception 'Linha inválida na Base de Atendimento'; end if;
  if exists(select 1 from jsonb_to_recordset(p_rows) x(source_row int,sector_code text,store_name text)
    group by sector_code,store_name having count(*)>1)
     or exists(select 1 from jsonb_to_recordset(p_rows) x(source_row int)
    group by source_row having count(*)>1) then
    raise exception 'Chave de loja ou linha duplicada';
  end if;
  if exists(select 1 from public.harald_attendance_sources where source_version=p_sha256) then
    update public.harald_attendance_sources set is_current=false where is_current;
    update public.harald_attendance_sources set is_current=true,published_at=now() where source_version=p_sha256;
    update public.harald_drive_sync_config set last_checked_at=now(),last_success_at=now(),
      last_error=null,last_sha256=p_sha256,updated_at=now() where id=1;
    return jsonb_build_object('ok',true,'reused_snapshot',true,'sha256',p_sha256,'rows',v_count);
  end if;

  insert into public.harald_attendance_sources
    (source_version,file_name,sheet_name,library_file_id,library_version,row_count,metrics,published_at,is_current)
  values(p_sha256,'Base_atendimento_HARALD.xlsx','detalhado','drive:1cpQ2mNn-9c2neXJ2Ev7r5_48zvIiwQWF',null,v_count,
    jsonb_build_object('source_provider','Google Drive','drive_file_id','1cpQ2mNn-9c2neXJ2Ev7r5_48zvIiwQWF',
      'sha256',p_sha256,'horistas',v_horista,'fixed',v_fixed,'sectors',v_sectors)
      ||coalesce(p_metadata,'{}'::jsonb),now(),false);

  insert into public.harald_attendance_rows
    (source_version,source_row,sector_code,store_name,involves_name,involves_code,city,state_code,
     priority,admission,start_forecast,model,modal,chain,banner,channel,store_address,
     weekly_visits,days,promoter_name,status,agency,source_cells,position_code)
  select p_sha256,x.source_row,x.sector_code,x.store_name,x.involves_name,x.involves_code,
    x.city,x.state_code,x.priority,x.admission,x.start_forecast,x.model,x.modal,x.chain,
    x.banner,x.channel,x.store_address,x.weekly_visits,x.days,x.promoter_name,x.status,
    x.agency,coalesce(x.source_cells,'{}'::jsonb),
    coalesce(old.position_code,
      case when x.model='HORISTA' and x.sector_code like 'GH2-%'
        then x.sector_code||'-01' else null end)
  from jsonb_to_recordset(p_rows) as x(
    source_row int,sector_code text,store_name text,involves_name text,involves_code text,
    city text,state_code text,priority text,admission text,start_forecast text,model text,
    modal text,chain text,banner text,channel text,store_address text,weekly_visits int,
    days int[],promoter_name text,status text,agency text,source_cells jsonb)
  left join lateral (
    select o.position_code from public.harald_attendance_rows o
    where o.source_version=v_prev and o.sector_code=x.sector_code
      and o.involves_code=x.involves_code and o.involves_code is not null
    order by o.source_row limit 1
  ) old on true;

  insert into harald_route.attendance_links
    (source_version,source_row,legacy_source_row,legacy_store_key,ambiguous_key)
  select p_sha256,n.source_row,l.legacy_source_row,l.legacy_store_key,l.ambiguous_key
  from public.harald_attendance_rows n
  join public.harald_attendance_rows o
    on o.source_version=v_prev and o.sector_code=n.sector_code
      and o.involves_code=n.involves_code and n.involves_code is not null
  join harald_route.attendance_links l
    on l.source_version=o.source_version and l.source_row=o.source_row
  where n.source_version=p_sha256
    and (select count(*) from public.harald_attendance_rows z
      where z.source_version=v_prev and z.sector_code=n.sector_code
        and z.involves_code=n.involves_code)=1
    and (select count(*) from public.harald_attendance_rows z
      where z.source_version=p_sha256 and z.sector_code=n.sector_code
        and z.involves_code=n.involves_code)=1;

  update public.harald_attendance_sources set is_current=false where is_current;
  update public.harald_attendance_sources set is_current=true where source_version=p_sha256;
  update public.harald_drive_sync_config set last_checked_at=now(),last_success_at=now(),
    last_error=null,last_sha256=p_sha256,updated_at=now() where id=1;
  return jsonb_build_object('ok',true,'unchanged',false,'sha256',p_sha256,
    'rows',v_count,'horistas',v_horista,'fixed',v_fixed,'sectors',v_sectors);
end $$;
revoke all on function public.harald_publish_drive_attendance(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.harald_publish_drive_attendance(text,jsonb,jsonb) to service_role;

select cron.schedule('harald-drive-base-5min','*/5 * * * *',
  $job$select net.http_post(
    url:='https://mcditxbuemxlaewyuwlw.supabase.co/functions/v1/harald-drive-sync',
    headers:=jsonb_build_object('Content-Type','application/json',
      'x-harald-drive-token',(select decrypted_secret from vault.decrypted_secrets where name='harald_drive_sync_token')),
    body:='{}'::jsonb
  )$job$);
