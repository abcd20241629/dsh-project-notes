import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { filesFromDataTransfer, nextAttachTray, isPasteWell } from './attach-intake.js';

test('点回形针：关着的卡片展开，再点同一张收起，点另一张只留一张', () => {
  assert.equal(nextAttachTray(null, { type: 'toggle', cardId: 'a' }), 'a');
  assert.equal(nextAttachTray('a', { type: 'toggle', cardId: 'a' }), null);
  assert.equal(nextAttachTray('a', { type: 'toggle', cardId: 'b' }), 'b');
});

test('点画布空白、按 Esc、点到插件外面，灰区都收起', () => {
  assert.equal(nextAttachTray('a', { type: 'blank' }), null);
  assert.equal(nextAttachTray('a', { type: 'escape' }), null);
  assert.equal(nextAttachTray('a', { type: 'outside' }), null);
});

test('拖进来或粘贴的文件原样收下，空名字的截图补上文件名', () => {
  const dropped = filesFromDataTransfer({
    files: [{ name: '课表.csv', type: 'text/csv' }],
  });
  assert.deepEqual(dropped.map((file) => file.name), ['课表.csv']);

  const pasted = filesFromDataTransfer({
    files: [],
    items: [{ kind: 'file', getAsFile: () => ({ name: '笔记.md', type: 'text/markdown' }) }],
  });
  assert.deepEqual(pasted.map((file) => file.name), ['笔记.md']);

  const shot = filesFromDataTransfer({
    files: [{ name: '', type: 'image/png' }],
  }, 1700000000000);
  assert.equal(shot[0].name, '粘贴-1700000000000.png');
  assert.equal(shot[0].type, 'image/png');
});

test('粘贴纯文字不生成附件', () => {
  const files = filesFromDataTransfer({
    files: [],
    items: [{ kind: 'string', getAsFile: () => null }],
    getData: () => '明天下午开会',
  });
  assert.deepEqual(files, []);
});

test('只有粘贴框算文字输入，免得画布把 Ctrl+V 当成粘贴卡片', () => {
  const well = {
    getAttribute: (name) => (name === 'data-pn-paste' ? '' : null),
    closest: () => null,
  };
  const card = {
    getAttribute: () => null,
    closest: (sel) => (sel === '[data-pn-paste]' ? well : null),
  };
  assert.equal(isPasteWell(well), true);
  assert.equal(isPasteWell(card), true);
  assert.equal(isPasteWell({ getAttribute: () => null, closest: () => null }), false);
});

test('回形针不再直接打开文件管理器，灰区挂在卡片下方', () => {
  const source = readFileSync(new URL('./client.js', import.meta.url), 'utf8');
  const clipAt = source.indexOf("title: trayOpen ? '收起附件区' : '添加附件'");
  const clip = source.slice(clipAt, clipAt + 500);
  assert.match(clip, /onToggleTray\(card\.id\)/);
  assert.doesNotMatch(clip, /fileRef\.current\.click\(\)/);
  assert.match(source, /进入文件管理器选取/);
  assert.match(source, /data-pn-paste/);
  assert.match(source, /pn-attach-tray/);
  assert.match(source, /filesFromDataTransfer/);
  assert.match(source, /isPasteWell/);
});
