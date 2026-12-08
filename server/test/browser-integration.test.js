import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

const ui = readFileSync(new URL('../../browser/whatsapp-transcriber.user.js', import.meta.url), 'utf8');
const bridge = readFileSync(new URL('../../browser/whatsapp-transcriber-wa-bridge.user.js', import.meta.url), 'utf8');

function install(t, { includeBridge = true, stuckHistory = false, failDragging = false, settingsMissing = false, settingsConflict = false, backendOffline = false, workerStatus = 'stopped', clipboardError = false, messageBatches = null, transcriptionFailure = false, preferences = new Map(), transcriptionText = 'Transcricao confirmada', domMessageAliases = new Map(), pdfMessages = new Map(), pdfMedia = new Map(), profilePhotoUrl = '', simulatePdfImages = false, imageLoadErrors = new Set(), remoteImageResponse = null, avatarFetchData = '' } = {}) {
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    url: 'https://web.whatsapp.com/', runScripts: 'outside-only', pretendToBeVisual: true,
  });
  const page = dom.window;
  const timers = new Map();
  const errors = [];
  const progress = [];
  const messageListeners = new Map();
  let sequence = 0, calls = 0, downloads = 0, uploads = 0;
  let configuration = { model: 'small', language: 'pt' };
  const saves = [];
  const copies = [];
  const files = [];
  const pdfDefinitions = [], pdfAssetCalls = [], canvasDraws = [], downloadIds = [];
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
  if (avatarFetchData) page.fetch = async () => ({ ok: true, blob: async () => new page.Blob([Uint8Array.from(Buffer.from(avatarFetchData, 'base64'))], { type: 'image/png' }) });
  if (simulatePdfImages) {
    const create = page.document.createElement.bind(page.document);
    page.document.createElement = (name, options) => {
      const element = create(name, options);
      if (name.toLowerCase() === 'img') {
        Object.defineProperty(element, 'naturalWidth', { get: () => 400 });
        Object.defineProperty(element, 'naturalHeight', { get: () => 300 });
        Object.defineProperty(element, 'src', {
          get() { return this.getAttribute('src') || ''; },
          set(value) { this.setAttribute('src', value); queueMicrotask(() => imageLoadErrors.has(value) ? this.onerror?.() : this.onload?.()); },
        });
      }
      return element;
    };
    page.HTMLCanvasElement.prototype.getContext = function () { return {
      beginPath() {}, arc() {}, clip() {}, fillRect() {},
      drawImage(image) { canvasDraws.push(image.src); },
    }; };
    page.HTMLCanvasElement.prototype.toDataURL = () => png;
  }
  page.URL.createObjectURL = blob => {
    const url = `blob:test-${files.length}`;
    files.push({ blob, url });
    return url;
  };
  page.URL.revokeObjectURL = () => {};
  page.HTMLAnchorElement.prototype.click = function () {
    const file = files.find(item => item.url === this.href);
    if (file) file.filename = this.download;
  };
  const status = () => ({ version: '0.2.0', settings: configuration, worker: { status: workerStatus, model: configuration.model, device: 'cpu', computeType: 'int8' }, pendingRequests: 0, uptimeSeconds: 60 });
  const setTimer = (callback, ms) => {
    const id = ++sequence;
    timers.set(id, { callback, ms });
    return id;
  };
  const clearTimer = id => timers.delete(id);
  page.setTimeout = setTimer;
  page.clearTimeout = clearTimer;
  page.console = { log() {}, warn() {}, error() {} };
  page.addEventListener('error', event => errors.push(event.error));
  page.document.addEventListener('wat-wa-response', event => {
    const data = JSON.parse(event.detail);
    if (data.action === 'request-progress') progress.push(data.message);
  });
  page.document.addEventListener('wat-ui-request', event => {
    const data = JSON.parse(event.detail);
    if (data.action === 'pdf-asset') pdfAssetCalls.push(data);
  });
  page.postMessage = data => queueMicrotask(() => {
    if (page.closed) return;
    page.dispatchEvent(new page.MessageEvent('message', { data, source: page, origin: page.location.origin }));
  });
  page.WPP = {
    version: 'test', loader: { onReady(callback) { callback(); } }, on(name, callback) { messageListeners.set(name, callback); },
    contact: { get: async () => ({ name: 'Cliente' }), getProfilePictureUrl: async () => profilePhotoUrl },
    chat: {
      async getMessageById(id) {
        if (domMessageAliases.has(id)) return domMessageAliases.get(id);
        if (pdfMessages.has(id)) return pdfMessages.get(id);
        throw new Error('Mensagem nao localizada');
      },
      async downloadMedia(id) {
        downloads++;
        downloadIds.push(id);
        if (pdfMedia.has(id)) {
          const media = pdfMedia.get(id);
          if (media instanceof Error) throw media;
          return new page.Blob([Uint8Array.from(page.atob(media.base64), ch => ch.charCodeAt(0))], { type: media.type });
        }
        return new page.Blob(['audio de teste'], { type: 'audio/ogg' });
      },
      getActiveChat: () => ({ id: '123@c.us', name: 'Cliente' }),
      getMessages() {
        calls++;
        if (stuckHistory) return new Promise(() => {});
        if (messageBatches) {
          const batch = messageBatches[Math.min(calls - 1, messageBatches.length - 1)];
          return batch instanceof Error ? Promise.reject(batch) : Promise.resolve(batch);
        }
        return Promise.resolve([
          { id: 'false_123@c.us_audio', type: 'ptt', t: 100, duration: 12 },
          { id: 'false_123@c.us_text', type: 'chat', t: 101, body: 'Mensagem de texto' },
        ]);
      },
    },
  };
  // A janela vista pelo userscript com grants e diferente da janela da pagina.
  // postMessage entrega source=page; o canal DOM deve funcionar mesmo assim.
  const sandboxWindow = {
    addEventListener: page.addEventListener.bind(page),
    postMessage: page.postMessage,
  };
  if (includeBridge) page.eval(bridge);
  vm.runInNewContext(ui, {
    window: sandboxWindow, document: page.document, CustomEvent: page.CustomEvent,
    console: page.console, crypto: page.crypto, Blob: page.Blob, URL: page.URL,
    FormData: page.FormData, setTimeout: setTimer, clearTimeout: clearTimer,
    setInterval() {}, clearInterval() {}, atob: page.atob.bind(page),
    MutationObserver: page.MutationObserver,
    pdfMake: { createPdf(definition) { pdfDefinitions.push(definition); return { getBlob(callback) { callback(new page.Blob(['%PDF-test'], { type: 'application/pdf' })); } }; } },
    GM_getValue(key, fallback) { return preferences.has(key) ? preferences.get(key) : fallback; },
    GM_setValue(key, value) { preferences.set(key, value); },
    GM_setClipboard(text, type) {
      if (clipboardError) throw new Error('Acesso à área de transferência negado');
      copies.push({ text, type });
    },
    GM_xmlhttpRequest(options) {
      if (options.responseType === 'arraybuffer') {
        if (remoteImageResponse) options.onload(remoteImageResponse);
        else options.onerror();
        return;
      }
      if (backendOffline) { options.onerror(); return; }
      if (options.url.endsWith('/settings')) {
        if (settingsMissing) { options.onload({ status: 404, response: {} }); return; }
        if (options.method === 'POST') {
          saves.push(JSON.parse(options.data));
          if (settingsConflict) { options.onload({ status: 409, response: { success: false, error: 'Aguarde as transcrições em andamento.' } }); return; }
          configuration = JSON.parse(options.data);
        }
        options.onload({ status: 200, response: { success: true, settings: configuration, status: status(),
          options: { models: ['tiny', 'small', 'large-v3'].map(value => ({ value, label: value })),
            languages: [{ value: 'pt', label: 'Português' }, { value: 'auto', label: 'Automático' }] },
          versions: { backend: '0.2.0', node: '22.test', python: '3.13.test', fasterWhisper: '1.2.1' },
        } });
        return;
      }
      if (options.url.includes('/diagnostics')) {
        options.onload({ status: 200, response: { success: true, status: status(), events: [] } });
        return;
      }
      if (options.method !== 'POST') return;
      uploads++;
      const audio = options.data.get('audio');
      assert.equal(audio.size, 14);
      assert.equal(audio.type, 'audio/ogg');
      if (transcriptionFailure) { options.onload({ status: 500, response: { success: false, error: 'Falha no áudio de teste' } }); return; }
      options.onload({ status: 200, response: { success: true, text: transcriptionText } });
    },
    ResizeObserver: class {
      constructor() { if (failDragging) throw new Error('Arraste indisponivel'); }
      observe() {}
    },
  });
  t.after(() => {
    assert.deepEqual(errors, [], 'Nenhuma excecao deve interromper a interface');
    dom.window.close();
  });
  return {
    find: selector => page.document.querySelector(selector),
    calls: () => calls,
    downloads: () => downloads,
    uploads: () => uploads,
    saves,
    copies,
    preferences,
    emitMessage(message) { return messageListeners.get('chat.new_message')(message); },
    files,
    pdfDefinitions, pdfAssetCalls, canvasDraws, downloadIds,
    async fileText(index = 0) {
      return new Promise((resolve, reject) => {
        const reader = new page.FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsText(files[index].blob);
      });
    },
    progress,
    startTxt(period = 'all') {
      page.document.querySelector('#wat-quick-export').click();
      page.document.querySelector(`#wat-txt-period-options button[data-period="${period}"]`).click();
    },
    async flush() { await new Promise(resolve => setImmediate(resolve)); },
    fire(ms) {
      for (const [id, timer] of [...timers]) {
        if (timer.ms !== ms) continue;
        timers.delete(id);
        timer.callback();
      }
    },
  };
}

