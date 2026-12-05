/**
 * Host half of dsh-project-notes.
 *
 * Owns the on-disk store under `$DSH_HOME/project-notes/<id>/` and a small
 * same-origin HTTP bridge that client.js calls with fetch(). Layout:
 *
 *   project-notes/
 *     <id>/project.json
 *     <id>/attachments/<stored-name>
 *     _trash/<id>-<ts>/...
 *
 * Every route answers `{ ok: true, value }` or `{ ok: false, code, message }`.
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { NEW_STAGE, compareProjects, normalizeStage, normalizeTags, topOrder } from './project-meta.js'

const PREFIX = '/api/dsh-project-notes'
const MAX_JSON_BYTES = 8 * 1024 * 1024
const MAX_ATTACH_BYTES = 50 * 1024 * 1024
const ID_RE = /^[A-Za-z0-9_-]{1,80}$/
const STORED_RE = /^[^\\/\u0000-\u001f:*?"<>|]{1,200}$/

export const name = 'project-notes'
export const inject = ['webServer']

// ── storage helpers ─────────────────────────────────────────────────────────

function notesRoot() {
  const home = typeof process.env.DSH_HOME === 'string' ? process.env.DSH_HOME.trim() : ''
  const base = home !== '' ? path.resolve(home) : path.join(process.env.USERPROFILE || '.', '.dsh')
  return path.join(base, 'project-notes')
}

function safeId(value) {
  const id = String(value ?? '')
  if (!ID_RE.test(id) || id === '.' || id === '..') {
    throw Object.assign(new Error('invalid project id'), { code: 'bad-id' })
  }
  return id
}

function safeStored(value) {
  const stored = String(value ?? '')
  if (!STORED_RE.test(stored) || stored === '.' || stored === '..' || stored.includes('..')) {
    throw Object.assign(new Error('invalid attachment name'), { code: 'bad-name' })
  }
  return stored
}

function cleanName(value, fallback = '未命名项目') {
  const raw = String(value ?? '').replace(/[\r\n\t]/g, ' ').trim()
  const name = raw === '' ? fallback : raw
  return name.slice(0, 120)
}

function projectDir(id) {
  return path.join(notesRoot(), safeId(id))
}

/** A name that is safe to drop into an exported file name on Windows. */
function safeFileName(value, fallback) {
  const raw = cleanName(value, fallback).replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim()
  return raw === '' ? fallback : raw
}

