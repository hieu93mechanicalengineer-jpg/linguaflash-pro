-- Keep the published manifest contract, including its original CHECK.
create schema lf_kokoro;
revoke all on schema lf_kokoro from public,anon,authenticated;
create function lf_kokoro.manifest_type(t text) returns text language sql immutable
set search_path='' as $$
 select case when t in ('sentence','grammar') then 'example' when t='ondemand' then 'lesson' else t end
$$;
create function lf_kokoro.fix_type() returns trigger language plpgsql set search_path='' as $$
begin new.content_type:=lf_kokoro.manifest_type(new.content_type); return new; end $$;
create trigger lf_en_audio_type before insert or update of content_type on public.english_audio_manifest
for each row execute function lf_kokoro.fix_type();

create table lf_kokoro.machine(singleton boolean primary key default true check(singleton),
 secret_hash bytea, seen timestamptz, paused boolean not null default false);
insert into lf_kokoro.machine(singleton) values(true);
create table lf_kokoro.jobs(
 k text primary key, lang text not null check(lang in ('en','zh')), lesson text not null,
 kind text not null, body text not null, normalized text not null,
 state text not null default 'pending' check(state in ('pending','running','done','skipped','error')),
 lease uuid, expires timestamptz, created timestamptz default clock_timestamp(),
 message text, bytes bigint, unique(lang,normalized));
