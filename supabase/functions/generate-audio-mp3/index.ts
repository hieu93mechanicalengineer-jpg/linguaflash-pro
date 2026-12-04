import { createClient } from "jsr:@supabase/supabase-js@2.119.0";

// The HeyGen API emits mono MP3 directly. Never encode WAV in a Supabase worker:
// CPU-bound lamejs previously exceeded the Edge Functions 2-second CPU budget.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization,apikey,content-type,x-client-info",
  "Access-Control-Allow-Methods": "POST,OPTIONS",
};
const response = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const norm = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim();
const safe = (s: unknown) => norm(s).toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-|-+$/g, "").slice(0, 95) || "item";
const isMp3 = (a: Uint8Array) =>
  a.length > 4 && ((a[0] === 73 && a[1] === 68 && a[2] === 51) ||
  (a[0] === 255 && (a[1] & 224) === 224));
function verifyFishMp3(a: Uint8Array){
 let pos=0, frames=0;
 if(a.length>=10&&a[0]===73&&a[1]===68&&a[2]===51){
  if([a[6],a[7],a[8],a[9]].some(v=>v>=128))return false;
  pos=10+(a[6]<<21)+(a[7]<<14)+(a[8]<<7)+a[9]+((a[3]===4&&(a[5]&16))?10:0);
 }
 const rates=[11025,12000,8000], rates2=[22050,24000,16000], rates1=[44100,48000,32000];
 const br2=[0,8,16,24,32,40,48,56,64,80,96,112,128,144,160,0],br1=[0,32,40,48,56,64,80,96,112,128,160,192,224,256,320,0];
 while(pos+4<=a.length){
  if(a.length-pos===128&&a[pos]===84&&a[pos+1]===65&&a[pos+2]===71){pos+=128;break;}
  const b=a[pos+1],c=a[pos+2],d=a[pos+3];
  if(a[pos]!==255||(b&224)!==224||((b>>1)&3)!==1)return false;
  const version=(b>>3)&3,rateIndex=(c>>2)&3,bitIndex=c>>4;
  if(version===1||rateIndex===3)return false;
  const sample=(version===3?rates1:version===2?rates2:rates)[rateIndex];
  const bitrate=(version===3?br1:br2)[bitIndex];
  if(sample!==44100||bitrate!==64||(d>>6)!==3)return false;
  const size=Math.floor((version===3?144:72)*bitrate*1000/sample)+((c>>1)&1);
  if(size<4||pos+size>a.length)return false;
  pos+=size;frames++;
 }
 return frames>0&&pos===a.length;
}
function fishRequest(text: string,key: string,voice: string | null): RequestInit{
 return {method:"POST",redirect:"error",headers:{Authorization:"Bearer "+key,model:"s3-pro-free","Content-Type":"application/json"},body:JSON.stringify({text,format:"mp3",mp3_bitrate:64,...(voice?{reference_id:voice}:{})})};
}
// Public Fish Official voice reference IDs (not API keys).
// Override individually using existing server-side FISH_VOICE_* configuration.
function fishVoice(lang: "en" | "zh" | "vi", readEnv: (key: string) => string | undefined): string {
  const defaults = {
    en: "933563129e564b19a115bedd57b7406a", // Sarah
    zh: "74c6aba5cbf94a15bbdc547ffce5cb38", // Yutong
    vi: "51a8ed94b23843818d9ceeb742c8767e", // Trang
  };
  const configured = readEnv("FISH_VOICE_" + lang.toUpperCase())?.trim();
  return configured || defaults[lang];
}
const isDictionary = (s: string) => /dictionary|trilingual|từ điển|词典/i.test(s);

type AudioRequest = { audio_key?: string; text?: string; lesson_id?: string; content_type?: string };
type Existing = {
  audio_key: string; storage_path: string; source_text: string; provider?: string;
  model?: string; voice_id?: string | null; duration_seconds?: number | null;
};