function htmlToPlain(html) {
  return String(html ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(div|p|li)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n')
}

function docToMarkdown(doc) {
  const cards = Array.isArray(doc.cards) ? doc.cards : []
  const groups = Array.isArray(doc.groups) ? doc.groups : []
  const links = Array.isArray(doc.links) ? doc.links : []
  const byId = new Map(cards.map((card) => [card.id, card]))
  const groupOf = new Map()
  for (const group of groups) {
    for (const id of group.cardIds || []) groupOf.set(id, group.title)
  }
  const out = [`# ${doc.name || '项目笔记'}`, '', `> 更新于 ${doc.updatedAt || ''}`, '']
  cards.forEach((card, index) => {
    const group = groupOf.get(card.id)
    out.push(`## ${group ? `[${group}] ` : ''}卡片 ${index + 1}`, '')
    const text = htmlToPlain(card.html)
    out.push(text === '' ? '_（空卡片）_' : text, '')
    if (Array.isArray(card.attachments) && card.attachments.length > 0) {
      out.push(...card.attachments.map((file) => `- 附件：${file.name}`), '')
    }
  })
  const labelled = links.filter((link) => String(link.label || '').trim() !== '')
  if (labelled.length > 0) {
    out.push('## 连线', '')
    for (const link of labelled) {
      const from = byId.get(link.from)
      const to = byId.get(link.to)
      const head = (card) => {
        const text = htmlToPlain(card && card.html)
        return text === '' ? '（空卡片）' : text.split('\n')[0].slice(0, 40)
      }
      out.push(`- ${head(from)} → ${head(to)}：${link.label}`)
    }
    out.push('')
  }
  return `${out.join('\n').trimEnd()}\n`
}

async function ensureRoot() {
  await fs.mkdir(notesRoot(), { recursive: true })
}

async function readJsonFile(file, fallback) {
  try {
    const text = await fs.readFile(file, 'utf8')
    return JSON.parse(text)
  } catch (error) {
    if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return fallback
    throw error
  }
}

async function writeJsonAtomic(file, value) {
  const tmp = `${file}.${process.pid}.tmp`
  await fs.writeFile(tmp, JSON.stringify(value, null, 2), 'utf8')
  await fs.rename(tmp, file)
}

function nowIso() {
  return new Date().toISOString()
}

function newId() {
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`
  const rand = Math.random().toString(36).slice(2, 6)
  return `${stamp}-${rand}`
}

function emptyDoc(id, name, order = 0) {
  const at = nowIso()
  return {
    version: 1,
    id,
    name,
    stage: NEW_STAGE,
    tags: [],
    order,
    createdAt: at,
    updatedAt: at,
    viewport: { x: 0, y: 0, zoom: 1 },
    cards: [],
    links: [],
    groups: [],
  }
}

function asArray(value) {
  return Array.isArray(value) ? value : []
}

/** Accept anything the client sends, but never persist a structurally broken doc. */
function normalizeDoc(input, fallback) {
  const doc = input !== null && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const base = fallback !== null && typeof fallback === 'object' ? fallback : {}
  const viewport = doc.viewport !== null && typeof doc.viewport === 'object' ? doc.viewport : {}
  return {
    version: 1,
    id: String(base.id ?? doc.id ?? ''),
    name: cleanName(doc.name ?? base.name),
    // Presentation metadata lives beside the canvas payload, so it must survive
    // every save; a missing value falls back to what is already on disk.
    stage: normalizeStage(doc.stage ?? base.stage),
    tags: normalizeTags(doc.tags === undefined ? base.tags : doc.tags),
    order: cleanOrder(doc.order === undefined ? base.order : doc.order),
    createdAt: String(base.createdAt ?? doc.createdAt ?? nowIso()),
    updatedAt: nowIso(),
    viewport: {
      x: Number.isFinite(viewport.x) ? viewport.x : Number(base.viewport?.x) || 0,
      y: Number.isFinite(viewport.y) ? viewport.y : Number(base.viewport?.y) || 0,
      zoom: Number.isFinite(viewport.zoom) ? Math.min(2.5, Math.max(0.25, viewport.zoom)) : 1,
    },
    cards: asArray(doc.cards).filter((card) => card && typeof card === 'object' && typeof card.id === 'string'),
    links: asArray(doc.links).filter((link) => link && typeof link === 'object' && link.from && link.to),
    groups: asArray(doc.groups).filter((group) => group && typeof group === 'object' && typeof group.id === 'string'),
  }
}

function cleanOrder(value) {
  const order = Number(value)
  return Number.isFinite(order) ? order : null
}

/** Order value for a project created right now: it lands at the top of the grid. */
async function nextTopOrder() {
  const docs = []
  try {
    const entries = await fs.readdir(notesRoot(), { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('_') || entry.name.startsWith('.')) continue
      try {
        const doc = await readProject(entry.name)
        if (doc !== null) docs.push(doc)
      } catch {
        // Ignore an unreadable project when computing the next slot.
      }
    }
  } catch {
    return 0
  }
  return topOrder(docs)
}

async function patchProjectMeta(id, patch, options = {}) {
  const dir = projectDir(id)
  const file = path.join(dir, 'project.json')
  const raw = await readJsonFile(file, null)
  if (raw === null) return null
  if (patch.stage !== undefined) raw.stage = normalizeStage(patch.stage, normalizeStage(raw.stage))
  if (patch.tags !== undefined) raw.tags = normalizeTags(patch.tags)
  if (patch.order !== undefined && Number.isFinite(Number(patch.order))) raw.order = Number(patch.order)
  // Dragging a card and renaming a tag are not edits to the project itself, so
  // they must not move it up the "最近更新" order behind the user's back.
  if (options.touch !== false) raw.updatedAt = nowIso()
  await writeJsonAtomic(file, raw)
  return normalizeDoc(raw, raw)
}

async function allProjects() {
  const docs = []
  try {
    const entries = await fs.readdir(notesRoot(), { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('_') || entry.name.startsWith('.')) continue
      try {
        const doc = await readProject(entry.name)
        if (doc !== null) docs.push(doc)
      } catch {
        // Skip a broken project directory.
      }
    }
  } catch {
    // A missing root simply means nothing to scan.
  }
  return docs
}

async function readProject(id) {
  const dir = projectDir(id)
  const doc = await readJsonFile(path.join(dir, 'project.json'), null)
  if (doc === null) return null
  return normalizeDoc(doc, doc)
}

/**
 * Old projects predate `order`. Give each one a stable slot once, derived from
 * the timeline they were already shown in, so the list does not reshuffle the
 * first time somebody drags a card.
 */
async function backfillOrders(docs) {
  const legacy = docs.filter((doc) => !Number.isFinite(doc.order))
  if (legacy.length === 0) return
  const ordered = docs.filter((doc) => Number.isFinite(doc.order))
  let next = ordered.length === 0 ? 0 : Math.max(...ordered.map((doc) => doc.order)) + 1
  legacy.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
  for (const doc of legacy) {
    const order = next
    next += 1
    doc.order = order
    try {
      const file = path.join(projectDir(doc.id), 'project.json')
      const raw = await readJsonFile(file, null)
      if (raw !== null) {
        raw.order = order
        await writeJsonAtomic(file, raw)
      }
    } catch {
      // A project that cannot be rewritten still lists fine; the next success wins.
    }
  }
}

// Appends " (2)", " (3)"… when a project with the same display name already exists.
async function uniqueName(base) {
  const wanted = cleanName(base)
  const used = new Set()
  try {
    const entries = await fs.readdir(notesRoot(), { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('_') || entry.name.startsWith('.')) continue
      const doc = await readProject(entry.name)
      if (doc) used.add(doc.name)
    }
  } catch {
    // A missing root simply means nothing to compare against.
  }
  if (!used.has(wanted)) return wanted
  let index = 2
  while (used.has(`${wanted} (${index})`)) index += 1
  return `${wanted} (${index})`
}

// ── http helpers ────────────────────────────────────────────────────────────

function writeJson(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
  })
  res.end(payload)
}

function ok(res, value) {
  writeJson(res, 200, { ok: true, value })
}

function fail(res, status, code, message) {
  writeJson(res, status, { ok: false, code, message })
}

function requestAllowed(req) {
  if (req.headers['sec-fetch-site'] === 'cross-site') return false
  const host = req.headers.host
  const origin = req.headers.origin
  if (typeof origin === 'string' && origin !== '') {
    try {
      if (new URL(origin).host !== host) return false
    } catch {
      return false
    }
  }
  return true
}

async function readBody(req, limit) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    if (size > limit) return null
    chunks.push(buffer)
  }
  return Buffer.concat(chunks)
}

async function readJsonBody(req) {
  const buffer = await readBody(req, MAX_JSON_BYTES)
  if (buffer === null) return undefined
  try {
    return JSON.parse(buffer.toString('utf8'))
  } catch {
    return undefined
  }
}

function queryOf(req) {
  try {
    return new URL(String(req.url ?? '/'), 'http://localhost').searchParams
  } catch {
    return new URLSearchParams()
  }
}

const MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
}

function openWithShell(filePath) {
  // ShellExecute through explorer: opens with the default app, and when the
  // extension has no handler Windows shows the "how do you want to open this"
  // picker instead of failing silently (which is what rundll32 does).
  return new Promise((resolve, reject) => {
    execFile('explorer.exe', [filePath], { windowsHide: true }, (error) => {
      // explorer exits with 1 even on success; only a spawn failure matters.
      if (error && error.code !== 1) reject(error)
      else resolve()
    })
  })
}

function copyFileToClipboard(filePath) {
  // Put the real file on the Windows clipboard (CF_HDROP), so the user can
  // Ctrl+V it into Explorer / another folder and get the actual file.
  const quoted = `'${String(filePath).replace(/'/g, "''")}'`;
  const script = [
    'Add-Type -AssemblyName System.Windows.Forms',
    '$col = New-Object System.Collections.Specialized.StringCollection',
    `$col.Add(${quoted})`,
    '[System.Windows.Forms.Clipboard]::SetFileDropList($col)',
  ].join('; ');
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-STA', '-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 15000 }, (error, stdout, stderr) => {
      if (error) reject(new Error(String(stderr || error.message || 'clipboard failed')))
      else resolve()
    })
  })
}

