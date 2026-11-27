const EXT_BY_MIME = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
  'text/plain': 'txt',
  'text/csv': 'csv',
};

export function nextAttachTray(openId, action) {
  if (!action) return openId ?? null;
  if (action.type === 'toggle') return openId === action.cardId ? null : action.cardId;
  if (action.type === 'blank' || action.type === 'escape' || action.type === 'outside') return null;
  return openId ?? null;
}

function listOf(value) {
  if (!value) return [];
  return typeof value.length === 'number' ? Array.from(value) : [];
}

function namePastedFile(file, now) {
  const name = file && file.name ? String(file.name) : '';
  if (name) return file;
  const type = (file && file.type) || 'application/octet-stream';
  const ext = EXT_BY_MIME[type] || 'bin';
  return { name: `粘贴-${now}.${ext}`, type, blob: file };
}

export function filesFromDataTransfer(data, now = Date.now()) {
  if (!data) return [];
  const fromFiles = listOf(data.files).filter(Boolean);
  const raw = fromFiles.length
    ? fromFiles
    : listOf(data.items)
      .filter((item) => item && item.kind === 'file' && typeof item.getAsFile === 'function')
      .map((item) => item.getAsFile())
      .filter(Boolean);
  return raw.map((file) => namePastedFile(file, now));
}

export function isPasteWell(el) {
  if (!el || typeof el.closest !== 'function') return false;
  if (typeof el.getAttribute === 'function' && el.getAttribute('data-pn-paste') != null) return true;
  return !!el.closest('[data-pn-paste]');
}
