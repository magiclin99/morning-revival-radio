// 綱要檢視頁：讀 ?w=<特會代號>/w<N> 對應的 JSON，畫出綱要、經文、晨興聖言。
// 可以劃線的文字區塊都帶 data-b（固定 ID），劃線與筆記由 annotate.js 處理。
import { initAnnotations } from './annotate.js';
import { localStore } from './store.js';
import { driveStore, syncBar } from './drive.js';

const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const app = document.getElementById('app');
// data-week 給沒有查詢字串的環境用（例如把某一週單獨放成一頁）
const week = new URLSearchParams(location.search).get('w') || document.documentElement.dataset.week || '';

const fail = msg => { app.innerHTML = `<p class="state">${esc(msg)}</p>`; };

async function main() {
  if (!/^[\w-]+\/w\d+$/.test(week)) return fail('找不到這一週的綱要。');
  let data;
  try {
    const res = await fetch(`./${week}.json`);
    if (!res.ok) throw new Error(res.status);
    data = await res.json();
  } catch (e) {
    return fail('綱要載入失敗，請稍後再試。');
  }
  const view = render(data);
  const button = document.getElementById('notes');
  const store = driveStore(localStore());
  const bar = syncBar(store, button);
  const ann = await initAnnotations({
    root: app, week, store, button,
    reveal: view.reveal, panelTop: bar.el, onPanelOpen: bar.onOpen,
  });
  view.onNotesShown(ann.paint);
  // 內容是載入後才畫的，瀏覽器自己的錨點跳轉已經錯過了
  if (location.hash.length > 1) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
}