test('scripts preservam acentos e icones mesmo abertos como Windows-1252', t => {
  assert.equal(readFileSync(new URL('../../browser/whatsapp-transcriber.user.txt', import.meta.url), 'utf8'), ui, 'TXT do painel deve corresponder ao codigo atual');
  assert.equal(readFileSync(new URL('../../browser/whatsapp-transcriber-wa-bridge.user.txt', import.meta.url), 'utf8'), bridge, 'TXT da ponte deve corresponder ao codigo atual');
  for (const source of [ui, bridge]) {
    assert.doesNotMatch(source, /[^\x00-\x7f]/);
    const bytes = new TextEncoder().encode(source);
    assert.equal(new TextDecoder('windows-1252').decode(bytes), source);
  }
  const app = install(t);
  assert.match(app.find('#wat-heading').textContent, /🎤 Transcritor/);
  assert.equal(app.find('#wat-reset-position').textContent, '↺');
  assert.equal(app.find('#wat-settings-toggle').textContent, '⚙');
  const styles = app.find('#wat-panel').ownerDocument.head.textContent;
  assert.ok(styles.includes('Aguardando novos áudios…'));
});

test('cabecalho permite quebra de linha para manter atalhos acessiveis com zoom', t => {
  const app = install(t);
  const page = app.find('#wat-panel').ownerDocument.defaultView;
  assert.equal(page.getComputedStyle(app.find('#wat-title-row')).flexWrap, 'wrap');
  assert.equal(page.getComputedStyle(app.find('#wat-actions')).flexWrap, 'wrap');
  assert.equal(page.getComputedStyle(app.find('#wat-actions')).maxWidth, '100%');
});

test('buscas recebem respostas entre contextos isolados sem duplicar consultas', async t => {
  const app = install(t, { failDragging: true });
  app.find('#wat-history-search').click();
  await app.flush();
  assert.equal(app.find('#wat-history-list').querySelectorAll('input').length, 1);
  assert.equal(app.find('#wat-history-search').disabled, false);
  assert.match(app.find('#wat-wa-status').textContent, /ponte pronta \(0\.5\.1\)/);
  app.find('#wat-export-load').click();
  await app.flush();
  assert.match(app.find('#wat-export-status').textContent, /2 mensagem/);
  assert.equal(app.calls(), 2, 'Cada busca deve consultar o WhatsApp apenas uma vez');
  assert.ok(app.progress.some(message => message.includes('Consultando o histórico')));
});

test('engrenagem centraliza configuracoes, status e versoes e salva modelo e idioma', async t => {
  const app = install(t);
  assert.equal(app.find('#wat-actions').querySelectorAll('button').length, 7);
  app.find('#wat-settings-toggle').click();
  await app.flush();
  assert.equal(app.find('#wat-settings').hidden, false);
  assert.equal(app.find('#wat-settings-toggle').getAttribute('aria-expanded'), 'true');
  assert.equal(app.find('#wat-model').value, 'small');
  assert.equal(app.find('#wat-python-version').textContent, '3.13.test');
  assert.equal(app.find('#wat-whisper-version').textContent, '1.2.1');
  assert.match(app.find('#wat-device').textContent, /cpu.*int8/);
  app.find('#wat-model').value = 'tiny'; app.find('#wat-language').value = 'auto';
  const form = app.find('#wat-settings-form');
  form.dispatchEvent(new form.ownerDocument.defaultView.Event('change', { bubbles: true }));
  form.dispatchEvent(new form.ownerDocument.defaultView.Event('submit', { bubbles: true, cancelable: true }));
  await app.flush();
  assert.deepEqual(app.saves, [{ model: 'tiny', language: 'auto' }]);
  assert.equal(app.find('#wat-current-model').textContent, 'tiny');
  assert.match(app.find('#wat-settings-message').textContent, /Configurações salvas/);
  app.find('#wat-settings-close').click();
  assert.equal(app.find('#wat-settings').hidden, true);
  assert.equal(app.find('#wat-settings-toggle').getAttribute('aria-expanded'), 'false');
});

test('cabecalho mostra exportacao apos reposicionar e status completo no indicador verde', async t => {
  const app = install(t);
  await app.flush();
  const buttons = [...app.find('#wat-actions').querySelectorAll('button')].map(button => button.id);
  assert.deepEqual(buttons, ['wat-reset-position', 'wat-export-toggle', 'wat-copy-conversation', 'wat-quick-export', 'wat-own-audios', 'wat-settings-toggle', 'wat-toggle']);
  assert.ok(app.find('#wat-export-toggle svg'));
  assert.equal(app.find('#wat-export-toggle').getAttribute('aria-label'), 'Exportar conversa');
  assert.equal(app.find('#wat-summary'), null);
  const dot = app.find('#wat-system-status');
  const page = dot.ownerDocument.defaultView;
  assert.equal(dot.parentElement.id, 'wat-heading');
  assert.equal(dot.dataset.state, 'online');
  assert.equal(page.getComputedStyle(dot).backgroundColor, 'rgb(25, 135, 84)');
  dot.dispatchEvent(new page.MouseEvent('mouseenter'));
  await app.flush();
  assert.match(dot.title, /Sistema conectado/);
  assert.match(dot.title, /ponte pronta/);
  assert.match(dot.title, /Modelo: small/);
  assert.match(dot.title, /Python: 3.13.test/);
  assert.match(dot.title, /Solicitações pendentes: 0/);
  app.find('#wat-toggle').click();
  assert.notEqual(page.getComputedStyle(dot).display, 'none');
  app.find('#wat-export-toggle').click();
  assert.equal(app.find('#wat-export-layer').hidden, false);
});

