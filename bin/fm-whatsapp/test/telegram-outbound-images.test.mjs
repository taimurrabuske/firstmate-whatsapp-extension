// Offline transport fixtures for requested images sent over Telegram.
// No network: every Bot API call goes to an injected fetcher, and every image
// is a few synthetic bytes that only carry the format's magic number.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { Store, readJson, writeJson, sha256 } from '../core.mjs';
import { stageAttachment, attachmentBytes, outboundContent, MEDIA_LIMITS } from '../media.mjs';
import { telegramConfig, telegramStore, TelegramDelegate, TelegramClient } from '../telegram.mjs';

const TOKEN = `123456:${'t'.repeat(30)}`;
const IMAGES = {
  'plot.png': ['image/png', Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.from('synthetic png body')])],
  'plot.jpg': ['image/jpeg', Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('synthetic jpeg body')])],
  'plot.jpeg': ['image/jpeg', Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xdb]), Buffer.from('synthetic jpeg body')])],
  'plot.webp': ['image/webp', Buffer.concat([Buffer.from('RIFF'), Buffer.from([20, 0, 0, 0]), Buffer.from('WEBPVP8 synthetic')])]
};

function fixture(t) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fm-tg-images-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const state = path.join(home, 'state');
  const store = new Store(home, path.join(home, 'private'));
  writeJson(store.file('identity.json'), { account: '15555550123@s.whatsapp.net' });
  const tokenFile = path.join(home, 'token');
  fs.writeFileSync(tokenFile, TOKEN, { mode: 0o600 });
  writeJson(store.file('telegram.json'), { schema: 'firstmate.telegram.v1', enabled: true,
    tokenFile, userId: '1234', chatId: '1234', enabledAt: 900, fallbackAfterSeconds: 30, whatsappRoute: store.currentRoute() });
  const tgStore = telegramStore(store);
  const config = telegramConfig(store);
  let now = 1000, nextId = 70;
  // Scripted Bot API: each method answers from a queue, defaulting to success.
  const script = { sendPhoto: [], sendDocument: [], sendMessage: [] };
  const calls = [];
  const fetcher = async (url, options) => {
    assert.ok(url.startsWith('https://api.telegram.org/bot'), 'only the Bot API endpoint is contacted');
    const method = url.slice(url.lastIndexOf('/') + 1);
    if (method === 'getUpdates') return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, result: [] }) };
    const body = options.body instanceof FormData ? options.body : null;
    const call = { method, chatId: body ? body.get('chat_id') : JSON.parse(options.body).chat_id };
    if (body) {
      call.caption = body.get('caption');
      const file = body.get(method === 'sendPhoto' ? 'photo' : 'document');
      call.field = method === 'sendPhoto' ? 'photo' : 'document';
      call.name = file?.name; call.type = file?.type;
      call.data = file ? Buffer.from(await file.arrayBuffer()) : null;
    }
    calls.push(call);
    const next = script[method]?.shift();
    if (next) return next();
    return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true,
      result: { message_id: nextId++, chat: { id: 1234, type: 'private' } } }) };
  };
  const reader = job => attachmentBytes(job, store);
  const delegate = () => new TelegramDelegate({ store, adapter: {}, clock: () => now,
    attachmentReader: reader, clientFactory: current => new TelegramClient(current, fetcher) });
  const handoff = (key, route = tgStore.currentRoute(), changes = {}) => {
    fs.mkdirSync(store.file('handoffs'), { recursive: true, mode: 0o700 });
    writeJson(store.file(`handoffs/${key}.json`), { phase: 'saved', id: 'note-1', route, created: 1,
      binding: { home, codeRoot: home, state }, ...changes });
  };
  // The same staging and queueing the reply-file command performs for a
  // Telegram-origin request (cli.mjs), without spawning a process.
  const replyFile = (key, file, caption = '') => {
    const attachment = stageAttachment(tgStore, file, { requestKey: key });
    const text = caption || `Report: ${attachment.name}`;
    return store.enqueue(text, { kind: 'reply', session: '', route: attachment.route, requestKey: key, attachment,
      id: `attachment:${key}:${attachment.digest}:${text}` });
  };
  const source = (name, data) => { const file = path.join(home, name); fs.writeFileSync(file, data); return file; };
  return { home, state, store, tgStore, config, calls, script, delegate, handoff, replyFile, source,
    advance: seconds => { now += seconds; }, now: () => now };
}
const tick = delegate => delegate.tick({ connected: true }, { afk: false, session: '' });
const answer = (status, description) => () => ({ ok: false, status, text: async () =>
  JSON.stringify({ ok: false, error_code: status, description: `${description} ${TOKEN}` }) });
