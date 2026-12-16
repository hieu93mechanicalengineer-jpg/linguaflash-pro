/* Presentation and shortcuts. Learning records and playback remain owned by the app. */
(() => {
  'use strict';
  const paths = {
    home: 'M3 10 12 3l9 7v10h-6v-7H9v7H3Z',
    study: 'M12 6Q8 3 3 5v15q5-2 9 1 4-3 9-1V5q-5-2-9 1v15',
    practice: 'M4 14v-3a8 8 0 0 1 16 0v3M4 12H2v7h4v-7Zm16 0h2v7h-4v-7Z',
    library: 'M3 7V4h7l3 3h8v13H3Z',
    stats: 'M4 20v-8h3v8Zm7 0V4h3v16Zm7 0v-5h3v5Z'
  };
  const svg = path => '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="'+path+'"/></svg>';
  function decorateNavigation() {
    Object.entries(paths).forEach(([id,path]) => {
      const button = document.getElementById('nav-'+id);
      if (!button || button.querySelector('svg')) return;
      // Keep existing translated labels and click handlers in their original nodes.
      [...button.childNodes].filter(n => n.nodeType === Node.TEXT_NODE).forEach(n => n.remove());
      button.insertAdjacentHTML('afterbegin',svg(path));
    });
    document.querySelectorAll('.app-mobile-nav-btn .nav-ico').forEach((el,i) => {
      if (!el.querySelector('svg')) el.innerHTML = svg(Object.values(paths)[i] || paths.study);
    });
    const logo = document.querySelector('header > div:first-child > div:first-child > div:first-child');
    if (logo && !logo.querySelector('svg')) {
      logo.classList.add('mq-logo');
      logo.setAttribute('aria-hidden','true');
      logo.innerHTML=svg('M12 2 2 7l10 5 10-5Zm-10 10 10 5 10-5M2 17l10 5 10-5');
    }
  }
  function openLanguage(language) {
    if (typeof window.switchTab !== 'function') return;
    window.switchTab('study');
    const picker=document.getElementById('studyLangFilter');
    if (picker) {
      if (picker.value!==language) {
        const category=document.getElementById('studyCategoryFilter');
        if(category)category.value='ALL';
      }
      picker.value=language;
      // The original change handler updates topics, cards, and saved filter preferences.
      picker.dispatchEvent(new Event('change',{bubbles:true}));
    }
  }
  document.addEventListener('click', event => {
    const target=event.target.closest('[data-mq-action]');
    if (!target) return;
    const action=target.dataset.mqAction;
    if (action==='zh' || action==='en') openLanguage(action==='zh'?'Tiếng Trung':'Tiếng Anh');
    else if(action==='dialogue') window.switchTab?.('dialogue');
    else if(action==='review') { window.switchTab?.('study'); window.setFilterDueOnly?.(true); }
    else if(action==='library') window.switchTab?.('library');
  });
  const copy = {
    vi: ['Không gian học tập','Tiếng Trung và tiếng Anh · Từ vựng, hội thoại và ôn tập','Khám phá bài học','Tiếng Trung','Pinyin & chữ Hán','Tiếng Anh','Từ vựng & IPA','Hội thoại','Nghe & thực hành','Ôn tập','Các thẻ đến hạn','Thư viện','Quản lý bài học'],
    en: ['Your learning space','Chinese and English · Vocabulary, conversations, and review','Explore your lessons','Chinese','Pinyin & characters','English','Vocabulary & IPA','Conversations','Listen & practice','Review','Cards due today','Library','Manage lessons'],
    zh: ['学习空间','中文和英文 · 词汇、会话和复习','探索课程','中文','拼音与汉字','英文','词汇与音标','会话','听力与练习','复习','到期卡片','资料库','管理课程']
  };
  function translate() {
    const strings=copy[document.getElementById('uiLangSelector')?.value]||copy.vi;
    document.querySelectorAll('[data-mq-copy]').forEach(el => {el.textContent=strings[Number(el.dataset.mqCopy)];});
    const due=document.getElementById('headerDueCount')?.closest('button');
    if(due)due.dataset.mqLabel=({vi:'Ôn',en:'Due',zh:'复习'})[document.getElementById('uiLangSelector')?.value]||'Ôn';
    decorateNavigation();
  }
  function syncPodcast() {
    const frame=document.getElementById('lfYoutubeFrame');
    try {
      const doc=frame?.contentDocument;
      if (!doc?.head || doc.getElementById('mqPodcastStyle')) return;
      const link=doc.createElement('link');
      link.id='mqPodcastStyle';link.rel='stylesheet';
      link.href=new URL('./moc-ngu-ui.css?v=155',document.baseURI).href;
      doc.head.appendChild(link);
    } catch (_) { /* An external player keeps its own presentation. */ }
  }
  function init() {
    translate();
    document.getElementById('uiLangSelector')?.addEventListener('change',translate);
    document.getElementById('lfYoutubeFrame')?.addEventListener('load',syncPodcast);
    syncPodcast();
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