for (const [name, options, expected] of [
  ['backend offline', { backendOffline: true }, /Backend desconectado/],
  ['ponte ausente', { includeBridge: false }, /ponte sem resposta/],
  ['erro no motor', { workerStatus: 'error' }, /Erro no motor/],
]) {
  test(`indicador fica vermelho com ${name}`, async t => {
    const app = install(t, options);
    await app.flush();
    app.fire(5000); await app.flush();
    const dot = app.find('#wat-system-status');
    assert.equal(dot.dataset.state, 'offline');
    assert.equal(dot.ownerDocument.defaultView.getComputedStyle(dot).backgroundColor, 'rgb(220, 53, 69)');
    assert.match(dot.title, expected);
  });
}

test('reposicionar volta ao cabecalho e funciona mesmo com falha no arraste', t => {
  const app = install(t, { failDragging: true });
  const panel = app.find('#wat-panel');
  const reset = app.find('#wat-reset-position');
  assert.equal(reset.parentElement.id, 'wat-actions');
  panel.style.left = '140px'; panel.style.top = '200px'; panel.style.right = 'auto';
  reset.click();
  assert.equal(panel.style.left, '');
  assert.equal(panel.style.top, '');
  assert.equal(panel.style.right, '');
});

test('configuracoes e exportacao abrem centralizadas fora do painel movel', async t => {
  const app = install(t);
  app.find('#wat-panel').style.left = '20px';
  app.find('#wat-toggle').click();
  app.find('#wat-settings-toggle').click(); await app.flush();
  const layer = app.find('#wat-settings-layer');
  const page = layer.ownerDocument.defaultView;
  assert.equal(layer.parentElement.tagName, 'BODY');
  assert.equal(page.getComputedStyle(layer).position, 'fixed');
  assert.equal(page.getComputedStyle(layer).placeItems, 'center');
  assert.equal(app.find('#wat-settings').getAttribute('role'), 'dialog');
  assert.equal(app.find('#wat-settings').getAttribute('aria-modal'), 'true');
  assert.equal(app.find('#wat-panel').classList.contains('wat-collapsed'), true);
  app.find('#wat-settings-close').click();
  app.find('#wat-toggle').click();
  app.find('#wat-export-toggle').click();
  assert.equal(app.find('#wat-settings-layer').hidden, true);
  assert.equal(app.find('#wat-export-layer').hidden, false);
  assert.equal(app.find('#wat-export-layer').parentElement.tagName, 'BODY');
  assert.equal(page.getComputedStyle(app.find('#wat-export-layer')).position, 'fixed');
  app.find('#wat-export-load').click(); await app.flush();
  const status = app.find('#wat-export-status').textContent;
  app.find('#wat-export-close').dispatchEvent(new page.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(app.find('#wat-export-layer').hidden, true);
  assert.equal(page.document.activeElement.id, 'wat-export-toggle');
  app.find('#wat-export-toggle').click();
  assert.equal(app.find('#wat-export-status').textContent, status, 'Fechar nao perde mensagens carregadas');
});

test('painel central mantem foco e fecha pelo fundo sem apagar conteudo', async t => {
  const app = install(t);
  app.find('#wat-export-toggle').click();
  const page = app.find('#wat-export').ownerDocument.defaultView;
  const close = app.find('#wat-export-close');
  close.dispatchEvent(new page.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
  assert.equal(page.document.activeElement.id, 'wat-export-photo', 'Durante a busca, ignora os botoes de download desabilitados');
  app.find('#wat-export-photo').dispatchEvent(new page.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  assert.equal(page.document.activeElement, close);
  await app.flush();
  close.dispatchEvent(new page.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
  assert.equal(page.document.activeElement.id, 'wat-export-copy');
  app.find('#wat-export-copy').dispatchEvent(new page.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  assert.equal(page.document.activeElement, close);
  app.find('#wat-export-layer').click();
  assert.equal(app.find('#wat-export').hidden, true);
  assert.equal(page.document.activeElement.id, 'wat-export-toggle');
});

test('conflito de transcricao preserva modelo atual e mostra erro nas configuracoes', async t => {
  const app = install(t, { settingsConflict: true });
  app.find('#wat-settings-toggle').click(); await app.flush();
  app.find('#wat-model').value = 'tiny';
  const form = app.find('#wat-settings-form');
  form.dispatchEvent(new form.ownerDocument.defaultView.Event('submit', { bubbles: true, cancelable: true }));
  await app.flush();
  assert.match(app.find('#wat-settings-message').textContent, /Aguarde as transcrições/);
  assert.equal(app.find('#wat-current-model').textContent, 'small');
  assert.equal(app.find('#wat-settings-save').disabled, false);
});

test('backend antigo orienta reiniciar e desabilita gravacao de configuracoes', async t => {
  const app = install(t, { settingsMissing: true });
  app.find('#wat-settings-toggle').click(); await app.flush();
  assert.match(app.find('#wat-settings-message').textContent, /Reinicie o backend/);
  assert.equal(app.find('#wat-settings-save').disabled, true);
});

test('audio selecionado atravessa contextos e e transcrito uma unica vez', async t => {
  const app = install(t);
  app.find('#wat-history-search').click();
  await app.flush();
  const checkbox = app.find('#wat-history-list input');
  checkbox.checked = true;
  checkbox.dispatchEvent(new checkbox.ownerDocument.defaultView.Event('change', { bubbles: true }));
  app.find('#wat-history-submit').click();
  for (let i = 0; i < 50 && !app.uploads(); i++) await app.flush();
  assert.equal(app.downloads(), 1);
  assert.equal(app.uploads(), 1);
  assert.match(app.find('#wat-list').textContent, /Transcricao confirmada/);
  const copy = app.find('.wat-copy');
  assert.equal(copy.hidden, false);
  copy.click();
  await app.flush();
  assert.deepEqual(app.copies, [{ type: 'text', text:
    `Remetente: Cliente\nData e hora: ${new Date(100000).toLocaleString('pt-BR', { hour12: false })}\nDuração: 0:12\n\nTranscrição:\nTranscricao confirmada` }]);
  assert.equal(copy.textContent, 'Copiado!');
  app.fire(2500);
  assert.equal(copy.textContent, 'Copiar');
});

test('copia mensagens antigas e recentes com transcricoes sem gerar arquivo', async t => {
  const app = install(t, { messageBatches: [
    [{ id: 'false_123@c.us_audio', type: 'ptt', t: 200, duration: 12 },
      { id: 'false_123@c.us_text', type: 'chat', t: 300, body: 'Mensagem recente' }],
    [{ id: 'false_123@c.us_old', type: 'chat', t: 100, body: 'Mensagem antiga' }],
  ] });
  app.find('#wat-export-toggle').click();
  assert.equal(app.find('#wat-export-copy').disabled, true, 'Aguarda o primeiro lote');
  await app.flush();
  assert.equal(app.find('#wat-export-copy').disabled, false);
  app.find('#wat-export-load').click(); await app.flush();
  app.find('#wat-export-transcribe').click();
  for (let i = 0; i < 50 && app.find('#wat-count-done').textContent !== '1'; i++) await app.flush();
  assert.equal(app.find('#wat-count-done').textContent, '1');
  app.find('#wat-export-copy').click(); await app.flush();
  assert.equal(app.copies.length, 1);
  assert.equal(app.copies[0].type, 'text');
  const text = app.copies[0].text;
  assert.match(text, /3 mensagens \| 1 áudios \| 1 transcritos/);
  assert.ok(text.indexOf('Mensagem antiga') < text.indexOf('Transcricao confirmada'));
  assert.ok(text.indexOf('Transcricao confirmada') < text.indexOf('Mensagem recente'));
  assert.match(text, /Cliente/);
  assert.match(text, /Duração: 0:12/);
  assert.match(app.find('#wat-export-status').textContent, /3 mensagem.*área de transferência.*Ctrl\+V/);
});

test('atalho do cabecalho copia sem abrir painel e mantem a copia no painel', async t => {
  const app = install(t);
  const shortcut = app.find('#wat-copy-conversation');
  assert.equal(shortcut.parentElement.id, 'wat-actions');
  assert.equal(shortcut.getAttribute('aria-label'), 'Copiar conversa inteira');
  shortcut.click(); await app.flush();
  assert.equal(app.copies.length, 1);
  assert.match(app.copies[0].text, /Mensagem de texto/);
  assert.equal(app.find('#wat-export').hidden, true);
  assert.equal(app.find('#wat-copy-status').hidden, false);
  assert.match(app.find('#wat-copy-status').textContent, /2 mensagem.*copiadas.*Ctrl\+V/);
  app.find('#wat-export-toggle').click(); await app.flush();
  app.find('#wat-export-copy').click(); await app.flush();
  assert.equal(app.copies.length, 2);
  assert.equal(app.calls(), 1, 'Os dois botoes compartilham o historico carregado');
});

test('atalho TXT pede periodo e cancelar nao busca nem baixa mensagens', async t => {
  const app = install(t);
  app.find('#wat-quick-export').click();
  assert.equal(app.find('#wat-txt-period').hidden, false);
  assert.deepEqual([...app.find('#wat-txt-period-options').querySelectorAll('button')].map(el => el.textContent), ['Hoje', '3 dias', '7 dias', '30 dias', 'Tudo']);
  await app.flush();
  assert.equal(app.calls(), 0);
  assert.equal(app.files.length, 0);
  app.find('#wat-txt-period-close').click();
  assert.equal(app.find('#wat-txt-period').hidden, true);
  assert.equal(app.find('#wat-panel').ownerDocument.activeElement.id, 'wat-quick-export');
  assert.equal(app.calls(), 0);
});

for (const days of [1, 3, 7, 30]) {
  test(`TXT de ${days} dia(s) filtra cache e transcreve somente audios do periodo`, async t => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - (days - 1));
    const since = start.getTime() / 1000;
    const app = install(t, { messageBatches: [[
      { id: 'false_123@c.us_out', type: 'ptt', t: since - 1, duration: 12 },
      { id: 'false_123@c.us_in', type: 'ptt', t: since, duration: 12 },
      { id: 'false_123@c.us_text', type: 'chat', t: Math.floor(Date.now() / 1000), body: 'Texto do periodo' },
      { id: 'false_123@c.us_future', type: 'chat', t: Math.floor(Date.now() / 1000) + 86400, body: 'Fora do periodo futuro' },
    ]] });
    app.find('#wat-export-toggle').click(); await app.flush();
    app.startTxt(String(days));
    for (let i = 0; i < 100 && !app.files.length; i++) { await app.flush(); app.fire(250); }
    await app.flush();
    assert.equal(app.files.length, 1);
    assert.equal(app.uploads(), 1, 'Audio anterior ao limite nao e transcrito');
    assert.equal(app.calls(), 2, 'Interrompe a busca ao atingir mensagens anteriores ao periodo');
    const content = await app.fileText();
    assert.match(content, /2 mensagens \| 1 áudios \| 1 transcritos/);
    assert.match(content, /Texto do periodo/);
    assert.ok(!content.includes('Fora do periodo futuro'));
    assert.ok(!content.includes('Sem transcrição disponível'));
    assert.ok(!app.find('#wat-quick-export-status').textContent.includes('incompleta'));
  });
}

test('TXT sem mensagens no periodo nao exporta mensagens antigas do cache', async t => {
  const app = install(t);
  app.startTxt('1');
  for (let i = 0; i < 10; i++) { await app.flush(); app.fire(250); }
  assert.equal(app.files.length, 0);
  assert.equal(app.uploads(), 0);
  assert.match(app.find('#wat-quick-export-status').textContent, /Nenhuma mensagem no período/);
});

test('atalho TXT busca ate o fim, transcreve os audios e baixa um unico arquivo', async t => {
  const app = install(t, { messageBatches: [
    [{ id: 'false_123@c.us_recent', type: 'ptt', t: 300, duration: 12 }],
    [{ id: 'false_123@c.us_old', type: 'chat', t: 100, body: 'Texto antigo' },
      { id: 'false_123@c.us_audio', type: 'ptt', t: 200, duration: 12 }],
    [{ id: 'false_123@c.us_old', type: 'chat', t: 100, body: 'Texto antigo' }],
  ] });
  const button = app.find('#wat-quick-export');
  app.startTxt(); button.click(); // Cancelar antes da busca terminar não baixa arquivos.
  await app.flush();
  assert.equal(app.files.length, 0);
  app.startTxt();
  for (let i = 0; i < 100 && !app.files.length; i++) { await app.flush(); app.fire(250); }
  await app.flush();
  assert.equal(app.calls(), 3);
  assert.equal(app.uploads(), 2);
  assert.equal(app.files.length, 1);
  assert.match(app.files[0].filename, /^WhatsApp-Cliente-.*\.txt$/);
  const content = await app.fileText();
  assert.match(content, /3 mensagens \| 2 áudios \| 2 transcritos/);
  assert.ok(content.indexOf('Texto antigo') < content.indexOf('Transcricao confirmada'));
  assert.equal((content.match(/Transcricao confirmada/g) || []).length, 2);
  assert.match(app.find('#wat-quick-export-status').textContent, /TXT baixado.*2\/2/);
  assert.equal(button.textContent, 'TXT');
  assert.equal(app.find('#wat-export').hidden, true);
});

test('novo TXT atualiza mensagens recentes e reaproveita transcricoes concluidas', async t => {
  const old = { id: 'false_123@c.us_audio', type: 'ptt', t: 100, duration: 12 };
  const app = install(t, { messageBatches: [[old], [old],
    [{ id: 'false_123@c.us_new', type: 'chat', t: 200, body: 'Mensagem nova' }], [old], [old]] });
  app.startTxt();
  for (let i = 0; i < 100 && app.files.length < 1; i++) { await app.flush(); app.fire(250); }
  await app.flush();
  app.startTxt();
  for (let i = 0; i < 100 && app.files.length < 2; i++) { await app.flush(); app.fire(250); }
  await app.flush();
  assert.equal(app.files.length, 2);
  assert.match(await app.fileText(1), /Mensagem nova/);
  assert.match(await app.fileText(1), /Transcricao confirmada/);
  assert.equal(app.uploads(), 1, 'Transcricoes ja concluidas nao sao refeitas');
  assert.equal(app.calls(), 5);
});

test('atalho TXT preserva mensagens e identifica audio que nao conseguiu transcrever', async t => {
  const app = install(t, { transcriptionFailure: true });
  app.startTxt();
  for (let i = 0; i < 100 && !app.files.length; i++) { await app.flush(); app.fire(250); }
  await app.flush();
  assert.equal(app.files.length, 1);
  assert.match(await app.fileText(), /Sem transcrição disponível nesta sessão/);
  assert.match(app.find('#wat-quick-export-status').textContent, /0\/1.*falharam/);
  assert.equal(app.uploads(), 1, 'Uma falha nao provoca tentativas infinitas');
});

test('atalho TXT baixa trecho preservado se falhar a busca de mensagens mais antigas', async t => {
  const app = install(t, { messageBatches: [
    [{ id: 'false_123@c.us_text', type: 'chat', t: 100, body: 'Trecho preservado' }],
    new Error('Historico indisponivel'),
  ] });
  app.startTxt();
  for (let i = 0; i < 100 && !app.files.length; i++) { await app.flush(); app.fire(250); }
  await app.flush();
  assert.equal(app.files.length, 1);
  assert.match(await app.fileText(), /Trecho preservado/);
  assert.match(app.find('#wat-quick-export-status').textContent, /Busca interrompida ou incompleta/);
});

test('atalho TXT permite cancelar uma busca travada sem baixar arquivo', async t => {
  const app = install(t, { stuckHistory: true });
  const button = app.find('#wat-quick-export');
  app.startTxt(); await app.flush();
  assert.equal(button.textContent, '■');
  button.click(); await app.flush();
  assert.equal(button.textContent, 'TXT');
  assert.equal(app.files.length, 0);
  assert.match(app.find('#wat-quick-export-status').textContent, /cancelado/);
  app.fire(20000); await app.flush();
  assert.equal(app.files.length, 0);
});

test('trocar de conversa durante TXT automatico cancela o download', async t => {
  const app = install(t);
  const document = app.find('#wat-panel').ownerDocument;
  const main = document.createElement('div');
  main.id = 'main';
  main.innerHTML = '<header><span title="Cliente" dir="auto">Cliente</span></header>';
  document.body.append(main);
  app.startTxt(); await app.flush();
  main.querySelector('span').setAttribute('title', 'Outro contato');
  app.fire(250); await app.flush();
  assert.equal(app.files.length, 0);
  assert.equal(app.find('#wat-quick-export').textContent, 'TXT');
  assert.match(app.find('#wat-quick-export-status').textContent, /cancelado/);
});

test('transcricao aparece sob o audio correto e acompanha remontagem e reciclagem do DOM', async t => {
  const app = install(t, { transcriptionText: 'Olá <img src=x onerror=alert(1)>' });
  const document = app.find('#wat-panel').ownerDocument;
  const main = document.createElement('div'); main.id = 'main';
  main.innerHTML = '<div data-id="false_123@c.us_audio"><div data-testid="msg-container"><div class="audio-player">Áudio</div></div></div><div data-id="false_outra@c.us_audio">Outro contato</div>';
  document.body.append(main);
  await app.emitMessage({ id: 'false_123@c.us_audio', type: 'ptt', t: 100, duration: 12 });
  for (let i = 0; i < 50 && !main.querySelector('.wat-inline-transcription')?.textContent.includes('Olá'); i++) await app.flush();
  let row = main.querySelector('[data-id="false_123@c.us_audio"]');
  const note = row.querySelector('.wat-inline-transcription');
  assert.ok(note);
  assert.equal(note.parentElement.parentElement, row, 'Fica fora do player com altura fixa');
  assert.equal(note.parentElement.previousElementSibling.getAttribute('data-testid'), 'msg-container');
  assert.match(note.textContent, /Olá <img/);
  assert.equal(note.querySelector('img'), null, 'Texto nao vira HTML executavel');
  assert.equal(main.querySelector('[data-id="false_outra@c.us_audio"] .wat-inline-transcription'), null);
  row.remove();
  row = document.createElement('div'); row.dataset.id = 'false_123@c.us_audio';
  row.innerHTML = '<div data-testid="msg-container">Áudio remontado</div>'; main.append(row);
  await app.flush();
  assert.match(row.querySelector('.wat-inline-transcription').textContent, /Olá/);
  row.append(document.createElement('span')); await app.flush();
  assert.equal(row.querySelectorAll('.wat-inline-transcription').length, 1);
  row.dataset.id = 'false_outra@c.us_audio'; await app.flush();
  assert.equal(row.querySelector('.wat-inline-transcription'), null, 'Linha reciclada nao exibe transcricao do contato anterior');
  assert.equal(app.uploads(), 1, 'Remontar a conversa nao repete a transcricao');
});

test('transcricao fica fora do player recortado com ID no filho e raiz alternativa', async t => {
  const app = install(t);
  const document = app.find('#wat-panel').ownerDocument;
  const root = document.createElement('section'); root.setAttribute('role', 'main');
  root.innerHTML = '<div class="message-in"><div data-message-id="false_123@c.us_audio" data-testid="msg-container" style="height:48px;overflow:hidden"><div data-testid="audio-message">Player</div></div></div>';
  document.body.append(root);
  await app.emitMessage({ id: 'false_123@c.us_audio', type: 'ptt', t: 100, duration: 12 });
  for (let i = 0; i < 50 && !root.querySelector('.wat-inline-transcription')?.textContent.includes('Transcricao confirmada'); i++) await app.flush();
  const note = root.querySelector('.wat-inline-transcription');
  assert.ok(note);
  assert.equal(note.parentElement.parentElement, root.querySelector('.message-in'));
  assert.equal(root.querySelector('[data-testid="msg-container"]').contains(note), false);
  assert.equal(document.defaultView.getComputedStyle(note.parentElement.parentElement).overflow, 'visible');
  assert.equal(document.defaultView.getComputedStyle(note).display, 'block');
  assert.match(app.find('#wat-inline-status').textContent, /1 transcrição/);
  note.replaceChildren(); await app.flush();
  assert.match(note.textContent, /Transcricao confirmada/, 'Reconstrucao parcial do texto nao quebra o observador');
});

test('transcricao acompanha largura do audio e alinhamento dos recebidos e enviados', async t => {
  const app = install(t, { preferences: new Map([['transcribe-own-audios', true]]) });
  const document = app.find('#wat-panel').ownerDocument;
  const root = document.createElement('div'); root.id = 'main';
  root.innerHTML = '<div class="message-in" data-id="false_123@c.us_in"><div data-testid="audio-message">Player</div></div><div class="message-out" data-id="true_123@c.us_out"><div data-testid="audio-message">Player</div></div>';
  document.body.append(root);
  const rect = (left, width) => ({ left, right: left + width, width, top: 0, bottom: 70, height: 70 });
  let incomingWidth = 336;
  const incoming = root.querySelector('.message-in');
  const outgoing = root.querySelector('.message-out');
  incoming.getBoundingClientRect = () => rect(0, 1200);
  outgoing.getBoundingClientRect = () => rect(0, 1200);
  incoming.querySelector('[data-testid="audio-message"]').getBoundingClientRect = () => rect(67, incomingWidth);
  outgoing.querySelector('[data-testid="audio-message"]').getBoundingClientRect = () => rect(800, 336);
  await app.emitMessage({ id: 'false_123@c.us_in', type: 'ptt', t: 100, duration: 12 });
  await app.emitMessage({ id: 'true_123@c.us_out', type: 'ptt', t: 101, duration: 12 });
  for (let i = 0; i < 50 && [...root.querySelectorAll('.wat-inline-transcription')].filter(el => el.textContent.includes('Transcricao confirmada')).length < 2; i++) await app.flush();
  const receivedNote = incoming.querySelector('.wat-inline-transcription');
  const sentNote = outgoing.querySelector('.wat-inline-transcription');
  assert.equal(receivedNote.style.getPropertyValue('--wat-inline-width'), '360px', '336px de audio + 24px de folga');
  assert.equal(sentNote.style.getPropertyValue('--wat-inline-width'), '360px');
  assert.equal(receivedNote.parentElement.style.justifyContent, 'flex-start');
  assert.equal(receivedNote.parentElement.style.paddingLeft, '67px');
  assert.equal(sentNote.parentElement.style.justifyContent, 'flex-end');
  assert.equal(sentNote.parentElement.style.paddingRight, '64px');
  incomingWidth = 280;
  document.defaultView.dispatchEvent(new document.defaultView.Event('resize')); await app.flush();
  assert.equal(receivedNote.style.getPropertyValue('--wat-inline-width'), '304px');
  incoming.getBoundingClientRect = () => rect(0, 240);
  document.defaultView.dispatchEvent(new document.defaultView.Event('resize')); await app.flush();
  assert.equal(receivedNote.parentElement.style.paddingLeft, '0px', 'Em tela estreita nao consome largura com recuo');
  assert.equal(document.defaultView.getComputedStyle(receivedNote).maxWidth, '100%');
});

test('identificador de grupo com participante e dominio de telefone sao reconhecidos', async t => {
  const app = install(t);
  const document = app.find('#wat-panel').ownerDocument;
  const root = document.createElement('section'); root.dataset.testid = 'conversation-panel-messages';
  root.innerHTML = '<div class="message-in" data-msg-id="false_grupo@g.us_AUDIO_123@lid">Áudio do grupo</div><div class="message-in" data-id="false_123@s.whatsapp.net_PHONE">Áudio individual</div>';
  document.body.append(root);
  await app.emitMessage({ id: 'false_grupo@g.us_AUDIO', author: '123@c.us', type: 'ptt', t: 100, duration: 12 });
  await app.emitMessage({ id: 'false_123@c.us_PHONE', type: 'ptt', t: 101, duration: 12 });
  for (let i = 0; i < 50 && [...root.querySelectorAll('.wat-inline-transcription')].filter(note => note.textContent.includes('Transcricao confirmada')).length < 2; i++) await app.flush();
  await app.flush();
  assert.equal(root.querySelectorAll('.wat-inline-transcription').length, 2);
  for (const note of root.querySelectorAll('.wat-inline-transcription')) assert.match(note.textContent, /Transcricao confirmada/);
});

test('ponte confirma alias LID antes de associar transcricao e rejeita outro contato', async t => {
  const canonical = { id: 'false_123@c.us_AUDIO', type: 'ptt', t: 100, duration: 12 };
  const other = { id: 'false_outra@c.us_AUDIO', type: 'ptt', t: 100, duration: 12 };
  const app = install(t, { domMessageAliases: new Map([
    ['false_999@lid_AUDIO', canonical], [canonical.id, canonical], [other.id, other],
  ]) });
  const document = app.find('#wat-panel').ownerDocument;
  const root = document.createElement('section'); root.id = 'main';
  root.innerHTML = '<div class="message-in" data-id="false_999@lid_AUDIO">Alias LID</div><div class="message-in" data-id="false_outra@c.us_AUDIO">Outro contato</div><div data-testid="quoted-message"><div data-id="false_123@c.us_AUDIO">Citação</div></div>';
  document.body.append(root);
  await app.emitMessage(canonical);
  for (let i = 0; i < 50 && !root.querySelector('[data-id="false_999@lid_AUDIO"] .wat-inline-transcription')?.textContent.includes('Transcricao confirmada'); i++) await app.flush();
  assert.match(root.querySelector('[data-id="false_999@lid_AUDIO"] .wat-inline-transcription').textContent, /Transcricao confirmada/);
  assert.equal(root.querySelector('[data-id="false_outra@c.us_AUDIO"] .wat-inline-transcription'), null);
  assert.equal(root.querySelector('[data-testid="quoted-message"] .wat-inline-transcription'), null);
  assert.equal(root.querySelectorAll('.wat-inline-transcription').length, 1);
});

test('ID curto exige confirmacao da conversa ativa pela ponte', async t => {
  const canonical = { id: 'false_123@c.us_AUDIO', type: 'ptt', t: 100, duration: 12 };
  const wrongChat = { id: 'false_456@c.us_OTHER', type: 'ptt', t: 101, duration: 12 };
  const app = install(t, { domMessageAliases: new Map([[canonical.id, canonical], [wrongChat.id, wrongChat]]) });
  const document = app.find('#wat-panel').ownerDocument;
  const root = document.createElement('section');
  root.innerHTML = '<div class="message-in" data-message-id="AUDIO">Áudio</div><div class="message-in" data-message-id="OTHER">Outra conversa</div>';
  document.body.append(root);
  await app.emitMessage(canonical); await app.emitMessage(wrongChat);
  for (let i = 0; i < 50 && !root.querySelector('[data-message-id="AUDIO"] .wat-inline-transcription')?.textContent.includes('Transcricao confirmada'); i++) await app.flush();
  assert.match(root.querySelector('[data-message-id="AUDIO"] .wat-inline-transcription').textContent, /Transcricao confirmada/);
  assert.equal(root.querySelector('[data-message-id="OTHER"] .wat-inline-transcription'), null);
});

test('atalho Eu habilita os proprios audios e salva a preferencia entre sessoes', async t => {
  const preferences = new Map();
  const app = install(t, { preferences });
  const button = app.find('#wat-own-audios');
  assert.equal(button.getAttribute('aria-pressed'), 'false');
  const document = app.find('#wat-panel').ownerDocument;
  const main = document.createElement('div'); main.id = 'main';
  main.innerHTML = '<div class="message-out" data-id="true_123@c.us_mine">Meu áudio</div><div class="message-in" data-id="false_123@c.us_received">Áudio do cliente</div>';
  document.body.append(main);
  const mine = { id: 'true_123@c.us_mine', type: 'ptt', t: 100, duration: 12 };
  await app.emitMessage(mine); await app.flush();
  assert.equal(app.uploads(), 0);
  button.click();
  assert.equal(button.getAttribute('aria-pressed'), 'true');
  assert.equal(preferences.get('transcribe-own-audios'), true);
  await app.emitMessage(mine);
  for (let i = 0; i < 50 && !app.find('.wat-inline-transcription')?.textContent.includes('Transcricao confirmada'); i++) await app.flush();
  assert.equal(app.uploads(), 1);
  assert.match(main.querySelector('.message-out .wat-inline-transcription').textContent, /Transcricao confirmada/);
  assert.match(app.find('#wat-list .wat-contact').textContent, /Você/);
  const restored = install(t, { preferences });
  assert.equal(restored.find('#wat-own-audios').getAttribute('aria-pressed'), 'true');
  button.click();
  await app.emitMessage({ id: 'true_123@c.us_other', fromMe: true, type: 'ptt', t: 101, duration: 12 });
  await app.emitMessage({ id: 'false_123@c.us_received', type: 'ptt', t: 102, duration: 12 });
  for (let i = 0; i < 50 && !main.querySelector('.message-in .wat-inline-transcription')?.textContent.includes('Transcricao confirmada'); i++) await app.flush();
  assert.equal(app.uploads(), 2, 'Desativar Eu preserva a transcricao dos recebidos');
  assert.match(main.querySelector('.message-in .wat-inline-transcription').textContent, /Transcricao confirmada/);
});

test('preferencia dos proprios audios controla historico e TXT automatico', async t => {
  const app = install(t, { messageBatches: [[
    { id: 'true_123@c.us_mine', type: 'ptt', t: 100, duration: 12 },
    { id: 'false_123@c.us_received', type: 'ptt', t: 101, duration: 12 },
  ]] });
  app.find('#wat-history-search').click(); await app.flush();
  let choices = app.find('#wat-history-list').querySelectorAll('input');
  assert.equal(choices.length, 2);
  assert.equal(choices[0].disabled, true);
  assert.equal(choices[1].disabled, false);
  app.startTxt();
  for (let i = 0; i < 100 && app.files.length < 1; i++) { await app.flush(); app.fire(250); }
  await app.flush();
  assert.equal(app.uploads(), 1);
  assert.match(await app.fileText(), /2 mensagens \| 2 áudios \| 1 transcritos/);
  app.find('#wat-own-audios').click();
  assert.equal(choices[0].disabled, false);
  app.startTxt();
  for (let i = 0; i < 100 && app.files.length < 2; i++) { await app.flush(); app.fire(250); }
  await app.flush();
  assert.equal(app.uploads(), 2);
  assert.match(await app.fileText(1), /2 mensagens \| 2 áudios \| 2 transcritos/);
});

test('PDF atualiza as ultimas mensagens recebidas e enviadas sem perder o historico antigo', async t => {
  const app = install(t, { messageBatches: [
    [{ id: 'false_123@c.us_old', type: 'chat', t: 100, body: 'Mensagem antiga preservada' }],
    [{ id: 'false_123@c.us_new', type: 'chat', t: 200, body: 'Ultima recebida' }, { id: 'true_123@c.us_new', type: 'chat', t: 201, body: 'Ultima enviada' }],
  ] });
  app.find('#wat-export-toggle').click(); await app.flush();
  app.find('#wat-export-photo').checked = false;
  app.find('#wat-export-pdf').click();
  for (let i = 0; i < 50 && !app.files.length; i++) await app.flush();
  assert.equal(app.calls(), 2, 'Consulta as recentes novamente ao exportar');
  assert.equal(app.files.length, 1);
  const content = JSON.stringify(app.pdfDefinitions[0]);
  assert.match(content, /Mensagem antiga preservada/);
  assert.match(content, /Ultima recebida/);
  assert.match(content, /Ultima enviada/);
});

test('PDF usa avatar visivel como fundo de elemento mesmo sem resposta da API de perfil', async t => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
  const app = install(t, { simulatePdfImages: true, avatarFetchData: png, profilePhotoUrl: '' });
  const document = app.find('#wat-panel').ownerDocument;
  const root = document.createElement('section'); root.setAttribute('role', 'main');
  root.innerHTML = '<header><span title="Cliente">Cliente</span><div data-testid="avatar" style="background-image:url(blob:https://web.whatsapp.com/avatar)"></div></header>';
  document.body.append(root);
  app.find('#wat-export-toggle').click(); await app.flush();
  app.find('#wat-export-pdf').click();
  for (let i = 0; i < 50 && !app.files.length; i++) await app.flush();
  assert.equal(app.files.length, 1);
  assert.match(app.find('#wat-export-status').textContent, /Avatar incluído/);
  assert.ok(app.canvasDraws.some(source => source === `data:image/png;base64,${png}`));
});

test('PDF busca avatar mesmo com nomes diferentes e inclui fotos, legendas e transcricoes', async t => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
  const photo = { id: 'false_123@c.us_photo', type: 'image', t: 100, caption: 'Legenda da foto' };
  const app = install(t, { simulatePdfImages: true, profilePhotoUrl: 'https://pps.whatsapp.net/avatar.jpg',
    pdfMessages: new Map([[photo.id, photo]]), pdfMedia: new Map([[photo.id, { base64: png, type: 'image/png' }]]),
    messageBatches: [[photo, { id: 'false_123@c.us_audio', type: 'ptt', t: 101, duration: 12 }, { id: 'true_123@c.us_text', type: 'chat', t: 102, body: 'Minha resposta' }]] });
  const document = app.find('#wat-panel').ownerDocument;
  const main = document.createElement('div'); main.id = 'main';
  main.innerHTML = '<header><span title="Nome diferente na tela">Nome diferente na tela</span></header>'; document.body.append(main);
  app.find('#wat-export-toggle').click(); await app.flush();
  app.find('#wat-export-transcribe').click();
  for (let i = 0; i < 50 && app.find('#wat-count-done').textContent !== '1'; i++) await app.flush();
  app.find('#wat-export-pdf').click();
  for (let i = 0; i < 50 && !app.files.length; i++) await app.flush();
  assert.equal(app.files.length, 1);
  assert.match(app.files[0].filename, /\.pdf$/);
  assert.equal(app.pdfDefinitions.length, 1);
  const definition = app.pdfDefinitions[0];
  const source = JSON.stringify(definition);
  assert.match(source, /Legenda da foto/);
  assert.match(source, /Transcricao confirmada/);
  assert.match(source, /Minha resposta/);
  assert.match(source, /Transcrição automática/);
  assert.equal((source.match(/"image":/g) || []).length, 2, 'Avatar e foto estao embutidos');
  assert.ok(app.canvasDraws.includes('https://pps.whatsapp.net/avatar.jpg'));
  const bubbles = definition.content.filter(node => node.table?.headerRows === 1);
  assert.deepEqual(Array.from(bubbles[0].margin), [0, 0, 80, 10]);
  assert.deepEqual(Array.from(bubbles.at(-1).margin), [80, 0, 0, 10]);
  assert.equal(app.pdfAssetCalls.filter(call => call.kind === 'avatar').length, 1);
  assert.equal(app.downloadIds.filter(id => id === photo.id).length, 1);
  assert.match(app.find('#wat-export-status').textContent, /Avatar incluído.*1 imagem/);
});

test('PDF continua com legenda e mensagens quando uma imagem esta indisponivel', async t => {
  const photo = { id: 'false_123@c.us_photo', type: 'image', t: 100, caption: 'Legenda preservada' };
  const app = install(t, { simulatePdfImages: true, pdfMessages: new Map([[photo.id, photo]]),
    pdfMedia: new Map([[photo.id, new Error('Midia apagada')]]), messageBatches: [[photo]] });
  app.find('#wat-export-toggle').click(); await app.flush();
  app.find('#wat-export-photo').checked = false;
  app.find('#wat-export-pdf').click();
  for (let i = 0; i < 50 && !app.files.length; i++) await app.flush();
  assert.equal(app.files.length, 1);
  assert.match(JSON.stringify(app.pdfDefinitions[0]), /Imagem indisponível no WhatsApp/);
  assert.match(JSON.stringify(app.pdfDefinitions[0]), /Legenda preservada/);
  assert.equal(app.pdfAssetCalls.some(call => call.kind === 'avatar'), false);
  assert.match(app.find('#wat-export-status').textContent, /1 mídia.*indisponível/);
});

test('PDF inclui figurinha e previa de video sem baixar o video inteiro', async t => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
  const sticker = { id: 'false_123@c.us_sticker', type: 'sticker', t: 100 };
  const video = { id: 'true_123@c.us_video', type: 'video', t: 101, thumbnail: png, caption: 'Legenda do video' };
  const app = install(t, { simulatePdfImages: true, messageBatches: [[sticker, video]],
    pdfMessages: new Map([[sticker.id, sticker], [video.id, video]]), pdfMedia: new Map([[sticker.id, { base64: png, type: 'image/png' }]]) });
  app.find('#wat-export-toggle').click(); await app.flush();
  app.find('#wat-export-photo').checked = false;
  app.find('#wat-export-pdf').click();
  for (let i = 0; i < 50 && !app.files.length; i++) await app.flush();
  assert.equal(app.files.length, 1);
  const definition = JSON.stringify(app.pdfDefinitions[0]);
  assert.match(definition, /Vídeo · prévia estática/);
  assert.match(definition, /Legenda do video/);
  assert.equal((definition.match(/"image":/g) || []).length, 2);
  assert.deepEqual(app.downloadIds, [sticker.id]);
});