create function lf_kokoro.norm(l text,t text) returns text language sql immutable set search_path='' as $$
 select case when l='en' then lower(replace(btrim(regexp_replace(t,'\s+',' ','g')),'’',''''))
 else btrim(regexp_replace(t,'\s+',' ','g')) end
$$;
create function lf_kokoro.bucket(l text) returns text language sql immutable set search_path='' as $$
 select case l when 'en' then 'english-audio' else 'chinese-audio' end
$$;
create function lf_kokoro.exists_audio(j lf_kokoro.jobs) returns boolean language sql stable set search_path='' as $$
 select case j.lang when 'en' then exists(select from public.english_audio_manifest
 where audio_key=j.k or lf_kokoro.norm(j.lang,source_text)=j.normalized)
 else exists(select from public.chinese_audio_manifest where audio_key=j.k or lf_kokoro.norm(j.lang,source_text)=j.normalized) end
$$;

create function public.lf_kokoro_admin(op text, items jsonb default '[]') returns jsonb
language plpgsql security definer set search_path='' as $$
declare j lf_kokoro.jobs; i jsonb; n int:=0; cnt int; secret text; result jsonb;
begin
 if not exists(select from public.linguaflash_admins where user_id=auth.uid()) then raise exception 'Admin required' using errcode='42501'; end if;
 if op='pair' then
  secret:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
  update lf_kokoro.machine set secret_hash=sha256(convert_to(secret,'UTF8')),seen=null;
  return to_jsonb(secret);
 elsif op='enqueue' then
  if jsonb_typeof(items)<>'array' or jsonb_array_length(items) not between 1 and 80 then raise exception 'Invalid batch'; end if;
  for i in select value from jsonb_array_elements(items) loop
   j.lang:=i->>'lang'; j.k:=i->>'audio_key'; j.lesson:=i->>'lesson_id'; j.body:=i->>'text';
   j.kind:=i->>'content_type'; j.normalized:=lf_kokoro.norm(j.lang,j.body);
   if j.lang not in ('en','zh') or j.k !~ ('^'||j.lang||'_[a-z0-9]{1,8}$') or length(j.normalized) not between 1 and 2000
    or length(j.lesson) not between 1 and 500 or concat_ws(' ',j.lesson,i->>'lesson_title') ~* 'dictionary|trilingual|từ điển|词典'
    or j.kind not in ('vocab','sentence','example','dialogue','speaking','lesson','grammar') then raise exception 'Invalid/excluded audio item'; end if;
   if lf_kokoro.exists_audio(j) then continue; end if;
   if exists(select from lf_kokoro.jobs where k=j.k and normalized<>j.normalized) then raise exception 'Audio key collision: %',j.k; end if;
   insert into lf_kokoro.jobs(k,lang,lesson,kind,body,normalized) values(j.k,j.lang,j.lesson,j.kind,j.body,j.normalized) on conflict do nothing;
   get diagnostics cnt=row_count; n:=n+cnt;
  end loop;
  return to_jsonb(n);
 elsif op in ('pause','resume') then
  update lf_kokoro.machine set paused=(op='pause');
  if op='resume' then update lf_kokoro.jobs set state='pending' where state='error'; end if;
 elsif op<>'status' then raise exception 'Unknown operation'; end if;
 select jsonb_build_object('online',coalesce(seen>now()-interval '90 seconds',false),'paused',paused,
 'counts',(select jsonb_object_agg(state,n) from (select state,count(*) n from lf_kokoro.jobs group by state)s),
 'errors',(select jsonb_agg(e) from (select k,lesson,message from lf_kokoro.jobs where state='error' order by created desc limit 30)e))
 into result from lf_kokoro.machine;
 return result;
end $$;
revoke all on function public.lf_kokoro_admin(text,jsonb) from public,anon;
grant execute on function public.lf_kokoro_admin(text,jsonb) to authenticated;

-- Worker RPC has no table access grants. Only the gateway can invoke it.
create function public.lf_kokoro_work(secret text,op text,k text default null,ticket uuid default null, detail text default null, seconds numeric default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare j lf_kokoro.jobs; m lf_kokoro.machine; path text; size_bytes bigint; mime text; tbl text; affected int;
begin
 select * into m from lf_kokoro.machine where singleton for update;
 if secret is null or m.secret_hash is distinct from sha256(convert_to(secret,'UTF8')) then raise exception 'Invalid worker credential' using errcode='42501'; end if;
 update lf_kokoro.machine set seen=now();
 if op='claim' then
  if m.paused or exists(select from lf_kokoro.jobs where state='running' and expires>now()) then return 'null'; end if;
  select * into j from lf_kokoro.jobs where state='pending' or (state='running' and expires<=now()) order by created,lf_kokoro.jobs.k limit 1 for update;
  if not found then return 'null'; end if;
  update lf_kokoro.jobs q set state='running',lease=gen_random_uuid(),expires=now()+interval '3 minutes' where q.k=j.k returning * into j;
 else
  select * into j from lf_kokoro.jobs q where q.k=$3 and lease=ticket and state='running' and expires>now() for update;
  if not found then raise exception 'Lease expired'; end if;
 end if;
 path:='kokoro/'||j.k||'.mp3';
 if op='fail' then
  update lf_kokoro.jobs q set state='error',message=left(detail,1200),lease=null where q.k=j.k; return 'null';
 elsif op not in ('claim','renew','prepare','finish') then raise exception 'Unknown operation'; end if;
 if lf_kokoro.exists_audio(j) then
  update lf_kokoro.jobs q set state='skipped',lease=null,message=null where q.k=j.k; return 'null';
 end if;
 if exists(select from storage.objects where bucket_id=lf_kokoro.bucket(j.lang) and name<>path and split_part(reverse(split_part(reverse(name),'/',1)),'.',1)=j.k) then
  update lf_kokoro.jobs q set state='error',lease=null,message='Existing storage object without manifest; reconcile existing audio first' where q.k=j.k; return 'null';
 end if;
 select (metadata->>'size')::bigint,metadata->>'mimetype' into size_bytes,mime from storage.objects where bucket_id=lf_kokoro.bucket(j.lang) and name=path;
 if op='finish' then
  if coalesce(size_bytes,0)<64 or mime is distinct from 'audio/mpeg' then raise exception 'Missing or invalid uploaded MP3'; end if;
  tbl:=case j.lang when 'en' then 'english_audio_manifest' else 'chinese_audio_manifest' end;
  execute format('insert into public.%I(audio_key,lesson_id,content_type,source_text,locale,generated_speed,provider,model,voice_id,storage_path,duration_seconds)
   values($1,$2,$3,$4,$5,1,''kokoro'',$6,$7,$8,$9) on conflict do nothing',tbl)
  using j.k,j.lesson,j.kind,j.body,case j.lang when 'en' then 'en-US' else 'zh-CN' end,
   case j.lang when 'en' then 'hexgrad/Kokoro-82M' else 'hexgrad/Kokoro-82M-v1.1-zh' end,
   case j.lang when 'en' then 'af_heart' else 'zf_001' end,path,seconds;
  get diagnostics affected=row_count;
  update lf_kokoro.jobs q set state=case when affected=1 then 'done' else 'skipped' end,bytes=size_bytes,lease=null,message=null where q.k=j.k;
  return 'null';
 end if;
 update lf_kokoro.jobs q set expires=now()+interval '3 minutes' where q.k=j.k;
 return jsonb_build_object('key',j.k,'ticket',j.lease,'lang',j.lang,'text',j.body,'bucket',lf_kokoro.bucket(j.lang),'path',path,'uploaded',size_bytes is not null);
end $$;
revoke all on function public.lf_kokoro_work(text,text,text,uuid,text,numeric) from public,anon,authenticated;
grant execute on function public.lf_kokoro_work(text,text,text,uuid,text,numeric) to service_role;

