import { createClient } from "jsr:@supabase/supabase-js@2.119.0";

// This non-browser endpoint authenticates a revocable machine secret in SQL.
// Storage paths are supplied only by the validated lease, never by the caller.
Deno.serve(async req => {
  const json = (body: unknown, status = 200) => Response.json(body, {status, headers: {"Cache-Control": "no-store"}});
  if (req.method !== "POST") return json({error:"POST required"},405);
  const secret = req.headers.get("x-worker-token");
  if (!secret || !/^[a-f0-9]{64}$/.test(secret)) return json({error:"Invalid machine token"},403);
  const client = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    {auth:{persistSession:false,autoRefreshToken:false}});
  try {
    const {op,key,ticket,detail,seconds} = await req.json();
    if (!["claim","renew","prepare","finish","fail"].includes(op)) return json({error:"Invalid operation"},400);
    const {data, error} = await client.rpc("lf_kokoro_work",{secret,op,k:key??null,ticket:ticket??null,
      detail:typeof detail==="string"?detail.slice(0,1200):null,seconds:seconds??null});
    if (error) return json({error:error.message},error.code==="42501"?403:409);
    if (op==="prepare" && data && !data.uploaded) {
      const signed = await client.storage.from(data.bucket).createSignedUploadUrl(data.path,{upsert:false});
      if (signed.error) return json({error:signed.error.message},503);
      data.uploadUrl=signed.data.signedUrl;
    }
    return json(data);
  } catch { return json({error:"Invalid request or unavailable backend"},400); }
});

