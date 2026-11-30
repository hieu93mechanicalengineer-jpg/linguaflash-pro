-- Scope each write to the configured machine. The REST connection enables safeupdate.
do $migration$
declare fn regprocedure; src text; patched text;
begin
 foreach fn in array array[
  'public.lf_kokoro_admin(text,jsonb)'::regprocedure,
  'public.lf_kokoro_work(text,text,text,uuid,text,numeric)'::regprocedure
 ] loop
  src := pg_get_functiondef(fn);
  patched := replace(src,'seen=null;', 'seen=null where singleton;');
  patched := replace(patched,'paused=(op=''pause'');','paused=(op=''pause'') where singleton;');
  patched := replace(patched,'set seen=now();','set seen=now() where singleton;');
  if patched=src then raise exception 'Unexpected function definition %',fn; end if;
  execute patched;
 end loop;
end $migration$;
