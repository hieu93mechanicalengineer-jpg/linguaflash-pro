/* LinguaFlash · Full Dialogue HQ Audio v2
   Unified dialogue playback on iOS/mobile.
   - Chinese/English prefer stored HQ audio.
   - Vietnamese dialogue prefers stored HQ; missing HQ uses the native speech bridge.
   - Avoids routing fallback speech through stacked HQ speechSynthesis patches.
*/
(() => {
  'use strict';
  if (window.__LF_DIALOGUE_FULL_HQ_V2__) return;
  window.__LF_DIALOGUE_FULL_HQ_V2__ = true;

  let playbackToken = 0;
  let vietnameseAudio = null;
  const vietnameseFiles = new Map();
  const normVi = text => String(text || '').replace(/[’]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();

  async function loadVietnameseFiles() {
    const cfg = window.LINGUAFLASH_SUPABASE || {};
    const base = String(cfg.url || '').replace(/\/$/, '');
    if (!base || !cfg.anonKey) return;
    const next = new Map();
    for (let offset = 0; ; offset += 500) {
      const url = base + '/rest/v1/vietnamese_audio_manifest?select=source_text,storage_path&locale=eq.vi-VN&order=audio_key.asc&limit=500&offset=' + offset;
      const res = await fetch(url, { headers: { apikey: cfg.anonKey, Accept: 'application/json' }, cache: 'no-store' });
      if (!res.ok) throw new Error('Vietnamese HQ manifest unavailable');
      const rows = await res.json();
      if (!Array.isArray(rows)) throw new Error('Invalid Vietnamese HQ manifest');
      rows.forEach(row => { if (row.source_text && /\.mp3$/i.test(row.storage_path || '')) next.set(normVi(row.source_text), base + '/storage/v1/object/public/vietnamese-audio/' + row.storage_path.split('/').map(encodeURIComponent).join('/')); });
      if (rows.length < 500) break;
    }
    vietnameseFiles.clear(); next.forEach((url, key) => vietnameseFiles.set(key, url));
  }
  const vietnameseHQ = {
    defaultRate: 0.88,
    has: text => vietnameseFiles.has(normVi(text)),
    play(text, rate, hooks) {
      const url = vietnameseFiles.get(normVi(text)); if (!url) return false;
      const audio = new Audio(url); vietnameseAudio = audio; audio.playbackRate = rate;
      let done = false;
      const finish = callback => { if (done || vietnameseAudio !== audio) return; done = true; vietnameseAudio = null; callback?.(); };
      audio.onended = () => finish(hooks.onend); audio.onerror = () => finish(hooks.onerror);
      try { Promise.resolve(audio.play()).catch(() => finish(hooks.onerror)); } catch (_) { finish(hooks.onerror); }
      return true;
    },
    stop() { const audio = vietnameseAudio; vietnameseAudio = null; if (audio) { audio.onended = null; audio.onerror = null; audio.pause(); } }
  };

  function toast(message, icon) {
    try { if (typeof window.showToast === 'function') window.showToast(message, icon || '🎧'); } catch (_) {}
  }

  function getDialogue() {
    try {
      if (typeof window.getCurrentDialogue === 'function') {
        const current = window.getCurrentDialogue();
        if (current?.dialogue) return current.dialogue;
      }
    } catch (_) {}
    try {
      const select = document.getElementById('dialogueLessonSelector');
      const key = select?.value || '';
      if (typeof DIALOGUES_DB !== 'undefined' && DIALOGUES_DB) {
        return DIALOGUES_DB[key] || DIALOGUES_DB[Object.keys(DIALOGUES_DB)[0]] || null;
      }
    } catch (_) {}
    return null;
  }

  function getPieces(dialogue, languageKey) {
    const lines = Array.isArray(dialogue?.lines) ? dialogue.lines : [];
    return lines.map(line => {
      if (languageKey === 'vn') return { text: String(line?.vn || '').trim(), lang: 'vi-VN' };
      if (languageKey === 'en') return { text: String(line?.en || '').trim(), lang: 'en-US' };
      return { text: String(line?.cn || '').trim(), lang: String(line?.lang || 'zh-CN') };
    }).filter(item => item.text);
  }

  function hqFor(languageKey) {
    if (languageKey === 'cn') return window.LFChineseHQAudio || null;
    if (languageKey === 'en') return window.LFEnglishHQAudio || null;
    if (languageKey === 'vn') return vietnameseHQ;
    return null;
  }

  function nativeSpeak(piece, onEnd) {
    const native = window.LFNativeSpeech;
    if (!native?.speak || typeof SpeechSynthesisUtterance === 'undefined') {
      onEnd();
      return;
    }
    try {
      const utterance = new SpeechSynthesisUtterance(piece.text);
      utterance.lang = piece.lang;
      utterance.rate = 0.88;
      utterance.onend = onEnd;
      utterance.onerror = onEnd;
      native.speak(utterance);
    } catch (_) { onEnd(); }
  }

  function stopAll(showMessage = false) {
    playbackToken += 1;
    try { window.LFChineseHQAudio?.stop?.(); } catch (_) {}
    try { window.LFEnglishHQAudio?.stop?.(); } catch (_) {}
    try { vietnameseHQ.stop(); } catch (_) {}
    try { window.LFNativeSpeech?.cancel?.(); } catch (_) {
      try { window.speechSynthesis?.cancel?.(); } catch (__){ }
    }
    if (showMessage) toast('Đã dừng phát âm thanh', '⏹️');
  }

  function playFull(languageKey = 'cn') {
    const dialogue = getDialogue();
    const pieces = getPieces(dialogue, languageKey);
    if (!pieces.length) return false;

    stopAll(false);
    const token = ++playbackToken;
    const hq = hqFor(languageKey);
    let index = 0;

    const next = () => {
      if (token !== playbackToken || index >= pieces.length) return;
      const piece = pieces[index++];
      if (hq?.has?.(piece.text) && typeof hq.play === 'function') {
        const started = hq.play(piece.text, Number(hq.defaultRate) || 0.75, {
          onend: next,
          onerror: () => nativeSpeak(piece, next)
        });
        if (started) return;
      }
      nativeSpeak(piece, next);
    };

    if (languageKey === 'vn') {
      loadVietnameseFiles().catch(() => { vietnameseFiles.clear(); }).then(() => { if (token === playbackToken) next(); });
    } else next();
    toast(
      languageKey === 'vn'
        ? 'Đang phát bản tiếng Việt bằng HQ audio nếu có…'
        : languageKey === 'en'
          ? 'Playing the full dialogue with HQ audio where available…'
          : 'Đang phát toàn bộ hội thoại bằng audio HQ…',
      '🎧'
    );
    return true;
  }

  const originalFull = typeof window.speakFullDialogue === 'function' ? window.speakFullDialogue : null;
  const originalStop = typeof window.stopDialogue === 'function' ? window.stopDialogue : null;

  if (originalFull) {
    const wrappedFull = function(languageKey = 'cn', ...rest) {
      if (playFull(languageKey)) return;
      return originalFull.apply(this, [languageKey, ...rest]);
    };
    wrappedFull.__lfDialogueFullHQPatchedV2 = true;
    window.speakFullDialogue = wrappedFull;
  }

  if (originalStop) {
    const wrappedStop = function(...rest) {
      stopAll(false);
      try { return originalStop.apply(this, rest); } catch (_) { toast('Đã dừng phát âm thanh', '⏹️'); }
    };
    wrappedStop.__lfDialogueFullHQPatchedV2 = true;
    window.stopDialogue = wrappedStop;
  }

  window.LFDialogueFullHQ = { play: playFull, stop: () => stopAll(true), getPieces };
})();