test('trocar de conversa durante preparo do PDF impede baixar avatar de outro contato', async t => {
  let resolveAvatar;
  const app = install(t, { simulatePdfImages: true, profilePhotoUrl: new Promise(resolve => { resolveAvatar = resolve; }) });
  const document = app.find('#wat-panel').ownerDocument;
  const main = document.createElement('div'); main.id = 'main';
  main.innerHTML = '<header><span title="Cliente">Cliente</span></header>'; document.body.append(main);
  app.find('#wat-export-toggle').click(); await app.flush();
  app.find('#wat-export-pdf').click(); await app.flush();
  main.querySelector('span').setAttribute('title', 'Outro contato');
  resolveAvatar('https://pps.whatsapp.net/avatar.jpg');
  for (let i = 0; i < 10; i++) await app.flush();
  assert.equal(app.files.length, 0);
  assert.equal(app.pdfDefinitions.length, 0);
});

test('somente PDF prepara midias; TXT e HTML continuam em texto', async t => {
  const app = install(t, { messageBatches: [[{ id: 'false_123@c.us_photo', type: 'image', t: 100, caption: 'Legenda' }]] });
  app.find('#wat-export-toggle').click(); await app.flush();
  app.find('#wat-export-txt').click(); await app.flush();
  app.find('#wat-export-html').click(); await app.flush();
  assert.equal(app.files.length, 2);
  assert.equal(app.pdfAssetCalls.length, 0);
  assert.equal(app.downloads(), 0);
  assert.match(await app.fileText(), /\[Imagem\] Legenda/);
});

