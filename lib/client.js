window.__ModuleLoader__.load({
  id: 'dsh-project-notes',
  factory(require) {
    const React = require('react');
    const {
      useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo, memo,
    } = React;
    const h = React.createElement;

    // ── constants ───────────────────────────────────────────────────────────
    const PANEL_ID = 'project-notes';
    const API = '/api/dsh-project-notes';
    const LAST_KEY = 'pn:last-project';
    const MIN_W = 180;
    const MAX_W = 760;
    const MIN_H = 96;

    const CARD_COLORS = [
      { id: 'yellow', bg: '#fff8dc', line: '#e7dcae', label: '米黄' },
      { id: 'pink', bg: '#ffe9ef', line: '#f0c9d6', label: '淡粉' },
      { id: 'blue', bg: '#e6f2fb', line: '#c2dcee', label: '淡蓝' },
      { id: 'green', bg: '#e9f6e5', line: '#c6e2c0', label: '淡绿' },
      { id: 'purple', bg: '#f2eafb', line: '#d9c8ee', label: '淡紫' },
      { id: 'orange', bg: '#fff0e0', line: '#f2d3b5', label: '淡橙' },
      { id: 'gray', bg: '#f3f4f6', line: '#dadee3', label: '灰白' },
      { id: 'cyan', bg: '#e4f7f6', line: '#bee3e1', label: '淡青' },
      // 深色系：白字压深底，用来把「重点 / 结论 / 待办」从浅色便签里拎出来
      { id: 'navy', bg: '#1f3350', line: '#33507a', label: '深海蓝', text: '#eaf2fd' },
      { id: 'ink', bg: '#23262c', line: '#3a3f47', label: '石墨黑', text: '#eceef2' },
      { id: 'forest', bg: '#1f3a2c', line: '#2f5a41', label: '墨绿', text: '#e5f6eb' },
      { id: 'wine', bg: '#3d2029', line: '#5e3340', label: '酒红', text: '#fae9ee' },
      { id: 'dusk', bg: '#2f2547', line: '#46396a', label: '暗紫', text: '#efe9fc' },
      { id: 'brown', bg: '#3a2c20', line: '#574132', label: '暗褐', text: '#f7eee2' },
    ];
    const COLOR_BY_ID = Object.fromEntries(CARD_COLORS.map((c) => [c.id, c]));

    // 项目阶段：四档固定色，用来在项目列表里一眼看出进展。
    // 与 lib/project-meta.js 保持一致（浏览器侧是单文件，无法 import）。
    const STAGE_DEFS = [
      { id: 'idea', label: '想法', color: '#8a919b' },
      { id: 'doing', label: '进行中', color: '#2f7cf6' },
      { id: 'paused', label: '已暂停', color: '#c9a227' },
      { id: 'done', label: '已完成', color: '#22a35e' },
    ];
    const STAGE_BY_ID = Object.fromEntries(STAGE_DEFS.map((stage) => [stage.id, stage]));
    const DEFAULT_STAGE = 'doing';
    const stageOf = (project) => {
      const id = project && project.stage;
      return STAGE_BY_ID[id] || STAGE_BY_ID[DEFAULT_STAGE];
    };
    const tagKey = (tag) => String(tag == null ? '' : tag).trim().toLowerCase();
    const normalizeTags = (value) => {
      const list = Array.isArray(value) ? value : [];
      const seen = new Set();
      const out = [];
      for (const item of list) {
        const tag = String(item == null ? '' : item).replace(/[\r\n\t]/g, ' ').trim().slice(0, 24);
        if (tag === '') continue;
        const key = tagKey(tag);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(tag);
        if (out.length >= 24) break;
      }
      return out;
    };
    const collectTags = (projects) => {
      const seen = new Map();
      for (const project of Array.isArray(projects) ? projects : []) {
        for (const tag of normalizeTags(project && project.tags)) {
          const key = tagKey(tag);
          if (!seen.has(key)) seen.set(key, tag);
        }
      }
      return [...seen.values()].sort((a, b) => a.localeCompare(b, 'zh-CN'));
    };
    const compareProjects = (a, b) => {
      const ao = Number.isFinite(a && a.order) ? a.order : Number.MAX_SAFE_INTEGER;
      const bo = Number.isFinite(b && b.order) ? b.order : Number.MAX_SAFE_INTEGER;
      if (ao !== bo) return ao - bo;
      return String((b && b.updatedAt) || '').localeCompare(String((a && a.updatedAt) || ''));
    };
    const moveWithin = (list, from, to) => {
      const next = Array.isArray(list) ? list.slice() : [];
      if (from < 0 || from >= next.length) return next;
      const clamped = Math.max(0, Math.min(next.length - 1, to));
      const picked = next.splice(from, 1)[0];
      next.splice(clamped, 0, picked);
      return next;
    };
    // 只重排看得见的那部分：把重排后的可见 id 填回它们在完整序列里原本占的槽位，
    // 被筛掉的项目不会因为这次拖动而换位置。
    const mergeOrder = (fullIds, visibleIds) => {
      const full = Array.isArray(fullIds) ? fullIds.slice() : [];
      const slots = new Set(Array.isArray(visibleIds) ? visibleIds : []);
      const queue = Array.isArray(visibleIds) ? visibleIds.slice() : [];
      return full.map((id) => (slots.has(id) && queue.length > 0 ? queue.shift() : id));
    };
    const matchesFilters = (project, filters) => {
      const stages = (filters && filters.stages) || [];
      const tags = (filters && filters.tags) || [];
      if (stages.length > 0 && !stages.includes(stageOf(project).id)) return false;
      if (tags.length > 0) {
        const own = new Set(normalizeTags(project && project.tags).map(tagKey));
        for (const tag of tags) if (!own.has(tagKey(tag))) return false;
      }
      return true;
    };

    // Group frames: a saturated border + tinted fill + a solid colour pill for the
    // title, so a group reads as a real region instead of a faint dashed hint.
    const GROUP_COLORS = [
      { id: 'blue', line: '#2f7cf6', fill: 'rgba(47,124,246,.11)', pill: '#2f7cf6', label: '蓝' },
      { id: 'cyan', line: '#0aa0c2', fill: 'rgba(10,160,194,.11)', pill: '#0a8dab', label: '青' },
      { id: 'green', line: '#22a35e', fill: 'rgba(34,163,94,.11)', pill: '#1c8b4f', label: '绿' },
      { id: 'amber', line: '#d98a12', fill: 'rgba(217,138,18,.12)', pill: '#b9740c', label: '橙' },
      { id: 'red', line: '#d9483b', fill: 'rgba(217,72,59,.11)', pill: '#c23a2e', label: '红' },
      { id: 'purple', line: '#7a56d6', fill: 'rgba(122,86,214,.11)', pill: '#6a47c6', label: '紫' },
      { id: 'pink', line: '#d6598f', fill: 'rgba(214,89,143,.11)', pill: '#c14a80', label: '粉' },
      { id: 'slate', line: '#5c6b80', fill: 'rgba(92,107,128,.10)', pill: '#4f5d70', label: '灰' },
    ];
    const GROUP_COLOR_BY_ID = Object.fromEntries(GROUP_COLORS.map((c) => [c.id, c]));
    const groupColorOf = (group) => GROUP_COLOR_BY_ID[group && group.color] || GROUP_COLORS[0];

    const MARKS = [
      { id: 'yellow', color: '#ffe58a' },
      { id: 'pink', color: '#ffb3c6' },
      { id: 'blue', color: '#a8d8ff' },
      { id: 'green', color: '#b6edb0' },
      { id: 'purple', color: '#d7c4ff' },
      { id: 'orange', color: '#ffc98a' },
    ];
    const MARK_BY_ID = Object.fromEntries(MARKS.map((m) => [m.id, m]));

    const LINK_BLUE = '#35c8ff';
    const LINK_HOT = '#ffffff';
    const CARD_TEXT = '#22262c';

    // ── tiny helpers ────────────────────────────────────────────────────────
    const clone = (value) => JSON.parse(JSON.stringify(value));
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

    function uid(prefix) {
      return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    }

    async function api(method, body) {
      const response = await fetch(`${API}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body || {}),
      });
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (!payload || payload.ok !== true) {
        const message = payload && payload.message ? payload.message : `request failed (${response.status})`;
        throw new Error(message);
      }
      return payload.value;
    }

    async function apiKeepalive(method, body) {
      try {
        await fetch(`${API}/${method}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body || {}),
          keepalive: true,
        });
      } catch {
        // Leaving the page: nothing useful to do with the failure.
      }
    }

    function escapeText(text) {
      return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    const MARK_IDS = new Set(MARKS.map((m) => m.id));

    /** Rebuild card HTML from a DOM tree with a strict allow-list. */
    function sanitizeNode(node) {
      let out = '';
      const children = node.childNodes ? Array.from(node.childNodes) : [];
      for (const child of children) {
        if (child.nodeType === 3) {
          out += escapeText(child.nodeValue || '');
          continue;
        }
        if (child.nodeType !== 1) continue;
        const tag = child.tagName ? child.tagName.toLowerCase() : '';
        const inner = sanitizeNode(child);
        if (tag === 'b' || tag === 'strong') {
          out += `<b>${inner}</b>`;
        } else if (tag === 'mark') {
          const color = child.getAttribute('data-color');
          out += MARK_IDS.has(color) ? `<mark data-color="${color}">${inner}</mark>` : inner;
        } else if (tag === 'br') {
          out += '<br>';
        } else if (tag === 'div' || tag === 'p') {
          out += `<div>${inner}</div>`;
        } else {
          out += inner;
        }
      }
      return out;
    }

    function sanitizeHtml(dirty) {
      const holder = document.createElement('div');
      holder.innerHTML = String(dirty || '');
      const clean = sanitizeNode(holder);
      return clean || '<div><br></div>';
    }

    function plainText(html) {
      const holder = document.createElement('div');
      holder.innerHTML = String(html || '');
      return (holder.innerText || holder.textContent || '').replace(/\u00a0/g, ' ').trim();
    }

    // True only for real text entry: a hidden <input type=file> must never
    // count, or Ctrl+G / Delete get swallowed while it happens to own focus.
    function nextAttachTray(openId, action) {
      if (!action) return openId ?? null;
      if (action.type === 'toggle') return openId === action.cardId ? null : action.cardId;
      if (action.type === 'blank' || action.type === 'escape' || action.type === 'outside') return null;
      return openId ?? null;
    }

    function filesFromDataTransfer(data, now = Date.now()) {
      if (!data) return [];
      const listOf = (value) => (value && typeof value.length === 'number' ? Array.from(value) : []);
      const fromFiles = listOf(data.files).filter(Boolean);
      const raw = fromFiles.length
        ? fromFiles
        : listOf(data.items)
          .filter((item) => item && item.kind === 'file' && typeof item.getAsFile === 'function')
          .map((item) => item.getAsFile())
          .filter(Boolean);
      return raw.map((file) => {
        if (file && file.name) return file;
        const type = (file && file.type) || 'application/octet-stream';
        const ext = ({
          'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/bmp': 'bmp',
        })[type] || 'bin';
        const named = new File([file], `粘贴-${now}.${ext}`, { type });
        return named;
      });
    }

    function isPasteWell(el) {
      if (!el || typeof el.closest !== 'function') return false;
      if (typeof el.getAttribute === 'function' && el.getAttribute('data-pn-paste') != null) return true;
      return !!el.closest('[data-pn-paste]');
    }

    function isTextField(el) {
      if (!el) return false;
      if (isPasteWell(el)) return true;
      if (el.isContentEditable) return true;
      if (el.tagName === 'TEXTAREA') return true;
      if (el.tagName !== 'INPUT') return false;
      const type = String(el.getAttribute('type') || 'text').toLowerCase();
      return type === 'text' || type === 'search' || type === 'url' || type === 'email'
        || type === 'password' || type === 'number' || type === 'tel';
    }

    function htmlToMarkdown(html) {
      let out = '';
      const walk = (node) => {
        for (const child of Array.from(node.childNodes || [])) {
          if (child.nodeType === 3) {
            out += child.nodeValue || '';
            continue;
          }
          if (child.nodeType !== 1) continue;
          const tag = child.tagName.toLowerCase();
          if (tag === 'b' || tag === 'strong') out += '**';
          if (tag === 'mark') out += '==';
          if (tag === 'div' || tag === 'p') out += out.endsWith('\n') ? '' : '\n';
          if (tag === 'br') out += '\n';
          walk(child);
          if (tag === 'b' || tag === 'strong') out += '**';
          if (tag === 'mark') out += '==';
        }
      };
      const holder = document.createElement('div');
      holder.innerHTML = String(html || '');
      walk(holder);
      return out.replace(/\n{3,}/g, '\n\n').trim();
    }

    function cardHeight(card, heights) {
      const measured = heights.get(card.id);
      return Math.max(card.h || MIN_H, measured || 0);
    }

    // The link label is a single-line input that hugs its text: empty = a tiny
    // square, otherwise width follows the measured text so nothing is cut off.
    let labelMeasureCtx = null;
    function labelWidth(text) {
      const value = text || '';
      if (!value) return 22;
      try {
        if (!labelMeasureCtx) labelMeasureCtx = document.createElement('canvas').getContext('2d');
        const family = getComputedStyle(document.body).fontFamily || 'sans-serif';
        labelMeasureCtx.font = `12px ${family}`;
        const measured = labelMeasureCtx.measureText(value).width;
        return Math.min(600, Math.max(30, Math.ceil(measured) + 16));
      } catch (error) {
        let approx = 0;
        for (const ch of value) approx += /[\u2e80-\u9fff\uff00-\uffef]/.test(ch) ? 12.5 : 7;
        return Math.min(600, Math.max(30, Math.ceil(approx) + 16));
      }
    }

    function anchorOf(card, height, side) {
      const w = card.w;
      const cx = card.x + w / 2;
      const cy = card.y + height / 2;
      if (side === 'left') return { x: card.x, y: cy };
      if (side === 'right') return { x: card.x + w, y: cy };
      if (side === 'top') return { x: cx, y: card.y };
      return { x: cx, y: card.y + height };
    }

    function nearestAnchor(card, height, point) {
      const sides = ['left', 'right', 'top', 'bottom'];
      let best = null;
      for (const side of sides) {
        const p = anchorOf(card, height, side);
        const d = (p.x - point.x) ** 2 + (p.y - point.y) ** 2;
        if (best === null || d < best.d) best = { side, point: p, d };
      }
      return best;
    }

    // Distance from a point to a segment — used by the scissors to decide when
    // the stroke has crossed a link.
    function pointToSegment(p, a, b) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = dx * dx + dy * dy;
      if (!len) return Math.hypot(p.x - a.x, p.y - a.y);
      let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len;
      t = Math.max(0, Math.min(1, t));
      return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
    }

    // How close a point is to a card's border (Infinity when it is not even
    // near the card). The scissors needs both ends of the stroke on an edge.
    function borderDistance(point, rect, tol) {
      const slack = tol || 0;
      if (point.x < rect.x - slack || point.x > rect.x + rect.w + slack) return Infinity;
      if (point.y < rect.y - slack || point.y > rect.y + rect.h + slack) return Infinity;
      return Math.min(
        Math.abs(point.x - rect.x),
        Math.abs(point.x - (rect.x + rect.w)),
        Math.abs(point.y - rect.y),
        Math.abs(point.y - (rect.y + rect.h)),
      );
    }

    // Where the text breaks when the scissors cross a card at clientY. Walks
    // the card's text nodes and returns the first character whose line centre
    // sits at or below the cut — far more reliable than caretRangeFromPoint in
    // this page (it happily returns a cell from the chat transcript).
    function splitPointAtY(body, clientY) {
      const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, null);
      const probe = document.createRange();
      let node;
      let last = null;
      while ((node = walker.nextNode())) {
        const text = node.nodeValue || '';
        for (let i = 0; i < text.length; i += 1) {
          probe.setStart(node, i);
          probe.setEnd(node, i + 1);
          const rect = probe.getBoundingClientRect();
          if (!rect || (rect.width === 0 && rect.height === 0)) continue;
          if (rect.top + rect.height / 2 >= clientY) return { node, offset: i };
          last = { node, offset: i + 1 };
        }
      }
      return last;
    }

    function fragmentToHtml(fragment) {
      const holder = document.createElement('div');
      holder.appendChild(fragment);
      return holder.innerHTML;
    }

    // ── styles ──────────────────────────────────────────────────────────────
    const CSS = `
.pn-root{height:100%;display:flex;flex-direction:column;min-height:0;
  background:rgba(247,248,250,.985);color:var(--dsw-alias-text-primary,#1f2328);
  font-family:inherit;font-size:inherit;overflow:hidden;position:relative}
.pn-bar{flex:0 0 auto;display:flex;align-items:center;gap:8px;padding:8px 12px;
  border-bottom:1px solid var(--dsw-alias-border-subtle,rgba(0,0,0,.08));min-height:44px;background:transparent}
.pn-title{font-weight:600;font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:320px}
.pn-spacer{flex:1 1 auto}
.pn-btn{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border-radius:8px;
  border:1px solid var(--dsw-alias-border-subtle,rgba(0,0,0,.12));background:transparent;color:inherit;
  font:inherit;font-size:13px;cursor:pointer;white-space:nowrap}
.pn-btn:hover{background:var(--dsw-alias-bg-hover,rgba(0,0,0,.05))}
.pn-btn:disabled{opacity:.4;cursor:default}
.pn-btn.primary{background:#2f7cf6;border-color:#2f7cf6;color:#fff}
.pn-btn.primary:hover{background:#2a6fe0}
.pn-btn.ghost{border-color:transparent}
.pn-btn.ghost:hover{background:var(--dsw-alias-bg-hover,rgba(0,0,0,.05))}
.pn-icon{width:26px;height:26px;padding:0;justify-content:center}
.pn-muted{color:var(--dsw-alias-text-tertiary,#8a919b);font-size:12px}
.pn-body{flex:1 1 auto;min-height:0;position:relative;overflow:hidden}

.pn-list{height:100%;overflow:auto;padding:24px}
.pn-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:14px}
.pn-pcard{position:relative;border:1px solid var(--dsw-alias-border-subtle,rgba(0,0,0,.1));border-radius:12px;
  padding:16px 14px 12px;cursor:pointer;background:var(--dsw-alias-bg-elevated,#fff);transition:box-shadow .15s,border-color .15s}
/* The stage stripe runs across the top edge, so a column of cards reads as a
   progress board without a heavy coloured border on every one. */
.pn-pcard::before{content:'';position:absolute;left:0;right:0;top:0;height:3px;
  border-radius:11px 11px 0 0;background:var(--st,#8a919b);opacity:.85}
.pn-pcard.s-idea{--st:#8a919b}
.pn-pcard.s-doing{--st:#2f7cf6}
.pn-pcard.s-paused{--st:#c9a227}
.pn-pcard.s-done{--st:#22a35e}
.pn-pcard:hover{border-color:#2f7cf6;box-shadow:0 4px 16px rgba(0,0,0,.08)}
.pn-pcard h3{margin:0 0 8px;font-size:14px;font-weight:600;white-space:nowrap;overflow:hidden;
  text-overflow:ellipsis;padding:0 22px 0 20px}
.pn-pcard .meta{display:flex;flex-wrap:wrap;gap:4px 10px;font-size:12px;color:var(--dsw-alias-text-tertiary,#8a919b)}
.pn-pcard .more{position:absolute;top:8px;right:8px;width:22px;height:22px;border:0;background:transparent;
  color:inherit;border-radius:6px;cursor:pointer;font-size:15px;line-height:1;opacity:.55}
.pn-pcard .more:hover{background:rgba(0,0,0,.07);opacity:1}
.pn-pcard .grip{position:absolute;left:2px;top:8px;width:16px;height:22px;display:flex;align-items:center;
  justify-content:center;border-radius:6px;color:#8a919b;cursor:grab;opacity:.42;transition:opacity .12s,background .12s;font-size:12px}
.pn-pcard:hover .grip,.pn-pcard .grip:focus-visible{opacity:1;background:rgba(0,0,0,.06)}
.pn-pcard .grip:active{cursor:grabbing}
.pn-pcard.dragging{opacity:.45;border-style:dashed}
.pn-pcard.drop-target{outline:2px dashed #2f7cf6;outline-offset:2px}
.pn-pcard.done{opacity:.72}
.pn-pcard.done:hover{opacity:1}
.pn-pcard .tags{display:flex;flex-wrap:wrap;gap:4px;margin-top:8px}
.pn-pcard .tag{display:inline-flex;align-items:center;gap:3px;max-width:104px;height:19px;padding:0 7px;
  border-radius:10px;background:rgba(0,0,0,.055);color:#4c5663;font-size:12px;line-height:1;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pn-pcard .tag-more{color:#667085}
.pn-stage{display:inline-flex;align-items:center;gap:5px;font-size:12px;color:#55606e}
.pn-stage i{width:8px;height:8px;border-radius:50%;display:inline-block;flex:0 0 auto}
.pn-stage-btn{display:inline-flex;align-items:center;gap:5px;height:24px;padding:0 9px;border-radius:12px;
  border:1px solid rgba(0,0,0,.12);background:transparent;color:#3d4653;font:inherit;font-size:12px;cursor:pointer}
.pn-stage-btn:hover{background:rgba(0,0,0,.05)}
.pn-filter{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:10px 24px 0}
.pn-filter-row{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.pn-filter-label{font-size:12px;color:#667085;letter-spacing:.02em}
.pn-chip{display:inline-flex;align-items:center;gap:5px;height:24px;padding:0 9px;border-radius:12px;
  border:1px solid rgba(0,0,0,.12);background:transparent;color:inherit;font:inherit;font-size:12px;cursor:pointer}
.pn-chip:hover{background:rgba(0,0,0,.05)}
.pn-chip i{width:7px;height:7px;border-radius:50%;display:inline-block;flex:0 0 auto}
.pn-chip.on{background:#1c62d6;border-color:#1c62d6;color:#fff}
.pn-chip.on i{box-shadow:0 0 0 2px rgba(255,255,255,.55)}
.pn-filter-clear{height:24px;padding:0 8px;border:0;background:transparent;color:#475467;font:inherit;
  font-size:12px;cursor:pointer;text-decoration:underline}
.pn-filter-empty{margin-top:6px;font-size:12px;color:#55606e}
.pn-stages{display:flex;flex-wrap:wrap;gap:5px;padding:2px 4px 6px}
.pn-stage-btn i{width:7px;height:7px;border-radius:50%;display:inline-block;flex:0 0 auto}
.pn-stage-btn.on{border-color:#2f7cf6;background:rgba(47,124,246,.1);color:#1c62d6;font-weight:600}
.pn-tag-row{display:flex;align-items:center;gap:6px;height:24px;padding:0 4px 0 8px;border-radius:6px}
.pn-tag-row:hover{background:rgba(0,0,0,.045)}
.pn-tag-name{flex:1 1 auto;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pn-tag-x{width:18px;height:18px;border:0;border-radius:50%;background:transparent;color:#667085;
  font:inherit;font-size:11px;line-height:1;cursor:pointer;padding:0}
.pn-tag-x:hover{background:rgba(211,51,51,.12);color:#c62b2b}
.pn-tag-none{padding:0 8px 4px;font-size:12px;color:#667085}
.pn-tag-add{display:flex;gap:5px;padding:2px 4px 6px}
.pn-tag-add input{flex:1 1 auto;min-width:0;height:26px;padding:0 8px;border-radius:6px;font:inherit;
  font-size:12px;border:1px solid rgba(0,0,0,.16);background:#fff;color:#1f2328}
.pn-tag-add input:focus{outline:2px solid #2f7cf6;outline-offset:-1px}
.pn-tag-add-btn{height:26px;padding:0 9px;border-radius:6px;border:1px solid #2f7cf6;background:#2f7cf6;
  color:#fff;font:inherit;font-size:12px;cursor:pointer}
.pn-tag-add-btn:disabled{opacity:.4;cursor:default}
.pn-tag-admin{max-height:46vh;overflow:auto;display:flex;flex-direction:column;gap:6px}
.pn-tag-admin-row{display:flex;align-items:center;gap:6px}
.pn-tag-admin-row input{flex:1 1 auto;min-width:0}
.pn-btn.danger{color:#c62b2b;border-color:rgba(198,43,43,.34)}
.pn-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;
  height:100%;color:var(--dsw-alias-text-tertiary,#8a919b);font-size:13px}

.pn-canvas{position:relative;flex:1 1 auto;min-height:0;overflow:hidden;
  background-image:radial-gradient(circle,rgba(0,0,0,.12) 1px,transparent 1px);
  background-size:24px 24px;background-position:0 0;cursor:default;user-select:none}
.pn-canvas.panning{cursor:grabbing}
.pn-canvas.cutting{cursor:crosshair}
.pn-world{position:absolute;left:0;top:0;transform-origin:0 0;will-change:transform}
.pn-links{position:absolute;left:0;top:0;overflow:visible;pointer-events:none}
.pn-cut-layer{inset:0;width:100%;height:100%;z-index:20}
.pn-links-layer{inset:0;width:100%;height:100%;z-index:1}
.pn-label-layer{position:absolute;inset:0;pointer-events:none;z-index:5}
.pn-link-hit{stroke:transparent;stroke-width:16;pointer-events:stroke;cursor:pointer}
.pn-label{position:absolute;transform:translate(-50%,-50%);font:inherit;font-size:12px;line-height:20px;
  text-align:center;padding:0 5px;height:22px;border-radius:7px;border:1px solid rgba(53,200,255,.9);
  background:rgba(255,255,255,.95);color:#0b3a4d;min-width:22px;box-sizing:border-box;
  box-shadow:0 2px 8px rgba(0,0,0,.22);
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;pointer-events:auto;cursor:text;z-index:6}
.pn-label::placeholder{color:rgba(11,58,77,.35)}
.pn-label:focus{outline:2px solid #35c8ff;background:#fff}

.pn-group{position:absolute;border-radius:14px;pointer-events:none;z-index:0;
  border:1.8px solid rgba(64,128,255,.62);background:rgba(64,128,255,.09);
  box-shadow:0 0 0 1px rgba(255,255,255,.18) inset}
.pn-group-title{position:absolute;left:12px;top:-13px;pointer-events:auto;cursor:grab;
  font-weight:700;font-size:1.3em;line-height:1;padding:4px 10px;border-radius:7px;
  background:#2f7cf6;color:#fff;white-space:nowrap;max-width:420px;box-shadow:0 2px 8px rgba(0,0,0,.28);
  overflow:hidden;text-overflow:ellipsis}
.pn-group-title:active{cursor:grabbing}

.pn-card{position:absolute;border-radius:10px;border:1px solid;box-shadow:0 2px 10px rgba(0,0,0,.07);
  display:flex;flex-direction:column;z-index:2;box-sizing:border-box;transition:box-shadow .12s,border-color .12s}
.pn-card.selected{box-shadow:0 0 0 2px #2f7cf6,0 6px 20px rgba(47,124,246,.22);z-index:3}
.pn-card.dragging{box-shadow:0 10px 26px rgba(0,0,0,.18);transition:none}
.pn-card-head{display:flex;align-items:center;gap:2px;padding:4px 4px 0 6px;min-height:22px;cursor:grab;flex:0 0 auto}
.pn-card-head:active{cursor:grabbing}
.pn-card-body{flex:1 1 auto;min-height:0;padding:2px 10px 8px;outline:none;cursor:text;
  font:inherit;font-size:1em;line-height:1.65;color:inherit;overflow-wrap:anywhere;word-break:break-word}
.pn-card-body div{min-height:1.65em}
.pn-card-body mark{border-radius:2px;padding:0 1px;color:#1f2328;background:#ffe58a}
.pn-card-body mark[data-color="yellow"]{background:#ffe58a}
.pn-card-body mark[data-color="pink"]{background:#ffb3c6}
.pn-card-body mark[data-color="blue"]{background:#a8d8ff}
.pn-card-body mark[data-color="green"]{background:#b6edb0}
.pn-card-body mark[data-color="purple"]{background:#d7c4ff}
.pn-card-body mark[data-color="orange"]{background:#ffc98a}
.pn-card-body:empty::before{content:'写点什么…';color:currentColor;opacity:.42}
.pn-card-tools{display:flex;align-items:center;gap:2px;margin-left:auto}
.pn-mini{width:22px;height:22px;border:0;background:transparent;border-radius:5px;cursor:pointer;
  color:inherit;opacity:.55;font-size:13px;line-height:1;display:inline-flex;align-items:center;justify-content:center;padding:0}
.pn-mini:hover{background:rgba(127,127,127,.24);opacity:1}
.pn-mini.on{color:#e0a000;opacity:1}
.pn-attach{flex:0 0 auto;display:flex;flex-wrap:wrap;gap:4px;padding:0 8px 7px}
.pn-attach-item{position:relative;display:inline-flex;align-items:center;gap:4px;max-width:100%;font-size:11px;
  padding:2px 6px;border-radius:6px;background:rgba(127,127,127,.16);border:1px solid rgba(127,127,127,.36);
  cursor:pointer;color:inherit;overflow:hidden}
.pn-attach-item span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:130px}
.pn-attach-item:hover{background:#fff}
.pn-attach-x{display:none;position:absolute;right:-6px;top:-6px;width:15px;height:15px;border-radius:50%;
  background:#e0483d;color:#fff;font-size:11px;line-height:15px;text-align:center;cursor:pointer;
  box-shadow:0 1px 4px rgba(0,0,0,.3)}
.pn-attach-item:hover .pn-attach-x{display:block}
.pn-attach-tray{position:absolute;left:0;top:calc(100% + 10px);width:100%;height:120px;box-sizing:border-box;
  display:flex;flex-direction:column;gap:8px;padding:8px;border-radius:10px;z-index:1;
  background:#E4E7EC;border:1px solid #D0D5DC;box-shadow:0 8px 18px rgba(20,24,32,.08)}
.pn-attach-tray.is-over{border-color:#2f7cf6;box-shadow:0 0 0 2px rgba(47,124,246,.28)}
.pn-paste-well{flex:1 1 auto;min-height:0;border:1px solid #C5CAD3;border-radius:8px;background:#F7F8FA;
  color:#3E4651;font-size:12px;line-height:1.4;display:flex;align-items:center;justify-content:center;
  text-align:center;padding:0 10px;cursor:text;outline:none;overflow:hidden;word-break:break-all}
/* 提示文案不吃点击，光标始终落在容器本身，看起来像输入框又不会被编辑到 */
.pn-paste-well span{pointer-events:none;user-select:none}
.pn-paste-well:focus{border-color:#2f7cf6;box-shadow:0 0 0 3px rgba(47,124,246,.16)}
.pn-file-pick{flex:0 0 auto;height:30px;border:1px solid #C5CAD3;border-radius:8px;background:#fff;
  color:#1B1E24;font:inherit;font-size:12px;cursor:pointer}
.pn-file-pick:hover{border-color:#2f7cf6;color:#1d4fa3}
.pn-mini.tray-on{color:#2f7cf6;opacity:1;background:rgba(47,124,246,.12)}
.pn-thumb-wrap{flex:0 0 auto;padding:0 8px 7px;display:flex;flex-wrap:wrap;gap:6px}
.pn-thumb{position:relative;border-radius:7px;overflow:hidden;border:1px solid rgba(0,0,0,.12);cursor:pointer;
  background:rgba(255,255,255,.55);line-height:0}
.pn-thumb img{display:block;max-width:150px;max-height:110px;object-fit:cover}
.pn-thumb:hover{border-color:#2f7cf6}
.pn-thumb .pn-attach-x{display:none}
.pn-thumb:hover .pn-attach-x{display:block}
.pn-marquee{position:absolute;border:1px solid #2f7cf6;background:rgba(47,124,246,.10);z-index:30;pointer-events:none;border-radius:2px}
.pn-group-resize{position:absolute;right:-2px;bottom:-2px;width:16px;height:16px;cursor:nwse-resize;z-index:6;pointer-events:auto}
.pn-group-resize::after{content:'';position:absolute;right:4px;bottom:4px;width:7px;height:7px;
  border-right:2px solid rgba(90,150,230,.75);border-bottom:2px solid rgba(90,150,230,.75)}
.pn-resize{position:absolute;right:-2px;bottom:-2px;width:14px;height:14px;cursor:nwse-resize;z-index:5}
.pn-resize::after{content:'';position:absolute;right:3px;bottom:3px;width:7px;height:7px;
  border-right:2px solid rgba(0,0,0,.3);border-bottom:2px solid rgba(0,0,0,.3);border-radius:0 0 2px 0}
.pn-dot{position:absolute;width:9px;height:9px;border-radius:50%;background:#2f7cf6;border:1.5px solid #fff;z-index:6;
  opacity:0;transition:opacity .12s;z-index:4;cursor:crosshair}
.pn-card:hover .pn-dot{opacity:.85}
.pn-dot:hover{opacity:1;transform:scale(1.25)}

.pn-menu{position:fixed;z-index:2000;width:236px;padding:6px;border-radius:10px;
  background:#fff;color:#1f2328;border:1px solid rgba(0,0,0,.12);
  box-shadow:0 10px 30px rgba(0,0,0,.18);font-size:13px;max-height:calc(100vh - 16px);overflow:auto}
.pn-menu-item{display:flex;align-items:center;gap:8px;padding:6px 9px;border-radius:6px;cursor:pointer;white-space:nowrap}
.pn-menu button.pn-menu-item{border:0;background:transparent;color:inherit;font:inherit;width:100%;text-align:left}
.pn-menu-item:hover{background:var(--dsw-alias-bg-hover,rgba(0,0,0,.06))}
.pn-menu-item.danger{color:#c62b2b}
.pn-menu-sep{height:1px;margin:5px 4px;background:var(--dsw-alias-border-subtle,rgba(0,0,0,.08))}
.pn-menu-head{font-size:12px;letter-spacing:.02em;color:#667085;padding:4px 8px 2px}
.pn-swatches{display:grid;grid-template-columns:repeat(4,1fr);gap:5px;padding:2px 4px 6px}
.pn-swatch{width:34px;height:24px;border-radius:6px;border:1px solid rgba(0,0,0,.14);cursor:pointer}
.pn-swatch.on{outline:2px solid #2f7cf6;outline-offset:1px}

.pn-toolbar{position:fixed;z-index:2100;display:flex;align-items:center;gap:3px;padding:4px 6px;
  border-radius:10px;background:#1f2328;color:#fff;box-shadow:0 8px 24px rgba(0,0,0,.3)}
.pn-toolbar button{width:24px;height:24px;border:0;border-radius:6px;background:transparent;color:#fff;
  cursor:pointer;font-size:13px;display:inline-flex;align-items:center;justify-content:center;padding:0}
.pn-toolbar button:hover{background:rgba(255,255,255,.16)}
.pn-toolbar .sep{width:1px;height:16px;background:rgba(255,255,255,.22);margin:0 2px}
.pn-toolbar .chip{width:18px;height:18px;border-radius:4px;border:1px solid rgba(255,255,255,.5)}

.pn-dialog-mask{position:fixed;inset:0;z-index:3000;background:rgba(15,18,22,.42);
  display:flex;align-items:center;justify-content:center;padding:24px}
.pn-viewer-mask{position:fixed;inset:0;z-index:2900;background:rgba(10,13,17,.62);
  display:flex;align-items:center;justify-content:center;padding:32px}
.pn-viewer{width:min(860px,94vw);height:min(76vh,760px);display:flex;flex-direction:column;
  border-radius:14px;overflow:hidden;background:#fff;color:#1f2328;
  box-shadow:0 28px 70px rgba(0,0,0,.4)}
.pn-viewer-head{flex:0 0 auto;display:flex;align-items:center;gap:8px;padding:10px 12px;
  border-bottom:1px solid rgba(0,0,0,.12);background:#fff}
.pn-viewer-title{font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pn-viewer-body{flex:1 1 auto;min-height:0;overflow:auto;padding:14px 16px;background:#f7f8fa}
.pn-viewer-text{margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  font-size:12.5px;line-height:1.65;white-space:pre-wrap;word-break:break-word}
.pn-viewer-img{display:block;margin:0 auto;max-width:100%;height:auto;border-radius:8px}
.pn-viewer-tip{padding:24px;text-align:center;font-size:12.5px;opacity:.6}
.pn-viewer .pn-btn{color:#1f2328;border-color:rgba(0,0,0,.14);background:#fff}
.pn-viewer .pn-btn:hover{background:rgba(0,0,0,.06)}
.pn-dialog{width:min(420px,92vw);border-radius:14px;padding:18px;
  background:#fff;color:#1f2328;box-shadow:0 24px 60px rgba(0,0,0,.3)}
.pn-dialog h3{margin:0 0 14px;font-size:15px;font-weight:600;color:#1f2328}
.pn-dialog input{width:100%;box-sizing:border-box;height:36px;padding:0 10px;border-radius:8px;
  border:1px solid rgba(0,0,0,.22);background:#fff;color:#1f2328;font:inherit;font-size:13px}
.pn-dialog input::placeholder{color:rgba(31,35,40,.46)}
.pn-dialog input:focus{outline:2px solid #2f7cf6;outline-offset:-1px}
.pn-dialog-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}
.pn-dialog .pn-btn{color:#1f2328;border-color:rgba(0,0,0,.16);background:#fff}
.pn-dialog .pn-btn:hover{background:rgba(0,0,0,.06)}

.pn-toast{position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:3200;
  padding:8px 14px;border-radius:9px;background:rgba(24,28,34,.92);color:#fff;font-size:13px;
  box-shadow:0 8px 24px rgba(0,0,0,.26);pointer-events:none}
.pn-zoom{position:absolute;right:14px;bottom:14px;z-index:50;display:flex;align-items:center;gap:4px;
  padding:4px;border-radius:9px;background:var(--dsw-alias-bg-elevated,rgba(255,255,255,.94));
  border:1px solid var(--dsw-alias-border-subtle,rgba(0,0,0,.12));box-shadow:0 4px 14px rgba(0,0,0,.08)}
.pn-zoom span{font-size:12px;min-width:42px;text-align:center;color:var(--dsw-alias-text-tertiary,#6b7280)}
.pn-hint{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:1;
  text-align:center;color:var(--dsw-alias-text-tertiary,#94a0ad);font-size:13px;line-height:2;pointer-events:none}
.pn-hint kbd{font:inherit;font-size:12px;padding:1px 5px;border-radius:4px;border:1px solid rgba(0,0,0,.14);background:rgba(0,0,0,.04)}

/* Right-hand dock: shares the frame with the conversation instead of replacing it. */
.pn-dock{position:fixed;right:0;top:0;bottom:0;z-index:60;display:flex;flex-direction:column;
  pointer-events:auto;color:#1f2328;font-family:inherit;font-size:inherit;
  background:rgba(247,248,250,.99);
  border-left:1px solid rgba(0,0,0,.12);box-shadow:-10px 0 34px rgba(0,0,0,.26)}
.pn-dock-grip{position:absolute;left:-4px;top:0;bottom:0;width:9px;cursor:col-resize;z-index:3}
.pn-dock-grip:hover{background:rgba(47,124,246,.28)}
.pn-dock-head{flex:0 0 auto;display:flex;align-items:center;gap:6px;padding:6px 10px;
  border-bottom:1px solid rgba(0,0,0,.1);min-height:38px}
.pn-dock-title{font-weight:600;font-size:13px;margin-right:auto}
.pn-dock-body{flex:1 1 auto;min-height:0;position:relative;overflow:hidden}
.pn-ball{position:fixed;z-index:80;width:46px;height:46px;border-radius:50%;
  display:flex;align-items:center;justify-content:center;pointer-events:auto;cursor:grab;
  color:#1f2328;background:rgba(249,250,252,.97);
  border:1px solid rgba(0,0,0,.14);box-shadow:0 8px 24px rgba(0,0,0,.32);
  transition:transform .14s ease, box-shadow .14s ease}
.pn-ball:hover{transform:scale(1.07);box-shadow:0 10px 30px rgba(0,0,0,.4)}
.pn-ball:active{cursor:grabbing;transform:scale(.98)}
@media (prefers-color-scheme:dark){
  .pn-root{background:rgba(18,20,24,.84);color:#e7e9ec}
  .pn-title,.pn-name,.pn-pcard h3,.pn-dock-title{color:#eef1f5}
  .pn-pcard{background:rgba(32,35,40,.9);border-color:rgba(255,255,255,.13)}
  .pn-pcard:hover{border-color:#2f7cf6}
  .pn-zoom{background:rgba(32,35,40,.94)}
  .pn-hint{color:rgba(230,234,240,.6)}
  .pn-canvas{background-image:radial-gradient(circle,rgba(255,255,255,.14) 1px,transparent 1px)}
  .pn-dock{background:rgba(18,20,24,.96);color:#e7e9ec;border-left-color:rgba(255,255,255,.14)}
  .pn-dock-head{border-bottom-color:rgba(255,255,255,.12)}
}
`;

    // ── shared runtime bits ─────────────────────────────────────────────────
    let pluginCtx = null;

    // Floating ball: one module-level flag shared by the sidebar entry, the
    // canvas toolbar and the floating widget. Three states — off / ball / open.
    // The ball is resident by default: it shows up as soon as the plugin loads.
    const DOCK_MODE_KEY = 'pn:dock-mode';
    const DOCK_WIDTH_KEY = 'pn:dock-width';
    const BALL_POS_KEY = 'pn:ball-pos';
    const HIDDEN_KEY = 'pn:ball-hidden';
    const dockListeners = new Set();
    const dockState = { mode: 'ball', fullscreen: false };
    try {
      if (localStorage.getItem(HIDDEN_KEY) === '1') dockState.mode = 'off';
      else {
        const saved = localStorage.getItem(DOCK_MODE_KEY);
        if (saved === 'ball' || saved === 'open') dockState.mode = saved;
        else if (localStorage.getItem('pn:dock-open') === '1') dockState.mode = 'open';
        else dockState.mode = 'ball';
      }
    } catch { dockState.mode = 'ball'; }

    function notifyDock() {
      for (const fn of dockListeners) {
        try { fn(dockState.mode, dockState.fullscreen); } catch { /* a dead listener must not break the rest */ }
      }
    }

    function setDockMode(next, remember = true) {
      const value = next === 'ball' || next === 'open' ? next : 'off';
      if (dockState.mode === value) return;
      dockState.mode = value;
      if (!remember) { notifyDock(); return; }
      try {
        if (value === 'off') {
          localStorage.setItem(HIDDEN_KEY, '1');
          localStorage.removeItem(DOCK_MODE_KEY);
          localStorage.removeItem('pn:dock-open');
        } else {
          localStorage.removeItem(HIDDEN_KEY);
          localStorage.setItem(DOCK_MODE_KEY, value);
        }
      } catch { /* ignore */ }
      notifyDock();
    }

    function ballWasHidden() {
      try { return localStorage.getItem(HIDDEN_KEY) === '1'; } catch { return false; }
    }

    // The full-screen panel owns the frame; the ball steps aside without
    // counting as "hidden", so it comes back when the user leaves the panel.
    function setDockFullscreen(next) {
      const value = !!next;
      if (dockState.fullscreen === value) return;
      dockState.fullscreen = value;
      notifyDock();
    }

    function useDockMode() {
      const [mode, setMode] = useState(dockState.mode);
      const [fullscreen, setFullscreen] = useState(dockState.fullscreen);
      useEffect(() => {
        const fn = (value, fs) => {
          setMode(value);
          setFullscreen(!!fs);
        };
        dockListeners.add(fn);
        fn(dockState.mode, dockState.fullscreen);
        return () => { dockListeners.delete(fn); };
      }, []);
      return { mode, fullscreen };
    }

    function dockToSide() {
      setDockMode('open');
      try {
        const layout = pluginCtx && pluginCtx.get ? pluginCtx.get('layout') : null;
        if (layout) layout.selectPanel(null);
      } catch { /* ignore */ }
    }

    function goConversation() {
      try {
        const layout = pluginCtx && pluginCtx.get ? pluginCtx.get('layout') : null;
        if (layout && typeof layout.selectPanel === 'function') layout.selectPanel('conversation');
      } catch {
        // Older/newer host without the layout action: the copy still happened.
      }
    }

    // ── icons ───────────────────────────────────────────────────────────────
    function PanelIcon({ size }) {
      const s = size || 16;
      return h('svg', {
        width: s, height: s, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
      },
        h('rect', { x: 2.5, y: 4, width: 8.5, height: 6.5, rx: 2 }),
        h('rect', { x: 13, y: 13.5, width: 8.5, height: 6.5, rx: 2 }),
        h('path', { d: 'M7 10.5c0 4 2.5 5.5 9 5.5' }),
        h('circle', { cx: 7, cy: 13.2, r: 0.9, fill: 'currentColor', stroke: 'none' }),
        h('circle', { cx: 16.6, cy: 13.2, r: 0.9, fill: 'currentColor', stroke: 'none' }),
      );
    }

    // ── dialog ──────────────────────────────────────────────────────────────
    function NameDialog({ open, title, initial, confirmText, placeholder, onCancel, onConfirm }) {
      const [value, setValue] = useState(initial || '');
      const inputRef = useRef(null);
      useEffect(() => {
        if (open) {
          setValue(initial || '');
          const timer = setTimeout(() => {
            if (inputRef.current) {
              inputRef.current.focus();
              inputRef.current.select();
            }
          }, 30);
          return () => clearTimeout(timer);
        }
        return undefined;
      }, [open, initial]);
      if (!open) return null;
      const submit = () => {
        const name = value.trim();
        if (name === '') return;
        onConfirm(name);
      };
      return h('div', { className: 'pn-dialog-mask', onMouseDown: (e) => { if (e.target === e.currentTarget) onCancel(); } },
        h('div', { className: 'pn-dialog', role: 'dialog', 'aria-modal': 'true' },
          h('h3', null, title),
          h('input', {
            ref: inputRef,
            value,
            onChange: (e) => setValue(e.target.value),
            onKeyDown: (e) => {
              if (e.key === 'Enter') { e.preventDefault(); submit(); }
              if (e.key === 'Escape') { e.preventDefault(); onCancel(); }
            },
            placeholder: placeholder || '项目名称',
          }),
          h('div', { className: 'pn-dialog-actions' },
            h('button', { type: 'button', className: 'pn-btn ghost', onClick: onCancel }, '取消'),
            h('button', { type: 'button', className: 'pn-btn primary', onClick: submit, disabled: value.trim() === '' }, confirmText || '确定'),
          ),
        ),
      );
    }

    // ── text toolbar (bold / highlight) ─────────────────────────────────────
    function TextToolbar({ state, onBold, onMark, onClear }) {
      if (!state) return null;
      return h('div', { className: 'pn-toolbar', style: { left: state.x, top: state.y }, onMouseDown: (e) => e.preventDefault() },
        h('button', { type: 'button', title: '加粗 (Ctrl+B)', onMouseDown: (e) => e.preventDefault(), onClick: onBold }, h('b', null, 'B')),
        h('div', { className: 'sep' }),
        ...MARKS.map((mark) => h('button', {
          key: mark.id,
          type: 'button',
          title: '荧光笔',
          onMouseDown: (e) => e.preventDefault(),
          onClick: () => onMark(mark.id),
        }, h('i', { className: 'chip', style: { background: mark.color } }))),
        h('div', { className: 'sep' }),
        h('button', { type: 'button', title: '清除格式', onMouseDown: (e) => e.preventDefault(), onClick: onClear }, '⌫'),
      );
    }

    function readSelectionState() {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
      const range = sel.getRangeAt(0);
      const body = range.commonAncestorContainer.nodeType === 1
        ? range.commonAncestorContainer.closest && range.commonAncestorContainer.closest('[data-card-body]')
        : range.commonAncestorContainer.parentElement && range.commonAncestorContainer.parentElement.closest('[data-card-body]');
      if (!body) return null;
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return null;
      return {
        cardId: body.getAttribute('data-card-body'),
        x: clamp(rect.left + rect.width / 2 - 92, 8, window.innerWidth - 200),
        y: rect.top < 60 ? rect.bottom + 10 : rect.top - 46,
      };
    }

    function applyBold() {
      try { document.execCommand('bold'); } catch { /* noop */ }
    }

    function applyMark(colorId) {
      const mark = MARK_BY_ID[colorId];
      const sel = window.getSelection();
      if (!mark || !sel || sel.rangeCount === 0 || sel.isCollapsed) return;
      const range = sel.getRangeAt(0);
      if (!range.commonAncestorContainer.parentElement
        && !(range.commonAncestorContainer.closest && range.commonAncestorContainer.closest('[data-card-body]'))) return;
      const node = document.createElement('mark');
      node.setAttribute('data-color', colorId);
      try {
        range.surroundContents(node);
      } catch {
        const fragment = range.extractContents();
        node.appendChild(fragment);
        range.insertNode(node);
      }
      sel.removeAllRanges();
      const next = document.createRange();
      next.selectNodeContents(node);
      sel.addRange(next);
    }

    function applyClear() {
      try { document.execCommand('removeFormat'); } catch { /* noop */ }
    }

    // ── card ────────────────────────────────────────────────────────────────
    const IMG_RE = /\.(png|jpe?g|gif|webp|bmp|avif|svg)$/i;