function render({ doc: D, verses: V }) {
  const blk = id => ` data-b="${esc(id)}"`;

  // 同一節經文會出現在好幾條綱要下。每一處是各自的區塊（ID 帶上它所在的位置），
  // 劃線只落在讀者劃的那一處。
  const used = new Set();
  const verseHTML = (key, at) => {
    const v = V[key], has = v.n.length > 0;
    let id = `${key}@${at}`;
    for (let n = 2; used.has(id); n++) id = `${key}@${at}~${n}`;
    used.add(id);
    return `<div class="v${has ? ' has-note' : ''}" data-k="${esc(key)}" data-v="${esc(id)}"${has ? ' role="button" tabindex="0" aria-expanded="false"' : ''}>`
      + `<span class="ref">${esc(key)}</span><span class="vt"${blk('v:' + id)}>${esc(v.t)}</span></div>`;
  };
  const LOOP = 'https://magiclin99.github.io/bible-reading-loop/#ref=';
  const groupHTML = (g, at) => {
    if (!g.link) return g.keys.map(k => verseHTML(k, at)).join('');
    const span = g.chapters > 1 ? `共 ${g.count} 節・跨 ${g.chapters} 章` : `整章 ${g.count} 節`;
    return `<a class="xlink" href="${LOOP + encodeURIComponent(g.link)}" target="_blank" rel="noopener">`
      + `<span class="xl-top"><span class="xl-ref">${esc(g.label)}</span><span class="xl-go">讀經網頁 ↗</span></span>`
      + `<span class="xl-sub">${span}，在讀經網頁從 ${esc(g.from)} 讀起</span></a>`;
  };
  const scriptureHTML = (refs, at) => refs.length ? `<div class="scripture">${refs.map(g => groupHTML(g, at)).join('')}</div>` : '';

  const m = D.week.match(/^(第.週)、(.*)$/);
  document.title = D.theme.replace(/^『|』$/g, '') + (m ? ' ' + m[1] : '');

  let h = `<header class="top">`
    + `<p class="eyebrow">${esc(D.title)}</p>`
    + `<h1 class="theme"${blk('h:theme')}>${esc(D.theme)}</h1>`
    + `<h2 class="week"><span class="wk">${esc(m ? m[1] : '')}</span><span${blk('h:week')}>${esc(m ? m[2] : D.week)}</span></h2>`
    + `<p class="reading"><b>讀經</b>${esc(D.reading)}</p>`
    + scriptureHTML(D.readingRefs, '讀經')
    + `</header>`;

  h += `<section class="sec" id="outline"><h2 class="sec-h">綱要<small>點有虛線的經文看註解</small></h2>`;
  for (const day of D.outline) {
    h += `<div class="day-h">${esc(day.day)}</div>`;
    for (const it of day.items) {
      h += `<div class="pt lv${it.lv}"><span class="lab">${esc(it.label)}</span>`
        + `<span class="txt"${blk('o:' + it.id)}>${esc(it.text)}</span>${scriptureHTML(it.refs, it.id)}</div>`;
    }
  }
  h += `</section>`;

  h += `<section class="sec" id="mr"><h2 class="sec-h">晨興聖言</h2>`;
  D.days.forEach((d, i) => {
    const n = i + 1;
    h += `<article class="day" id="d${n}"><div class="day-h">${esc(d.day)}</div>`
      + `<h3 class="part">晨興餧養</h3>`
      + d.feed.verses.map(([r, t], j) => `<p class="feedv"><b>${esc(r)}</b><span${blk(`d${n}/fv/${j}`)}>${esc(t)}</span></p>`).join('')
      + `<div class="prose">${d.feed.paras.map((p, j) => `<p${blk(`d${n}/feed/${j}`)}>${esc(p)}</p>`).join('')}</div>`
      + `<h3 class="part">信息選讀</h3>`
      + `<div class="prose">${d.read.paras.map((p, j) => `<p${blk(`d${n}/read/${j}`)}>${esc(p)}</p>`).join('')}</div>`
      + (d.read.ref ? `<p class="also"><b>參讀：</b>${esc(d.read.ref)}</p>` : '')
      + `</article>`;
  });
  h += `</section>`;
  app.innerHTML = h;

  // ── nav ──
  const nav = document.getElementById('nav');
  nav.innerHTML = `<a href="#outline">綱要</a><span class="sep"></span>`
    + D.days.map((d, i) => `<a href="#d${i + 1}" title="晨興聖言 ${esc(d.day)}">${esc(d.day)}</a>`).join('');
  const links = [...nav.querySelectorAll('a')];
  const targets = links.map(a => document.getElementById(a.getAttribute('href').slice(1)));
  let lastCur = null;
  const mark = () => {
    const y = (document.getElementById('bar').getBoundingClientRect().bottom) + 40;
    let cur = -1;
    targets.forEach((t, i) => { if (t.getBoundingClientRect().top <= y) cur = i; });
    if (cur === lastCur) return;
    lastCur = cur;
    links.forEach((a, i) => a.classList.toggle('on', i === cur));
    // 只水平捲導覽列本身；scrollIntoView 會連整頁一起捲回黏住的導覽列
    if (cur >= 0) {
      const a = links[cur];
      if (a.offsetLeft < nav.scrollLeft) nav.scrollLeft = a.offsetLeft;
      else if (a.offsetLeft + a.offsetWidth > nav.scrollLeft + nav.clientWidth)
        nav.scrollLeft = a.offsetLeft + a.offsetWidth - nav.clientWidth;
    }
  };
  let tick = false;
  addEventListener('scroll', () => { if (!tick) { tick = true; requestAnimationFrame(() => { tick = false; mark(); }); } }, { passive: true });
  mark();

  // ── 返回收聽：從 radio 首頁點進來的就退回上一頁（首頁會記住選到的週），否則連到首頁 ──
  document.getElementById('back').addEventListener('click', e => {
    let fromRadio = false;
    try { fromRadio = new URL(document.referrer).origin === location.origin; } catch (err) {}
    if (fromRadio && history.length > 1) { e.preventDefault(); history.back(); }
  });

  // ── scripture toggle ──
  const tog = document.getElementById('tog');
  const setShow = on => {
    document.body.classList.toggle('hide-scripture', !on);
    tog.setAttribute('aria-pressed', String(on));
    try { localStorage.setItem('showScripture', on ? '1' : '0'); } catch (e) {}
  };
  let saved = null;
  try { saved = localStorage.getItem('showScripture'); } catch (e) {}
  setShow(saved !== '0');
  tog.addEventListener('click', () => setShow(tog.getAttribute('aria-pressed') !== 'true'));

  // ── notes (event delegation) ──
  let notesShown = () => {};
  const notesHTML = (key, vid) => `<div class="notes">` + V[key].n.map(([l, ps]) =>
    `<div class="note"><span class="nl">註${esc(l)}</span>`
    + ps.map((p, i) => `<${i ? 'p' : 'span'}${blk(`n:${vid}#${l}/${i}`)}>${esc(p)}</${i ? 'p' : 'span'}>`).join('')
    + `</div>`
  ).join('') + `</div>`;

  const toggleVerse = el => {
    const nx = el.nextElementSibling;
    if (nx && nx.classList.contains('notes')) {
      nx.remove(); el.classList.remove('open'); el.setAttribute('aria-expanded', 'false'); return;
    }
    el.insertAdjacentHTML('afterend', notesHTML(el.dataset.k, el.dataset.v));
    el.classList.add('open'); el.setAttribute('aria-expanded', 'true');
    notesShown();
  };
  app.addEventListener('click', e => {
    if (window.getSelection && String(window.getSelection()).length) return;   // 選字時不觸發
    const v = e.target.closest('.v.has-note');
    if (v) toggleVerse(v);
  });
  app.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const v = e.target.closest('.v.has-note');
    if (v && e.target === v) { e.preventDefault(); toggleVerse(v); }
  });

  return {
    onNotesShown: fn => { notesShown = fn; },
    // 讓某個區塊出現在畫面上：經文被隱藏就打開，註解沒展開就展開
    reveal: id => {
      if (!/^[vn]:/.test(id)) return;
      if (document.body.classList.contains('hide-scripture')) setShow(true);
      if (id.startsWith('n:')) {
        const vid = id.slice(2).split('#')[0];
        const el = [...app.querySelectorAll('.v.has-note')].find(v => v.dataset.v === vid);
        if (el && !el.classList.contains('open')) toggleVerse(el);
      }
    },
  };
}

main();