function revealInExplorer(filePath) {
  return new Promise((resolve, reject) => {
    execFile('explorer.exe', [`/select,${filePath}`], { windowsHide: true }, (error) => {
      // explorer returns a non-zero exit code even when it works; only a spawn failure matters.
      if (error && error.code !== 1) reject(error)
      else resolve()
    })
  })
}

/**
 * Files sitting on the Windows clipboard as CF_HDROP (what Explorer puts there
 * when you press Ctrl+C on a file). The browser often exposes only a `Files`
 * type marker for those and hands over no actual File object, so the web side
 * asks the host to read the real paths.
 */
function readClipboardFiles() {
  const script = [
    // 中文路径：不固定 stdout 编码就会被按 GBK 吐出来，Node 侧解成乱码。
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    'Add-Type -AssemblyName System.Windows.Forms',
    '$out = @()',
    'if ([System.Windows.Forms.Clipboard]::ContainsFileDropList()) {',
    '  foreach ($p in [System.Windows.Forms.Clipboard]::GetFileDropList()) { $out += $p }',
    '}',
    '$out | ConvertTo-Json -Compress',
  ].join('; ')
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-STA', '-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 15000, encoding: 'utf8' }, (error, stdout) => {
      if (error) {
        reject(new Error(String(error.message || 'clipboard read failed')))
        return
      }
      const raw = String(stdout || '').trim()
      if (raw === '') return resolve([])
      try {
        const parsed = JSON.parse(raw)
        const list = Array.isArray(parsed) ? parsed : [parsed]
        resolve(list.filter((item) => typeof item === 'string' && item.trim() !== ''))
      } catch {
        resolve([])
      }
    })
  })
}

