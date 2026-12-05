// 위치: index.html 과 같은 폴더
(() => {
  const HANGUL = /[가-힣]/;
  const ATTRS = ['placeholder', 'title', 'aria-label'];
  const cache = new Map();   // 한국어 -> 영어
  const failed = new Set();
  const records = new Map(); // node -> { key(속성명 또는 null): { ko, en } }
  let lang = 'ko';
  let userKey = '';
  let timer = null;
  let busy = false;

  const read = (node, attr) => (attr ? node.getAttribute(attr) : node.nodeValue);
  const write = (node, attr, v) => (attr ? node.setAttribute(attr, v) : (node.nodeValue = v));

  function collect() {
    const found = [];
    const add = (node, attr) => {
      const v = read(node, attr);
      if (v && HANGUL.test(v) && records.get(node)?.[attr]?.en !== v) found.push({ node, attr, ko: v });
    };
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.parentElement.closest('script, style, textarea, [data-no-translate]')) add(n, null);
    }
    document.body.querySelectorAll('[placeholder], [title], [aria-label]').forEach((el) => {
      if (!el.closest('[data-no-translate]')) ATTRS.forEach((a) => add(el, a));
    });
    return found;
  }

  async function run() {
    if (lang !== 'en') return;
    if (busy) return schedule();
    busy = true;
    try {
      // option에 value가 없으면 번역 후 값이 영어로 바뀌므로 원래 값을 고정
      document.querySelectorAll('option:not([value])').forEach((o) => o.setAttribute('value', o.value));

      const need = [...new Set(collect().map((i) => i.ko.trim()))]
        .filter((t) => !cache.has(t) && !failed.has(t));

      // 서버 제한에 맞춰 한 번에 40개, 합계 8000자 이하로 나눠 보냄
      const batches = [];
      let size = 0;
      for (const t of need) {
        const len = Math.min(t.length, 400);
        if (!batches.length || batches.at(-1).length >= 40 || size + len > 8000) {
          batches.push([]);
          size = 0;
        }
        batches.at(-1).push(t);
        size += len;
      }

      for (const texts of batches) {
        if (lang !== 'en') break;
        try {
          const res = await fetch('/api/translate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ texts, userKey }),
          });
          const data = await res.json();
          if (!data.success) throw new Error(data.error);
          texts.forEach((t, j) => cache.set(t, data.translations[j]));
        } catch (e) {
          console.error('번역 실패:', e.message);
          texts.forEach((t) => failed.add(t));
        }
      }
      if (lang !== 'en') return;

      for (const { node, attr, ko } of collect()) {
        const hit = cache.get(ko.trim());
        if (!hit) continue;
        const en = ko.replace(ko.trim(), () => hit);
        const rec = records.get(node) || {};
        rec[attr] = { ko, en };
        records.set(node, rec);
        write(node, attr, en);
      }
    } finally {
      busy = false;
    }
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(run, 300);
  }

  function restore() {
    for (const [node, rec] of records) {
      for (const [key, { ko, en }] of Object.entries(rec)) {
        const attr = key === 'null' ? null : key;
        if (read(node, attr) === en) write(node, attr, ko);
      }
    }
    records.clear();
  }

  // 달력·팝업처럼 나중에 그려지는 내용도 자동 번역
  new MutationObserver(() => { if (lang === 'en') schedule(); })
    .observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });

  window.translatePage = (next, key = '') => {
    lang = next;
    userKey = key;
    document.documentElement.lang = next;
    if (next === 'en') { failed.clear(); run(); } else restore();
  };
})();
