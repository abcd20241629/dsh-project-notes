/**
 * Pure rules for project metadata: stage, tags, manual order.
 *
 * Kept free of DOM and fs so it can be unit-tested, and mirrored inline inside
 * lib/client.js (the browser half is a single file and cannot import).
 */

export const STAGES = ['idea', 'doing', 'paused', 'done'];

export const STAGE_DEFS = [
  { id: 'idea', label: '想法', color: '#8a919b' },
  { id: 'doing', label: '进行中', color: '#2f7cf6' },
  { id: 'paused', label: '已暂停', color: '#c9a227' },
  { id: 'done', label: '已完成', color: '#22a35e' },
];

export const STAGE_BY_ID = Object.fromEntries(STAGE_DEFS.map((stage) => [stage.id, stage]));

/** Legacy projects (no stage field) read as "进行中". */
export const DEFAULT_STAGE = 'doing';
/** A brand new project starts as "想法". */
export const NEW_STAGE = 'idea';

export const TAG_MAX_COUNT = 24;
export const TAG_MAX_LENGTH = 24;

export function tagKey(tag) {
  return String(tag ?? '').trim().toLowerCase();
}

export function normalizeStage(value, fallback = DEFAULT_STAGE) {
  const stage = String(value ?? '');
  return STAGES.includes(stage) ? stage : fallback;
}

/** Trim, cap, and dedupe case-insensitively (first spelling wins). */
export function normalizeTags(value) {
  const list = Array.isArray(value) ? value : [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const tag = String(item ?? '').replace(/[\r\n\t]/g, ' ').trim().slice(0, TAG_MAX_LENGTH);
    if (tag === '') continue;
    const key = tagKey(tag);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
    if (out.length >= TAG_MAX_COUNT) break;
  }
  return out;
}

export function normalizeOrder(value) {
  return Number.isFinite(value) ? value : null;
}

/** The tag library is derived: a tag exists while some project still carries it. */
export function collectTags(projects) {
  const seen = new Map();
  for (const project of Array.isArray(projects) ? projects : []) {
    for (const tag of normalizeTags(project && project.tags)) {
      const key = tagKey(tag);
      if (!seen.has(key)) seen.set(key, tag);
    }
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

/**
 * Stage filter is OR inside its own dimension, tags are AND inside theirs, and
 * the two dimensions are AND-ed together: everything the user ticked must hold.
 */
export function matchesFilters(project, filters) {
  const stages = (filters && filters.stages) || [];
  const tags = (filters && filters.tags) || [];
  if (stages.length > 0) {
    const stage = normalizeStage(project && project.stage);
    if (!stages.includes(stage)) return false;
  }
  if (tags.length > 0) {
    const own = new Set(normalizeTags(project && project.tags).map(tagKey));
    for (const tag of tags) {
      if (!own.has(tagKey(tag))) return false;
    }
  }
  return true;
}

export function filterProjects(projects, filters) {
  const list = Array.isArray(projects) ? projects : [];
  if (!filters || ((!filters.stages || filters.stages.length === 0) && (!filters.tags || filters.tags.length === 0))) {
    return list.slice();
  }
  return list.filter((project) => matchesFilters(project, filters));
}

/** Sort key: explicit order first, legacy projects (null) after them, newest first. */
export function compareProjects(a, b) {
  const ao = Number.isFinite(a && a.order) ? a.order : Number.MAX_SAFE_INTEGER;
  const bo = Number.isFinite(b && b.order) ? b.order : Number.MAX_SAFE_INTEGER;
  if (ao !== bo) return ao - bo;
  return String((b && b.updatedAt) || '').localeCompare(String((a && a.updatedAt) || ''));
}

export function sortProjects(projects) {
  return (Array.isArray(projects) ? projects.slice() : []).sort(compareProjects);
}

/** Move one item inside a list; out-of-range targets clamp to the ends. */
export function moveWithin(list, from, to) {
  const next = Array.isArray(list) ? list.slice() : [];
  if (from < 0 || from >= next.length) return next;
  const clamped = Math.max(0, Math.min(next.length - 1, to));
  const [picked] = next.splice(from, 1);
  next.splice(clamped, 0, picked);
  return next;
}

/**
 * A drag reorders the visible subset only. Put the reordered visible ids back
 * into the full sequence at the slots the visible items already occupied, so a
 * hidden project never shifts because of a filtered drag.
 */
export function mergeOrder(fullIds, visibleIds) {
  const full = Array.isArray(fullIds) ? fullIds.slice() : [];
  const visible = Array.isArray(visibleIds) ? visibleIds.slice() : [];
  const slots = new Set(visible);
  const queue = visible.slice();
  return full.map((id) => (slots.has(id) && queue.length > 0 ? queue.shift() : id));
}

/** Next order value for a project created now: just above the current top. */
export function topOrder(projects) {
  let min = null;
  for (const project of Array.isArray(projects) ? projects : []) {
    const order = project && project.order;
    if (!Number.isFinite(order)) continue;
    min = min === null ? order : Math.min(min, order);
  }
  return min === null ? 0 : min - 1;
}
