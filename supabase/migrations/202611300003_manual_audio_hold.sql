-- Serialize manual HeyGen requests with claims from the local worker.
create table lf_kokoro.manual_audio(k text primary key,ticket uuid not null,expires timestamptz not null);
create function public.lf_manual_audio_hold(item_key text,release_ticket uuid default null) returns uuid
language plpgsql security definer set search_path='' as $$
declare token uuid;
begin
 perform 1 from lf_kokoro.machine where singleton for update;
 if release_ticket is not null then
  delete from lf_kokoro.manual_audio where k=item_key and ticket=release_ticket;
  return null;
 end if;
 if exists(select from lf_kokoro.jobs where k=item_key and state='running' and expires>now()) then return null; end if;
 insert into lf_kokoro.manual_audio(k,ticket,expires) values(item_key,gen_random_uuid(),now()+interval '10 minutes')
 on conflict(k) do update set ticket=excluded.ticket,expires=excluded.expires where lf_kokoro.manual_audio.expires<=now()
 returning ticket into token;
 return token;
end $$;
revoke all on function public.lf_manual_audio_hold(text,uuid) from public,anon,authenticated;
grant execute on function public.lf_manual_audio_hold(text,uuid) to service_role;
create or replace function public.lf_kokoro_work(secret text,op text,k text default null,ticket uuid default null, detail text default null, seconds numeric default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare j lf_kokoro.jobs; m lf_kokoro.machine; path text; size_bytes bigint; mime text; tbl text; affected int;
begin
 select * into m from lf_kokoro.machine where singleton for update;
 if secret is null or m.secret_hash is distinct from sha256(convert_to(secret,'UTF8')) then raise exception 'Invalid worker credential' using errcode='42501'; end if;
 update lf_kokoro.machine set seen=now();
 if op='claim' then
  if m.paused or exists(select from lf_kokoro.jobs where state='running' and expires>now()) then return 'null'; end if;
  select * into j from lf_kokoro.jobs where (state='pending' or (state='running' and expires<=now())) and not exists(select from lf_kokoro.manual_audio h where h.k=lf_kokoro.jobs.k and h.expires>now()) order by created,lf_kokoro.jobs.k limit 1 for update;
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

