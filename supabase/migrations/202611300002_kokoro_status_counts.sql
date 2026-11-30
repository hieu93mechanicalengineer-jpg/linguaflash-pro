create or replace function public.lf_kokoro_admin(op text, items jsonb default '[]') returns jsonb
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
 'counts',(select jsonb_object_agg(s.state,s.n) from (select state,count(*) n from lf_kokoro.jobs group by state)s),
 'errors',(select jsonb_agg(e) from (select k,lesson,message from lf_kokoro.jobs where state='error' order by created desc limit 30)e))
 into result from lf_kokoro.machine;
 return result;
end $$;