const TEXT_RE = /\.(md|markdown|txt|json|jsonc|js|mjs|cjs|ts|tsx|jsx|css|scss|less|html|htm|xml|yml|yaml|log|csv|tsv|ini|conf|toml|sh|ps1|bat|py|rs|go|java|c|h|cpp|hpp|sql)$/i;

    function attachmentUrl(docId, stored) {
      return `${API}/attachment?id=${encodeURIComponent(docId)}&stored=${encodeURIComponent(stored)}`;
    }

    const Card = memo(function Card({
      card, docId, epoch, selected, zoom, onPatch, onFocus, onBlur, onMeasure,
      onGrab, onDot, onResizeStart, onContext, onAttach, onAttachClipboard, onOpenAttachment, onOpenWithSystem, onRemoveAttachment, onCopyPath, onCopyFile,
      trayOpen, onToggleTray,
    }) {
      const rootRef = useRef(null);
      const bodyRef = useRef(null);
      const fileRef = useRef(null);
      const color = COLOR_BY_ID[card.color] || CARD_COLORS[0];
      const [attMenu, setAttMenu] = useState(null);
      const [editing, setEditing] = useState(false);
      const [trayOver, setTrayOver] = useState(false);
      const pasteRef = useRef(null);

      useEffect(() => {
        if (!trayOpen) setTrayOver(false);
      }, [trayOpen]);

      useLayoutEffect(() => {
        if (!editing) return;
        const el = bodyRef.current;
        if (!el) return;
        if (document.activeElement === el) return;
        el.focus();
        const sel = window.getSelection();
        if (!sel) return;
        const range = document.createRange();
        range.selectNodeContents(el);
        range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);
      }, [editing]);

      useEffect(() => {
        if (!attMenu) return undefined;
        const close = () => setAttMenu(null);
        window.addEventListener('mousedown', close);
        return () => window.removeEventListener('mousedown', close);
      }, [attMenu]);

      useLayoutEffect(() => {
        const el = bodyRef.current;
        if (el && el.innerHTML !== card.html) el.innerHTML = card.html;
        // epoch bumps on load/undo so external rewrites replace stale editor content.
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [epoch, card.id]);

      useLayoutEffect(() => {
        const el = rootRef.current;
        if (!el) return undefined;
        onMeasure(card.id, el.offsetHeight);
        if (typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(() => onMeasure(card.id, el.offsetHeight));
        observer.observe(el);
        return () => observer.disconnect();
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [card.id]);

      const dots = [
        { side: 'left', style: { left: -5, top: '50%', transform: 'translateY(-50%)' } },
        { side: 'right', style: { right: -5, top: '50%', transform: 'translateY(-50%)' } },
        { side: 'top', style: { top: -5, left: '50%', transform: 'translateX(-50%)' } },
        { side: 'bottom', style: { bottom: -5, left: '50%', transform: 'translateX(-50%)' } },
      ];

      const attachFiles = card.attachments || [];
      const images = attachFiles.filter((f) => IMG_RE.test(f.name));
      const others = attachFiles.filter((f) => !IMG_RE.test(f.name));

      const openAttMenu = (e, file) => {
        e.preventDefault();
        e.stopPropagation();
        setAttMenu({
          x: Math.max(8, Math.min(e.clientX, window.innerWidth - 200)),
          y: Math.max(8, Math.min(e.clientY, window.innerHeight - 140)),
          file,
        });
      };

      const removeButton = (file) => h('span', {
        className: 'pn-attach-x',
        title: '删除附件',
        onMouseDown: (e) => e.stopPropagation(),
        onClick: (e) => { e.stopPropagation(); onRemoveAttachment(card.id, file); },
      }, '×');

      function renderAttachments() {
        const out = [];
        if (images.length > 0) {
          out.push(h('div', { key: 'thumbs', className: 'pn-thumb-wrap' }, ...images.map((file) => h('div', {
            key: file.stored,
            className: 'pn-thumb',
            title: file.name,
            onClick: (e) => { e.stopPropagation(); onOpenAttachment(card.id, file); },
            onContextMenu: (e) => openAttMenu(e, file),
          },
            h('img', { src: attachmentUrl(docId, file.stored), alt: file.name, draggable: false }),
            removeButton(file),
          ))));
        }
        if (others.length > 0) {
          out.push(h('div', { key: 'files', className: 'pn-attach' }, ...others.map((file) => h('div', {
            key: file.stored,
            className: 'pn-attach-item',
            title: file.name,
            onClick: (e) => { e.stopPropagation(); onOpenAttachment(card.id, file); },
            onContextMenu: (e) => openAttMenu(e, file),
          },
            h('span', null, file.name),
            removeButton(file),
          ))));
        }
        return out;
      }

      const attachMenuEl = attMenu ? h('div', {
        className: 'pn-menu',
        style: { left: attMenu.x, top: attMenu.y, minWidth: 150 },
        onMouseDown: (e) => e.stopPropagation(),
      },
        h('div', {
          className: 'pn-menu-item',
          onClick: () => { const file = attMenu.file; setAttMenu(null); onCopyFile(card.id, file); },
        }, '⎘ 复制文件'),
        h('div', {
          className: 'pn-menu-item',
          onClick: () => { const file = attMenu.file; setAttMenu(null); onCopyPath(card.id, file); },
        }, '⧉ 复制文件路径'),
        h('div', {
          className: 'pn-menu-item',
          onClick: () => { const file = attMenu.file; setAttMenu(null); onOpenAttachment(card.id, file); },
        }, '👁 预览 / 打开'),
        h('div', {
          className: 'pn-menu-item',
          onClick: () => { const file = attMenu.file; setAttMenu(null); onOpenWithSystem(card.id, file); },
        }, '↗ 用系统程序打开'),
        h('div', { className: 'pn-menu-sep' }),
        h('div', {
          className: 'pn-menu-item danger',
          onClick: () => { const file = attMenu.file; setAttMenu(null); onRemoveAttachment(card.id, file); },
        }, '✕ 删除附件'),
      ) : null;

      return h('div', {
        ref: rootRef,
        className: 'pn-card' + (selected ? ' selected' : ''),
        'data-card-id': card.id,
        style: {
          left: card.x,
          top: card.y,
          width: card.w,
          minHeight: card.h || MIN_H,
          background: color.bg,
          borderColor: color.line,
          color: color.text || CARD_TEXT,
        },
        onMouseDown: (e) => {
          if (e.button !== 0) return;
          if (e.target.closest('[data-card-body]') && !e.altKey) return;
          if (e.target.closest('.pn-dot') || e.target.closest('.pn-resize')) return;
          if (e.target.closest('button')) return;
          if (e.target.closest('.pn-attach-tray')) return;
          if (e.target.closest('.pn-card-head') && bodyRef.current && document.activeElement === bodyRef.current) bodyRef.current.blur();
          onGrab(e, card.id);
        },
        onContextMenu: (e) => {
          e.preventDefault();
          e.stopPropagation();
          onContext(e, card.id);
        },
      },
        h('div', { className: 'pn-card-head' },
          h('div', { className: 'pn-card-tools' },
            h('button', {
              type: 'button',
              className: 'pn-mini' + (card.starred ? ' on' : ''),
              title: card.starred ? '取消收藏' : '收藏',
              onMouseDown: (e) => e.stopPropagation(),
              onClick: (e) => { e.stopPropagation(); onPatch(card.id, { starred: !card.starred }); },
            }, card.starred ? '★' : '☆'),
            h('button', {
              type: 'button',
              className: 'pn-mini',
              title: '复制卡片内容',
              onMouseDown: (e) => e.stopPropagation(),
              onClick: (e) => {
                e.stopPropagation();
                const text = plainText(card.html);
                copyText(text);
              },
            }, '⧉'),
            h('button', {
              type: 'button',
              className: 'pn-mini' + (trayOpen ? ' tray-on' : ''),
              title: trayOpen ? '收起附件区' : '添加附件',
              'aria-expanded': trayOpen ? 'true' : 'false',
              onMouseDown: (e) => e.stopPropagation(),
              onClick: (e) => { e.stopPropagation(); onToggleTray(card.id); },
            }, '📎'),
          ),
          h('input', {
            ref: fileRef,
            type: 'file',
            multiple: true,
            style: { display: 'none' },
            onChange: (e) => {
              const files = Array.from(e.target.files || []);
              e.target.value = '';
              if (files.length > 0) onAttach(card.id, files);
            },
          }),
        ),
        h('div', {
          ref: bodyRef,
          className: 'pn-card-body',
          contentEditable: editing,
          suppressContentEditableWarning: true,
          'data-card-body': card.id,
          style: { fontSize: '1em' },
          onMouseDown: (e) => {
            if (e.button !== 0) return;
            if (editing) return;
            onFocus(card.id);
            setEditing(true);
          },
          onBlur: () => {
            setEditing(false);
            onBlur(card.id);
          },
          onInput: () => {
            if (bodyRef.current) onPatch(card.id, { html: sanitizeHtml(bodyRef.current.innerHTML) }, { history: false });
          },
          onPaste: (e) => {
            // 先看剪贴板里有没有文件：有就当成附件，别把事件吞掉当空文本。
            const files = filesFromDataTransfer(e.clipboardData);
            if (files.length > 0) {
              e.preventDefault();
              e.stopPropagation();
              onAttach(card.id, files);
              return;
            }
            const types = Array.from((e.clipboardData && e.clipboardData.types) || []);
            if (types.indexOf('Files') >= 0) {
              // Explorer 里复制的文件在这里通常拿不到 File 对象，交给宿主读真实路径。
              e.preventDefault();
              e.stopPropagation();
              onAttachClipboard(card.id);
              return;
            }
            e.preventDefault();
            const text = (e.clipboardData && e.clipboardData.getData('text/plain')) || '';
            try { document.execCommand('insertText', false, text); } catch { /* noop */ }
          },
          onKeyDown: (e) => {
            if (e.key === 'Escape') { e.preventDefault(); bodyRef.current && bodyRef.current.blur(); }
          },
        }),
        ...renderAttachments(),
        trayOpen ? h('div', {
          className: 'pn-attach-tray' + (trayOver ? ' is-over' : ''),
          onMouseDown: (e) => e.stopPropagation(),
          onDragEnter: (e) => {
            if (!e.dataTransfer || Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') < 0) return;
            e.preventDefault();
            e.stopPropagation();
            setTrayOver(true);
          },
          onDragOver: (e) => {
            if (!e.dataTransfer || Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') < 0) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'copy';
            setTrayOver(true);
          },
          onDragLeave: (e) => {
            e.stopPropagation();
            if (e.currentTarget.contains(e.relatedTarget)) return;
            setTrayOver(false);
          },
          onDrop: (e) => {
            e.preventDefault();
            e.stopPropagation();
            setTrayOver(false);
            const files = filesFromDataTransfer(e.dataTransfer);
            if (files.length) onAttach(card.id, files);
          },
        },
          h('div', {
            ref: pasteRef,
            className: 'pn-paste-well',
            tabIndex: 0,
            'data-pn-paste': '',
            role: 'textbox',
            'aria-label': '点这里，再 Ctrl+V 粘贴文件',
            // 必须是可编辑宿主，浏览器才会把真实的 Ctrl+V 派发到这里；
            // 打进来的字由 onInput 立刻抹掉，所以它仍然「只能粘、不能打」。
            contentEditable: true,
            suppressContentEditableWarning: true,
            onMouseDown: (e) => e.stopPropagation(),
            onClick: (e) => { e.stopPropagation(); if (pasteRef.current) pasteRef.current.focus(); },
            onInput: (e) => {
              // 手打或输入法塞进来的字一律清空：这个框只收粘贴。
              // 提示文案是 contentEditable=false 的固定子节点，清不掉。
              const el = e.currentTarget;
              if (!el) return;
              for (const node of Array.from(el.childNodes)) {
                if (node.nodeType !== 1 || node.getAttribute('data-paste-hint') == null) el.removeChild(node);
              }
            },
            onPaste: (e) => {
              e.preventDefault();
              e.stopPropagation();
              const files = filesFromDataTransfer(e.clipboardData);
              if (files.length) {
                onAttach(card.id, files);
                return;
              }
              // Explorer 复制的文件常常只有 `Files` 标记、没有 File 对象，让宿主读真实路径。
              const types = Array.from((e.clipboardData && e.clipboardData.types) || []);
              if (types.indexOf('Files') >= 0) onAttachClipboard(card.id);
            },
            onKeyDown: (e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                onToggleTray(card.id);
                return;
              }
              // 除了 Ctrl/Cmd 组合（粘贴、复制），其它按键一律拦下。
              if (!(e.ctrlKey || e.metaKey)) e.preventDefault();
            },
          }, h('span', { 'data-paste-hint': '', contentEditable: false }, '点这里，再 Ctrl+V 粘贴')),
          h('button', {
            type: 'button',
            className: 'pn-file-pick',
            onMouseDown: (e) => e.stopPropagation(),
            onClick: (e) => { e.stopPropagation(); if (fileRef.current) fileRef.current.click(); },
          }, '进入文件管理器选取'),
        ) : null,
        ...dots.map((dot) => h('div', {
          key: dot.side,
          className: 'pn-dot',
          style: dot.style,
          title: '拖出连线',
          onMouseDown: (e) => { e.stopPropagation(); onDot(e, card.id, dot.side); },
        })),
        h('div', {
          className: 'pn-resize',
          title: '拖动调整大小',
          onMouseDown: (e) => { e.stopPropagation(); onResizeStart(e, card.id); },
        }),
        attachMenuEl,
      );
    });

    function copyText(text) {
      const value = String(text || '');
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(value).catch(() => fallbackCopy(value));
        return;
      }
      fallbackCopy(value);
    }

    function fallbackCopy(value) {
      try {
        const area = document.createElement('textarea');
        area.value = value;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        document.body.removeChild(area);
      } catch {
        // Nothing else to try.
      }
    }

    // Opens the OS file picker and resolves with the chosen File (null if cancelled).
    function pickFile(accept) {
      return new Promise((resolve) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = accept || '';
        input.style.position = 'fixed';
        input.style.left = '-9999px';
        document.body.appendChild(input);
        const done = (file) => {
          if (input.parentNode) input.parentNode.removeChild(input);
          resolve(file || null);
        };
        input.addEventListener('change', () => done(input.files && input.files[0]), { once: true });
        input.addEventListener('cancel', () => done(null), { once: true });
        input.click();
      });
    }

    // ── canvas ──────────────────────────────────────────────────────────────
    function Canvas({ doc, epoch, onDoc, onBack, onExport, onDock, autoFit, toast }) {
      const surfaceRef = useRef(null);
      const worldRef = useRef(null);
      // Was the notes panel the last thing the user touched? Drives whether
      // global shortcuts belong to us or to the surrounding app.
      const insideRef = useRef(true);
      const [view, setView] = useState(doc.viewport || { x: 0, y: 0, zoom: 1 });
      const viewRef = useRef(view);
      const [selection, setSelection] = useState([]);
      const [heights, setHeights] = useState(() => new Map());
      const heightsRef = useRef(heights);
      const [linking, setLinking] = useState(null);
      const linkingRef = useRef(null);
      const [menu, setMenu] = useState(null);
      const [groupDialog, setGroupDialog] = useState(null);
      const [groupMenu, setGroupMenu] = useState(null);
      const [exportMenu, setExportMenu] = useState(null);
      const [viewer, setViewer] = useState(null);
      const [toolbar, setToolbar] = useState(null);
      const [spaceDown, setSpaceDown] = useState(false);
      const [marquee, setMarquee] = useState(null);
      const [cutTrace, setCutTrace] = useState(null);
      const [cutPreview, setCutPreview] = useState(null);
      const [selectedLink, setSelectedLink] = useState(null);
      const [linkMenu, setLinkMenu] = useState(null);
      const [attachTray, setAttachTray] = useState(null);
      const [savedLabel, setSavedLabel] = useState('');
      const cardEls = useRef(new Map());
      const pendingCutRef = useRef(null);
      const dragRef = useRef(null);
      const panRef = useRef(null);
      const docRef = useRef(doc);

      docRef.current = doc;
      viewRef.current = view;
      heightsRef.current = heights;
      linkingRef.current = linking;

      // Keep the viewport on the doc without spamming history while panning.
      const commitView = useCallback((next) => {
        setView(next);
        viewRef.current = next;
      }, []);

      const persistView = useCallback(() => {
        const current = docRef.current;
        const v = viewRef.current;
        if (!current) return;
        if (current.viewport && current.viewport.x === v.x && current.viewport.y === v.y && current.viewport.zoom === v.zoom) return;
        onDoc({ ...current, viewport: { ...v } }, { history: false });
      }, [onDoc]);

      // ── doc mutations ──
      const patchCard = useCallback((id, patch, options) => {
        const current = docRef.current;
        const cards = current.cards.map((card) => (card.id === id ? { ...card, ...patch } : card));
        onDoc({ ...current, cards }, options || {});
      }, [onDoc]);

      // Bold / highlight are DOM edits done by execCommand and range surgery, which
      // never fire an `input` event — so the edited HTML must be read back by hand.
      const commitBody = useCallback((cardId) => {
        const el = document.querySelector(`[data-card-body="${cardId}"]`);
        if (!el) return;
        patchCard(cardId, { html: sanitizeHtml(el.innerHTML) }, { history: false });
      }, [patchCard]);

      const addCardAt = useCallback((worldX, worldY) => {
        const current = docRef.current;
        const id = uid('c');
        const card = {
          id,
          x: Math.round(worldX - 90),
          y: Math.round(worldY - 40),
          w: 300,
          h: 140,
          color: CARD_COLORS[0].id,
          html: '',
          starred: false,
          attachments: [],
        };
        onDoc({ ...current, cards: [...current.cards, card] });
        setSelection([id]);
        return id;
      }, [onDoc]);

      // ── copy / paste ──
      // One clipboard for everything the canvas holds: cards, the links between
      // them, and any group that fully contains the copied cards. Pasting remaps
      // ids and drops the block under the pointer so it lands where you aim.
      const clipRef = useRef(null);
      const pointerWorldRef = useRef(null);

      const copySelection = useCallback((overrideIds) => {
        const current = docRef.current;
        const ids = new Set(Array.isArray(overrideIds) && overrideIds.length ? overrideIds : selection);
        if (!ids.size) return;
        const cards = current.cards.filter((card) => ids.has(card.id)).map((card) => clone(card));
        const groups = current.groups
          .filter((group) => group.cardIds.length > 0 && group.cardIds.every((id) => ids.has(id)))
          .map((group) => ({ ...clone(group), cardIds: [...group.cardIds] }));
        const links = current.links
          .filter((link) => ids.has(link.from) && ids.has(link.to))
          .map((link) => clone(link));
        clipRef.current = { cards, groups, links };
        toast(`已复制 ${cards.length} 张卡片${groups.length ? ` · ${groups.length} 个组` : ''}${links.length ? ` · ${links.length} 条连线` : ''}`);
      }, [selection, toast]);

      const pasteClipboard = useCallback(() => {
        const clip = clipRef.current;
        if (!clip || !clip.cards.length) {
          toast('剪贴板是空的：先选中卡片按 Ctrl+C');
          return;
        }
        const current = docRef.current;
        const idMap = new Map();
        for (const card of clip.cards) idMap.set(card.id, uid('c'));
        const minX = Math.min(...clip.cards.map((card) => card.x));
        const minY = Math.min(...clip.cards.map((card) => card.y));
        const pointer = pointerWorldRef.current;
        const anchor = pointer ? { x: pointer.x, y: pointer.y } : { x: minX + 36, y: minY + 36 };
        const dx = Math.round(anchor.x - minX);
        const dy = Math.round(anchor.y - minY);
        const cards = clip.cards.map((card) => ({
          ...clone(card),
          id: idMap.get(card.id),
          x: card.x + dx,
          y: card.y + dy,
          attachments: (card.attachments || []).map((file) => ({ ...file })),
        }));
        const groups = (clip.groups || []).map((group) => {
          const next = { ...clone(group), id: uid('g'), cardIds: group.cardIds.map((id) => idMap.get(id)).filter(Boolean) };
          if (Number.isFinite(next.x)) next.x += dx;
          if (Number.isFinite(next.y)) next.y += dy;
          return next;
        });
        const links = (clip.links || [])
          .map((link) => ({ ...clone(link), id: uid('l'), from: idMap.get(link.from), to: idMap.get(link.to) }))
          .filter((link) => link.from && link.to);
        onDoc({
          ...current,
          cards: [...current.cards, ...cards],
          groups: [...current.groups, ...groups],
          links: [...current.links, ...links],
        });
        setSelection(cards.map((card) => card.id));
        toast(`已粘贴 ${cards.length} 张卡片`);
      }, [onDoc, toast]);

      const removeCards = useCallback((ids) => {
        const current = docRef.current;
        const idSet = new Set(ids);
        const cards = current.cards.filter((card) => !idSet.has(card.id));
        const links = current.links.filter((link) => !idSet.has(link.from) && !idSet.has(link.to));
        const groups = current.groups
          .map((group) => ({ ...group, cardIds: group.cardIds.filter((id) => !idSet.has(id)) }))
          .filter((group) => group.cardIds.length > 0);
        onDoc({ ...current, cards, links, groups });
        setSelection([]);
      }, [onDoc]);

      const createLink = useCallback((fromId, toId) => {
        if (!fromId || !toId || fromId === toId) return;
        const current = docRef.current;
        const exists = current.links.some((link) =>
          (link.from === fromId && link.to === toId) || (link.from === toId && link.to === fromId));
        if (exists) return;
        onDoc({ ...current, links: [...current.links, { id: uid('l'), from: fromId, to: toId, label: '' }] });
      }, [onDoc]);

      const patchLink = useCallback((id, patch, options) => {
        const current = docRef.current;
        onDoc({ ...current, links: current.links.map((link) => (link.id === id ? { ...link, ...patch } : link)) }, options || {});
      }, [onDoc]);

      const removeLink = useCallback((id) => {
        const current = docRef.current;
        onDoc({ ...current, links: current.links.filter((link) => link.id !== id) });
      }, [onDoc]);

      const createGroup = useCallback((title, cardIds) => {
        const current = docRef.current;
        const group = { id: uid('g'), title: title || `组 ${current.groups.length + 1}`, cardIds: [...cardIds] };
        const bounds = groupBoundsOf({ ...group, cardIds }, current.cards, heightsRef.current);
        if (bounds) {
          // Freeze the box at creation time; it only moves/resizes when dragged.
          group.x = Math.round(bounds.x);
          group.y = Math.round(bounds.y);
          group.w = Math.round(bounds.w);
          group.h = Math.round(bounds.h);
        }
        onDoc({ ...current, groups: [...current.groups, group] });
      }, [onDoc]);

      const patchGroupTitle = useCallback((id, title, options) => {
        const current = docRef.current;
        onDoc({
          ...current,
          groups: current.groups.map((group) => (group.id === id ? { ...group, title } : group)),
        }, options || {});
      }, [onDoc]);

      const patchGroupColor = useCallback((id, color) => {
        const current = docRef.current;
        onDoc({
          ...current,
          groups: current.groups.map((group) => (group.id === id ? { ...group, color } : group)),
        });
      }, [onDoc]);

      const removeGroup = useCallback((id) => {
        const current = docRef.current;
        onDoc({ ...current, groups: current.groups.filter((group) => group.id !== id) });
      }, [onDoc]);

      const addAttachment = useCallback(async (cardId, files) => {
        const current = docRef.current;
        const added = [];
        for (const file of files) {
          try {
            const url = `${API}/upload?id=${encodeURIComponent(current.id)}&name=${encodeURIComponent(file.name)}`;
            const response = await fetch(url, { method: 'POST', body: file });
            const payload = await response.json();
            if (payload && payload.ok) added.push(payload.value);
          } catch {
            // Skip a single failed upload; the rest still attach.
          }
        }
        if (added.length === 0) {
          toast('附件上传失败');
          return;
        }
        const latest = docRef.current;
        onDoc({
          ...latest,
          cards: latest.cards.map((card) => (card.id === cardId
            ? { ...card, attachments: [...(card.attachments || []), ...added] }
            : card)),
        });
      }, [onDoc, toast]);

      // 资源管理器里 Ctrl+C 复制文件时，浏览器常常只给一个 `Files` 类型标记、
      // 不给真正的 File 对象，网页侧拿不到内容。这时让宿主去读 Windows 剪贴板里
      // 的 CF_HDROP 路径，直接拷进附件目录。
      const addClipboardAttachments = useCallback(async (cardId) => {
        let value;
        try {
          value = await api('clipboard-files', { id: docRef.current.id });
        } catch {
          toast('读不到剪贴板里的文件');
          return false;
        }
        const added = (value && value.added) || [];
        if (added.length === 0) return false;
        const latest = docRef.current;
        onDoc({
          ...latest,
          cards: latest.cards.map((card) => (card.id === cardId
            ? { ...card, attachments: [...(card.attachments || []), ...added] }
            : card)),
        });
        return true;
      }, [onDoc, toast]);

      const openAttachment = useCallback(async (cardId, file) => {
        const doc = docRef.current;
        const label = file.name || file.stored || '';
        if (IMG_RE.test(file.stored) || IMG_RE.test(label)) {
          setViewer({ kind: 'image', name: label, url: attachmentUrl(doc.id, file.stored) });
          return;
        }
        if (TEXT_RE.test(file.stored) || TEXT_RE.test(label)) {
          setViewer({ kind: 'text', name: label, loading: true });
          try {
            const value = await api('attachment-text', { id: doc.id, stored: file.stored });
            setViewer((prev) => (prev && prev.name === label
              ? { kind: 'text', name: label, text: (value && value.text) || '', truncated: !!(value && value.truncated) }
              : prev));
          } catch {
            setViewer(null);
            toast('读不出这个文件的内容');
          }
          return;
        }
        try {
          await api('open', { id: doc.id, stored: file.stored });
        } catch {
          toast('打不开这个附件');
        }
      }, [toast]);

      const openWithSystem = useCallback(async (cardId, file) => {
        try {
          await api('open', { id: docRef.current.id, stored: file.stored });
        } catch {
          toast('打不开这个附件');
        }
      }, [toast]);

      const copyAttachFile = useCallback(async (cardId, file) => {
        try {
          await api('copy-file', { id: docRef.current.id, stored: file.stored });
          toast('文件已复制，去文件夹里 Ctrl+V');
        } catch {
          toast('复制文件失败');
        }
      }, [toast]);

      const copyAttachPath = useCallback(async (cardId, file) => {
        try {
          const value = await api('attach-path', { id: docRef.current.id, stored: file.stored });
          if (value && value.path) {
            copyText(value.path);
            toast('路径已复制');
          } else {
            toast('拿不到这个文件的路径');
          }
        } catch {
          toast('拿不到这个文件的路径');
        }
      }, [toast]);

      const removeAttachment = useCallback(async (cardId, file) => {
        try {
          await api('remove-attachment', { id: docRef.current.id, stored: file.stored });
        } catch {
          // Even if the file is already gone, drop the card entry below.
        }
        const latest = docRef.current;
        onDoc({
          ...latest,
          cards: latest.cards.map((card) => (card.id === cardId
            ? { ...card, attachments: (card.attachments || []).filter((item) => item.stored !== file.stored) }
            : card)),
        });
        toast('已解除绑定：项目里的副本删掉了，你的原文件没动');
      }, [onDoc, toast]);

      // ── measuring ──
      const onMeasure = useCallback((id, height) => {
        setHeights((prev) => {
          const known = prev.get(id);
          if (known !== undefined && Math.abs(known - height) < 1) return prev;
          const next = new Map(prev);
          next.set(id, height);
          heightsRef.current = next;
          return next;
        });
      }, []);

      // ── world/screen ──
      const screenToWorld = useCallback((clientX, clientY) => {
        const surface = surfaceRef.current;
        if (!surface) return { x: 0, y: 0 };
        const rect = surface.getBoundingClientRect();
        const v = viewRef.current;
        return {
          x: (clientX - rect.left - v.x) / v.zoom,
          y: (clientY - rect.top - v.y) / v.zoom,
        };
      }, []);

      // ── drag card ──
      const beginCardDrag = useCallback((event, cardId) => {
        const multi = event.ctrlKey || event.metaKey || event.shiftKey;
        if (multi) {
          setSelection((prev) => (prev.includes(cardId) ? prev.filter((id) => id !== cardId) : [...prev, cardId]));
          return;
        }
        const current = docRef.current;
        const ids = selection.includes(cardId) ? selection : [cardId];
        if (!selection.includes(cardId)) setSelection([cardId]);
        const originals = ids
          .map((id) => {
            const card = current.cards.find((item) => item.id === id);
            const el = cardEls.current.get(id);
            return card && el ? { id, card, el } : null;
          })
          .filter(Boolean);
        if (originals.length === 0) return;
        const start = { x: event.clientX, y: event.clientY };
        const zoom = viewRef.current.zoom;
        let moved = false;
        dragRef.current = { ids, start, originals, zoom, moved };
        const onMove = (moveEvent) => {
          const state = dragRef.current;
          if (!state) return;
          const dx = (moveEvent.clientX - state.start.x) / state.zoom;
          const dy = (moveEvent.clientY - state.start.y) / state.zoom;
          if (!state.moved && Math.abs(dx) + Math.abs(dy) > 2) {
            state.moved = true;
            for (const item of state.originals) item.el.classList.add('dragging');
          }
          for (const item of state.originals) {
            item.el.style.left = `${item.card.x + dx}px`;
            item.el.style.top = `${item.card.y + dy}px`;
          }
        };
        const onUp = (upEvent) => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          const state = dragRef.current;
          dragRef.current = null;
          if (!state) return;
          for (const item of state.originals) item.el.classList.remove('dragging');
          if (!state.moved) return;
          const dx = Math.round((upEvent.clientX - state.start.x) / state.zoom);
          const dy = Math.round((upEvent.clientY - state.start.y) / state.zoom);
          const latest = docRef.current;
          const moved = new Set(state.ids);
          const cards = latest.cards.map((card) => (moved.has(card.id) ? { ...card, x: card.x + dx, y: card.y + dy } : card));
          const next = { ...latest, cards };

          // Group membership follows the drop: entering a group joins it, Alt-dragging out leaves it.
          if (state.ids.length === 1) {
            const id = state.ids[0];
            const card = cards.find((item) => item.id === id);
            if (card) {
              const height = cardHeight(card, heightsRef.current);
              const center = { x: card.x + card.w / 2, y: card.y + height / 2 };
              const groups = latest.groups.map((group) => {
                const bounds = groupBoundsOf(group, cards, heightsRef.current);
                const inside = bounds && center.x >= bounds.x && center.x <= bounds.x + bounds.w
                  && center.y >= bounds.y && center.y <= bounds.y + bounds.h;
                const member = group.cardIds.includes(id);
                if (upEvent.altKey) {
                  return member ? { ...group, cardIds: group.cardIds.filter((item) => item !== id) } : group;
                }
                if (inside && !member) return { ...group, cardIds: [...group.cardIds, id] };
                return group;
              }).filter((group) => group.cardIds.length > 0);
              next.groups = groups;
            }
          }
          onDoc(next);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      }, [doc, onDoc, selection]);

      // ── resize card ──
      const beginResize = useCallback((event, cardId) => {
        event.preventDefault();
        event.stopPropagation();
        const card = docRef.current.cards.find((item) => item.id === cardId);
        if (!card) return;
        const start = { x: event.clientX, y: event.clientY, w: card.w, h: card.h || MIN_H };
        const zoom = viewRef.current.zoom;
        const el = cardEls.current.get(cardId);
        const onMove = (moveEvent) => {
          const dw = (moveEvent.clientX - start.x) / zoom;
          const dh = (moveEvent.clientY - start.y) / zoom;
          const w = clamp(Math.round(start.w + dw), MIN_W, MAX_W);
          const height = Math.max(MIN_H, Math.round(start.h + dh));
          if (el) {
            el.style.width = `${w}px`;
            el.style.minHeight = `${height}px`;
          }
        };
        const onUp = (upEvent) => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          const dw = (upEvent.clientX - start.x) / zoom;
          const dh = (upEvent.clientY - start.y) / zoom;
          const w = clamp(Math.round(start.w + dw), MIN_W, MAX_W);
          const height = Math.max(MIN_H, Math.round(start.h + dh));
          const latest = docRef.current;
          onDoc({
            ...latest,
            cards: latest.cards.map((item) => (item.id === cardId ? { ...item, w, h: height } : item)),
          });
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      }, [onDoc]);

      // ── link drag ──
      const beginLink = useCallback((event, cardId, side) => {
        event.preventDefault();
        event.stopPropagation();
        const card = docRef.current.cards.find((item) => item.id === cardId);
        if (!card) return;
        const height = cardHeight(card, heightsRef.current);
        const start = anchorOf(card, height, side);
        setLinking({ from: cardId, side, start, point: start });
        const onMove = (moveEvent) => {
          const point = screenToWorld(moveEvent.clientX, moveEvent.clientY);
          setLinking((prev) => (prev ? { ...prev, point } : prev));
        };
        const onUp = (upEvent) => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          setLinking(null);
          const el = document.elementFromPoint(upEvent.clientX, upEvent.clientY);
          const target = el && el.closest ? el.closest('[data-card-id]') : null;
          if (!target) return;
          const targetId = target.getAttribute('data-card-id');
          if (targetId && targetId !== cardId) createLink(cardId, targetId);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      }, [createLink, screenToWorld]);

      // ── pan / zoom ──
      useEffect(() => {
        const surface = surfaceRef.current;
        if (!surface) return undefined;
        const onWheel = (event) => {
          const target = event.target;
          const body = target && target.closest ? target.closest('.pn-card-body') : null;
          if (body && body.scrollHeight > body.clientHeight + 2) return;
          const label = target && target.closest ? target.closest('.pn-label') : null;
          if (label) return;
          event.preventDefault();
          const v = viewRef.current;
          const rect = surface.getBoundingClientRect();
          const px = event.clientX - rect.left;
          const py = event.clientY - rect.top;
          const factor = Math.exp(-event.deltaY * (event.ctrlKey || event.metaKey ? 0.0015 : 0.0022));
          const zoom = clamp(v.zoom * factor, 0.25, 2.5);
          const scale = zoom / v.zoom;
          const next = { x: px - (px - v.x) * scale, y: py - (py - v.y) * scale, zoom };
          commitView(next);
          persistView();
        };
        surface.addEventListener('wheel', onWheel, { passive: false });
        return () => surface.removeEventListener('wheel', onWheel);
      }, [commitView]);

      const beginPan = useCallback((event) => {
        if (event.button !== 0 && event.button !== 1) return;
        const v = viewRef.current;
        const start = { x: event.clientX, y: event.clientY, vx: v.x, vy: v.y };
        const onMove = (moveEvent) => {
          commitView({
            x: start.vx + (moveEvent.clientX - start.x),
            y: start.vy + (moveEvent.clientY - start.y),
            zoom: viewRef.current.zoom,
          });
        };
        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          persistView();
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      }, [commitView, persistView]);

      // Space turns the pointer into scissors: draw a line across a card to
      // split it in two, or stroke across a link to cut it.
      useEffect(() => {
        const onKeyDown = (event) => {
          if (event.code === 'Space' && !event.repeat) {
            const active = document.activeElement;
            const rootEl = surfaceRef.current ? surfaceRef.current.closest('.pn-root') : null;
            const ownsKeyboard = !!rootEl && (rootEl.contains(active) || insideRef.current);
            if (!ownsKeyboard) return;
            const typing = !!rootEl && rootEl.contains(active) && isTextField(active);
            if (!typing) {
              event.preventDefault();
              setSpaceDown(true);
            }
          }
        };
        const onKeyUp = (event) => {
          if (event.code === 'Space') setSpaceDown(false);
        };
        // If the window loses focus mid-press, keyup never arrives and the
        // pointer would stay in cut mode.
        const clearSpace = () => setSpaceDown(false);
        window.addEventListener('blur', clearSpace);
        window.addEventListener('keydown', onKeyDown);
        window.addEventListener('keyup', onKeyUp);
        return () => {
          window.removeEventListener('keydown', onKeyDown);
          window.removeEventListener('keyup', onKeyUp);
          window.removeEventListener('blur', clearSpace);
        };
      }, []);

      // Zoom controls helpers.
      const zoomBy = useCallback((factor) => {
        const surface = surfaceRef.current;
        const v = viewRef.current;
        if (!surface) return;
        const rect = surface.getBoundingClientRect();
        const px = rect.width / 2;
        const py = rect.height / 2;
        const zoom = clamp(v.zoom * factor, 0.25, 2.5);
        const scale = zoom / v.zoom;
        commitView({ x: px - (px - v.x) * scale, y: py - (py - v.y) * scale, zoom });
      }, [commitView]);

      const fitToContent = useCallback(() => {
        const surface = surfaceRef.current;
        const current = docRef.current;
        if (!surface || !current) return;
        if (current.cards.length === 0) {
          commitView({ x: surface.clientWidth / 2 - 150, y: surface.clientHeight / 2 - 80, zoom: 1 });
          return;
        }
        let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
        for (const card of current.cards) {
          const height = cardHeight(card, heightsRef.current);
          minX = Math.min(minX, card.x);
          minY = Math.min(minY, card.y);
          maxX = Math.max(maxX, card.x + card.w);
          maxY = Math.max(maxY, card.y + height);
        }
        const pad = 40;
        const zoom = clamp(Math.min(
          (surface.clientWidth - pad * 2) / Math.max(1, maxX - minX),
          (surface.clientHeight - pad * 2) / Math.max(1, maxY - minY),
        ), 0.4, 1.6);
        commitView({
          x: (surface.clientWidth - (maxX - minX) * zoom) / 2 - minX * zoom,
          y: (surface.clientHeight - (maxY - minY) * zoom) / 2 - minY * zoom,
          zoom,
        });
      }, [commitView]);

      useEffect(() => {
        if (!autoFit) return undefined;
        // Frame the project the first time it opens in the dock only — after
        // that keep whatever pan/zoom the user left behind.
        let key = '';
        try { key = doc.id ? `pn:dock-fit:${doc.id}` : ''; } catch (error) { key = ''; }
        if (key && localStorage.getItem(key) === '1') return undefined;
        const timer = setTimeout(() => {
          fitToContent();
          if (key) { try { localStorage.setItem(key, '1'); } catch (error) { /* ignore */ } }
        }, 90);
        return () => clearTimeout(timer);
      }, [autoFit, fitToContent, doc.id]);

      useEffect(() => {
        // Center a brand-new empty canvas once; existing projects restore their saved viewport.
        if (doc.cards.length === 0 && (!doc.viewport || (doc.viewport.x === 0 && doc.viewport.y === 0))) {
          const surface = surfaceRef.current;
          if (surface) commitView({ x: surface.clientWidth / 2 - 150, y: 120, zoom: 1 });
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [doc.id]);

      // ── selection & keyboard ──
      useEffect(() => {
        const onPointerDown = (event) => {
          const rootEl = surfaceRef.current ? surfaceRef.current.closest('.pn-root') : null;
          const inside = !!(rootEl && rootEl.contains(event.target));
          insideRef.current = inside;
          if (inside) return;
          // Clicking the surrounding app takes the keyboard back: drop the
          // focus ring, the selection and any floating menu with it.
          const active = document.activeElement;
          if (active && rootEl && rootEl.contains(active) && typeof active.blur === 'function') active.blur();
          setSelection([]);
          setMenu(null);
          setGroupMenu(null);
          setToolbar(null);
          setExportMenu(null);
          setAttachTray((openId) => nextAttachTray(openId, { type: 'outside' }));
        };
        window.addEventListener('mousedown', onPointerDown, true);
        return () => window.removeEventListener('mousedown', onPointerDown, true);
      }, []);

      useEffect(() => {
        const onKeyDown = (event) => {
          const active = document.activeElement;
          // Only treat focus inside this panel as "typing": the canvas may sit in
          // the dock while the conversation textarea still owns focus.
          const rootEl = surfaceRef.current ? surfaceRef.current.closest('.pn-root') : null;
          const typing = !!active && !!rootEl && rootEl.contains(active) && isTextField(active);
          // Shortcuts only belong to the notes while the notes were the last
          // thing touched. Clicking the conversation (or the side bar) puts the
          // keyboard back with the app, even though this panel is still open.
          const ownsKeyboard = !!rootEl && (rootEl.contains(active) || insideRef.current);
          const meta = event.ctrlKey || event.metaKey;
          if (meta && event.key.toLowerCase() === 's') {
            if (!ownsKeyboard) return;
            event.preventDefault();
            let next = docRef.current;
            if (next) onDoc({ ...next, viewport: { ...viewRef.current } }, { history: false, immediate: true });
            return;
          }
          if (typing || !ownsKeyboard) return;
          if (meta && event.key.toLowerCase() === 'z') {
            event.preventDefault();
            if (event.shiftKey) onDoc(null, { action: 'redo' });
            else onDoc(null, { action: 'undo' });
            return;
          }
          if (meta && event.key.toLowerCase() === 'y') {
            event.preventDefault();
            onDoc(null, { action: 'redo' });
            return;
          }
          if (meta && event.key.toLowerCase() === 'g') {
            event.preventDefault();
            if (selection.length >= 1) setGroupDialog({ ids: selection });
            return;
          }
          if (meta && event.key.toLowerCase() === '0') {
            event.preventDefault();
            fitToContent();
            return;
          }
          if (meta && event.key.toLowerCase() === 'c') {
            event.preventDefault();
            copySelection();
            return;
          }
          if (meta && event.key.toLowerCase() === 'v') {
            // 附件灰区展开时，Ctrl+V 属于「往这张卡里粘文件」，
            // 不能抢成「粘贴卡片」——否则 preventDefault 会掐掉 paste 事件。
            if (attachTray) return;
            event.preventDefault();
            pasteClipboard();
            return;
          }
          if (event.key === 'Delete' || event.key === 'Backspace') {
            if (selection.length > 0) {
              event.preventDefault();
              removeCards(selection);
            }
          }
          if (event.key === 'Escape') {
            setSelection([]);
            setMenu(null);
            setAttachTray((openId) => nextAttachTray(openId, { type: 'escape' }));
          }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
      }, [doc, fitToContent, onDoc, removeCards, selection, createGroup, copySelection, pasteClipboard, attachTray]);

      // 兜底：附件灰区展开时，焦点不在任何输入框（比如刚从文件管理器复制完、
      // 鼠标只是点过卡片）按 Ctrl+V，也把文件收进这张卡。
      useEffect(() => {
        if (!attachTray) return undefined;
        const onPaste = (event) => {
          if (event.defaultPrevented) return; // 输入框 / 假输入框已经处理过
          const files = filesFromDataTransfer(event.clipboardData);
          if (files.length > 0) {
            event.preventDefault();
            addAttachment(attachTray, files);
            return;
          }
          // 从资源管理器复制的文件，浏览器常常不给 File 对象，只剩一个 Files 标记。
          // 这时交给宿主去读 Windows 剪贴板里的真实路径。
          const types = Array.from((event.clipboardData && event.clipboardData.types) || []);
          if (types.indexOf('Files') >= 0) {
            event.preventDefault();
            addClipboardAttachments(attachTray);
          }
        };
        window.addEventListener('paste', onPaste);
        return () => window.removeEventListener('paste', onPaste);
      }, [attachTray, addAttachment, addClipboardAttachments]);

      // ── selection toolbar ──
      useEffect(() => {
        const onSelectionChange = () => {
          const active = document.activeElement;
          if (!active || !active.isContentEditable) {
            setToolbar(null);
            return;
          }
          setToolbar(readSelectionState());
        };
        document.addEventListener('selectionchange', onSelectionChange);
        return () => document.removeEventListener('selectionchange', onSelectionChange);
      }, []);

      // ── context menu ──
      useEffect(() => {
        if (!menu && !groupMenu) return undefined;
        const close = () => { setMenu(null); setGroupMenu(null); };
        const onKey = (event) => { if (event.key === 'Escape') close(); };
        window.addEventListener('mousedown', close);
        window.addEventListener('keydown', onKey);
        return () => {
          window.removeEventListener('mousedown', close);
          window.removeEventListener('keydown', onKey);
        };
      }, [menu, groupMenu]);

      const contextFor = useCallback((event, cardId) => {
        if (!selection.includes(cardId)) setSelection([cardId]);
        setMenu({
          x: Math.max(8, Math.min(event.clientX, window.innerWidth - 216)),
          y: Math.max(8, Math.min(event.clientY, window.innerHeight - 248)),
          cardId,
        });
      }, [selection]);

      const onSurfaceDown = useCallback((event) => {
        if (event.target !== event.currentTarget && !event.target.classList.contains('pn-world')) return;
        setMenu(null);
        setExportMenu(null);
        setLinkMenu(null);
        setSelectedLink(null);
        setAttachTray((openId) => nextAttachTray(openId, { type: 'blank' }));
        if (event.button === 1 || event.button === 2) {
          beginPan(event);
          return;
        }
        const additive = event.ctrlKey || event.metaKey || event.shiftKey;
        const surface = surfaceRef.current;
        if (!surface) return;
        const rect = surface.getBoundingClientRect();
        const start = { x: event.clientX - rect.left, y: event.clientY - rect.top };
        const marquee = { ...start, x2: start.x, y2: start.y };
        setMarquee(marquee);
        let moved = false;
        const apply = (x2, y2) => {
          setMarquee({ x: Math.min(start.x, x2), y: Math.min(start.y, y2), w: Math.abs(x2 - start.x), h: Math.abs(y2 - start.y) });
        };
        const onMove = (moveEvent) => {
          const x2 = moveEvent.clientX - rect.left;
          const y2 = moveEvent.clientY - rect.top;
          if (Math.abs(x2 - start.x) > 3 || Math.abs(y2 - start.y) > 3) moved = true;
          apply(x2, y2);
        };
        const onUp = (upEvent) => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          setMarquee(null);
          if (!moved) {
            if (!additive) setSelection([]);
            return;
          }
          const x2 = upEvent.clientX - rect.left;
          const y2 = upEvent.clientY - rect.top;
          const left = Math.min(start.x, x2) / viewRef.current.zoom - viewRef.current.x / viewRef.current.zoom;
          const top = Math.min(start.y, y2) / viewRef.current.zoom - viewRef.current.y / viewRef.current.zoom;
          const right = Math.max(start.x, x2) / viewRef.current.zoom - viewRef.current.x / viewRef.current.zoom;
          const bottom = Math.max(start.y, y2) / viewRef.current.zoom - viewRef.current.y / viewRef.current.zoom;
          const current = docRef.current;
          const picked = current.cards.filter((card) => {
            const height = cardHeight(card, heightsRef.current);
            return card.x < right && card.x + card.w > left && card.y < bottom && card.y + height > top;
          }).map((card) => card.id);
          setSelection((prev) => (additive ? Array.from(new Set([...prev, ...picked])) : picked));
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      }, [beginPan]);

      const onSurfaceDoubleClick = useCallback((event) => {
        if (event.target !== event.currentTarget && !event.target.classList.contains('pn-world')) return;
        const point = screenToWorld(event.clientX, event.clientY);
        addCardAt(point.x, point.y);
      }, [addCardAt, screenToWorld]);

      // ── derived ──
      const cardById = useMemo(() => new Map(doc.cards.map((card) => [card.id, card])), [doc.cards]);
      const selectedSet = useMemo(() => new Set(selection), [selection]);
      const groupBounds = useMemo(() => {
        const map = new Map();
        for (const group of doc.groups) {
          const bounds = groupBoundsOf(group, doc.cards, heights);
          if (bounds) map.set(group.id, bounds);
        }
        return map;
      }, [doc.groups, doc.cards, heights]);

      // Screen-space segments for every link — the scissors hit-tests against
      // these, and so does the link context menu.
      const linkSegments = useCallback(() => {
        const current = docRef.current;
        const v = viewRef.current;
        const map = new Map(current.cards.map((c) => [c.id, c]));
        const out = [];
        for (const link of current.links) {
          const from = map.get(link.from);
          const to = map.get(link.to);
          if (!from || !to) continue;
          const fromH = cardHeight(from, heightsRef.current);
          const toH = cardHeight(to, heightsRef.current);
          const a = nearestAnchor(from, fromH, { x: to.x + to.w / 2, y: to.y + toH / 2 }).point;
          const b = nearestAnchor(to, toH, { x: from.x + from.w / 2, y: from.y + fromH / 2 }).point;
          out.push({
            id: link.id,
            a: { x: a.x * v.zoom + v.x, y: a.y * v.zoom + v.y },
            b: { x: b.x * v.zoom + v.x, y: b.y * v.zoom + v.y },
          });
        }
        return out;
      }, []);

      // Split one card at the caret the scissors are currently hovering: the
      // preview line is exactly where the text will break.
      const splitCard = useCallback((card, cut, surfaceRect) => {
        const fail = (why) => { try { window.__pnSplitFail = why; } catch (err) { /* ignore */ } return false; };
        const element = document.querySelector(`[data-card-id="${card.id}"]`)
          || cardEls.current.get(card.id);
        const body = element ? element.querySelector('.pn-card-body') : null;
        if (!body) return fail('no-body');
        if (!cut || !cut.node) return fail('no-caret');

        const beforeRange = document.createRange();
        beforeRange.selectNodeContents(body);
        beforeRange.setEnd(cut.node, cut.offset);
        const htmlBefore = fragmentToHtml(beforeRange.cloneContents());

        const afterRange = document.createRange();
        afterRange.selectNodeContents(body);
        afterRange.setStart(cut.node, cut.offset);
        const htmlAfter = fragmentToHtml(afterRange.cloneContents());

        if (!plainText(htmlBefore).trim() || !plainText(htmlAfter).trim()) {
          if (typeof toast === 'function') toast('这一刀落在文字外面了，往文字上划');
          return fail('empty-side');
        }

        const v = viewRef.current;
        const worldY = (cut.y - surfaceRect.top - v.y) / v.zoom;
        const cutHeight = Math.max(MIN_H, Math.round(worldY - card.y));
        const newCard = {
          id: uid('c'),
          x: card.x,
          y: card.y + cutHeight + 24,
          w: card.w,
          h: Math.max(MIN_H, 120),
          color: card.color,
          html: htmlAfter,
          starred: false,
          attachments: [],
        };
        const current = docRef.current;
        const inGroups = current.groups.filter((group) => (group.cardIds || []).includes(card.id));
        onDoc({
          ...current,
          cards: current.cards
            .map((item) => (item.id === card.id ? { ...item, html: htmlBefore, h: cutHeight } : item))
            .concat(newCard),
          groups: current.groups.map((group) => (
            inGroups.some((g) => g.id === group.id)
              ? { ...group, cardIds: [...group.cardIds, newCard.id] }
              : group
          )),
        }, { label: '切分卡片', bumpEpoch: true });
        setSelection([newCard.id]);
        return true;
      }, [onDoc, toast]);

      // Merge the two cards behind one link: side-by-side pairs stack left over
      // right, stacked pairs keep their natural order, one blank line between.
      const mergeViaLink = useCallback((linkId) => {
        const current = docRef.current;
        const link = current.links.find((item) => item.id === linkId);
        if (!link) return;
        const first = current.cards.find((c) => c.id === link.from);
        const second = current.cards.find((c) => c.id === link.to);
        if (!first || !second) return;
        const firstH = cardHeight(first, heightsRef.current);
        const secondH = cardHeight(second, heightsRef.current);
        const dx = Math.abs((second.x + second.w / 2) - (first.x + first.w / 2));
        const dy = Math.abs((second.y + secondH / 2) - (first.y + firstH / 2));
        let top;
        let bottom;
        if (dx >= dy) {
          top = first.x <= second.x ? first : second;
          bottom = top === first ? second : first;
        } else {
          top = first.y <= second.y ? first : second;
          bottom = top === first ? second : first;
        }
        const block = (html) => {
          const value = (html || '').trim();
          if (!value) return '<div><br></div>';
          return /^<div[\s>]/i.test(value) ? value : `<div>${value}</div>`;
        };
        const mergedHtml = `${block(top.html)}<div><br></div>${block(bottom.html)}`;
        const nextCards = current.cards
          .filter((card) => card.id !== bottom.id)
          .map((card) => (
            card.id === top.id
              ? {
                ...card,
                x: Math.min(top.x, bottom.x),
                y: Math.min(top.y, bottom.y),
                w: Math.max(top.w, bottom.w),
                h: Math.max(MIN_H, card.h || 0),
                html: mergedHtml,
              }
              : card
          ));
        onDoc({
          ...current,
          cards: nextCards,
          links: current.links.filter((item) => item.id !== linkId && item.from !== bottom.id && item.to !== bottom.id),
          groups: current.groups.map((group) => (
            (group.cardIds || []).includes(bottom.id)
              ? { ...group, cardIds: group.cardIds.filter((id) => id !== bottom.id) }
              : group
          )),
        }, { label: '合并卡片', bumpEpoch: true });
        setSelectedLink(null);
        setSelection([top.id]);
      }, [onDoc]);

      // Scissors stroke: cut every link it crosses, and split a card when both
      // ends of the stroke land on that card's border.
      useEffect(() => {
        if (!spaceDown) { setCutTrace(null); setCutPreview(null); return undefined; }
        const surface = surfaceRef.current;
        if (!surface) return undefined;
        const onDown = (event) => {
          if (event.button !== 0) return;
          const rect = surface.getBoundingClientRect();
          if (event.clientX < rect.left || event.clientX > rect.right) return;
          if (event.clientY < rect.top || event.clientY > rect.bottom) return;
          event.preventDefault();
          event.stopPropagation();
          const local = (e) => ({ x: e.clientX - rect.left, y: e.clientY - rect.top });
          const points = [local(event)];
          setCutTrace(points.slice());
          pendingCutRef.current = null;
          const cut = new Set();
          // While dragging, show where the text would actually break: a straight
          // rule across the hovered card, snapped to a line boundary.
          const previewAt = (event) => {
            const node = document.elementFromPoint(event.clientX, event.clientY);
            const holder = node && node.closest ? node.closest('.pn-card') : null;
            if (!holder) { setCutPreview(null); pendingCutRef.current = null; return; }
            const body = holder.querySelector('.pn-card-body');
            const hit = body ? splitPointAtY(body, event.clientY) : null;
            if (!hit) { setCutPreview(null); pendingCutRef.current = null; return; }
            const probe = document.createRange();
            probe.setStart(hit.node, hit.offset);
            probe.setEnd(hit.node, hit.offset);
            const caretRect = probe.getBoundingClientRect();
            const cardRect = holder.getBoundingClientRect();
            const y = cardRect.top + (caretRect.top - cardRect.top > 22 ? caretRect.top - cardRect.top : 22);
            pendingCutRef.current = {
              cardId: holder.getAttribute('data-card-id'),
              node: hit.node,
              offset: hit.offset,
              y,
            };
            setCutPreview({
              x1: cardRect.left - rect.left + 4,
              x2: cardRect.right - rect.left - 4,
              y: y - rect.top,
            });
          };
          const onMove = (moveEvent) => {
            const point = local(moveEvent);
            points.push(point);
            setCutTrace(points.slice());
            previewAt(moveEvent);
            for (const segment of linkSegments()) {
              if (cut.has(segment.id)) continue;
              if (pointToSegment(point, segment.a, segment.b) <= 8) {
                cut.add(segment.id);
                removeLink(segment.id);
              }
            }
          };
          const onUp = () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            setCutTrace(null);
            setCutPreview(null);
            const pending = pendingCutRef.current;
            pendingCutRef.current = null;
            if (!pending) return;
            const target = docRef.current.cards.find((card) => card.id === pending.cardId);
            if (!target) return;
            const active = document.activeElement;
            if (active && typeof active.blur === 'function') active.blur();
            splitCard(target, pending, rect);
          };
          window.addEventListener('mousemove', onMove);
          window.addEventListener('mouseup', onUp);
        };
        window.addEventListener('mousedown', onDown, true);
        return () => {
          window.removeEventListener('mousedown', onDown, true);
        };
      }, [spaceDown, linkSegments, removeLink, splitCard]);

      const renderLinks = () => {
        const nodes = [];
        for (const link of doc.links) {
          const from = cardById.get(link.from);
          const to = cardById.get(link.to);
          if (!from || !to) continue;
          const fromH = cardHeight(from, heights);
          const toH = cardHeight(to, heights);
          const a = nearestAnchor(from, fromH, { x: to.x + to.w / 2, y: to.y + toH / 2 }).point;
          const b = nearestAnchor(to, toH, { x: from.x + from.w / 2, y: from.y + fromH / 2 }).point;
          const sa = { x: a.x * view.zoom + view.x, y: a.y * view.zoom + view.y };
          const sb = { x: b.x * view.zoom + view.x, y: b.y * view.zoom + view.y };
          const hot = selectedSet.has(link.from) || selectedSet.has(link.to) || selectedLink === link.id;
          nodes.push(h('line', {
            key: `l-${link.id}`,
            x1: sa.x, y1: sa.y, x2: sb.x, y2: sb.y,
            stroke: hot ? LINK_HOT : LINK_BLUE,
            strokeWidth: hot ? 2.6 : 2,
            strokeLinecap: 'round',
            style: hot ? { filter: 'drop-shadow(0 0 4px rgba(255,255,255,.9))' } : undefined,
          }));
          nodes.push(h('line', {
            key: `h-${link.id}`,
            className: 'pn-link-hit',
            x1: sa.x, y1: sa.y, x2: sb.x, y2: sb.y,
            onMouseDown: (event) => {
              if (event.button !== 0) return;
              event.stopPropagation();
              setSelectedLink(link.id);
              setSelection([]);
              setMenu(null);
            },
            onContextMenu: (event) => {
              event.preventDefault();
              event.stopPropagation();
              setSelectedLink(link.id);
              setSelection([]);
              setMenu(null);
              setLinkMenu({
                id: link.id,
                x: Math.max(8, Math.min(event.clientX, window.innerWidth - 236)),
                y: Math.max(8, Math.min(event.clientY, window.innerHeight - 130)),
              });
            },
            onDoubleClick: () => removeLink(link.id),
          }));
        }
        return nodes;
      };

      const renderLabels = () => doc.links.map((link) => {
        const from = cardById.get(link.from);
        const to = cardById.get(link.to);
        if (!from || !to) return null;
        const fromH = cardHeight(from, heights);
        const toH = cardHeight(to, heights);
        const a = nearestAnchor(from, fromH, { x: to.x + to.w / 2, y: to.y + toH / 2 }).point;
        const b = nearestAnchor(to, toH, { x: from.x + from.w / 2, y: from.y + fromH / 2 }).point;
        const mid = {
          x: ((a.x + b.x) / 2) * view.zoom + view.x + (link.labelDx || 0),
          y: ((a.y + b.y) / 2) * view.zoom + view.y + (link.labelDy || 0),
        };
        return h('input', {
          key: `lab-${link.id}`,
          className: 'pn-label',
          value: link.label || '',
          placeholder: '',
          title: link.label || '连线标注（双击线可删除）',
          style: { left: mid.x, top: mid.y, width: labelWidth(link.label) },
          onChange: (e) => patchLink(link.id, { label: e.target.value }, { history: false }),
          onBlur: () => onDoc({ ...docRef.current }, { history: false }),
          onMouseDown: (e) => { e.stopPropagation(); setSelectedLink(link.id); setSelection([]); },
          onContextMenu: (e) => {
            e.preventDefault();
            e.stopPropagation();
            setSelectedLink(link.id);
            setSelection([]);
            setLinkMenu({ id: link.id, x: Math.max(8, Math.min(e.clientX, window.innerWidth - 236)), y: Math.max(8, Math.min(e.clientY, window.innerHeight - 130)) });
          },
          onDoubleClick: (e) => e.stopPropagation(),
        });
      });

      const previewEnd = linking ? linking.point : null;

      return h('div', { className: 'pn-root' },
        h('style', null, CSS),
        h('div', { className: 'pn-bar' },
          h('button', { type: 'button', className: 'pn-btn ghost', onClick: onBack }, '← 项目'),
          h('div', { className: 'pn-title', title: doc.name }, doc.name),
          h('span', { className: 'pn-muted' }, `${doc.cards.length} 张卡`),
          h('div', { className: 'pn-spacer' }),
          onDock
            ? h('button', { type: 'button', className: 'pn-btn ghost', title: '收成悬浮球，叠在对话上面', onClick: onDock }, '⭘ 收成悬浮球')
            : null,
          h('button', { type: 'button', className: 'pn-btn ghost', title: '撤销 (Ctrl+Z)', onClick: () => onDoc(null, { action: 'undo' }) }, '↶'),
          h('button', { type: 'button', className: 'pn-btn ghost', title: '重做 (Ctrl+Shift+Z)', onClick: () => onDoc(null, { action: 'redo' }) }, '↷'),
          h('button', {
            type: 'button',
            className: 'pn-btn ghost',
            title: '导出',
            onClick: (e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setExportMenu({ x: Math.round(r.left), y: Math.round(r.bottom + 6) });
            },
          }, '导出'),
          h('button', {
            type: 'button',
            className: 'pn-btn primary',
            onClick: () => {
              const point = screenToWorld(
                (surfaceRef.current ? surfaceRef.current.getBoundingClientRect().left : 0) + 220,
                (surfaceRef.current ? surfaceRef.current.getBoundingClientRect().top : 0) + 180,
              );
              addCardAt(point.x, point.y);
            },
          }, '＋ 卡片'),
        ),
        h('div', {
          ref: surfaceRef,
          className: 'pn-canvas' + (spaceDown ? ' cutting' : ''),
          onMouseDown: onSurfaceDown,
          onMouseMove: (event) => {
            pointerWorldRef.current = screenToWorld(event.clientX, event.clientY);
          },
          onDoubleClick: onSurfaceDoubleClick,
        },
          h('div', {
            ref: worldRef,
            className: 'pn-world',
            style: { transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` },
          },
            doc.groups.map((group) => {
              const bounds = groupBounds.get(group.id);
              if (!bounds) return null;
              const gc = groupColorOf(group);
              return h('div', {
                key: group.id,
                className: 'pn-group',
                style: { left: bounds.x, top: bounds.y, width: bounds.w, height: bounds.h, borderColor: gc.line, background: gc.fill },
              },
                h('div', {
                  className: 'pn-group-title',
                  style: { background: gc.pill },
                  title: '拖动移动整组 · 单击选中整组 · 双击改名 · 右键改颜色/复制',
                  onMouseDown: (e) => {
                    e.stopPropagation();
                    const start = { x: e.clientX, y: e.clientY };
                    const groupEl = e.currentTarget.closest('.pn-group');
                    const members = group.cardIds
                      .map((id) => {
                        const card = docRef.current.cards.find((item) => item.id === id);
                        const el = cardEls.current.get(id);
                        return card && el ? { card, el } : null;
                      })
                      .filter(Boolean);
                    const onMove = (moveEvent) => {
                      const dx = (moveEvent.clientX - start.x) / viewRef.current.zoom;
                      const dy = (moveEvent.clientY - start.y) / viewRef.current.zoom;
                      for (const member of members) {
                        member.el.style.left = `${member.card.x + dx}px`;
                        member.el.style.top = `${member.card.y + dy}px`;
                      }
                      if (groupEl && bounds) {
                        groupEl.style.left = `${bounds.x + dx}px`;
                        groupEl.style.top = `${bounds.y + dy}px`;
                      }
                    };
                    const onUp = (upEvent) => {
                      window.removeEventListener('mousemove', onMove);
                      window.removeEventListener('mouseup', onUp);
                      const dx = Math.round((upEvent.clientX - start.x) / viewRef.current.zoom);
                      const dy = Math.round((upEvent.clientY - start.y) / viewRef.current.zoom);
                      if (dx === 0 && dy === 0) {
                        // A plain click on the group title selects the whole group,
                        // so Ctrl+C / Ctrl+V / the colour menu act on it.
                        setSelection([...group.cardIds]);
                        return;
                      }
                      const latest = docRef.current;
                      const ids = new Set(group.cardIds);
                      onDoc({
                        ...latest,
                        cards: latest.cards.map((card) => (ids.has(card.id) ? { ...card, x: card.x + dx, y: card.y + dy } : card)),
                        groups: latest.groups.map((item) => (item.id === group.id && bounds
                          ? { ...item, x: bounds.x + dx, y: bounds.y + dy, w: bounds.w, h: bounds.h }
                          : item)),
                      });
                    };
                    window.addEventListener('mousemove', onMove);
                    window.addEventListener('mouseup', onUp);
                  },
                  onDoubleClick: (e) => {
                    e.stopPropagation();
                    setGroupDialog({ ids: [], renameId: group.id, initial: group.title });
                  },
                  onContextMenu: (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setGroupMenu({
                      id: group.id,
                      color: group.color || GROUP_COLORS[0].id,
                      x: Math.max(8, Math.min(e.clientX, window.innerWidth - 216)),
                      y: Math.max(8, Math.min(e.clientY, window.innerHeight - 248)),
                    });
                  },
                }, group.title),
                h('div', {
                  className: 'pn-group-resize',
                  title: '调整组框大小',
                  onMouseDown: (e) => {
                    e.stopPropagation();
                    const groupEl = e.currentTarget.closest('.pn-group');
                    const start = { x: e.clientX, y: e.clientY, w: bounds.w, h: bounds.h };
                    const onMove = (moveEvent) => {
                      const w = Math.max(80, start.w + (moveEvent.clientX - start.x) / viewRef.current.zoom);
                      const h = Math.max(60, start.h + (moveEvent.clientY - start.y) / viewRef.current.zoom);
                      if (groupEl) { groupEl.style.width = `${w}px`; groupEl.style.height = `${h}px`; }
                    };
                    const onUp = (upEvent) => {
                      window.removeEventListener('mousemove', onMove);
                      window.removeEventListener('mouseup', onUp);
                      const w = Math.round(Math.max(80, start.w + (upEvent.clientX - start.x) / viewRef.current.zoom));
                      const h = Math.round(Math.max(60, start.h + (upEvent.clientY - start.y) / viewRef.current.zoom));
                      const latest = docRef.current;
                      onDoc({
                        ...latest,
                        groups: latest.groups.map((item) => (item.id === group.id
                          ? { ...item, x: bounds.x, y: bounds.y, w, h }
                          : item)),
                      });
                    };
                    window.addEventListener('mousemove', onMove);
                    window.addEventListener('mouseup', onUp);
                  },
                }),
              );
            }),
            linking ? h('svg', { className: 'pn-links', width: 1, height: 1, style: { zIndex: 4 } },
              h('line', {
                x1: linking.start.x, y1: linking.start.y,
                x2: previewEnd ? previewEnd.x : linking.start.x,
                y2: previewEnd ? previewEnd.y : linking.start.y,
                stroke: '#2f7cf6', strokeWidth: 2, strokeDasharray: '6 4',
              }),
            ) : null,
            doc.cards.map((card) => {
              const el = h(Card, {
                key: card.id,
                card,
                docId: doc.id,
                epoch,
                selected: selectedSet.has(card.id),
                zoom: view.zoom,
                onPatch: patchCard,
                onMeasure,
                onGrab: beginCardDrag,
                onDot: beginLink,
                onResizeStart: beginResize,
                onContext: contextFor,
                onAttach: addAttachment,
                onAttachClipboard: addClipboardAttachments,
                onOpenAttachment: openAttachment,
                onOpenWithSystem: openWithSystem,
                onRemoveAttachment: removeAttachment,
                onCopyPath: copyAttachPath,
                onCopyFile: copyAttachFile,
                trayOpen: attachTray === card.id,
                onToggleTray: (id) => {
                  setAttachTray((openId) => nextAttachTray(openId, { type: 'toggle', cardId: id }));
                  setSelection((prev) => (prev.length === 1 && prev[0] === id ? prev : [id]));
                },
                onFocus: (id) => setSelection((prev) => (prev.length === 1 && prev[0] === id ? prev : [id])),
                onBlur: (id) => commitBody(id),
              });
              return h('div', {
                key: `wrap-${card.id}`,
                ref: (node) => {
                  if (node && node.firstChild) cardEls.current.set(card.id, node.firstChild);
                  else cardEls.current.delete(card.id);
                },
                style: { position: 'absolute', left: 0, top: 0, width: 0, height: 0 },
              }, el);
            }),
          ),
          h('svg', { className: 'pn-links pn-links-layer' }, renderLinks()),
          h('div', { className: 'pn-label-layer' }, renderLabels()),
          cutTrace && cutTrace.length > 1
            ? h('svg', { className: 'pn-links pn-cut-layer' },
              h('polyline', {
                points: cutTrace.map((p) => `${p.x},${p.y}`).join(' '),
                fill: 'none',
                stroke: 'rgba(255,93,93,.35)',
                strokeWidth: 1.5,
                strokeDasharray: '3 6',
                strokeLinecap: 'round',
              }),
            )
            : null,
          cutPreview
            ? h('svg', { className: 'pn-links pn-cut-layer' },
              h('line', {
                x1: cutPreview.x1,
                y1: cutPreview.y,
                x2: cutPreview.x2,
                y2: cutPreview.y,
                stroke: '#ff5d5d',
                strokeWidth: 2.2,
                strokeDasharray: '8 5',
                style: { filter: 'drop-shadow(0 0 6px rgba(255,80,80,.9))' },
              }),
              h('circle', { cx: cutPreview.x1, cy: cutPreview.y, r: 3.2, fill: '#ff5d5d' }),
              h('circle', { cx: cutPreview.x2, cy: cutPreview.y, r: 3.2, fill: '#ff5d5d' }),
            )
            : null,
          marquee ? h('div', {
            className: 'pn-marquee',
            style: { left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h },
          }) : null,
          doc.cards.length === 0
            ? h('div', { className: 'pn-hint' },
              '双击空白处新建卡片',
              h('br'),
              h('span', null, '滚轮缩放 · 中键拖动平移'),
            )
            : null,
          h('div', { className: 'pn-zoom' },
            h('button', { type: 'button', className: 'pn-btn ghost pn-icon', onClick: () => zoomBy(1 / 1.2), title: '缩小' }, '−'),
            h('span', null, `${Math.round(view.zoom * 100)}%`),
            h('button', { type: 'button', className: 'pn-btn ghost pn-icon', onClick: () => zoomBy(1.2), title: '放大' }, '＋'),
            h('button', { type: 'button', className: 'pn-btn ghost', onClick: fitToContent, title: '适应画布 (Ctrl+0)' }, '适应'),
          ),
        ),
        menu ? h(CardMenu, {
          menu,
          card: cardById.get(menu.cardId),
          onClose: () => setMenu(null),
          onColor: (colorId) => { patchCard(menu.cardId, { color: colorId }); setMenu(null); },
          onCopy: () => {
            const card = cardById.get(menu.cardId);
            if (card) copyText(plainText(card.html));
            setMenu(null);
          },
          onCopyCards: () => {
            const ids = selection.length > 0 ? selection : [menu.cardId];
            setSelection(ids);
            copySelection(ids);
            setMenu(null);
          },
          onPaste: () => {
            pasteClipboard();
            setMenu(null);
          },
          onCopyBack: () => {
            const card = cardById.get(menu.cardId);
            if (card) copyText(plainText(card.html));
            setMenu(null);
            goConversation();
          },
          onGroup: () => {
            const ids = selection.length > 0 ? selection : [menu.cardId];
            setMenu(null);
            setGroupDialog({ ids });
          },
          onDelete: () => { removeCards(selection.length > 0 ? selection : [menu.cardId]); setMenu(null); },
        }) : null,
        groupMenu ? h(GroupMenu, {
          menu: groupMenu,
          onClose: () => setGroupMenu(null),
          onColor: (colorId) => { patchGroupColor(groupMenu.id, colorId); setGroupMenu(null); },
          onCopy: () => {
            const group = doc.groups.find((item) => item.id === groupMenu.id);
            if (group) {
              setSelection([...group.cardIds]);
              copySelection(group.cardIds);
            }
            setGroupMenu(null);
          },
          onDelete: () => { removeGroup(groupMenu.id); setGroupMenu(null); },
        }) : null,
        linkMenu ? h('div', {
          className: 'pn-menu',
          style: { left: linkMenu.x, top: linkMenu.y },
          onMouseDown: (event) => event.stopPropagation(),
        },
        h('button', {
          type: 'button',
          className: 'pn-menu-item',
          onClick: () => { mergeViaLink(linkMenu.id); setLinkMenu(null); },
        }, '⇥ 合并这两张卡'),
        h('div', { className: 'pn-menu-sep' }),
        h('button', {
          type: 'button',
          className: 'pn-menu-item danger',
          onClick: () => { removeLink(linkMenu.id); setLinkMenu(null); },
        }, '✕ 删除这条连线'),
        ) : null,
        h(Viewer, { state: viewer, onClose: () => setViewer(null), onToast: toast }),
        h(TextToolbar, {
          state: toolbar,
          onBold: () => {
            const cur = readSelectionState();
            applyBold();
            if (cur) commitBody(cur.cardId);
            setToolbar(readSelectionState());
          },
          onMark: (id) => {
            const cur = readSelectionState();
            applyMark(id);
            if (cur) commitBody(cur.cardId);
            setToolbar(readSelectionState());
          },
          onClear: () => {
            const cur = readSelectionState();
            applyClear();
            if (cur) commitBody(cur.cardId);
            setToolbar(readSelectionState());
          },
        }),
        h(NameDialog, {
          open: !!groupDialog,
          title: groupDialog && groupDialog.renameId ? '改个组名' : '给这个组起个名字',
          initial: groupDialog ? (groupDialog.initial || `组 ${doc.groups.length + 1}`) : '',
          confirmText: groupDialog && groupDialog.renameId ? '改名' : '建组',
          placeholder: '分组名称',
          onCancel: () => setGroupDialog(null),
          onConfirm: (name) => {
            if (!groupDialog) return;
            if (groupDialog.renameId) patchGroupTitle(groupDialog.renameId, name);
            else createGroup(name, groupDialog.ids);
            setGroupDialog(null);
          },
        }),
        exportMenu ? h('div', {
          className: 'pn-menu',
          style: { left: exportMenu.x, top: exportMenu.y, position: 'fixed' },
          onMouseDown: (e) => e.stopPropagation(),
        },
          h('button', {
            type: 'button',
            className: 'pn-menu-item',
            onClick: () => { setExportMenu(null); onExport('json'); },
          }, '导出 JSON'),
          h('button', {
            type: 'button',
            className: 'pn-menu-item',
            onClick: () => { setExportMenu(null); onExport('md'); },
          }, '导出 Markdown'),
        ) : null,
      );
    }

    function groupBoundsOf(group, cards, heights) {
      if (Number.isFinite(group.x) && Number.isFinite(group.y)
        && Number.isFinite(group.w) && Number.isFinite(group.h) && group.w > 0 && group.h > 0) {
        return { x: group.x, y: group.y, w: group.w, h: group.h };
      }
      const map = new Map(cards.map((card) => [card.id, card]));
      let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
      for (const id of group.cardIds) {
        const card = map.get(id);
        if (!card) continue;
        const height = cardHeight(card, heights);
        minX = Math.min(minX, card.x);
        minY = Math.min(minY, card.y);
        maxX = Math.max(maxX, card.x + card.w);
        maxY = Math.max(maxY, card.y + height);
      }
      if (!Number.isFinite(minX)) return null;
      const pad = 26;
      return { x: minX - pad, y: minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 };
    }

    function Viewer({ state, onClose, onToast }) {
      if (!state) return null;
      const copyAll = () => {
        if (state.kind === 'text' && state.text) {
          copyText(state.text);
          if (onToast) onToast('内容已复制');
        }
      };
      return h('div', {
        className: 'pn-viewer-mask',
        onMouseDown: (event) => {
          if (event.target === event.currentTarget) onClose();
        },
      },
        h('div', { className: 'pn-viewer' },
          h('div', { className: 'pn-viewer-head' },
            h('div', { className: 'pn-viewer-title', title: state.name }, state.name),
            h('div', { className: 'pn-spacer' }),
            state.kind === 'text' && state.text ? h('button', { className: 'pn-btn', onClick: copyAll }, '复制全文') : null,
            h('button', { className: 'pn-btn', onClick: onClose }, '关闭'),
          ),
          h('div', { className: 'pn-viewer-body' },
            state.kind === 'image'
              ? h('img', { className: 'pn-viewer-img', src: state.url, alt: state.name })
              : state.loading
                ? h('div', { className: 'pn-viewer-tip' }, '读取中…')
                : h('pre', { className: 'pn-viewer-text' }, state.text || '（空文件）'),
            state.truncated ? h('div', { className: 'pn-viewer-tip' }, '文件较大，只显示前 1 MB') : null,
          ),
        ),
      );
    }

    function CardMenu({ menu, card, onClose, onColor, onCopy, onCopyBack, onCopyCards, onPaste, onGroup, onDelete }) {
      if (!card) return null;
      const left = Math.min(menu.x, window.innerWidth - 220);
      const top = Math.min(menu.y, window.innerHeight - 300);
      return h('div', {
        className: 'pn-menu',
        style: { left, top },
        onMouseDown: (e) => e.stopPropagation(),
      },
        h('div', { className: 'pn-swatches' }, ...CARD_COLORS.map((color) => h('div', {
          key: color.id,
          className: 'pn-swatch' + (card.color === color.id ? ' on' : ''),
          title: color.label,
          style: { background: color.bg, borderColor: color.line },
          onClick: () => onColor(color.id),
        }))),
        h('div', { className: 'pn-menu-sep' }),
        h('div', { className: 'pn-menu-item', onClick: onCopy }, '⧉ 复制文字'),
        h('div', { className: 'pn-menu-item', onClick: onCopyCards }, '⎘ 复制卡片 (Ctrl+C)'),
        h('div', { className: 'pn-menu-item', onClick: onPaste }, '⎗ 粘贴到这里 (Ctrl+V)'),
        h('div', { className: 'pn-menu-item', onClick: onCopyBack }, '↩ 复制并返回对话'),
        h('div', { className: 'pn-menu-item', onClick: onGroup }, '▢ 建组'),
        h('div', { className: 'pn-menu-sep' }),
        h('div', { className: 'pn-menu-item danger', onClick: onDelete }, '✕ 删除卡片'),
      );
    }

    function GroupMenu({ menu, onClose, onColor, onCopy, onDelete }) {
      return h('div', {
        className: 'pn-menu',
        style: { left: menu.x, top: menu.y },
        onMouseDown: (e) => e.stopPropagation(),
      },
        h('div', { className: 'pn-menu-head' }, '组框颜色'),
        h('div', { className: 'pn-swatches' }, ...GROUP_COLORS.map((color) => h('div', {
          key: color.id,
          className: 'pn-swatch' + (menu.color === color.id ? ' on' : ''),
          title: color.label,
          style: { background: color.pill, borderColor: color.line },
          onClick: () => onColor(color.id),
        }))),
        h('div', { className: 'pn-menu-sep' }),
        h('div', { className: 'pn-menu-item', onClick: onCopy }, '⎘ 复制这个组 (Ctrl+C)'),
        h('div', { className: 'pn-menu-sep' }),
        h('div', { className: 'pn-menu-item danger', onClick: onDelete }, '✕ 删除这个组'),
      );
    }

    // ── project list ────────────────────────────────────────────────────────
    function ProjectList({
      projects, loading, error,
      onCreate, onOpen, onRename, onDuplicate, onRemove, onImport, onRefresh,
      onSetStage, onSetTags, onReorder, onTagRename, onTagRemove,
    }) {
      const [menuFor, setMenuFor] = useState(null);
      const [menuPos, setMenuPos] = useState({ left: 40, top: 120 });
      const [tagDraft, setTagDraft] = useState('');
      const [filters, setFilters] = useState({ stages: [], tags: [] });
      const [dragId, setDragId] = useState(null);
      const [overId, setOverId] = useState(null);
      const [tagAdmin, setTagAdmin] = useState(null);
      const armRef = useRef(null);
      const menuElRef = useRef(null);

      useEffect(() => {
        if (!menuFor) return undefined;
        const close = () => setMenuFor(null);
        window.addEventListener('mousedown', close);
        return () => window.removeEventListener('mousedown', close);
      }, [menuFor]);

      // 只有从 ⠿ 把手按下去的拖拽才算数，避免整张卡片随手一拖就换位。
      useEffect(() => {
        const clear = () => { armRef.current = null; };
        window.addEventListener('mouseup', clear);
        return () => window.removeEventListener('mouseup', clear);
      }, []);

      useEffect(() => { setTagDraft(''); }, [menuFor]);

      const formatTime = (iso) => {
        if (!iso) return '';
        const date = new Date(iso);
        if (Number.isNaN(date.getTime())) return '';
        const now = new Date();
        if (date.toDateString() === now.toDateString()) {
          return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
        }
        return `${date.getMonth() + 1}/${date.getDate()}`;
      };

      const ordered = useMemo(
        () => (Array.isArray(projects) ? projects.slice().sort(compareProjects) : []),
        [projects],
      );
      const visible = useMemo(
        () => ordered.filter((item) => matchesFilters(item, filters)),
        [ordered, filters],
      );
      const allTags = useMemo(() => collectTags(ordered), [ordered]);
      const filtering = filters.stages.length > 0 || filters.tags.length > 0;

      const toggleStage = (stageId) => {
        setFilters((prev) => ({
          ...prev,
          stages: prev.stages.includes(stageId)
            ? prev.stages.filter((id) => id !== stageId)
            : prev.stages.concat(stageId),
        }));
      };
      const toggleTag = (tag) => {
        const key = tagKey(tag);
        setFilters((prev) => ({
          ...prev,
          tags: prev.tags.some((item) => tagKey(item) === key)
            ? prev.tags.filter((item) => tagKey(item) !== key)
            : prev.tags.concat(tag),
        }));
      };
      const clearFilters = () => setFilters({ stages: [], tags: [] });

      const MENU_WIDTH = 236;
      const MENU_EST_H = 420;
      const clampMenu = (left, top) => ({
        left: Math.max(8, Math.min(window.innerWidth - MENU_WIDTH - 8, left)),
        top: Math.max(8, Math.min(window.innerHeight - MENU_EST_H, top)),
      });

      // ⋯ 按钮：贴着按钮右下展开。
      const openMenu = (event, id) => {
        event.stopPropagation();
        const rect = event.currentTarget.getBoundingClientRect();
        // 先按估计高度摆，挂载后再按真实高度纠偏（标签多的项目菜单会更高）。
        setMenuPos(clampMenu(rect.right - MENU_WIDTH, rect.bottom + 6));
        setMenuFor(id);
      };

      // 右键：在鼠标位置展开同一个菜单。
      const openMenuAt = (event, id) => {
        event.preventDefault();
        event.stopPropagation();
        setMenuPos(clampMenu(event.clientX, event.clientY));
        setMenuFor(id);
      };

      // 菜单真实高度只有渲染后才知道，溢出就往上翻。
      useEffect(() => {
        if (!menuFor) return;
        const el = menuElRef.current;
        if (!el) return;
        const box = el.getBoundingClientRect();
        const overflow = box.bottom - window.innerHeight + 8;
        if (overflow > 0) {
          setMenuPos((prev) => ({ ...prev, top: Math.max(8, prev.top - overflow) }));
        }
      }, [menuFor, tagDraft, projects]);

      const project = ordered.find((item) => item.id === menuFor) || null;

      const onDragStart = (event, item) => {
        if (armRef.current !== item.id) { event.preventDefault(); return; }
        setDragId(item.id);
        try {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', item.id);
        } catch { /* ignore */ }
      };
      const onDragOver = (event, item) => {
        if (!dragId || dragId === item.id) return;
        event.preventDefault();
        try { event.dataTransfer.dropEffect = 'move'; } catch { /* ignore */ }
        if (overId !== item.id) setOverId(item.id);
      };
      const dropAt = (toId) => {
        if (!dragId || !toId || dragId === toId) return;
        const ids = visible.map((item) => item.id);
        const from = ids.indexOf(dragId);
        const to = ids.indexOf(toId);
        if (from < 0 || to < 0) return;
        const nextVisible = moveWithin(ids, from, to);
        onReorder(mergeOrder(ordered.map((item) => item.id), nextVisible));
      };
      const onDrop = (event, item) => {
        event.preventDefault();
        dropAt(item.id);
        setDragId(null);
        setOverId(null);
        armRef.current = null;
      };
      const onDragEnd = () => {
        setDragId(null);
        setOverId(null);
        armRef.current = null;
      };

      const addTag = (tag) => {
        if (!project) return;
        const next = normalizeTags(normalizeTags(project.tags).concat(tag));
        if (next.length === normalizeTags(project.tags).length) { setTagDraft(''); return; }
        onSetTags(project.id, next);
        setTagDraft('');
      };
      const removeTag = (tag) => {
        if (!project) return;
        const key = tagKey(tag);
        onSetTags(project.id, normalizeTags(project.tags).filter((item) => tagKey(item) !== key));
      };

      const renderTags = (item) => {
        const tags = normalizeTags(item.tags);
        if (tags.length === 0) return null;
        const shown = tags.slice(0, 3);
        const rest = tags.length - shown.length;
        return h('div', { className: 'tags' },
          ...shown.map((tag) => h('span', { key: tag, className: 'tag', title: tag }, tag)),
          rest > 0 ? h('span', { className: 'tag tag-more', title: tags.join('、') }, `+${rest}`) : null,
        );
      };

      const filterBar = ordered.length === 0 ? null : h('div', { className: 'pn-filter' },
        h('div', { className: 'pn-filter-row' },
          h('span', { className: 'pn-filter-label' }, '进展'),
          ...STAGE_DEFS.map((stage) => h('button', {
            key: stage.id,
            type: 'button',
            className: 'pn-chip' + (filters.stages.includes(stage.id) ? ' on' : ''),
            title: `只看「${stage.label}」`,
            onClick: () => toggleStage(stage.id),
          },
            h('i', { style: { background: stage.color } }),
            stage.label,
          )),
        ),
        allTags.length > 0 ? h('div', { className: 'pn-filter-row', style: { marginTop: 6 } },
          h('span', { className: 'pn-filter-label' }, '标签'),
          ...allTags.map((tag) => h('button', {
            key: tag,
            type: 'button',
            className: 'pn-chip' + (filters.tags.some((item) => tagKey(item) === tagKey(tag)) ? ' on' : ''),
            title: `只看带「${tag}」的项目`,
            onClick: () => toggleTag(tag),
          }, tag)),
        ) : null,
        filtering
          ? h('div', { className: 'pn-filter-row', style: { marginTop: 6 } },
            h('span', { className: 'pn-filter-empty' }, `${visible.length} / ${ordered.length} 个项目符合条件`),
            h('button', { type: 'button', className: 'pn-filter-clear', onClick: clearFilters }, '清除筛选'),
          )
          : null,
      );

      return h('div', { className: 'pn-root' },
        h('style', null, CSS),
        h('div', { className: 'pn-bar' },
          h('div', { className: 'pn-title' }, '项目笔记'),
          h('div', { className: 'pn-spacer' }),
          h('button', { type: 'button', className: 'pn-btn ghost', onClick: onRefresh, title: '刷新' }, '⟳'),
          h('button', { type: 'button', className: 'pn-btn ghost', onClick: onImport, title: '从 JSON 文件导入项目' }, '导入'),
          h('button', { type: 'button', className: 'pn-btn primary', onClick: onCreate }, '＋ 新建项目'),
        ),
        h('div', { className: 'pn-body' },
          loading
            ? h('div', { className: 'pn-empty' }, '加载中…')
            : error
              ? h('div', { className: 'pn-empty' }, `读取失败：${error}`)
              : ordered.length === 0
                ? h('div', { className: 'pn-empty' },
                  h('div', null, '还没有项目'),
                  h('div', null, '新建一个，把脑子里的设想摊开'))
                : h('div', { className: 'pn-list' },
                  filterBar,
                  visible.length === 0
                    ? h('div', { className: 'pn-empty', style: { height: 'auto', paddingTop: 40 } },
                      h('div', null, '没有符合条件的项目'),
                      h('button', { type: 'button', className: 'pn-filter-clear', onClick: clearFilters }, '清除筛选'))
                    : h('div', { className: 'pn-grid', style: { marginTop: 14 } }, ...visible.map((item) => {
                      const stage = stageOf(item);
                      const cls = ['pn-pcard', `s-${stage.id}`];
                      if (stage.id === 'done') cls.push('done');
                      if (dragId === item.id) cls.push('dragging');
                      if (dragId && overId === item.id && dragId !== item.id) cls.push('drop-target');
                      return h('div', {
                        key: item.id,
                        className: cls.join(' '),
                        draggable: true,
                        onDragStart: (e) => onDragStart(e, item),
                        onDragOver: (e) => onDragOver(e, item),
                        onDrop: (e) => onDrop(e, item),
                        onDragEnd,
                        onClick: () => onOpen(item.id),
                        onDoubleClick: () => onOpen(item.id),
                        onContextMenu: (e) => openMenuAt(e, item.id),
                      },
                        h('div', {
                          className: 'grip',
                          title: '拖动排序',
                          onMouseDown: (e) => { e.stopPropagation(); armRef.current = item.id; },
                          onClick: (e) => e.stopPropagation(),
                        }, '⠿'),
                        h('h3', { title: item.name }, item.name),
                        h('div', { className: 'meta' },
                          h('span', { className: 'pn-stage', title: `进展：${stage.label}` },
                            h('i', { style: { background: stage.color } }),
                            stage.label),
                          h('span', null, `${item.cards} 张卡`),
                          item.starred > 0 ? h('span', null, `★ ${item.starred}`) : null,
                          h('span', null, formatTime(item.updatedAt)),
                        ),
                        renderTags(item),
                        h('button', {
                          type: 'button',
                          className: 'more',
                          title: '更多',
                          onClick: (e) => openMenu(e, item.id),
                        }, '⋯'),
                      );
                    })),
                ),
          menuFor && project ? h('div', {
            className: 'pn-menu',
            style: menuPos,
            ref: menuElRef,
            onMouseDown: (e) => e.stopPropagation(),
          },
            h('div', { className: 'pn-menu-head' }, '进展'),
            h('div', { className: 'pn-stages' }, ...STAGE_DEFS.map((stage) => h('button', {
              key: stage.id,
              type: 'button',
              className: 'pn-stage-btn' + (stageOf(project).id === stage.id ? ' on' : ''),
              onClick: () => onSetStage(project.id, stage.id),
            },
              h('i', { style: { background: stage.color } }),
              stage.label,
            ))),
            h('div', { className: 'pn-menu-sep' }),
            h('div', { className: 'pn-menu-head' }, '标签'),
            normalizeTags(project.tags).length > 0
              ? h('div', { style: { padding: '0 4px 4px' } },
                ...normalizeTags(project.tags).map((tag) => h('div', { key: tag, className: 'pn-tag-row' },
                  h('span', { className: 'pn-tag-name' }, tag),
                  h('button', {
                    type: 'button',
                    className: 'pn-tag-x',
                    title: '从这个项目移除',
                    onClick: () => removeTag(tag),
                  }, '✕'),
                )))
              : h('div', { className: 'pn-tag-none' }, '这个项目还没有标签'),
            h('div', { className: 'pn-tag-add' },
              h('input', {
                value: tagDraft,
                list: 'pn-tag-options',
                placeholder: '输入标签后回车',
                maxLength: 24,
                onChange: (e) => setTagDraft(e.target.value),
                onKeyDown: (e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  addTag(tagDraft);
                },
              }),
              h('button', {
                type: 'button',
                className: 'pn-tag-add-btn',
                disabled: tagDraft.trim() === '',
                onClick: () => addTag(tagDraft),
              }, '添加'),
            ),
            h('datalist', { id: 'pn-tag-options' },
              ...allTags.map((tag) => h('option', { key: tag, value: tag }))),
            h('div', { className: 'pn-menu-item', onClick: () => { setMenuFor(null); setTagAdmin(true); } },
              '⚙ 管理标签'),
            h('div', { className: 'pn-menu-sep' }),
            h('div', { className: 'pn-menu-item', onClick: () => { setMenuFor(null); onRename(project); } }, '✎ 重命名'),
            h('div', { className: 'pn-menu-item', onClick: () => { setMenuFor(null); onDuplicate(project); } }, '⧉ 复制项目'),
            h('div', { className: 'pn-menu-item danger', onClick: () => { setMenuFor(null); onRemove(project); } }, '✕ 删除项目'),
          ) : null,
          tagAdmin ? h('div', { className: 'pn-dialog-mask', onMouseDown: () => setTagAdmin(null) },
            h('div', { className: 'pn-dialog', onMouseDown: (e) => e.stopPropagation() },
              h('h3', null, '管理标签'),
              h('div', { className: 'pn-muted', style: { marginBottom: 10 } },
                '改名会应用到这个标签在所有项目里的写法；删除会把它从所有项目上摘掉。'),
              allTags.length === 0
                ? h('div', { className: 'pn-muted' }, '还没有任何标签')
                : h('div', { className: 'pn-tag-admin' }, ...allTags.map((tag) => h('div', { key: tag, className: 'pn-tag-admin-row' },
                  h('input', {
                    defaultValue: tag,
                    maxLength: 24,
                    onKeyDown: (e) => {
                      if (e.key !== 'Enter') return;
                      const next = e.currentTarget.value.trim();
                      if (next === '' || next === tag) return;
                      onTagRename(tag, next);
                      setTagAdmin(null);
                    },
                  }),
                  h('button', {
                    type: 'button',
                    className: 'pn-btn ghost',
                    onClick: (e) => {
                      const next = e.currentTarget.parentElement.querySelector('input').value.trim();
                      if (next === '' || next === tag) return;
                      onTagRename(tag, next);
                      setTagAdmin(null);
                    },
                  }, '改名'),
                  h('button', {
                    type: 'button',
                    className: 'pn-btn ghost danger',
                    onClick: () => {
                      if (!window.confirm(`删除标签「${tag}」？会从所有项目上摘掉。`)) return;
                      onTagRemove(tag);
                      setTagAdmin(null);
                    },
                  }, '删除'),
                ))),
              h('div', { className: 'pn-dialog-actions' },
                h('button', { type: 'button', className: 'pn-btn', onClick: () => setTagAdmin(null) }, '关闭')),
            )) : null,
        ),
      );
    }

    // ── panel root ──────────────────────────────────────────────────────────
    function Panel({ embedded }) {
      const [mode, setMode] = useState('list');
      const [projects, setProjects] = useState([]);
      const [loading, setLoading] = useState(true);
      const [error, setError] = useState('');
      const [doc, setDocState] = useState(null);
      const [epoch, setEpoch] = useState(0);
      const [toastText, setToastText] = useState('');
      const [dialog, setDialog] = useState(null);
      const [saveState, setSaveState] = useState('idle');

      const docRef = useRef(null);
      const undoRef = useRef([]);
      const redoRef = useRef([]);
      const saveTimer = useRef(null);
      const toastTimer = useRef(null);

      const toast = useCallback((text) => {
        setToastText(text);
        if (toastTimer.current) clearTimeout(toastTimer.current);
        toastTimer.current = setTimeout(() => setToastText(''), 2200);
      }, []);

      const refresh = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
          const value = await api('list');
          setProjects(Array.isArray(value.projects) ? value.projects : []);
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err));
        } finally {
          setLoading(false);
        }
      }, []);

      useEffect(() => { refresh(); }, [refresh]);

      // A full-screen rendering owns the frame: the floating widget hides while
      // it is up (without being marked "hidden", so it returns on exit).
      useEffect(() => {
        if (embedded) return undefined;
        setDockFullscreen(true);
        return () => {
          setDockFullscreen(false);
          // Leaving the full-screen panel gives the ball back — unless the user
          // deliberately hid it with a right click.
          if (dockState.mode === 'off' && !ballWasHidden()) setDockMode('ball', false);
        };
      }, [embedded]);

      const flushSave = useCallback(async (target) => {
        if (!target) return;
        setSaveState('saving');
        try {
          await api('save', { id: target.id, doc: target });
          setSaveState('saved');
        } catch (err) {
          setSaveState('error');
          toast(`保存失败：${err instanceof Error ? err.message : String(err)}`);
        }
      }, [toast]);

      const scheduleSave = useCallback((target) => {
        if (saveTimer.current) clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(() => { flushSave(target); }, 500);
      }, [flushSave]);

      const setDocNow = useCallback((next, bumpEpoch) => {
        docRef.current = next;
        setDocState(next);
        if (bumpEpoch) setEpoch((value) => value + 1);
      }, []);

      const onDoc = useCallback((next, options) => {
        const opts = options || {};
        if (opts.action === 'undo') {
          const prev = undoRef.current.pop();
          if (!prev) return;
          redoRef.current.push(docRef.current);
          setDocNow(prev, true);
          scheduleSave(prev);
          return;
        }
        if (opts.action === 'redo') {
          const forward = redoRef.current.pop();
          if (!forward) return;
          undoRef.current.push(docRef.current);
          setDocNow(forward, true);
          scheduleSave(forward);
          return;
        }
        if (!next) return;
        const previous = docRef.current;
        if (previous && opts.history !== false) {
          undoRef.current.push(previous);
          if (undoRef.current.length > 50) undoRef.current.shift();
          redoRef.current = [];
        }
        setDocNow(next, !!opts.bumpEpoch);
        if (opts.immediate) {
          if (saveTimer.current) clearTimeout(saveTimer.current);
          flushSave(next);
        } else {
          scheduleSave(next);
        }
      }, [flushSave, scheduleSave, setDocNow]);

      // Reopen the project that was on screen when the panel was last left,
      // so switching panels never throws the canvas away.
      useEffect(() => {
        let cancelled = false;
        let last = null;
        try { last = localStorage.getItem(LAST_KEY); } catch { last = null; }
        if (!last) return undefined;
        (async () => {
          try {
            const value = await api('load', { id: last });
            if (cancelled || !value || !value.doc) return;
            undoRef.current = [];
            redoRef.current = [];
            setDocNow(value.doc, true);
            setMode('canvas');
          } catch {
            try { localStorage.removeItem(LAST_KEY); } catch { /* ignore */ }
          }
        })();
        return () => { cancelled = true; };
      }, [setDocNow]);

      const openProject = useCallback(async (id) => {
        try {
          const value = await api('load', { id });
          undoRef.current = [];
          redoRef.current = [];
          setDocNow(value.doc, true);
          setMode('canvas');
          try { localStorage.setItem(LAST_KEY, id); } catch { /* ignore */ }
        } catch (err) {
          toast(`打开失败：${err instanceof Error ? err.message : String(err)}`);
          try { localStorage.removeItem(LAST_KEY); } catch { /* ignore */ }
        }
      }, [setDocNow, toast]);

      const createProject = useCallback(async (name) => {
        try {
          const value = await api('create', { name });
          undoRef.current = [];
          redoRef.current = [];
          setDocNow(value.doc, true);
          setMode('canvas');
          try { localStorage.setItem(LAST_KEY, value.doc.id); } catch { /* ignore */ }
        } catch (err) {
          toast(`新建失败：${err instanceof Error ? err.message : String(err)}`);
        }
      }, [setDocNow, toast]);

      const backToList = useCallback(() => {
        const current = docRef.current;
        if (current) {
          if (saveTimer.current) clearTimeout(saveTimer.current);
          flushSave(current);
        }
        try { localStorage.removeItem(LAST_KEY); } catch { /* ignore */ }
        setMode('list');
        refresh();
      }, [flushSave, refresh]);

      const exportDoc = useCallback(async (format) => {
        const current = docRef.current;
        if (!current) return;
        try {
          const result = await api('export', { id: current.id, format: format === 'md' ? 'md' : 'json' });
          toast(result && result.path ? `已导出到项目文件夹：${result.path}` : '已导出');
        } catch (error) {
          toast(`导出失败：${error && error.message ? error.message : '未知错误'}`);
        }
      }, [toast]);

      // Leaving the panel flushes whatever is pending.
      useEffect(() => () => {
        const current = docRef.current;
        if (current) apiKeepalive('save', { id: current.id, doc: current });
        if (saveTimer.current) clearTimeout(saveTimer.current);
      }, []);

      // Warn before an accidental reload with unsaved edits.
      useEffect(() => {
        const onBeforeUnload = (event) => {
          if (saveState === 'saving' || saveState === 'idle') return undefined;
          return undefined;
        };
        window.addEventListener('beforeunload', onBeforeUnload);
        return () => window.removeEventListener('beforeunload', onBeforeUnload);
      }, [saveState]);

      const renameProject = useCallback((project) => {
        setDialog({ kind: 'rename', project });
      }, []);

      const duplicateProject = useCallback(async (project) => {
        try {
          await api('duplicate', { id: project.id });
          toast('已复制项目');
          refresh();
        } catch (err) {
          toast(`复制失败：${err instanceof Error ? err.message : String(err)}`);
        }
      }, [refresh, toast]);

      const importProject = useCallback(async () => {
        const file = await pickFile('.json,application/json');
        if (!file) return;
        let parsed;
        try {
          parsed = JSON.parse(await file.text());
        } catch {
          toast('这个文件不是有效的 JSON');
          return;
        }
        const incoming = parsed && typeof parsed === 'object' && parsed.doc ? parsed.doc : parsed;
        if (!incoming || typeof incoming !== 'object' || !Array.isArray(incoming.cards)) {
          toast('这个 JSON 里没有项目笔记数据');
          return;
        }
        try {
          const result = await api('import', {
            doc: incoming,
            name: incoming.name || file.name.replace(/\.json$/i, ''),
          });
          toast(`已导入「${(result && result.doc && result.doc.name) || '项目'}」`);
          refresh();
        } catch (err) {
          toast(`导入失败：${err instanceof Error ? err.message : String(err)}`);
        }
      }, [refresh, toast]);

      const removeProject = useCallback(async (project) => {
        if (!window.confirm(`删除「${project.name}」？会移到回收站文件夹。`)) return;
        try {
          await api('remove', { id: project.id });
          toast('已删除');
          refresh();
        } catch (err) {
          toast(`删除失败：${err instanceof Error ? err.message : String(err)}`);
        }
      }, [refresh, toast]);

      // 阶段/标签只改 project.json 里的元数据，不碰画布内容，所以单独走 /meta。
      const setProjectStage = useCallback(async (id, stage) => {
        setProjects((prev) => prev.map((item) => (item.id === id ? { ...item, stage } : item)));
        try {
          await api('meta', { id, stage });
        } catch (err) {
          toast(`改进展失败：${err instanceof Error ? err.message : String(err)}`);
          refresh();
        }
      }, [refresh, toast]);

      const setProjectTags = useCallback(async (id, tags) => {
        const clean = normalizeTags(tags);
        setProjects((prev) => prev.map((item) => (item.id === id ? { ...item, tags: clean } : item)));
        try {
          await api('meta', { id, tags: clean });
        } catch (err) {
          toast(`改标签失败：${err instanceof Error ? err.message : String(err)}`);
          refresh();
        }
      }, [refresh, toast]);

      const reorderProjects = useCallback(async (ids) => {
        if (!Array.isArray(ids) || ids.length === 0) return;
        setProjects((prev) => {
          const byId = new Map(prev.map((item) => [item.id, item]));
          const next = [];
          ids.forEach((id, index) => {
            const item = byId.get(id);
            if (item) { next.push({ ...item, order: index }); byId.delete(id); }
          });
          // 没被这次提交覆盖到的项目（理论上不会有）追加在后面，保持数量不变。
          for (const item of byId.values()) next.push(item);
          return next;
        });
        try {
          await api('reorder', { ids });
        } catch (err) {
          toast(`排序没保存上：${err instanceof Error ? err.message : String(err)}`);
          refresh();
        }
      }, [refresh, toast]);

      const renameTag = useCallback(async (from, to) => {
        try {
          const result = await api('tag-rename', { from, to });
          toast(`已更新 ${(result && result.touched) || 0} 个项目的标签`);
          refresh();
        } catch (err) {
          toast(`改名失败：${err instanceof Error ? err.message : String(err)}`);
        }
      }, [refresh, toast]);

      const removeTag = useCallback(async (tag) => {
        try {
          const result = await api('tag-remove', { tag });
          toast(`已从 ${(result && result.touched) || 0} 个项目上摘掉`);
          refresh();
        } catch (err) {
          toast(`删除失败：${err instanceof Error ? err.message : String(err)}`);
        }
      }, [refresh, toast]);

      const savedHint = saveState === 'saving' ? '保存中…' : saveState === 'saved' ? '已保存' : saveState === 'error' ? '未保存' : '';

      const handleDock = useCallback(async () => {
        // Flush first: switching panels unmounts this Canvas.
        if (docRef.current) await flushSave(docRef.current);
        setDockMode('ball');
        try {
          const layout = pluginCtx && pluginCtx.get ? pluginCtx.get('layout') : null;
          if (layout) layout.selectPanel(null);
        } catch { /* ignore */ }
        toast('已收成悬浮球，点它就能回来');
      }, [flushSave, toast]);

      return h('div', { style: { height: '100%', minHeight: 0, position: 'relative' } },
        mode === 'canvas' && doc
          ? h(Canvas, {
            key: doc.id,
            doc,
            epoch,
            onDoc,
            onBack: backToList,
            onExport: exportDoc,
            onDock: embedded ? null : handleDock,
            autoFit: !!embedded,
            toast,
          })
          : h(ProjectList, {
            projects,
            loading,
            error,
            onCreate: () => setDialog({ kind: 'create' }),
            onOpen: openProject,
            onRename: renameProject,
            onDuplicate: duplicateProject,
            onRemove: removeProject,
            onImport: importProject,
            onRefresh: refresh,
            onSetStage: setProjectStage,
            onSetTags: setProjectTags,
            onReorder: reorderProjects,
            onTagRename: renameTag,
            onTagRemove: removeTag,
          }),
        h(NameDialog, {
          open: dialog !== null,
          title: dialog && dialog.kind === 'rename' ? '重命名项目' : '新建项目',
          initial: dialog && dialog.kind === 'rename' ? dialog.project.name : '未命名项目',
          confirmText: dialog && dialog.kind === 'rename' ? '保存' : '创建',
          onCancel: () => setDialog(null),
          onConfirm: async (name) => {
            const current = dialog;
            setDialog(null);
            if (!current) return;
            if (current.kind === 'create') {
              await createProject(name);
            } else if (current.kind === 'rename') {
              try {
                await api('rename', { id: current.project.id, name });
                if (docRef.current && docRef.current.id === current.project.id) {
                  setDocNow({ ...docRef.current, name }, false);
                }
                refresh();
              } catch (err) {
                toast(`改名失败：${err instanceof Error ? err.message : String(err)}`);
              }
            }
          },
        }),
        toastText ? h('div', { className: 'pn-toast' }, toastText) : null,
        mode === 'canvas' && savedHint
          ? h('div', {
            className: 'pn-muted',
            style: { position: 'absolute', right: 14, bottom: 56, zIndex: 60, pointerEvents: 'none' },
          }, savedHint)
          : null,
      );
    }

    // ── right-hand dock ─────────────────────────────────────────────────────
    class PanelBoundary extends React.Component {
      constructor(props) { super(props); this.state = { err: null }; }
      static getDerivedStateFromError(err) { return { err }; }
      componentDidCatch(err, info) {
        try {
          window.__pnRenderErr = String((err && err.stack) || err) + '\n---\n' + String((info && info.componentStack) || '');
        } catch (e) { /* ignore */ }
      }
      render() {
        if (this.state.err) {
          const message = String((this.state.err && this.state.err.message) || this.state.err);
          return h('div', {
            className: 'pn-root',
            style: { padding: 20, fontSize: 13, lineHeight: 1.7, overflow: 'auto' },
          },
            h('div', { style: { fontWeight: 600, marginBottom: 6 } }, '项目笔记出了点问题'),
            h('div', { className: 'pn-muted' }, message),
            h('div', { className: 'pn-muted', style: { marginTop: 10 } }, '点侧边栏其他地方再切回来试试；持续出现请把这条消息发给主人大肥鱼。'));
        }
        return this.props.children;
      }
    }

    function dockWidth() {
      try {
        const raw = Number(localStorage.getItem(DOCK_WIDTH_KEY));
        if (Number.isFinite(raw) && raw >= 320) return Math.round(raw);
      } catch { /* ignore */ }
      return 440;
    }

    function ballPos() {
      try {
        const raw = localStorage.getItem(BALL_POS_KEY);
        if (raw) {
          const value = JSON.parse(raw);
          if (Number.isFinite(value?.x) && Number.isFinite(value?.y)) {
            return {
              x: Math.max(8, Math.min(window.innerWidth - 56, value.x)),
              y: Math.max(8, Math.min(window.innerHeight - 56, value.y)),
            };
          }
        }
      } catch { /* ignore */ }
      return { x: Math.round(window.innerWidth - 76), y: Math.round(window.innerHeight * 0.42) };
    }

    function FloatingNotes() {
      const { mode, fullscreen } = useDockMode();
      const [width, setWidth] = useState(dockWidth);
      const [pos, setPos] = useState(ballPos);
      const [hover, setHover] = useState(false);
      const widthRef = useRef(width);
      const posRef = useRef(pos);
      widthRef.current = width;

      const startResize = (event) => {
        event.preventDefault();
        const startX = event.clientX;
        const startW = widthRef.current;
        const move = (e) => {
          const max = Math.round(window.innerWidth * 0.7);
          const next = Math.max(320, Math.min(max, startW + (startX - e.clientX)));
          widthRef.current = next;
          setWidth(next);
        };
        const up = () => {
          window.removeEventListener('mousemove', move);
          window.removeEventListener('mouseup', up);
          try { localStorage.setItem(DOCK_WIDTH_KEY, String(widthRef.current)); } catch { /* ignore */ }
        };
        window.addEventListener('mousemove', move);
        window.addEventListener('mouseup', up);
      };

      const startDrag = (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        const startX = event.clientX;
        const startY = event.clientY;
        const from = { ...posRef.current };
        let moved = false;
        const move = (e) => {
          const dx = e.clientX - startX;
          const dy = e.clientY - startY;
          if (!moved && Math.abs(dx) + Math.abs(dy) < 4) return;
          moved = true;
          const next = {
            x: Math.max(6, Math.min(window.innerWidth - 56, from.x + dx)),
            y: Math.max(6, Math.min(window.innerHeight - 56, from.y + dy)),
          };
          posRef.current = next;
          setPos(next);
        };
        const up = () => {
          window.removeEventListener('mousemove', move);
          window.removeEventListener('mouseup', up);
          if (moved) {
            try { localStorage.setItem(BALL_POS_KEY, JSON.stringify(posRef.current)); } catch { /* ignore */ }
          } else {
            setDockMode('open');
          }
        };
        window.addEventListener('mousemove', move);
        window.addEventListener('mouseup', up);
      };

      const expand = () => {
        setDockMode('off', false);
        try {
          const layout = pluginCtx && pluginCtx.get ? pluginCtx.get('layout') : null;
          if (layout) layout.selectPanel(PANEL_ID);
        } catch { /* ignore */ }
      };

      if (mode === 'ball' && !fullscreen) {
        return h('div', {
          key: 'pn-ball',
          className: 'pn-ball',
          onMouseEnter: () => setHover(true),
          onMouseLeave: () => setHover(false),
          style: {
            position: 'fixed',
            left: pos.x + 'px',
            top: pos.y + 'px',
            width: '50px',
            height: '50px',
            borderRadius: '50%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            pointerEvents: 'auto',
            cursor: hover ? 'pointer' : 'grab',
            zIndex: 80,
            color: '#ffffff',
            background: 'linear-gradient(145deg,#6aa6ff 0%,#3b81f0 46%,#2258c9 100%)',
            border: '1px solid rgba(255,255,255,.34)',
            boxShadow: hover
              ? '0 12px 26px rgba(24,72,190,.52), 0 4px 10px rgba(0,0,0,.3), inset 0 1px 0 rgba(255,255,255,.5), 0 0 0 7px rgba(59,129,240,.14)'
              : '0 8px 20px rgba(24,72,190,.42), 0 3px 8px rgba(0,0,0,.26), inset 0 1px 0 rgba(255,255,255,.42), 0 0 0 5px rgba(59,129,240,.09)',
            transform: hover ? 'translateY(-2px) scale(1.04)' : 'none',
            transition: 'transform .16s ease, box-shadow .16s ease, background .16s ease',
          },
          title: '项目笔记（单击打开，拖动可移动，右键隐藏）',
          onMouseDown: startDrag,
          onContextMenu: (event) => {
            event.preventDefault();
            setDockMode('off');
          },
        }, h('span', {
          style: { display: 'inline-flex', filter: 'drop-shadow(0 1px 1px rgba(10,30,80,.4))' },
        }, h(PanelIcon, { size: 24 })));
      }

      if (mode !== 'open' || fullscreen) return null;

      return h('div', { key: 'pn-dock', className: 'pn-dock', style: { width } },
        h('div', { className: 'pn-dock-grip', title: '拖动改宽度', onMouseDown: startResize }),
        h('div', { className: 'pn-dock-head' },
          h('div', { className: 'pn-dock-title' }, '项目笔记'),
          h('button', { type: 'button', className: 'pn-btn ghost', title: '展开成全屏面板', onClick: expand }, '⤢ 展开'),
          h('button', { type: 'button', className: 'pn-btn ghost', title: '收回成悬浮球', onClick: () => setDockMode('ball') }, '✕'),
        ),
        h('div', { className: 'pn-dock-body' }, h(PanelBoundary, null, h(Panel, { embedded: true }))),
      );
    }

    // ── registration ────────────────────────────────────────────────────────
    function apply(ctx) {
      pluginCtx = ctx;
      const slots = ctx.get ? ctx.get('slots') : ctx.slots;
      if (!slots) return;
      function PanelRoot() { return h(PanelBoundary, null, h(Panel, { embedded: false })); }
      slots.inject('main', () => slots.register({ name: 'main', key: PANEL_ID }, PanelRoot));
      slots.inject('shell.overlay', () => slots.register({ name: 'shell.overlay', id: 'project-notes-dock' }, FloatingNotes));
      slots.inject('sidebar.panellist', () => slots.register({
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: 60,
        label: () => '项目笔记',
      }, PanelIcon));
    }

    return { inject: ['slots'], apply };
  },
});