function safeFishError(raw: string,header: string | null,secrets: (string | undefined)[]){
 let value="";
 try{const obj=JSON.parse(raw);const v=obj?.message??obj?.detail??obj?.error??obj?.code;value=typeof v==="string"?v:v==null?"":JSON.stringify(v);}catch(_){value=raw;}
 const clean=(input: unknown)=>{
  let out=String(input??"");
  for(const secret of secrets)if(secret)out=out.split(secret).join("[REDACTED]");
  return out.replace(/Bearer\s+[^\s"',;]+/gi,"Bearer [REDACTED]").replace(/(?:api[_ -]?key|authorization|secret|token|password)["']?\s*[:=]\s*["']?[^\s"',;}]+/gi,"[REDACTED]").replace(/[A-Za-z0-9_+\/=.-]{24,}/g,"[REDACTED]").replace(/https?:\/\/\S+/gi,"[URL REDACTED]").replace(/[\u0000-\u001f\u007f]/g," ").slice(0,300);
 };
 return {message:clean(value)||"No safe error message",code:clean(header)};
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return response({ error: "POST only" }, 405);

  const base = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const heygenKey = Deno.env.get("HEYGEN_API_KEY");
  if (!base || !serviceKey) return response({ error: "Server configuration missing" }, 500);

  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return response({ error: "Authentication required" }, 401);
  const client = createClient(base, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: { user }, error: authError } = await client.auth.getUser(token);
  if (authError || !user) return response({ error: "Invalid user session" }, 401);
  const { data: admin, error: adminError } = await client.from("linguaflash_admins")
    .select("role").eq("user_id", user.id).maybeSingle();
  if (adminError || !admin) return response({ error: "Administrator required" }, 403);

  let body: { provider?: string; language?: string; items?: AudioRequest[]; repair_hometown?: boolean };
  try { body = await req.json(); }
  catch { return response({ error: "Invalid JSON" }, 400); }
  const provider = body.provider;
  if (!provider) return response({ error: "Explicit audio provider required" }, 400);
  if (provider !== "fish" && provider !== "heygen") return response({ error: "Unknown audio provider" }, 400);
  const fish = provider === "fish";
  const lang = body.language;
  if (lang !== "en" && lang !== "zh" && lang !== "vi") return response({ error: "language must be en, zh or vi" }, 400);
  if (lang === "vi" && !fish) return response({ error: "Vietnamese HQ currently requires Fish Audio Free" }, 400);
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 4)
    return response({ error: "1–4 items are required per request" }, 400);

  const table = lang === "en" ? "english_audio_manifest" : lang === "zh" ? "chinese_audio_manifest" : "vietnamese_audio_manifest";
  const bucket = lang === "en" ? "english-audio" : lang === "zh" ? "chinese-audio" : "vietnamese-audio";
  const voice = fish ? fishVoice(lang, key => Deno.env.get(key)) : lang === "en" ? "83548de556df48ba8c09c42a57c51d85"
    : "6c364011f30747c9a0a89eec3787cadc";
  const locale = lang === "en" ? "en-US" : lang === "zh" ? "zh-CN" : "vi-VN";
  const model = fish ? "s3-pro-free" : "heygen-voice-1-turbo-free";
  const results: Record<string, unknown>[] = [];

  for (const item of body.items) {
    const id = norm(item?.audio_key), lesson = norm(item?.lesson_id);
    const type = norm(item?.content_type || "lesson"), text = norm(item?.text);
    if (!id || !lesson || !text || text.length > 2000 || isDictionary(lesson) || isDictionary(type)) {
      results.push({ ok: false, audio_key: id, error: "Invalid item or excluded dictionary" });
      continue;
    }

    let hold: string | null = null;
    try {
      const reserved = await client.rpc("lf_manual_audio_hold",{item_key:id});
      if (reserved.error) throw reserved.error;
      hold = reserved.data;
      if (!hold) throw Error("Another audio job already owns this item");
      const { data: exact, error: exactError } = await client.from(table)
        .select("audio_key,storage_path,source_text,provider,model,voice_id,duration_seconds")
        .eq("audio_key", id).maybeSingle();
      if (exactError) throw exactError;
      const exactMatch = exact && norm(exact.source_text) === text ? exact as Existing : null;
      if (exact && !exactMatch && norm(exact.source_text).toLowerCase().replace(/’/g,"\u0027") !== text.toLowerCase().replace(/’/g,"\u0027")) throw Error("Audio key collision");
      const repairHometown = body.repair_hometown === true && lang === "en" &&
        id === "en_kvmekm" && type === "vocab" && text === "hometown" &&
        lesson === "51talk english - level 2 · unit 4 · lesson 2 · my uncle lives on a farm";
      if (body.repair_hometown && (!repairHometown || !exactMatch)) {
        results.push({ ok: false, audio_key: id, error: "Repair request not allowlisted" });
        continue;
      }

      // A previously completed request is idempotent. A WAV is playable but
      // requires a separate offline FFmpeg migration; never regenerate it or
      // transcode in the CPU-limited Edge Function.
      if (!repairHometown && exactMatch?.storage_path?.toLowerCase().endsWith(".mp3")) {
        results.push({ ok: true, skipped: true, audio_key: id, path: exactMatch.storage_path, format: "mp3" });
        continue;
      }
      if (!repairHometown && exactMatch?.storage_path?.toLowerCase().endsWith(".wav")) {
        // Only mark an existing WAV as pending offline conversion.
        // If the file has already been removed, regenerate MP3 using the saved text/voice.
        const { data: storedWav, error: wavInfoError } = await client.storage.from(bucket).info(exactMatch.storage_path);
        if (wavInfoError && !/not found|404/i.test(wavInfoError.message || "")) throw wavInfoError;
        if (storedWav) {
          results.push({ ok: true, skipped: true, conversion_pending: true, audio_key: id,
            path: exactMatch.storage_path, format: "wav" });
          continue;
        }
      }

      const { data: matches, error: findError } = await client.from(table)
        .select("audio_key,storage_path,source_text,provider,model,voice_id,duration_seconds")
        .eq("source_text", text).eq("locale", locale).limit(20);
      if (findError) throw findError;
      // Never reuse stale manifest paths. MP3 first, then existing WAV.
      const candidates = ((matches || []) as Existing[]).filter(r =>
        r.storage_path && /\.(mp3|wav)$/i.test(r.storage_path))
        .sort((a, b) => Number(a.storage_path.toLowerCase().endsWith(".wav")) -
          Number(b.storage_path.toLowerCase().endsWith(".wav")));
      let reuse: Existing | undefined;
      for (const candidate of candidates) {
        const { data: found } = await client.storage.from(bucket).info(candidate.storage_path);
        if (found) { reuse = candidate; break; }
      }

      const save = async (path: string, source?: Existing | null, duration?: number | null) => {
        const { error } = await client.from(table).upsert({
          audio_key: id, lesson_id: lesson, content_type: type, source_text: text, locale,
          generated_speed: 1, provider: source?.provider || provider,
          model: source?.model || model, voice_id: source?.voice_id || voice,
          storage_path: path, duration_seconds: source?.duration_seconds ?? duration ?? null,
          updated_at: new Date().toISOString(),
        }, { onConflict: "audio_key" });
        if (error) throw error;
      };

      if (!repairHometown && reuse?.storage_path) {
        await save(reuse.storage_path, reuse);
        const pending = reuse.storage_path.toLowerCase().endsWith(".wav");
        results.push({ ok: true, skipped: true, conversion_pending: pending, reused: true,
          audio_key: id, path: reuse.storage_path, format: pending ? "wav" : "mp3" });
        continue;
      }

      // Versioned path prevents iOS from replaying the cached first MP3.
      // Limited to the one reported problematic word, without touching other audio.
      const path = repairHometown
        ? "51talk-english---level-2-unit-4-lesson-2-my-uncle-lives-on-a-farm/vocab/en_kvmekm-repair-20261112.mp3"
        : safe(lesson) + "/" + safe(type) + "/" + safe(id) + ".mp3";
      // Recover after upload-success / manifest-failure without regenerating.
      const { data: stored } = await client.storage.from(bucket).info(path);
      if (stored) {
        await save(path);
        results.push({ ok: true, skipped: true, audio_key: id, path, format: "mp3", recovered: true });
        continue;
      }

      const fishKey = fish ? Deno.env.get("FISH_API_KEY")?.trim() : undefined;
      if (fish && !fishKey) throw Error("FISH_API_KEY is not configured");
      if (!fish && !heygenKey) throw Error("HEYGEN_API_KEY is not configured");
      const tts = fish ? await fetch("https://api.fish.audio/v1/tts", fishRequest(text, fishKey!, voice)) : await fetch("https://api.heygen.com/v3/models/audio/tts/stream", {
        method: "POST",
        headers: { "X-Api-Key": heygenKey!, "Content-Type": "application/json", "Accept": "audio/mpeg" },
        body: JSON.stringify({
          model, voice_id: voice, text, language: lang,
          output_format: { encoding: "mp3", sample_rate_hertz: 24000,
            num_channels: 1, bitrate_bps: 64000 },
        }),
      });
      if (!tts.ok) {
        const detail = fish ? safeFishError((await tts.text()).slice(0, 6000), tts.headers.get("x-fish-error-code"), [fishKey, serviceKey, token, base, heygenKey]) : null;
        const message = detail ? [detail.code, detail.message, "No fallback attempted"].filter(Boolean).join(" · ") : (await tts.text()).slice(0, 500);
        const error = new Error((fish ? "Fish Audio HTTP " : "HeyGen HTTP ") + tts.status + ": " + message);
        results.push({ ok: false, audio_key: id, error: error.message,
          status: tts.status, retry_after: tts.headers.get("Retry-After") });
        continue;
      }
      const bytes = new Uint8Array(await tts.arrayBuffer());
      if (!isMp3(bytes)) throw Error(provider + " did not return valid MP3 bytes; no file saved");
      if (fish && !verifyFishMp3(bytes)) throw Error("Fish Audio output is not verified 64 kbps mono MP3 at 44.1 kHz; no file saved");
      const { error: uploadError } = await client.storage.from(bucket).upload(path, bytes, {
        contentType: "audio/mpeg", upsert: false, cacheControl: "31536000",
      });
      if (uploadError) throw uploadError;
      await save(path);
      results.push({ ok: true, audio_key: id, path, bytes: bytes.length,
        bitrate_kbps: 64, channels: 1, sample_rate_hz: fish ? 44100 : 24000 });
    } catch (e) {
      results.push({ ok: false, audio_key: id, error: String((e as Error)?.message || e) });
    } finally {
      if (hold) await client.rpc("lf_manual_audio_hold",{item_key:id,release_ticket:hold});
    }
  }

  return response({
    ok: results.every(r => r.ok), generated: results.filter(r => r.ok && !r.skipped).length,
    skipped: results.filter(r => r.skipped).length, failed: results.filter(r => !r.ok).length,
    bitrate_kbps: 64, channels: 1, results,
  });
});
