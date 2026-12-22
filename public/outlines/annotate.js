// 劃線與筆記。
//
// 可以劃線的文字都在帶 data-b 的區塊裏，區塊裏只有純文字（和這裏加上的 <mark>）。
// 一筆註記是 { id, color, note, ranges:[{ b, s, e, t }], created, updated }：
//   b 區塊 ID、s/e 在區塊文字裏的起訖位置、t 被劃的原文。
// 位置對不上原文時（內容重新產生過）用原文重新找；找不到的列在清單裏標「原文已變更」。
// 刪除只留下 { id, deleted, updated }，跨裝置同步才分得出「刪掉了」和「還沒同步到」。

import { mergeItems } from './store.js';

const COLORS = [['y', '黃'], ['g', '綠'], ['b', '藍'], ['p', '紅']];
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const el = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
const swatches = COLORS.map(([c, name]) => `<button type="button" class="hl-sw" data-c="${c}" aria-label="${name}色劃線" aria-pressed="false"></button>`).join('');

const whereLabel = id => {
  if (id.startsWith('h:')) return '篇題';
  if (id.startsWith('o:')) return '綱要 ' + id.slice(2).split('/').join(' ');
  // 經文 v:<節>@<所在位置>、註解 n:<節>@<所在位置>#<註號>/<段>
  if (id.startsWith('v:')) return id.slice(2).split('@')[0];
  if (id.startsWith('n:')) return `${id.slice(2).split('@')[0]} 註${id.split('#')[1].split('/')[0]}`;
  const m = id.match(/^d(\d)\/(fv|feed|read)\//);
  return m ? `週${'一二三四五六'[m[1] - 1]} ${m[2] === 'read' ? '信息選讀' : '晨興餧養'}` : '';
};

export async function initAnnotations({ root, week, store, reveal, button, panelTop, onPanelOpen }) {
  let items = await store.load(week);
  const lost = new Set();          // 找不到原文的 range（不存檔，每次載入重新判斷）
  const live = () => items.filter(a => !a.deleted);
  const find = id => items.find(a => a.id === id && !a.deleted);
  let saveTimer = 0;
  const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => store.save(week, items), 150); };
  const blocks = () => root.querySelectorAll('[data-b]');

  // ── 重新定位 ──
  const reanchor = () => {
    const texts = new Map();
    blocks().forEach(b => { if (!texts.has(b.dataset.b)) texts.set(b.dataset.b, b.textContent); });
    let moved = false;
    for (const a of live()) for (const r of a.ranges) {
      if (r.b.startsWith('n:')) continue;          // 註解展開時才存在，畫的時候再核對
      const t = texts.get(r.b);
      if (t !== undefined && t.slice(r.s, r.e) === r.t) continue;
      let b = r.b, i = t === undefined ? -1 : t.indexOf(r.t);
      if (i < 0) for (const [id, tx] of texts) {
        if (id.startsWith('n:')) continue;
        i = tx.indexOf(r.t);
        if (i >= 0) { b = id; break; }
      }
      if (i < 0) { lost.add(r); continue; }
      r.b = b; r.s = i; r.e = i + r.t.length; moved = true;
    }
    if (moved) save();
  };

  // ── 畫出劃線 ──
  const paintBlock = (b, segs) => {
    const text = b.textContent;
    const ok = segs.filter(({ r }) => text.slice(r.s, r.e) === r.t);
    const cuts = [...new Set([0, text.length, ...ok.flatMap(({ r }) => [r.s, r.e])])].sort((x, y) => x - y);
    const frag = document.createDocumentFragment();
    const seen = new Set();
    for (let i = 0; i < cuts.length - 1; i++) {
      const x = cuts[i], y = cuts[i + 1], piece = text.slice(x, y);
      const cover = ok.filter(({ r }) => r.s <= x && r.e >= y);
      if (!cover.length) { frag.append(piece); continue; }
      const { a, r } = cover.reduce((p, c) => (c.a.created > p.a.created ? c : p));   // 重疊時後劃的在上面
      const m = document.createElement('mark');
      m.className = `hl hl-${a.color}` + (a.note ? ' noted' : '') + (a.note && y === r.e && r === a.ranges[a.ranges.length - 1] ? ' hl-end' : '');
      m.dataset.a = a.id;
      if (!seen.has(a.id)) {
        seen.add(a.id);
        m.tabIndex = 0; m.setAttribute('role', 'button');
        m.setAttribute('aria-label', a.note ? '劃線，有筆記' : '劃線');
      }
      m.textContent = piece;
      frag.append(m);
    }
    b.replaceChildren(frag);
  };
  const paint = () => {
    const by = new Map();
    for (const a of live()) for (const r of a.ranges) {
      if (lost.has(r)) continue;
      if (!by.has(r.b)) by.set(r.b, []);
      by.get(r.b).push({ a, r });
    }
    blocks().forEach(b => {
      const segs = by.get(b.dataset.b);
      if (segs || b.querySelector('mark.hl')) paintBlock(b, segs || []);
    });
    const n = live().length;
    button.querySelector('.n').textContent = n || '';
  };

  // ── 目前的選取範圍 → 各區塊裏的位置 ──
  const selectionRanges = () => {
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return [];
    const rg = sel.getRangeAt(0);
    if (!rg.intersectsNode(root)) return [];
    const out = new Map();
    const offset = (b, node, off) => { const p = document.createRange(); p.selectNodeContents(b); p.setEnd(node, off); return p.toString().length; };
    blocks().forEach(b => {
      if (!rg.intersectsNode(b) || b.offsetParent === null) return;
      const text = b.textContent;
      let s = b.contains(rg.startContainer) ? offset(b, rg.startContainer, rg.startOffset) : 0;
      let e = b.contains(rg.endContainer) ? offset(b, rg.endContainer, rg.endOffset) : text.length;
      while (s < e && /\s/.test(text[s])) s++;
      while (e > s && /\s/.test(text[e - 1])) e--;
      if (e <= s) return;
      out.set(b.dataset.b, { b: b.dataset.b, s, e, t: text.slice(s, e) });
    });
    return [...out.values()];
  };

  const place = (box, rect) => {
    box.hidden = false;
    const w = box.offsetWidth, h = box.offsetHeight, pad = 8;
    const left = Math.max(pad, Math.min(rect.left + rect.width / 2 - w / 2, document.documentElement.clientWidth - w - pad));
    let top = rect.bottom + 8;                           // 放在下面，避開手機瀏覽器自己的選字選單
    if (top + h > innerHeight - pad && rect.top - h - 8 > pad) top = rect.top - h - 8;
    box.style.left = left + scrollX + 'px';
    box.style.top = top + scrollY + 'px';
  };

  // ── 選字後的工具列 ──
  const tool = el(`<div class="hl-tool" role="toolbar" aria-label="劃線" hidden>${swatches}<button type="button" class="hl-btn" data-act="note">筆記</button></div>`);
  document.body.append(tool);
  let pending = [];
  let lastColor = 'y';
  try { lastColor = localStorage.getItem('hlColor') || 'y'; } catch (e) {}

  const updateTool = () => {
    if (!editor.hidden && editor.contains(document.activeElement)) return;
    pending = selectionRanges();
    if (!pending.length) { tool.hidden = true; return; }
    const rects = getSelection().getRangeAt(0).getClientRects();
    if (!rects.length) { tool.hidden = true; return; }
    place(tool, rects[rects.length - 1]);
  };
  let down = false, selTimer = 0;
  const scheduleTool = () => { clearTimeout(selTimer); selTimer = setTimeout(() => { if (!down) { updateTool(); applyIncoming(); } }, 200); };
  document.addEventListener('selectionchange', scheduleTool);
  document.addEventListener('pointerdown', e => {
    if (tool.contains(e.target) || editor.contains(e.target)) return;
    down = true;
    if (!editor.hidden && !e.target.closest?.('mark.hl')) closeEditor();
  });
  document.addEventListener('pointerup', () => { down = false; scheduleTool(); });
  document.addEventListener('pointercancel', () => { down = false; });
  tool.addEventListener('pointerdown', e => e.preventDefault());   // 按工具列時保留選取範圍

  const create = (color, withNote) => {
    if (!pending.length) return;
    const now = Date.now();
    const a = { id: uid(), color, note: '', ranges: pending, created: now, updated: now };
    items.push(a);
    pending = [];
    lastColor = color;
    try { localStorage.setItem('hlColor', color); } catch (e) {}
    getSelection().removeAllRanges();
    tool.hidden = true;
    paint(); save();
    if (withNote) openEditor(a.id, true);
  };
  tool.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.c) create(b.dataset.c, false);
    else create(lastColor, true);
  });

  // ── 點劃線：改顏色、寫筆記、刪除 ──
  const editor = el(`<div class="hl-edit" role="dialog" aria-label="劃線與筆記" hidden>
    <div class="row">${swatches}<span class="sp"></span><button type="button" class="hl-btn danger" data-act="del">刪除</button></div>
    <textarea placeholder="寫下筆記…" aria-label="筆記"></textarea>
    <div class="row"><span class="sp"></span><button type="button" class="hl-btn primary" data-act="done">完成</button></div>
  </div>`);
  document.body.append(editor);
  const area = editor.querySelector('textarea');
  let editing = null;

  const marksOf = id => [...root.querySelectorAll('mark.hl')].filter(m => m.dataset.a === id && m.offsetParent !== null);
  const openEditor = (id, focus) => {
    const a = find(id), marks = marksOf(id);
    if (!a || !marks.length) return;
    if (editing && editing !== id) closeEditor();
    editing = id;
    area.value = a.note;
    editor.querySelectorAll('.hl-sw').forEach(s => s.setAttribute('aria-pressed', String(s.dataset.c === a.color)));
    tool.hidden = true;
    place(editor, marks[marks.length - 1].getBoundingClientRect());
    if (focus) area.focus({ preventScroll: true });
  };
  function closeEditor() {
    if (editor.hidden) return;
    editor.hidden = true;
    editing = null;
    paint(); save();
    applyIncoming();
  }
  area.addEventListener('input', () => {
    const a = find(editing);
    if (!a) return;
    a.note = area.value; a.updated = Date.now();
    save();
  });
  editor.addEventListener('click', e => {
    const b = e.target.closest('button'), a = find(editing);
    if (!b || !a) return;
    if (b.dataset.c) {
      a.color = b.dataset.c; a.updated = Date.now();
      editor.querySelectorAll('.hl-sw').forEach(s => s.setAttribute('aria-pressed', String(s === b)));
      paint(); save();
    } else if (b.dataset.act === 'del') {
      remove(a.id); closeEditor();
    } else closeEditor();
  });
  const remove = id => {
    const i = items.findIndex(a => a.id === id);
    if (i < 0) return;
    const now = Date.now();
    items[i] = { id, deleted: now, updated: now };
    paint(); save();
  };
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (!editor.hidden) closeEditor();
    else if (!panel.hidden) closePanel();
  });

  // 在 capture 階段攔下，點劃線時不要順便展開經文註解
  const onMark = e => {
    const m = e.target.closest?.('mark.hl');
    if (!m || String(getSelection()).length) return null;
    e.stopPropagation(); e.preventDefault();
    return m;
  };
  root.addEventListener('click', e => { const m = onMark(e); if (m) openEditor(m.dataset.a, false); }, true);
  root.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const m = onMark(e);
    if (m) openEditor(m.dataset.a, true);
  }, true);

  // ── 這一週的劃線清單 ──
  const scrim = el(`<div class="hl-scrim" hidden></div>`);
  const panel = el(`<aside class="hl-panel" aria-label="劃線與筆記" hidden>
    <header><h2>劃線與筆記</h2><button type="button" class="hl-btn" data-act="close">關閉</button></header>
    <ul class="hl-list"></ul>
  </aside>`);
  document.body.append(scrim, panel);
  const list = panel.querySelector('.hl-list');
  if (panelTop) list.before(panelTop);

  const renderList = () => {
    const order = new Map();
    blocks().forEach((b, i) => { if (!order.has(b.dataset.b)) order.set(b.dataset.b, i); });
    const pos = a => {
      const r = a.ranges.find(x => !lost.has(x));
      if (!r) return Infinity;
      if (order.has(r.b)) return order.get(r.b);
      const verse = r.b.startsWith('n:') ? order.get('v:' + r.b.slice(2).split('#')[0]) : undefined;
      return verse === undefined ? Infinity : verse + .5;
    };
    const rows = live().map(a => ({ a, p: pos(a) })).sort((x, y) => x.p - y.p || x.a.created - y.a.created);
    list.replaceChildren(...rows.map(({ a, p }) => {
      const orphan = p === Infinity;
      const li = document.createElement('li');
      const row = el(`<${orphan ? 'div' : 'button type="button"'} class="hl-item${orphan ? ' orphan' : ''}" data-c="${a.color}">
        <span class="hl-where"></span><span class="hl-quote"></span></${orphan ? 'div' : 'button'}>`);
      row.dataset.a = a.id;
      row.querySelector('.hl-where').textContent = orphan ? '原文已變更，找不到位置' : whereLabel(a.ranges.find(x => !lost.has(x)).b);
      row.querySelector('.hl-quote').textContent = a.ranges.map(r => r.t).join(' … ');
      if (a.note) { const n = el(`<span class="hl-note"></span>`); n.textContent = a.note; row.append(n); }
      if (orphan) { const d = el(`<button type="button" class="hl-btn danger" data-act="del">刪除</button>`); row.append(d); }
      li.append(row);
      return li;
    }));
    if (!rows.length) list.replaceChildren(el(`<li class="hl-empty">還沒有劃線。<br>選取文字就可以劃線、寫筆記。</li>`));
  };
  const openPanel = () => {
    closeEditor(); tool.hidden = true;
    renderList();
    panel.hidden = scrim.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    panel.querySelector('button').focus();
    onPanelOpen?.();
  };
  function closePanel() {
    panel.hidden = scrim.hidden = true;
    button.setAttribute('aria-expanded', 'false');
  }
  button.addEventListener('click', () => (panel.hidden ? openPanel() : closePanel()));
  scrim.addEventListener('click', closePanel);
  panel.addEventListener('click', e => {
    if (e.target.closest('[data-act="close"]')) return closePanel();
    const row = e.target.closest('.hl-item');
    if (!row) return;
    const a = find(row.dataset.a);
    if (!a) return;
    if (e.target.closest('[data-act="del"]')) { remove(a.id); renderList(); return; }
    if (row.classList.contains('orphan')) return;
    closePanel();
    reveal(a.ranges.find(x => !lost.has(x)).b);
    paint();
    const m = marksOf(a.id)[0];
    if (!m) return;
    m.scrollIntoView({ block: 'center' });
    m.classList.add('flash');
    m.addEventListener('animationend', () => m.classList.remove('flash'), { once: true });
  });

  // ── 別台裝置同步過來的註記 ──
  // 正在選字或寫筆記時重畫會打斷讀者，先放著，等選取取消、編輯框關掉再套用
  let incoming = null;
  function applyIncoming() {
    if (!incoming || !editor.hidden || down || pending.length) return;
    const before = new Map(items.map(a => [a.id, a]));
    items = mergeItems(items, incoming);
    incoming = null;
    if (items.length === before.size && items.every(a => before.get(a.id) === a)) return;
    reanchor(); paint();
    if (!panel.hidden) renderList();
  }
  store.onItems?.(theirs => { incoming = theirs; applyIncoming(); });

  reanchor();
  paint();
  return { paint };
}