test('avatar bloqueado por CORS usa download da extensao antes de entrar no PDF', async t => {
  const url = 'https://pps.whatsapp.net/avatar.jpg';
  const app = install(t, { simulatePdfImages: true, profilePhotoUrl: url, imageLoadErrors: new Set([url]),
    remoteImageResponse: { status: 200, response: new Uint8Array([1, 2, 3]).buffer, responseHeaders: 'Content-Type: image/png' },
    messageBatches: [[{ id: 'false_123@c.us_text', type: 'chat', t: 100, body: 'Oi' }]] });
  app.find('#wat-export-toggle').click(); await app.flush();
  app.find('#wat-export-pdf').click();
  for (let i = 0; i < 50 && !app.files.length; i++) await app.flush();
  assert.equal(app.files.length, 1);
  assert.ok(app.canvasDraws.some(source => source === 'data:image/png;base64,AQID'));
  assert.match(app.find('#wat-export-status').textContent, /Avatar incluído/);
});

test('copiar carrega o primeiro lote e identifica audios ainda sem transcricao', async t => {
  const app = install(t);
  app.find('#wat-export-copy').click(); await app.flush();
  assert.equal(app.calls(), 1);
  assert.equal(app.copies.length, 1);
  assert.match(app.copies[0].text, /Mensagem de texto/);
  assert.match(app.copies[0].text, /Sem transcrição disponível nesta sessão/);
});