// ── routes ──────────────────────────────────────────────────────────────────

function makeRoutes() {
  const guarded = (handler) => async (req, res) => {
    try {
      if (!requestAllowed(req)) return fail(res, 403, 'forbidden', 'cross-site requests are not allowed')
      if (req.method !== 'POST') return fail(res, 405, 'bad-method', `method not allowed: ${req.method}`)
      return await handler(req, res)
    } catch (error) {
      const code = (error && error.code) || 'internal'
      return fail(res, 500, String(code), error instanceof Error ? error.message : String(error))
    }
  }

  return [
    {
      kind: 'exact',
      path: `${PREFIX}/list`,
      handler: guarded(async (req, res) => {
        await ensureRoot()
        const docs = await allProjects()
        await backfillOrders(docs)
        docs.sort(compareProjects)
        const projects = docs.map((doc) => ({
          id: doc.id,
          name: doc.name,
          cards: doc.cards.length,
          starred: doc.cards.filter((card) => card.starred === true).length,
          stage: normalizeStage(doc.stage),
          tags: normalizeTags(doc.tags),
          order: doc.order,
          createdAt: doc.createdAt,
          updatedAt: doc.updatedAt,
        }))
        return ok(res, { projects })
      }),
    },
    {
      kind: 'exact',
      path: `${PREFIX}/meta`,
      handler: guarded(async (req, res) => {
        const body = await readJsonBody(req)
        if (body === undefined) return fail(res, 400, 'bad-body', 'malformed JSON body')
        const doc = await patchProjectMeta(safeId(body?.id), {
          stage: body?.stage,
          tags: body?.tags,
          order: body?.order,
        })
        if (doc === null) return fail(res, 404, 'not-found', 'project not found')
        return ok(res, { id: doc.id, stage: doc.stage, tags: doc.tags, order: doc.order })
      }),
    },
    {
      kind: 'exact',
      path: `${PREFIX}/reorder`,
      // One write per project: the client sends the full list order it just showed.
      handler: guarded(async (req, res) => {
        const body = await readJsonBody(req)
        if (body === undefined) return fail(res, 400, 'bad-body', 'malformed JSON body')
        const ids = asArray(body?.ids).map((value) => String(value ?? '')).filter(Boolean)
        let index = 0
        for (const id of ids) {
          try {
            await patchProjectMeta(safeId(id), { order: index }, { touch: false })
            index += 1
          } catch {
            // Skip an id that vanished mid-drag; the rest of the order still lands.
          }
        }
        return ok(res, { count: index })
      }),
    },
    {
      kind: 'exact',
      path: `${PREFIX}/tag-rename`,
      handler: guarded(async (req, res) => {
        const body = await readJsonBody(req)
        if (body === undefined) return fail(res, 400, 'bad-body', 'malformed JSON body')
        const from = normalizeTags([body?.from])[0]
        const to = normalizeTags([body?.to])[0]
        if (!from) return fail(res, 400, 'bad-tag', 'from is required')
        let touched = 0
        for (const doc of await allProjects()) {
          const tags = normalizeTags(doc.tags)
          const lower = from.toLowerCase()
          if (!tags.some((tag) => tag.toLowerCase() === lower)) continue
          const next = normalizeTags(tags.map((tag) => (tag.toLowerCase() === lower ? to || tag : tag)))
          await patchProjectMeta(doc.id, { tags: to ? next : next.filter((tag) => tag.toLowerCase() !== lower) })
          touched += 1
        }
        return ok(res, { touched })
      }),
    },
    {
      kind: 'exact',
      path: `${PREFIX}/tag-remove`,
      handler: guarded(async (req, res) => {
        const body = await readJsonBody(req)
        if (body === undefined) return fail(res, 400, 'bad-body', 'malformed JSON body')
        const target = normalizeTags([body?.tag])[0]
        if (!target) return fail(res, 400, 'bad-tag', 'tag is required')
        const lower = target.toLowerCase()
        let touched = 0
        for (const doc of await allProjects()) {
          const tags = normalizeTags(doc.tags)
          if (!tags.some((tag) => tag.toLowerCase() === lower)) continue
          await patchProjectMeta(doc.id, { tags: tags.filter((tag) => tag.toLowerCase() !== lower) })
          touched += 1
        }
        return ok(res, { touched })
      }),
    },
    {
      kind: 'exact',
      path: `${PREFIX}/create`,
      handler: guarded(async (req, res) => {
        const body = await readJsonBody(req)
        if (body === undefined) return fail(res, 400, 'bad-body', 'malformed JSON body')
        await ensureRoot()
        const id = newId()
        const name = cleanName(body?.name)
        const dir = projectDir(id)
        await fs.mkdir(path.join(dir, 'attachments'), { recursive: true })
        const doc = emptyDoc(id, name, await nextTopOrder())
        if (body && body.stage !== undefined) doc.stage = normalizeStage(body.stage, doc.stage)
        if (body && body.tags !== undefined) doc.tags = normalizeTags(body.tags)
        await writeJsonAtomic(path.join(dir, 'project.json'), doc)
        return ok(res, { id, doc })
      }),
    },
    {
      kind: 'exact',
      path: `${PREFIX}/load`,
      handler: guarded(async (req, res) => {
        const body = await readJsonBody(req)
        if (body === undefined) return fail(res, 400, 'bad-body', 'malformed JSON body')
        const doc = await readProject(body?.id)
        if (doc === null) return fail(res, 404, 'not-found', 'project not found')
        return ok(res, { doc })
      }),
    },
    {
      kind: 'exact',
      path: `${PREFIX}/save`,
      handler: guarded(async (req, res) => {
        const body = await readJsonBody(req)
        if (body === undefined) return fail(res, 400, 'bad-body', 'malformed JSON body')
        const id = safeId(body?.id)
        const dir = projectDir(id)
        const existing = await readJsonFile(path.join(dir, 'project.json'), null)
        if (existing === null) return fail(res, 404, 'not-found', 'project not found')
        const doc = normalizeDoc(body?.doc, { ...existing, id })
        doc.id = id
        await writeJsonAtomic(path.join(dir, 'project.json'), doc)
        return ok(res, { id, updatedAt: doc.updatedAt })
      }),
    },
    {
      kind: 'exact',
      path: `${PREFIX}/export`,
      handler: guarded(async (req, res) => {
        const body = await readJsonBody(req)
        if (body === undefined) return fail(res, 400, 'bad-body', 'malformed JSON body')
        const id = safeId(body?.id)
        const dir = projectDir(id)
        const doc = await readJsonFile(path.join(dir, 'project.json'), null)
        if (doc === null) return fail(res, 404, 'not-found', 'project not found')
        const format = body?.format === 'md' ? 'md' : 'json'
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
        const file = path.join(dir, `${safeFileName(doc.name, id)}-${stamp}.${format}`)
        const content = format === 'json' ? JSON.stringify(doc, null, 2) : docToMarkdown(doc)
        await fs.writeFile(file, content, 'utf8')
        return ok(res, { path: file, format })
      }),
    },
    {
      kind: 'exact',
      path: `${PREFIX}/rename`,
      handler: guarded(async (req, res) => {
        const body = await readJsonBody(req)
        if (body === undefined) return fail(res, 400, 'bad-body', 'malformed JSON body')
        const id = safeId(body?.id)
        const dir = projectDir(id)
        const doc = await readJsonFile(path.join(dir, 'project.json'), null)
        if (doc === null) return fail(res, 404, 'not-found', 'project not found')
        doc.name = cleanName(body?.name, doc.name)
        doc.updatedAt = nowIso()
        await writeJsonAtomic(path.join(dir, 'project.json'), doc)
        return ok(res, { id, name: doc.name })
      }),
    },
    {
      kind: 'exact',
      path: `${PREFIX}/duplicate`,
      handler: guarded(async (req, res) => {
        const body = await readJsonBody(req)
        if (body === undefined) return fail(res, 400, 'bad-body', 'malformed JSON body')
        const sourceId = safeId(body?.id)
        const sourceDir = projectDir(sourceId)
        const sourceDoc = await readJsonFile(path.join(sourceDir, 'project.json'), null)
        if (sourceDoc === null) return fail(res, 404, 'not-found', 'project not found')
        const id = newId()
        const dir = projectDir(id)
        await fs.cp(sourceDir, dir, { recursive: true })
        // A copy keeps the stage and tags but takes its own slot at the top.
        const order = await nextTopOrder()
        const doc = normalizeDoc(
          {
            ...sourceDoc,
            id,
            name: `${cleanName(sourceDoc.name)} 副本`,
            order,
            createdAt: nowIso(),
          },
          { ...sourceDoc, id },
        )
        doc.order = order
        await writeJsonAtomic(path.join(dir, 'project.json'), doc)
        return ok(res, { id, doc })
      }),
    },
    {
      kind: 'exact',
      path: `${PREFIX}/remove`,
      handler: guarded(async (req, res) => {
        const body = await readJsonBody(req)
        if (body === undefined) return fail(res, 400, 'bad-body', 'malformed JSON body')
        const id = safeId(body?.id)
        const dir = projectDir(id)
        try {
          await fs.access(dir)
        } catch {
          return fail(res, 404, 'not-found', 'project not found')
        }
        await ensureRoot()
        const trash = path.join(notesRoot(), '_trash')
        await fs.mkdir(trash, { recursive: true })
        const target = path.join(trash, `${id}-${Date.now()}`)
        await fs.rename(dir, target)
        return ok(res, { movedTo: path.basename(target) })
      }),
    },
    {
      kind: 'exact',
      path: `${PREFIX}/import`,
      handler: guarded(async (req, res) => {
        const body = await readJsonBody(req)
        if (body === undefined) return fail(res, 400, 'bad-body', 'malformed JSON body')
        const incoming = body?.doc
        if (incoming === null || typeof incoming !== 'object') return fail(res, 400, 'bad-doc', 'doc is required')
        await ensureRoot()
        const id = newId()
        const dir = projectDir(id)
        await fs.mkdir(path.join(dir, 'attachments'), { recursive: true })
        const doc = normalizeDoc({ ...incoming, id, name: await uniqueName(body?.name ?? incoming.name) }, { id })
        doc.id = id
        await writeJsonAtomic(path.join(dir, 'project.json'), doc)
        return ok(res, { id, doc })
      }),
    },
    {
      kind: 'exact',
      path: `${PREFIX}/upload`,
      handler: guarded(async (req, res) => {
        const query = queryOf(req)
        const id = safeId(query.get('id'))
        const displayName = cleanName(query.get('name'), 'attachment')
        const buffer = await readBody(req, MAX_ATTACH_BYTES)
        if (buffer === null) return fail(res, 413, 'too-large', `attachment exceeds ${MAX_ATTACH_BYTES} bytes`)
        if (buffer.length === 0) return fail(res, 400, 'empty', 'empty attachment body')
        const dir = projectDir(id)
        await fs.access(path.join(dir, 'project.json'))
        const attachDir = path.join(dir, 'attachments')
        await fs.mkdir(attachDir, { recursive: true })
        const safeName = displayName.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80)
        const stamp = Date.now().toString(36)
        const rand = Math.random().toString(36).slice(2, 6)
        const stored = `a${stamp}${rand}-${safeName}`
        await fs.writeFile(path.join(attachDir, stored), buffer)
        return ok(res, { stored, name: displayName, size: buffer.length })
      }),
    },
    {
      kind: 'exact',
      path: `${PREFIX}/clipboard-files`,
      handler: guarded(async (req, res) => {
        const body = await readJsonBody(req)
        if (body === undefined) return fail(res, 400, 'bad-body', 'malformed JSON body')
        const id = safeId(body?.id)
        await fs.access(path.join(projectDir(id), 'project.json'))
        let paths = []
        try {
          paths = await readClipboardFiles()
        } catch (error) {
          return fail(res, 500, 'clipboard-failed', error instanceof Error ? error.message : String(error))
        }
        if (paths.length === 0) return ok(res, { added: [] })
        const attachDir = path.join(projectDir(id), 'attachments')
        await fs.mkdir(attachDir, { recursive: true })
        const added = []
        for (const source of paths.slice(0, 24)) {
          try {
            const stat = await fs.stat(source)
            if (!stat.isFile() || stat.size > MAX_ATTACH_BYTES) continue
            const name = path.basename(source)
            const stamp = Date.now().toString(36)
            const rand = Math.random().toString(36).slice(2, 6)
            const stored = `a${stamp}${rand}-${name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80)}`
            await fs.copyFile(source, path.join(attachDir, stored))
            added.push({ stored, name, size: stat.size })
          } catch {
            // A single unreadable path must not sink the whole paste.
          }
        }
        return ok(res, { added })
      }),
    },
    {
      kind: 'exact',
      path: `${PREFIX}/open`,
      handler: guarded(async (req, res) => {
        const body = await readJsonBody(req)
        if (body === undefined) return fail(res, 400, 'bad-body', 'malformed JSON body')
        const dir = projectDir(body?.id)
        const file = path.join(dir, 'attachments', safeStored(body?.stored))
        await fs.access(file)
        await openWithShell(file)
        return ok(res, { opened: true })
      }),
    },
    {
      kind: 'exact',
      path: `${PREFIX}/copy-file`,
      handler: guarded(async (req, res) => {
        const body = await readJsonBody(req)
        if (body === undefined) return fail(res, 400, 'bad-body', 'malformed JSON body')
        const dir = projectDir(body?.id)
        const file = path.join(dir, 'attachments', safeStored(body?.stored))
        await fs.access(file)
        await copyFileToClipboard(file)
        return ok(res, { copied: true })
      }),
    },
    {
      kind: 'exact',
      path: `${PREFIX}/attach-path`,
      handler: guarded(async (req, res) => {
        const body = await readJsonBody(req)
        if (body === undefined) return fail(res, 400, 'bad-body', 'malformed JSON body')
        const dir = projectDir(body?.id)
        const file = path.join(dir, 'attachments', safeStored(body?.stored))
        await fs.access(file)
        return ok(res, { path: file })
      }),
    },
    {
      kind: 'exact',
      path: `${PREFIX}/remove-attachment`,
      handler: guarded(async (req, res) => {
        const body = await readJsonBody(req)
        if (body === undefined) return fail(res, 400, 'bad-body', 'malformed JSON body')
        const dir = projectDir(body?.id)
        const file = path.join(dir, 'attachments', safeStored(body?.stored))
        try {
          await fs.unlink(file)
        } catch (error) {
          if (!error || error.code !== 'ENOENT') throw error
        }
        return ok(res, { removed: true })
      }),
    },
    {
      kind: 'exact',
      path: `${PREFIX}/reveal`,
      handler: guarded(async (req, res) => {
        const body = await readJsonBody(req)
        if (body === undefined) return fail(res, 400, 'bad-body', 'malformed JSON body')
        const dir = projectDir(body?.id)
        const file = path.join(dir, 'attachments', safeStored(body?.stored))
        await fs.access(file)
        await revealInExplorer(file)
        return ok(res, { revealed: true })
      }),
    },
    {
      kind: 'exact',
      path: `${PREFIX}/attachment-text`,
      handler: guarded(async (req, res) => {
        const body = await readJsonBody(req)
        if (body === undefined) return fail(res, 400, 'bad-body', 'malformed JSON body')
        const dir = projectDir(body?.id)
        const file = path.join(dir, 'attachments', safeStored(body?.stored))
        const stat = await fs.stat(file)
        const cap = 1024 * 1024
        const length = Math.min(stat.size, cap)
        const handle = await fs.open(file, 'r')
        let buffer
        try {
          buffer = Buffer.alloc(length)
          await handle.read(buffer, 0, length, 0)
        } finally {
          await handle.close()
        }
        return ok(res, { text: buffer.toString('utf8'), truncated: stat.size > cap, size: stat.size })
      }),
    },
    {
      kind: 'exact',
      path: `${PREFIX}/attachment`,
      handler: async (req, res) => {
        try {
          if (!requestAllowed(req)) return fail(res, 403, 'forbidden', 'cross-site requests are not allowed')
          if (req.method !== 'GET') return fail(res, 405, 'bad-method', 'method not allowed')
          const query = queryOf(req)
          const dir = projectDir(query.get('id'))
          const file = path.join(dir, 'attachments', safeStored(query.get('stored')))
          const buffer = await fs.readFile(file)
          const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream'
          res.writeHead(200, {
            'content-type': type,
            'content-length': buffer.length,
            'cache-control': 'private, max-age=300',
          })
          res.end(buffer)
        } catch (error) {
          const status = error && error.code === 'ENOENT' ? 404 : 500
          return fail(res, status, 'attachment-failed', error instanceof Error ? error.message : String(error))
        }
      },
    },
  ]
}

// ── plugin entry ────────────────────────────────────────────────────────────

export function apply(ctx) {
  ctx.inject(['webServer'], (scope) => {
    const routes = makeRoutes()
    scope.effect(() => {
      const disposers = routes.map((route) => scope.webServer.register(route))
      return () => {
        for (const dispose of disposers) {
          try {
            if (typeof dispose === 'function') dispose()
          } catch {
            // A route already removed by teardown is not an error.
          }
        }
      }
    }, 'project-notes: bridge routes')
  })
}
