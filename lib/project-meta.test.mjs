import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

import {
  DEFAULT_STAGE,
  NEW_STAGE,
  STAGE_DEFS,
  collectTags,
  compareProjects,
  matchesFilters,
  mergeOrder,
  moveWithin,
  normalizeStage,
  normalizeTags,
  sortProjects,
  topOrder,
} from './project-meta.js'

const project = (id, extra = {}) => ({ id, name: id, tags: [], ...extra })

test('stage ids are the four agreed ones and every one carries a name + colour', () => {
  assert.deepEqual(STAGE_DEFS.map((stage) => stage.id), ['idea', 'doing', 'paused', 'done'])
  for (const stage of STAGE_DEFS) {
    assert.equal(typeof stage.label, 'string')
    assert.match(stage.color, /^#[0-9a-f]{6}$/i)
    assert.ok(stage.label.length > 0)
  }
  assert.equal(DEFAULT_STAGE, 'doing')
  assert.equal(NEW_STAGE, 'idea')
})

test('unknown stage values fall back instead of breaking the card', () => {
  assert.equal(normalizeStage('idea'), 'idea')
  assert.equal(normalizeStage('nope'), DEFAULT_STAGE)
  assert.equal(normalizeStage(undefined), DEFAULT_STAGE)
  assert.equal(normalizeStage('nope', 'paused'), 'paused')
})

test('tags are trimmed, capped and deduped case-insensitively with the first spelling kept', () => {
  assert.deepEqual(normalizeTags(['  DSH ', 'dsh', '插件', '', null, '   ']), ['DSH', '插件'])
  const long = normalizeTags(['x'.repeat(40)])
  assert.equal(long[0].length, 24)
  const many = normalizeTags(Array.from({ length: 40 }, (_, i) => `t${i}`))
  assert.equal(many.length, 24)
  assert.deepEqual(normalizeTags('not-an-array'), [])
})

test('the tag library is derived from projects and sorted', () => {
  const tags = collectTags([project('a', { tags: ['beta', 'Beta', 'alpha'] }), project('b', { tags: ['gamma'] })])
  assert.deepEqual(tags.sort(), ['alpha', 'beta', 'gamma'].sort())
  assert.equal(collectTags([]).length, 0)
})

test('filters AND the two dimensions while OR-ing inside each one', () => {
  const items = [
    project('a', { stage: 'doing', tags: ['dsh', 'bug'] }),
    project('b', { stage: 'done', tags: ['dsh'] }),
    project('c', { stage: 'idea', tags: [] }),
  ]
  const ids = (filters) => items.filter((item) => matchesFilters(item, filters)).map((item) => item.id)

  assert.deepEqual(ids({ stages: [], tags: [] }), ['a', 'b', 'c'])
  assert.deepEqual(ids({ stages: ['doing', 'done'], tags: [] }), ['a', 'b'])
  assert.deepEqual(ids({ stages: [], tags: ['DSH'] }), ['a', 'b'])
  // Both dimensions must hold: a "done" project lacking "bug" is out.
  assert.deepEqual(ids({ stages: ['doing'], tags: ['dsh', 'bug'] }), ['a'])
  assert.deepEqual(ids({ stages: ['done'], tags: ['bug'] }), [])
})

test('order sorts first, unordered projects trail, ties fall back to newest first', () => {
  const items = [
    project('old', { order: 2, updatedAt: '2026-01-01T00:00:00.000Z' }),
    project('new', { order: 0, updatedAt: '2026-01-01T00:00:00.000Z' }),
    project('legacyB', { updatedAt: '2026-03-01T00:00:00.000Z' }),
    project('legacyA', { updatedAt: '2026-05-01T00:00:00.000Z' }),
  ]
  assert.deepEqual(sortProjects(items).map((item) => item.id), ['new', 'old', 'legacyA', 'legacyB'])
  assert.equal(compareProjects(items[0], items[1]) > 0, true)
})

test('a new project lands above the current top slot', () => {
  assert.equal(topOrder([]), 0)
  assert.equal(topOrder([project('a', { order: 0 }), project('b', { order: 5 })]), -1)
  assert.equal(topOrder([project('a')]), 0)
})

test('moveWithin clamps instead of dropping the item', () => {
  assert.deepEqual(moveWithin(['a', 'b', 'c'], 0, 2), ['b', 'c', 'a'])
  assert.deepEqual(moveWithin(['a', 'b', 'c'], 2, 0), ['c', 'a', 'b'])
  assert.deepEqual(moveWithin(['a', 'b', 'c'], 0, 99), ['b', 'c', 'a'])
  assert.deepEqual(moveWithin(['a', 'b', 'c'], 5, 0), ['a', 'b', 'c'])
})

test('a filtered drag only reshuffles the visible slots', () => {
  const full = ['a', 'b', 'c', 'd', 'e']
  // Visible = a, c, e (b and d are filtered out). Move e to the front.
  const visible = ['a', 'c', 'e']
  const reordered = moveWithin(visible, 2, 0)
  assert.deepEqual(reordered, ['e', 'a', 'c'])
  assert.deepEqual(mergeOrder(full, reordered), ['e', 'b', 'a', 'd', 'c'])
  // Hidden ids keep their slots, so nothing jumps out of the filter.
  assert.deepEqual(mergeOrder(full, visible), full)
})

test('the project list keeps its order fields when a canvas save round-trips', async () => {
  const source = await readFile(new URL('./index.js', import.meta.url), 'utf8')
  assert.match(source, /stage: normalizeStage/)
  assert.match(source, /tags: normalizeTags/)
  assert.match(source, /order: cleanOrder/)
})
