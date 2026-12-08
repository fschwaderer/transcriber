import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const bridge = readFileSync(new URL('../../browser/whatsapp-transcriber-wa-bridge.user.js', import.meta.url), 'utf8');

function setup({ chatId = '123@c.us', messages, contact = async () => ({ name: 'Cliente' }), chatExtras = {} }) {
  const sent = [];
  const timers = new Map();
  const queries = [];
  let handler, sequence = 0;
  const window = { addEventListener(_type, callback) { handler = callback; }, postMessage(data) { sent.push(data); } };
  vm.runInNewContext(bridge, {
    window, console,
    document: { addEventListener() {}, dispatchEvent() {} },
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } },
    setTimeout(callback) { timers.set(++sequence, callback); return sequence; },
    clearTimeout(id) { timers.delete(id); },
    WPP: {
      version: 'test', loader: { onReady(fn) { fn(); } }, on() {},
      contact: { get: contact },
      chat: { getActiveChat: () => ({ id: chatId, name: 'Cliente', ...chatExtras }), getMessages: async (_id, options) => { queries.push(options); return messages; } },
    },
  });
  return { sent, timers, queries, request: (action, args = {}) => handler({ source: window, data: { source: 'wat-ui', action, requestId: action, ...args } }) };
}

test('historico recente inclui respostas enviadas depois da ultima mensagem recebida', async () => {
  const received = { id: 'false_123@c.us_old', type: 'chat', t: 100, body: 'Recebida' };
  const sent = { id: 'true_123@c.us_new', type: 'chat', t: 200, body: 'Minha resposta mais recente' };
  const fixture = setup({ messages: [received], chatExtras: {
    msgs: { getModelsArray: () => [received, sent] }, getLastMsgKeyForAction: () => sent.id,
  } });
  await fixture.request('conversation-history');
  assert.equal(fixture.queries[0].id, sent.id, 'Ancora na ultima mensagem, incluindo enviadas');
  const result = fixture.sent.find(message => message.action === 'conversation-history-result');
  assert.deepEqual(Array.from(result.messages, message => message.fullId), [received.id, sent.id]);
  assert.equal(result.messages[1].text, sent.body);
  assert.equal(result.messages[1].fromMe, true);
});

test('busca de antigas preserva cursor e nao mistura a pagina recente', async () => {
  const old = { id: 'false_123@c.us_old', type: 'chat', t: 100, body: 'Antiga' };
  const recent = { id: 'true_123@c.us_new', type: 'chat', t: 200, body: 'Recente' };
  const fixture = setup({ messages: [old], chatExtras: { msgs: { getModelsArray: () => [recent] } } });
  await fixture.request('conversation-history', { before: 'false_123@c.us_cursor' });
  assert.equal(fixture.queries[0].id, 'false_123@c.us_cursor');
  const result = fixture.sent.find(message => message.action === 'conversation-history-result');
  assert.equal(result.messages.length, 1);
  assert.equal(result.messages[0].fullId, old.id);
});

test('historico de audios inclui os enviados e identifica o remetente como Voce', async () => {
  const fixture = setup({ messages: [
    { id: 'true_123@c.us_string', type: 'ptt', t: 100 },
    { id: { remote: { toString: () => '123@c.us' }, id: 'object', fromMe: true }, type: 'audio', t: 101 },
  ], contact: async () => { throw new Error('Nao deve consultar contato para mensagens proprias'); } });
  await fixture.request('history');
  const result = fixture.sent.find(message => message.action === 'history-result');
  assert.equal(result.audios.length, 2);
  for (const audio of result.audios) {
    assert.equal(audio.fromMe, true);
    assert.equal(audio.contactName, 'Você');
    assert.ok(audio.fullId.startsWith('true_123@c.us_'));
  }
});

for (const action of ['history', 'conversation-history']) {
  test(`${action}: aceita IDs com toString e ignora propriedades minificadas que nao sao strings`, async () => {
    const fixture = setup({
      chatId: { toString: () => '123@c.us' },
      messages: [{ id: { $1: { user: '123' }, remote: { toString: () => '123@c.us' }, id: 'audio', fromMe: false }, type: 'ptt', t: 100 }],
    });
    await fixture.request(action);
    const result = fixture.sent.find(message => message.action === `${action}-result`);
    assert.equal(result.error, undefined);
    assert.equal(result.chatId, '123@c.us');
    const records = result.audios ?? result.messages;
    assert.equal(records[0].fullId, 'false_123@c.us_audio');
  });

  test(`${action}: consulta de contato travada nao impede resposta do historico`, async () => {
    const fixture = setup({ messages: [{ id: 'false_123@c.us_audio', type: 'ptt', t: 100 }], contact: () => new Promise(() => {}) });
    const pending = fixture.request(action);
    // Libera microtarefas ate a consulta de contato ser iniciada.
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(fixture.timers.size, 'Consultas devem ter prazo limite');
    for (const callback of [...fixture.timers.values()]) callback();
    await pending;
    const result = fixture.sent.find(message => message.action === `${action}-result`);
    assert.equal(result.error, undefined);
    assert.equal((result.audios ?? result.messages)[0].contactName, '123');
  });
}