const privateText = store => fs.readdirSync(store.root, { recursive: true })
  .filter(name => fs.statSync(path.join(store.root, name)).isFile())
  .map(name => fs.readFileSync(path.join(store.root, name), 'latin1')).join('\n');

test('a requested PNG, JPEG or WebP goes to the paired private chat as an inline photo, exactly once', async t => {
  for (const [name, [mime, data]] of Object.entries(IMAGES)) {
    const f = fixture(t), key = sha256(`request ${name}`);
    f.handoff(key);
    const queued = f.replyFile(key, f.source(name, data), 'Requested plot');
    const job = readJson(f.store.file(`outbox/${queued}.json`));
    assert.equal(job.route.transport, 'telegram'); assert.equal(job.attachment.kind, 'image');
    const delegate = f.delegate();
    await tick(delegate);
    assert.equal(f.calls.length, 1, name);
    const [call] = f.calls;
    assert.deepEqual([call.method, call.field, call.chatId, call.name, call.type], ['sendPhoto', 'photo', '1234', name, mime]);
    assert.equal(call.caption, '[Firstmate] Requested plot');
    assert.deepEqual(call.data, data, 'the staged bytes are sent unchanged');
    const receipt = readJson(f.store.file(`sent/${queued}.json`));
    assert.equal(receipt.remoteId, 'TG_70'); assert.equal(receipt.deliveryTransport, 'telegram');
    assert.equal(f.store.records('outbox').length, 0);
    // Replays neither resend the queued job nor queue the same reply again.
    await tick(delegate);
    assert.equal(f.replyFile(key, f.source(name, data), 'Requested plot'), queued);
    f.advance(60); await tick(delegate);
    assert.equal(f.calls.length, 1, `${name} is delivered once`);
  }
});

test('reply-file over the CLI binds a Telegram request and delivers its image as a photo', async t => {
  const f = fixture(t), key = sha256('cli image request');
  f.handoff(key);
  const [, data] = IMAGES['plot.png'];
  const file = f.source('plot.png', data);
  const cli = fileURLToPath(new URL('../cli.mjs', import.meta.url));
  const run = () => spawnSync(process.execPath, [cli, 'reply-file', key, file], { input: 'Requested plot', encoding: 'utf8',
    env: { ...process.env, FM_HOME: f.home, FM_CODE_ROOT: f.home, FM_STATE_OVERRIDE: f.state, FM_DELEGATE_STATE: path.dirname(f.store.root) } });
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  fs.writeFileSync(file, 'source changed after queueing');
  await tick(f.delegate());
  assert.equal(f.calls.length, 1);
  assert.deepEqual([f.calls[0].method, f.calls[0].chatId, f.calls[0].caption], ['sendPhoto', '1234', '[Firstmate] Requested plot']);
  assert.deepEqual(f.calls[0].data, data, 'the private staged copy is sent, not the changed source');
  assert.equal(f.store.records('sent').length, 1);
  assert.ok(!result.stdout.includes(TOKEN) && !result.stderr.includes(TOKEN));
});

test('a photo Telegram explicitly refuses is retried once as a document in the same delivery', async t => {
  const f = fixture(t), key = sha256('refused photo');
  f.handoff(key);
  const [, data] = IMAGES['plot.webp'];
  const queued = f.replyFile(key, f.source('plot.webp', data));
  f.script.sendPhoto.push(answer(400, 'Bad Request: PHOTO_INVALID_DIMENSIONS'));
  await tick(f.delegate());
  assert.deepEqual(f.calls.map(call => call.method), ['sendPhoto', 'sendDocument']);
  assert.deepEqual([f.calls[1].field, f.calls[1].chatId, f.calls[1].name], ['document', '1234', 'plot.webp']);
  assert.deepEqual(f.calls[1].data, data);
  assert.equal(readJson(f.store.file(`sent/${queued}.json`)).remoteId, 'TG_70');
  assert.equal(f.store.records('outbox').length, 0);
});

