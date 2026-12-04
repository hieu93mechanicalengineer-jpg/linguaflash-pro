// Offline tests; no HTTP calls, no API keys, no Supabase writes.
const fs = require('node:fs');
const path = require('node:path');
function runTests(source) {
 const helpers=source.slice(source.indexOf("function verifyFishMp3"),source.indexOf("// Public Fish Official")).replace("a: Uint8Array","a").replace("text: string,key: string,voice: string | null): RequestInit","text,key,voice)");
 const {verifyFishMp3,fishRequest}=new Function(helpers+";return {verifyFishMp3,fishRequest};")();
 const frame=(h=[255,251,80,192])=>{const a=new Uint8Array(208);a.set(h);return a;};
 const join=(...arr)=>{const a=new Uint8Array(arr.reduce((n,b)=>n+b.length,0));let i=0;for(const b of arr){a.set(b,i);i+=b.length;}return a;};
 const checks=[];
 const assert=(name,pass)=>{checks.push({name,pass:!!pass});if(!pass)throw Error(name);};
 assert("mono CBR 64 / 44.1 kHz",verifyFishMp3(join(frame(),frame())));
 assert("ID3 metadata plus frame",verifyFishMp3(join(new Uint8Array([73,68,51,4,0,0,0,0,0,0]),frame())));
 assert("reject stereo",!verifyFishMp3(frame([255,251,80,0])));
 assert("reject variable bitrate",!verifyFishMp3(join(frame(),frame([255,251,96,192]))));
 assert("reject other sample rate",!verifyFishMp3(frame([255,251,84,192])));
 assert("reject truncated",!verifyFishMp3(frame().slice(0,207)));
 assert("reject ID3 only",!verifyFishMp3(new Uint8Array([73,68,51,4,0,0,0,0,0,0])));
 assert("reject trailing garbage",!verifyFishMp3(join(frame(),new Uint8Array([0,1]))));
 const req=fishRequest("Xin chào","MOCK_ONLY","mock_voice");
 const payload=JSON.parse(req.body);
 assert("model locked to free",req.headers.model==="s3-pro-free");
 assert("format configured",payload.mp3_bitrate===64&&!Object.hasOwn(payload,'sample_rate')&&payload.format==="mp3");
 assert("voice passed",payload.reference_id==="mock_voice");
 assert("voice optional",!Object.hasOwn(JSON.parse(fishRequest("test","MOCK_ONLY",null).body),"reference_id"));
 assert("redirect rejected",req.redirect==="error");
 assert("no implicit provider",source.includes("Explicit audio provider required"));
 assert("no paid fallback",!source.includes('"s3-pro"')&&/no fallback attempted/i.test(source));
 assert("reported sample rate",source.includes("sample_rate_hz: fish ? 44100 : 24000"));
 assert("HeyGen config unchanged",source.includes("sample_rate_hertz: 24000"));
 assert("check before storage",source.indexOf("!verifyFishMp3(bytes)")<source.indexOf(".upload(path, bytes"));
 assert("Vietnamese maps to separate store",source.includes('"vietnamese_audio_manifest"')&&source.includes('"vietnamese-audio"')&&source.includes('"vi-VN"'));
 assert("existing audio skipped",source.includes("exactMatch?.storage_path?.toLowerCase().endsWith(\".mp3\")")&&source.includes("upsert: false"));
 return checks;
}
const source=fs.readFileSync(path.join(__dirname,'../supabase/functions/generate-audio-mp3/index.ts'),'utf8');
console.table(runTests(source));
