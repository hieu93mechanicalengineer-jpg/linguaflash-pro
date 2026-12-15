/* LinguaFlash · Continuous English Lesson Playlist v1
   Background-friendly mobile listening for 51Talk lessons.
   Independent add-on: does not patch the stable lesson/workspace UI.
*/
(() => {
  'use strict';
  if (window.__LF51_CONTINUOUS_PLAYLIST_V1__) return;
  window.__LF51_CONTINUOUS_PLAYLIST_V1__ = true;

  const STORE='lf51_continuous_playlist_v1';
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const defaults={lessons:[],sections:{vocab:true,examples:true,dialogue:true,speaking:true,grammar:false},includeVietnamese:false,speed:.85,repeatEach:1,loop:true};
  let cfg=loadCfg(), lessons=null, queue=[], index=0, repetition=0, playing=false, paused=false, engine='none', utterance=null, sessionStarted=false;
  const audio=new Audio(); audio.preload='auto'; audio.playsInline=true;
  audio.addEventListener('ended',()=>{if(engine==='audio' && audio.ended) onEnded()}); audio.addEventListener('error',fallbackTTS);

  function mobile(){const ua=String(navigator.userAgent||'');const m=/Android|iPhone|iPad|iPod|Mobile|IEMobile|Opera Mini/i.test(ua);const t=Number(navigator.maxTouchPoints||0)>0;let c=false;try{c=!!matchMedia?.('(pointer:coarse)').matches}catch(_){}const s=Math.min(Number(screen.width||9999),Number(screen.height||9999));return m||(t&&c&&s<=1024)}
  function loadCfg(){try{const x=JSON.parse(localStorage.getItem(STORE+(document.getElementById("studyLangFilter")?.value==="Tiếng Trung"?"_zh":""))||'{}');return{...defaults,...x,sections:{...defaults.sections,...(x.sections||{})}}}catch(_){return JSON.parse(JSON.stringify(defaults))}}
  function saveCfg(){try{localStorage.setItem(STORE+(isChinese()?"_zh":""),JSON.stringify(cfg))}catch(_){}}

  const isChinese=()=>document.getElementById('studyLangFilter')?.value==='Tiếng Trung';
  let staticLessons=null, importedLessons={}, importPending=null;
  const trim=x=>typeof x==='string'?x.trim():'';
  const lessonLabel=L=>[L.unit,L.title].filter(Boolean).join(' · ');
  const lessonKey=L=>lessonLabel(L).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'');
  async function readPublishedEnglish(){
    const config=window.LINGUAFLASH_SUPABASE;
    if(!config?.url || !config.anonKey) return importedLessons;
    if(importPending) return importPending;
    importPending=(async()=>{
      const controller=new AbortController();
      const timer=setTimeout(()=>controller.abort(),4000);
      try{
        const url=new URL('/rest/v1/linguaflash_import_lessons',config.url);
        if(url.protocol!=='https:') throw Error('published lesson endpoint');
        url.search=new URLSearchParams({
          select:'lesson_id,title,cards',
          status:'eq.published', language:'eq.en', order:'created_at.desc,lesson_id.asc',
          limit:'100'
        }).toString();
        const found=Object.create(null);
        // Keep the same published-only scope as the flash-card import view.
        for(let offset=0;offset<5000;offset+=100){
          url.searchParams.set('offset',String(offset));
          const r=await fetch(url.toString(),{headers:{apikey:config.anonKey},cache:'no-store',signal:controller.signal});
          if(!r.ok) throw Error('published lessons');
          const rows=await r.json();
          if(!Array.isArray(rows)) throw Error('invalid lesson response');
          for(const row of rows){
            const id=trim(row?.lesson_id), title=trim(row?.title);
            if(!/^[0-9a-z][0-9a-z-]{1,100}$/i.test(id)||!title||!Array.isArray(row.cards)) continue;
            const L={unit:'',title,imported:true,vocab:[],examples:[],dialogue:[],speaking:[],grammar:[]};
            const seen=new Set();
            for(const c of row.cards){
              if(!c||!['vocab','sentence','dialogue'].includes(c.cardType))continue;
              const isVocab=c.cardType==='vocab', en=trim(isVocab?c.word:c.chinese), vi=trim(isVocab?c.meaning:c.word);
              const speaker=trim(c.speaker), section=trim(c.sourceSection);
              if(!en)continue;
              const target=isVocab?'vocab':/đóng vai|role.?play|luyện nói|speaking/i.test(section)?'speaking':speaker?'dialogue':'examples';
              const key=target+'|'+en.normalize('NFC')+'|'+vi.normalize('NFC');
              if(seen.has(key))continue;seen.add(key);
              L[target].push(isVocab?[en,trim(c.englishIpa||c.phonetic),vi]:[speaker,en,vi]);
            }
            if(seen.size)found['lfimp:'+id]=L;
          }
          if(rows.length<100)break;
        }
        importedLessons=found;
      }catch(e){if(e.name!=='AbortError') console.warn('LinguaFlash continuous playlist: published lessons unavailable',e)}
      finally{clearTimeout(timer)}
      return importedLessons;
    })();
    try{return await importPending}
    finally{importPending=null}
  }
  async function readStaticLessons(){
    if(staticLessons)return staticLessons;
    try{
      const source=await fetch('./english-51talk-desktop-workspace-v1.js?v=86',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error('workspace');return r.text()});
      const m=source.match(/const LESSONS\s*=\s*(\{[\s\S]*?\n\s*\});\s*\n\s*const IPA\s*=/);
      if(!m)throw Error('lesson data');
      const data=Function(`"use strict";return (${m[1]})`)();
      try{
        const bridge=await fetch('./english-mobile-class158-bridge-v1.js?v=86',{cache:'no-store'}).then(r=>r.ok?r.text():'');
        const w=bridge.match(/const WORK_LESSON\s*=\s*String\.raw`([\s\S]*?)`;\s*\n/);
        if(w){const extra=Function(`"use strict";return ({${w[1]}})`)();Object.assign(data,extra)}
      }catch(_){}
      staticLessons=data;
      return staticLessons;
    }catch(e){console.warn('LinguaFlash continuous playlist: cannot load lesson data',e);return {}}
  }
  async function loadLessons(language){
    if(language==='zh'){
      const ids=window.lfChineseStudy?.topics?.()?.filter(id=>id!=='ALL')||[];
      return Object.fromEntries(ids.map(id=>[id,{unit:'中文',title:id}]));
    }
    const [published,builtin]=await Promise.all([readPublishedEnglish(),readStaticLessons()]);
    const names=new Set(Object.values(builtin).map(lessonKey));
    const out={};
    // New imports first so the mobile list surfaces the latest lesson immediately.
    for(const [id,L] of Object.entries(published)){
      const label=lessonKey(L);
      if(names.has(label))continue;
      names.add(label);out[id]=L;
    }
    return Object.assign(out,builtin);
  }

  function currentLesson(){const s=document.querySelector('#lf51DesktopWorkspace [data-lesson-select]');if(s&&lessons?.[s.value])return s.value;const f=document.getElementById('lfEnglishLessonSelect');if(f&&lessons?.[f.value])return f.value;return Object.keys(lessons||{})[0]||''}
  function addPairs(out,id,L,section,arr,enIndex,viIndex){(arr||[]).forEach(row=>{const en=String(row?.[enIndex]||'').trim(),vi=String(row?.[viIndex]||'').trim();if(en)out.push({lessonId:id,lesson:lessonLabel(L),section,text:en,meaning:vi,lang:isChinese()?'zh-CN':'en-US'});if(cfg.includeVietnamese&&vi)out.push({lessonId:id,lesson:lessonLabel(L),section:section+' · Việt',text:vi,lang:'vi-VN'})})}
  function buildQueue(){const out=[];Object.keys(lessons||{}).filter(id=>cfg.lessons.includes(id)).forEach(id=>{const L=isChinese()?window.lfChineseStudy.lesson(id,'vi'):lessons[id];if(cfg.sections.vocab)addPairs(out,id,L,'Từ vựng',L.vocab,0,2);if(cfg.sections.examples)addPairs(out,id,L,'Câu mẫu',L.examples,1,2);if(cfg.sections.dialogue)addPairs(out,id,L,'Hội thoại',L.dialogue,1,2);if(cfg.sections.speaking&&L.imported)addPairs(out,id,L,'Luyện nói',L.speaking,1,2);else if(cfg.sections.speaking)(L.speaking||[]).forEach(x=>x?.[1]&&out.push({lessonId:id,lesson:lessonLabel(L),section:'Luyện nói',text:String(x[1]),meaning:String(x[2]||'').trim(),lang:isChinese()?'zh-CN':'en-US'}));if(cfg.sections.grammar)(L.grammar||[]).forEach(x=>{if(isChinese() && /[\u3400-\u9fff]/.test(x?.[0]||''))out.push({lessonId:id,lesson:L.title,section:'Ngữ pháp',text:x[0],meaning:String(x?.[1]||'').trim(),lang:'zh-CN'});const text=isChinese()?x?.[1]:[x?.[0],x?.[1]].filter(Boolean).join('. ');if(text)out.push({lessonId:id,lesson:lessonLabel(L),section:'Ngữ pháp',text,lang:'vi-VN'})})});return out}

  function ensureHQ(){return new Promise(resolve=>{if(window.LFEnglishHQAudio){Promise.resolve(window.LFEnglishHQAudio.ready).finally(resolve);return}let s=document.querySelector('script[data-lf-hq-playlist]');if(!s){s=document.createElement('script');s.src='./english-hq-audio-v1.js?v=86';s.dataset.lfHqPlaylist='1';document.head.appendChild(s)}s.addEventListener('load',()=>Promise.resolve(window.LFEnglishHQAudio?.ready).finally(resolve),{once:true});s.addEventListener('error',resolve,{once:true});setTimeout(resolve,2500)})}
  let wakeLock=null, requestingLock=false, trackVersion=0;
  function needsScreen(){return playing && !paused && document.visibilityState==='visible'}
  async function syncScreen(){
    if(!needsScreen()){
      const lock=wakeLock;
      wakeLock=null;
      if(lock) await lock.release().catch(()=>{});
      return;
    }
    if(!navigator.wakeLock || wakeLock || requestingLock)return;
    requestingLock=true;
    try{
      const lock=await navigator.wakeLock.request('screen');
      if(!needsScreen()){await lock.release();return}
      wakeLock=lock;
      lock.addEventListener('release',()=>{if(wakeLock===lock)wakeLock=null});
    }catch(_){}finally{requestingLock=false}
  }
  document.addEventListener('visibilitychange',syncScreen);
  function stopEngines(clearSource=false){
    engine='none';utterance=null;
    audio.pause();
    if(clearSource){audio.removeAttribute('src');audio.load()}
    try{window.LFEnglishHQAudio?.stop?.()}catch(_){}
    try{speechSynthesis.cancel()}catch(_){}
  }
  function playTTS(t){
    engine='tts';
    try{
      const u=new SpeechSynthesisUtterance(t.text);
      u.lang=t.lang;u.rate=t.lang==='vi-VN'?Math.max(.75,+cfg.speed||.85):(+cfg.speed||.85);
      u.onend=u.onerror=()=>{if(utterance===u){utterance=null;onEnded()}};
      utterance=u;speechSynthesis.speak(u);
    }catch(_){finish()}
  }
  function fallbackTTS(){
    if(!playing||paused||engine!=='audio')return;
    audio.pause();playTTS(queue[index]);
  }
  async function playCurrent(){
    if(!playing||paused||!queue.length)return;
    const version=++trackVersion;
    const t=queue[index];
    stopEngines();syncScreen();updateMini();mediaMeta(t);mediaState('playing');
    if(t.lang==='en-US')await ensureHQ();
    const library=t.lang==='zh-CN'?window.LFChineseHQAudio:t.lang==='en-US'?window.LFEnglishHQAudio:null;
    if(library)await library.ready;
    if(version!==trackVersion||!playing||paused)return;
    const entry=library?.getEntry(t.text);
    const base=window.LINGUAFLASH_SUPABASE?.url?.replace(/\/$/,'');
    if(!entry?.storage_path || !base){playTTS(t);return}
    const path=entry.storage_path.split('/').filter(Boolean).map(encodeURIComponent).join('/');
    engine='audio';
    audio.src=base+'/storage/v1/object/public/'+library.bucket+'/'+path;
    audio.playbackRate=Math.max(.5,Math.min(2,(+cfg.speed||.85)/(+entry.generated_speed||1)));
    try{await audio.play()}catch(_){if(version===trackVersion)fallbackTTS()}
  }
  function onEnded(){if(!playing||paused)return;repetition++;const n=Math.max(1,+cfg.repeatEach||1);if(repetition<n){playCurrent();return}repetition=0;index++;if(index>=queue.length){if(cfg.loop)index=0;else{finish();return}}playCurrent()}
  async function start(){cfg=readPanel();saveCfg();queue=buildQueue();if(!queue.length){status('Hãy chọn ít nhất một bài và một loại nội dung.');return}index=0;repetition=0;playing=true;paused=false;sessionStarted=true;close();updateMini();await playCurrent()}
  function finish(){playing=false;paused=false;repetition=0;++trackVersion;stopEngines(true);syncScreen();mediaState('none');updateMini()}
  function pauseToggle(){if(!playing)return;if(!paused){paused=true;++trackVersion;if(engine==='audio')audio.pause();else try{speechSynthesis.pause()}catch(_){}mediaState('paused')}else{paused=false;if(engine==='audio')audio.play().catch(fallbackTTS);else if(engine==='none'||!utterance)playCurrent();else try{speechSynthesis.resume()}catch(_){playCurrent()}mediaState('playing')}syncScreen();updateMini()}
  function next(){if(!queue.length)return;repetition=0;index++;if(index>=queue.length)index=cfg.loop?0:queue.length-1;playing=true;paused=false;playCurrent()}
  function prev(){if(!queue.length)return;repetition=0;index=Math.max(0,index-1);playing=true;paused=false;playCurrent()}

  function mediaMeta(t){try{if(!('mediaSession'in navigator)||!window.MediaMetadata)return;navigator.mediaSession.metadata=new MediaMetadata({title:t.text,artist:`LinguaFlash · ${t.lesson}`,album:`${t.lang==='zh-CN'?'中文':'51Talk English'} · ${t.section}`})}catch(_){} }
  function mediaState(s){try{if('mediaSession'in navigator&&'playbackState'in navigator.mediaSession)navigator.mediaSession.playbackState=s}catch(_){} }
  function bindMedia(){try{if(!('mediaSession'in navigator))return;navigator.mediaSession.setActionHandler('play',()=>{if(playing&&paused)pauseToggle();else if(!playing&&sessionStarted){playing=true;paused=false;playCurrent()}});navigator.mediaSession.setActionHandler('pause',()=>{if(playing&&!paused)pauseToggle()});navigator.mediaSession.setActionHandler('nexttrack',next);navigator.mediaSession.setActionHandler('previoustrack',prev);navigator.mediaSession.setActionHandler('stop',finish)}catch(_){} }

  function readPanel(){const p=document.getElementById('lf51PlaylistSheet');if(!p)return cfg;const ls=[...p.querySelectorAll('[data-pl-lesson]:checked')].map(x=>x.value).filter(x=>lessons?.[x]);const sections={};['vocab','examples','dialogue','speaking','grammar'].forEach(k=>sections[k]=!!p.querySelector(`[data-pl-section="${k}"]`)?.checked);return{lessons:ls,sections,includeVietnamese:!!p.querySelector('#lf51PlVi')?.checked,speed:+p.querySelector('#lf51PlSpeed')?.value||.85,repeatEach:+p.querySelector('#lf51PlRepeat')?.value||1,loop:!!p.querySelector('#lf51PlLoop')?.checked}}
  async function coverage(){
    const el=document.getElementById('lf51PlCoverage');
    if(!el)return;
    const old=cfg;cfg=readPanel();const tracks=buildQueue();cfg=old;
    el.textContent='Đang kiểm tra Audio HQ…';
    if(!isChinese())await ensureHQ();
    const library=isChinese()?window.LFChineseHQAudio:window.LFEnglishHQAudio;
    await library?.ready;
    const count=tracks.filter(t=>t.lang!=='vi-VN' && library?.getEntry(t.text)).length;
    el.textContent='Audio HQ: '+count+'/'+tracks.length+' mục. Mục chưa có bản thu sẽ dùng giọng đọc của điện thoại.';
  }
  function status(t){const e=document.getElementById('lf51PlStatus');if(e)e.textContent=t||''}

  function style(){if(document.getElementById('lf51PlaylistStyle'))return;const s=document.createElement('style');s.id='lf51PlaylistStyle';s.textContent=`
#lf51PlaylistLauncher{display:none;position:fixed;right:12px;bottom:calc(106px + env(safe-area-inset-bottom,0px));z-index:99920;border:0;border-radius:999px;background:#0f4c81;color:#fff;box-shadow:0 8px 24px rgba(15,76,129,.3);padding:12px 15px;font-weight:900;font-size:13px;touch-action:manipulation}body.lf51-desktop-active #lf51PlaylistLauncher,body.lf-english-mobile-v1-active #lf51PlaylistLauncher{display:block}body.lf51-playlist-playing #lf51PlaylistLauncher{display:none!important}
#lf51PlaylistOverlay{display:none;position:fixed;inset:0;z-index:99970;background:rgba(15,23,42,.55);align-items:flex-end;justify-content:center}#lf51PlaylistOverlay.open{display:flex}.lfpl-sheet{width:min(720px,100%);max-height:88vh;overflow:auto;background:#f8fafc;border-radius:22px 22px 0 0;padding:16px 14px calc(20px + env(safe-area-inset-bottom,0px));box-shadow:0 -18px 50px rgba(15,23,42,.25);color:#0f172a}.lfpl-head{display:flex;justify-content:space-between;gap:10px}.lfpl-head h2{margin:0;font-size:20px;font-weight:950;color:#123a68}.lfpl-head p{margin:4px 0 0;font-size:12px;color:#64748b}.lfpl-close{border:0;background:#e2e8f0;border-radius:999px;width:38px;height:38px;font-size:21px}.lfpl-block{background:#fff;border:1px solid #dbe3ef;border-radius:15px;padding:12px;margin-top:11px}.lfpl-title{font-size:12px;font-weight:950;color:#475569;margin-bottom:8px;text-transform:uppercase}.lfpl-checks{display:grid;grid-template-columns:1fr;gap:7px}.lfpl-check{display:flex;align-items:flex-start;gap:9px;border:1px solid #e2e8f0;border-radius:11px;padding:10px;background:#fff;font-size:13px;font-weight:800}.lfpl-check input{margin-top:2px;width:18px;height:18px;flex:0 0 auto}.lfpl-content{display:grid;grid-template-columns:1fr 1fr;gap:7px}.lfpl-small{font-size:11px;color:#64748b;line-height:1.45;margin-top:8px}.lfpl-controls{display:grid;grid-template-columns:1fr 1fr;gap:8px}.lfpl-field label{display:block;font-size:11px;font-weight:900;color:#64748b;margin-bottom:5px}.lfpl-field select{width:100%;min-height:44px;border:1px solid #cbd5e1;border-radius:11px;background:#fff;padding:0 10px;font-size:16px}.lfpl-start{width:100%;min-height:50px;margin-top:12px;border:0;border-radius:13px;background:#2563eb;color:#fff;font-size:16px;font-weight:950}.lfpl-status{min-height:18px;margin-top:7px;text-align:center;color:#b45309;font-size:12px;font-weight:800}
#lf51PlaylistMini{display:none;position:fixed;left:8px;right:8px;bottom:calc(92px + env(safe-area-inset-bottom,0px));z-index:99930;background:#0f2544;color:#fff;border-radius:16px;padding:10px 11px;box-shadow:0 10px 30px rgba(15,23,42,.35)}body.lf51-playlist-playing #lf51PlaylistMini{display:block}.lfpl-mini-top{display:flex;justify-content:space-between;gap:8px}.lfpl-now{min-width:0;flex:1}.lfpl-now b,.lfpl-now span{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.lfpl-now b{font-size:12px;color:#bfdbfe}.lfpl-now span{font-size:14px;font-weight:850;margin-top:2px;white-space:pre-wrap;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
#lf51PlaylistMini{box-sizing:border-box;max-height:calc(100vh - 104px);max-height:calc(100dvh - 104px - env(safe-area-inset-bottom,0px));overflow-y:auto;overscroll-behavior:contain}
.lfpl-transcript-toggle,.lfpl-transcript-jump{border:1px solid #557399;border-radius:10px;background:#17385f;color:#eff6ff;padding:0 12px;min-height:42px;font-size:13px;font-weight:800;touch-action:manipulation}
.lfpl-transcript-toggle{margin-top:8px;width:100%;text-align:left}
#lf51PlMiniMeaning,.lfpl-transcript-row .lfpl-meaning{margin:4px 0 0;color:#dbeafe;font-size:14px;font-weight:500;line-height:1.45;white-space:pre-wrap;overflow-wrap:anywhere}
#lf51PlMiniMeaning[hidden]{display:none}
.lfpl-transcript[hidden]{display:none}
.lfpl-transcript{margin-top:8px;border:1px solid #557399;border-radius:12px;background:#102d50;color:#fff}
.lfpl-transcript-bar{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:5px 8px;color:#bfdbfe;font-size:12px;font-weight:800}
.lfpl-transcript-list{overflow:auto;overscroll-behavior:contain;max-height:34vh;max-height:min(34dvh,calc(100dvh - 278px));margin:0;padding:0;list-style:none;touch-action:pan-y}
.lfpl-transcript-row{display:grid;grid-template-columns:2.25em minmax(0,1fr);gap:7px;padding:9px 7px;border-top:1px solid #345478;border-inline-start:3px solid transparent}
.lfpl-transcript-row[aria-current="true"]{border-inline-start-color:#93c5fd;background:#244e83}
.lfpl-transcript-row small{color:#bfdbfe;font-size:12px;overflow-wrap:anywhere}.lfpl-transcript-row p{margin:2px 0 0;font-size:15px;line-height:1.45;white-space:pre-wrap;overflow-wrap:anywhere}
@media(max-height:500px){.lfpl-transcript-list{max-height:24vh}}.lfpl-progress{font-size:11px;color:#cbd5e1;white-space:nowrap}.lfpl-mini-controls{display:grid;grid-template-columns:44px 1fr 44px 44px;gap:7px;margin-top:8px}.lfpl-mini-controls button{min-height:42px;border:0;border-radius:10px;background:#1e3a5f;color:#fff;font-size:17px;font-weight:900;touch-action:manipulation}.lfpl-mini-controls .main{background:#2563eb;font-size:13px}.lfpl-mini-controls .stop{background:#7f1d1d}@media(orientation:landscape) and (pointer:coarse){#lf51PlaylistMini{left:max(8px,calc(50% - 360px));right:max(8px,calc(50% - 360px))}.lfpl-checks{grid-template-columns:1fr 1fr}}`;document.head.appendChild(s)}
  function ui(){style();if(!document.getElementById('lf51PlaylistLauncher')){const b=document.createElement('button');b.id='lf51PlaylistLauncher';b.textContent='🎧 Nghe liên tục';document.body.appendChild(b)}if(!document.getElementById('lf51PlaylistMini')){const m=document.createElement('section');m.id='lf51PlaylistMini';m.innerHTML='<div class="lfpl-mini-top"><div class="lfpl-now"><b id="lf51PlMiniTitle">LinguaFlash</b><span id="lf51PlMiniText">Chưa phát</span><p id="lf51PlMiniMeaning" lang="vi" hidden></p></div><div id="lf51PlMiniProgress" class="lfpl-progress"></div></div><button type="button" class="lfpl-transcript-toggle" data-pl-transcript aria-expanded="false" aria-controls="lf51PlTranscript">☰ Xem toàn bộ lời đọc</button><section id="lf51PlTranscript" class="lfpl-transcript" aria-label="Toàn bộ lời đọc" hidden><div class="lfpl-transcript-bar"><span>Theo thứ tự phát</span><button type="button" class="lfpl-transcript-jump" data-pl-jump>Về câu đang đọc</button></div><ol id="lf51PlTranscriptList" class="lfpl-transcript-list" tabindex="0" aria-label="Danh sách câu"></ol></section><div class="lfpl-mini-controls"><button data-pl-prev>⏮</button><button class="main" data-pl-pause>⏸ Tạm dừng</button><button data-pl-next>⏭</button><button class="stop" data-pl-stop>■</button></div>';document.body.appendChild(m)}if(!document.getElementById('lf51PlaylistOverlay')){const o=document.createElement('div');o.id='lf51PlaylistOverlay';document.body.appendChild(o)}}

  let openVersion=0;
  async function open(){const request=++openVersion,language=isChinese()?'zh':'en';ui();const data=await loadLessons(language);if(request!==openVersion||language!==(isChinese()?'zh':'en'))return;lessons=data;cfg=loadCfg();const ids=Object.keys(lessons||{});if(!cfg.lessons.length||!cfg.lessons.some(x=>lessons[x]))cfg.lessons=[currentLesson()||ids[0]].filter(Boolean);const o=document.getElementById('lf51PlaylistOverlay');o.innerHTML=`<div class="lfpl-sheet" id="lf51PlaylistSheet"><div class="lfpl-head"><div><h2>🎧 Nghe liên tục</h2><p>Chọn 1 bài để lặp hoặc nhiều bài để nghe theo thứ tự.</p></div><button class="lfpl-close" data-pl-close>×</button></div><div class="lfpl-block"><div class="lfpl-title">Bài học · theo thứ tự danh sách</div><div class="lfpl-checks">${ids.map(id=>{const L=lessons[id];return`<label class="lfpl-check"><input type="checkbox" data-pl-lesson value="${esc(id)}" ${cfg.lessons.includes(id)?'checked':''}><span>${esc(lessonLabel(L))}</span></label>`}).join('')}</div><button class="lfpl-start" style="background:#e0ecff;color:#1e40af;min-height:42px" data-pl-current>Chỉ chọn bài đang học</button></div><div class="lfpl-block"><div class="lfpl-title">Nội dung</div><div class="lfpl-content">${[['vocab','Từ vựng'],['examples','Câu mẫu'],['dialogue','Hội thoại'],['speaking','Luyện nói'],['grammar','Ngữ pháp (VI)']].map(([k,t])=>`<label class="lfpl-check"><input type="checkbox" data-pl-section="${k}" ${cfg.sections[k]?'checked':''}><span>${t}</span></label>`).join('')}</div><label class="lfpl-check" style="margin-top:7px"><input type="checkbox" id="lf51PlVi" ${cfg.includeVietnamese?'checked':''}><span>Đọc nghĩa tiếng Việt sau từ/câu</span></label><div class="lfpl-small">Khi đang nghe, ứng dụng sẽ giữ màn hình sáng nếu thiết bị cho phép. Nếu bạn tự khóa màn hình, bản thu Audio HQ có thể tiếp tục phát. Mục tiếng Việt hoặc câu chưa có HQ dùng TTS của điện thoại và có thể bị một số trình duyệt dừng khi chạy nền.</div></div><div class="lfpl-block"><div class="lfpl-title">Cách phát</div><div class="lfpl-controls"><div class="lfpl-field"><label>Tốc độ</label><select id="lf51PlSpeed">${[[.75,'0.75× chậm'],[.85,'0.85×'],[1,'1.0×'],[1.25,'1.25×']].map(([v,t])=>`<option value="${v}" ${+cfg.speed===v?'selected':''}>${t}</option>`).join('')}</select></div><div class="lfpl-field"><label>Lặp mỗi mục</label><select id="lf51PlRepeat">${[1,2,3].map(v=>`<option value="${v}" ${+cfg.repeatEach===v?'selected':''}>${v} lần</option>`).join('')}</select></div></div><label class="lfpl-check" style="margin-top:8px"><input type="checkbox" id="lf51PlLoop" ${cfg.loop?'checked':''}><span>🔁 Lặp lại toàn bộ danh sách liên tục</span></label><div id="lf51PlCoverage" class="lfpl-small">Đang kiểm tra Audio HQ…</div></div><button class="lfpl-start" data-pl-start>▶ Bắt đầu nghe</button><div id="lf51PlStatus" class="lfpl-status"></div></div>`;o.classList.add('open');coverage()}
  function close(){document.getElementById('lf51PlaylistOverlay')?.classList.remove('open')}
  let shownQueue=null, shownIndex=-1, transcriptRows=[];
  function scrollToReadingLine(){
    const list=document.getElementById('lf51PlTranscriptList'),row=transcriptRows[index];
    if(!list||!row)return;
    list.scrollTop=Math.max(0,list.scrollTop+row.getBoundingClientRect().top-list.getBoundingClientRect().top-8);
  }
  function setTranscript(open){
    const region=document.getElementById('lf51PlTranscript'),button=document.querySelector('[data-pl-transcript]');
    if(!region||!button)return;
    region.hidden=!open;
    button.textContent=open?'▾ Thu gọn lời đọc':'☰ Xem toàn bộ lời đọc';
    button.setAttribute('aria-expanded',String(open));
    if(open)renderTranscript(true);
  }
  function renderTranscript(jump=false){
    const region=document.getElementById('lf51PlTranscript'),list=document.getElementById('lf51PlTranscriptList');
    if(!region||region.hidden||!list)return;
    if(shownQueue!==queue){
      const frag=document.createDocumentFragment();
      transcriptRows=queue.map((t,i)=>{
        const row=document.createElement('li'),n=document.createElement('small'),copy=document.createElement('div');
        const label=document.createElement('small'),line=document.createElement('p');
        row.className='lfpl-transcript-row';n.textContent=String(i+1);
        label.textContent=t.lesson+' · '+t.section;
        line.textContent=t.text;line.lang=t.lang;copy.append(label,line);
        if(t.meaning){const meaning=document.createElement('p');meaning.className='lfpl-meaning';meaning.lang='vi';meaning.textContent=t.meaning;copy.appendChild(meaning)}
        row.append(n,copy);frag.appendChild(row);
        return row;
      });
      list.replaceChildren(frag);shownQueue=queue;shownIndex=-1;jump=true;
    }
    if(index!==shownIndex){
      const previous=transcriptRows[shownIndex],next=transcriptRows[index],box=list.getBoundingClientRect();
      const oldRect=previous?.getBoundingClientRect();
      const wasFollowing=oldRect&&oldRect.bottom>box.top&&oldRect.top<box.bottom;
      previous?.removeAttribute('aria-current');next?.setAttribute('aria-current','true');
      shownIndex=index;
      const rect=next?.getBoundingClientRect();
      if(wasFollowing&&rect&&(rect.top<box.top||rect.bottom>box.bottom))jump=true;
    }
    if(jump)scrollToReadingLine();
  }
  function updateMini(){document.body.classList.toggle('lf51-playlist-playing',playing);const t=queue[index],a=document.getElementById('lf51PlMiniTitle'),b=document.getElementById('lf51PlMiniText'),v=document.getElementById('lf51PlMiniMeaning'),c=document.getElementById('lf51PlMiniProgress'),d=document.querySelector('[data-pl-pause]');if(a)a.textContent=t?`${t.lesson} · ${t.section}`:'LinguaFlash';if(b){b.textContent=t?.text||'Đã dừng';b.lang=t?.lang||'vi'}if(v){const meaning=playing?t?.meaning||'':'';v.textContent=meaning;v.hidden=!meaning}if(c)c.textContent=t?`${index+1}/${queue.length}${cfg.repeatEach>1?` · ${repetition+1}/${cfg.repeatEach}`:''}`:'';if(d)d.textContent=paused?'▶ Tiếp tục':'⏸ Tạm dừng';if(playing)renderTranscript();else setTranscript(false)}
  function bind(){document.addEventListener('click',e=>{if(e.target.closest?.('#lf51PlaylistLauncher')){open();return}if(e.target.closest?.('[data-pl-close]')){close();return}if(e.target.id==='lf51PlaylistOverlay'){close();return}if(e.target.closest?.('[data-pl-start]')){start();return}if(e.target.closest?.('[data-pl-current]')){const id=currentLesson();document.querySelectorAll('[data-pl-lesson]').forEach(x=>x.checked=x.value===id);coverage();return}if(e.target.closest?.('[data-pl-transcript]')){setTranscript(document.getElementById('lf51PlTranscript').hidden);return}if(e.target.closest?.('[data-pl-jump]')){scrollToReadingLine();return}if(e.target.closest?.('[data-pl-prev]')){prev();return}if(e.target.closest?.('[data-pl-pause]')){pauseToggle();return}if(e.target.closest?.('[data-pl-next]')){next();return}if(e.target.closest?.('[data-pl-stop]')){finish();return}});document.addEventListener('change',e=>{if(e.target.closest?.('#lf51PlaylistSheet'))coverage()})}
  function init(){if(!mobile())return;ui();bind();bindMedia();updateMini();ensureHQ()}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
  window.LF51ContinuousPlaylist={open,start,stop:finish,next,previous:prev,pause:pauseToggle};
})();