test('an ambiguous photo failure is never doubled as a document; the journal retries it later', async t => {
  for (const failure of [answer(429, 'Too Many Requests: retry after 5'), answer(500, 'Internal Server Error'),
    () => { throw new TypeError(`fetch failed ${TOKEN}`); }]) {
    const f = fixture(t), key = sha256('ambiguous photo');
    f.handoff(key);
    const queued = f.replyFile(key, f.source('plot.png', IMAGES['plot.png'][1]));
    f.script.sendPhoto.push(failure);
    const delegate = f.delegate();
    await tick(delegate);
    assert.deepEqual(f.calls.map(call => call.method), ['sendPhoto']);
    const job = readJson(f.store.file(`outbox/${queued}.json`));
    assert.equal(job.attempts, 1); assert.ok(job.next > f.now());
    assert.ok(!privateText(f.store).includes(TOKEN), 'no token or remote text reaches private state');
    f.advance(300); await tick(delegate);
    assert.deepEqual(f.calls.map(call => call.method), ['sendPhoto', 'sendPhoto']);
    assert.equal(f.store.records('outbox').length, 0);
    assert.equal(f.store.records('sent').length, 1);
  }
});

test('staging refuses unsupported, mislabelled, oversized, linked and relative image files', t => {
  const f = fixture(t), key = sha256('refused staging');
  f.handoff(key);
  const png = IMAGES['plot.png'][1];
  const refused = [
    [f.source('anim.gif', Buffer.from('GIF89a synthetic')), /unsupported attachment type/],
    [f.source('vector.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>'), /unsupported attachment type/],
    [f.source('page.html', '<html></html>'), /unsupported attachment type/],
    [f.source('photo.heic', png), /unsupported attachment type/],
    [f.source('fake.png', IMAGES['plot.jpg'][1]), /content does not match/],
    [f.source('text.jpg', 'not an image'), /content does not match/],
    [f.source('huge.png', Buffer.concat([png, Buffer.alloc(MEDIA_LIMITS.image)])), /exceeds size limit/],
    ['relative/plot.png', /must be absolute/]
  ];
  const link = path.join(f.home, 'link.png'); fs.symlinkSync(f.source('target.png', png), link);
  refused.push([link, /ELOOP|symbolic link|regular file/]);
  for (const [file, reason] of refused) assert.throws(() => f.replyFile(key, file), reason, file);
  assert.equal(fs.existsSync(f.store.file('outbox')) ? f.store.records('outbox').length : 0, 0, 'nothing was queued');
  const staged = fs.existsSync(f.store.file('attachments/outgoing')) ? fs.readdirSync(f.store.file('attachments/outgoing')) : [];
  assert.deepEqual(staged, [], 'nothing was staged');
});

test('only a published note request on the current paired Telegram route can receive an image', t => {
  const f = fixture(t), file = f.source('plot.png', IMAGES['plot.png'][1]);
  const refuse = key => assert.throws(() => f.replyFile(key, file), /published authenticated request on the current route/);
  refuse(sha256('never received'));
  assert.throws(() => f.replyFile('not-a-request-key', file), /invalid authenticated request key/);
  const whatsapp = sha256('whatsapp request'); f.handoff(whatsapp, f.store.currentRoute()); refuse(whatsapp);
  const otherChat = sha256('other chat'); f.handoff(otherChat, { ...f.tgStore.currentRoute(), recipient: 'telegram:999' }); refuse(otherChat);
  const otherBot = sha256('other bot'); f.handoff(otherBot, { ...f.tgStore.currentRoute(), account: 'telegram:654321' }); refuse(otherBot);
  const draft = sha256('unpublished'); f.handoff(draft, undefined, { phase: 'staged' }); refuse(draft);
  const command = sha256('status command'); f.handoff(command);
  f.store.markIncoming(command, 1000, { operation: 'status', route: f.tgStore.currentRoute() }); refuse(command);
  assert.equal(fs.existsSync(f.store.file('outbox')) ? f.store.records('outbox').length : 0, 0);
});