test('falha na area de transferencia permite tentar copiar novamente', async t => {
  const app = install(t, { clipboardError: true });
  app.find('#wat-export-copy').click(); await app.flush();
  assert.equal(app.copies.length, 0);
  assert.match(app.find('#wat-export-status').textContent, /Não foi possível copiar.*Acesso/);
  assert.equal(app.find('#wat-export-copy').disabled, false);
  app.find('#wat-export-copy').click(); await app.flush();
  assert.equal(app.calls(), 1, 'Preserva o historico carregado para tentar de novo');
  assert.match(app.find('#wat-export-status').textContent, /Não foi possível copiar/);
});

test('copiar conversa vazia nao substitui a area de transferencia', async t => {
  const app = install(t, { messageBatches: [[]] });
  app.find('#wat-export-copy').click(); await app.flush();
  assert.equal(app.copies.length, 0);
  assert.match(app.find('#wat-export-status').textContent, /Nenhuma mensagem disponível/);
});

test('ponte ausente encerra buscas e libera botoes em cinco segundos', async t => {
  const app = install(t, { includeBridge: false });
  app.find('#wat-history-search').click();
  app.find('#wat-export-load').click();
  app.fire(5000);
  await app.flush();
  assert.match(app.find('#wat-history-status').textContent, /ponte não respondeu/i);
  assert.match(app.find('#wat-export-status').textContent, /ponte não respondeu/i);
  assert.equal(app.find('#wat-history-search').disabled, false);
  assert.equal(app.find('#wat-export-load').disabled, false);
});

test('WhatsApp sem resposta informa etapa, encerra buscas e libera botoes', async t => {
  const app = install(t, { stuckHistory: true });
  app.find('#wat-history-search').click();
  app.find('#wat-export-load').click();
  await app.flush();
  assert.match(app.find('#wat-history-status').textContent, /Consultando o histórico/);
  app.fire(5000); // Recebimento ja confirmado: o prazo de conexao nao deve abortar.
  await app.flush();
  assert.equal(app.find('#wat-history-search').disabled, true);
  app.fire(20000);
  await app.flush();
  assert.match(app.find('#wat-history-status').textContent, /WhatsApp não respondeu/);
  assert.match(app.find('#wat-export-status').textContent, /WhatsApp não respondeu/);
  assert.equal(app.find('#wat-history-search').disabled, false);
  assert.equal(app.find('#wat-export-load').disabled, false);
});