test('a queued image whose binding or bytes were tampered with is never sent', async t => {
  const tampered = {
    'request key swapped': job => { job.requestKey = sha256('another request'); },
    'attachment request swapped': job => { job.attachment.requestKey = sha256('another request'); },
    'attachment route swapped': job => { job.attachment.route = { account: '15555550123@s.whatsapp.net', recipient: '15555550123@s.whatsapp.net' }; },
    'attachment path redirected': job => { job.attachment.path = path.join(path.dirname(job.attachment.path), '..', 'private-file'); },
    'arbitrary file named': job => { job.attachment = { ...job.attachment, path: '/etc/passwd' }; },
    'staged bytes changed': job => { fs.writeFileSync(job.attachment.path, Buffer.concat([IMAGES['plot.png'][1], Buffer.from('!')])); }
  };
  for (const [label, change] of Object.entries(tampered)) {
    const f = fixture(t), key = sha256(`tamper ${label}`);
    f.handoff(key);
    const queued = f.replyFile(key, f.source('plot.png', IMAGES['plot.png'][1]));
    const file = f.store.file(`outbox/${queued}.json`), job = readJson(file);
    change(job); writeJson(file, job);
    await tick(f.delegate());
    assert.equal(f.calls.length, 0, `${label}: nothing reaches Telegram`);
    assert.equal(readJson(file).attempts, 1, `${label}: retained with backoff like any failed send`);
    assert.equal(f.store.records('sent').length, 0);
  }
});

test('an image job bound to another Telegram chat stays queued and unsent', async t => {
  const f = fixture(t), key = sha256('foreign chat');
  f.handoff(key);
  const queued = f.replyFile(key, f.source('plot.png', IMAGES['plot.png'][1]));
  const file = f.store.file(`outbox/${queued}.json`), job = readJson(file);
  const foreign = { ...job.route, recipient: 'telegram:999' };
  writeJson(file, { ...job, route: foreign, attachment: { ...job.attachment, route: foreign } });
  await tick(f.delegate());
  assert.equal(f.calls.length, 0);
  assert.equal(readJson(file).attempts, 0, 'never attempted, so never sent elsewhere');
});

test('the Telegram client refuses unsupported or oversized image payloads before any request', async () => {
  let requests = 0;
  const client = new TelegramClient({ token: TOKEN, chatId: '1234' }, async () => { requests++; throw new Error('unexpected request'); });
  const png = IMAGES['plot.png'][1];
  for (const attachment of [
    { data: Buffer.from('GIF89a'), mime: 'image/gif', name: 'a.gif' },
    { data: Buffer.from('<svg/>'), mime: 'image/svg+xml', name: 'a.svg' },
    { data: Buffer.from('<html>'), mime: 'text/html', name: 'a.html' },
    { data: Buffer.concat([png, Buffer.alloc(MEDIA_LIMITS.image)]), mime: 'image/png', name: 'big.png' },
    { data: Buffer.alloc(0), mime: 'image/png', name: 'empty.png' },
    { data: png, mime: 'image/png', name: '../escape.png' },
    { data: png, mime: 'image/png', name: 'line\nbreak.png' },
    { data: 'not a buffer', mime: 'image/png', name: 'a.png' }
  ]) await assert.rejects(client.send('caption', attachment), /invalid Telegram attachment/);
  assert.equal(requests, 0);
});

test('WhatsApp image delivery is unchanged by the Telegram photo path', t => {
  const f = fixture(t), key = sha256('whatsapp image');
  f.handoff(key, f.store.currentRoute());
  const attachment = stageAttachment(f.store, f.source('plot.png', IMAGES['plot.png'][1]), { requestKey: key });
  const payload = outboundContent({ attachment, text: '[Firstmate] plot' }, f.store);
  assert.deepEqual(payload, { image: { url: attachment.path }, mimetype: 'image/png', caption: '[Firstmate] plot' });
});
