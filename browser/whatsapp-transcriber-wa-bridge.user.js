// ==UserScript==
// @name         WhatsApp Audio Transcriber - WA Bridge
// @namespace    whatsapp-audio-transcriber
// @version      0.5.1
// @description  Ponte WA-JS para o WhatsApp Audio Transcriber.
// @match        https://web.whatsapp.com/*
// @require      https://github.com/wppconnect-team/wa-js/releases/download/nightly/wppconnect-wa.js
// @grant        none
// @sandbox      raw
// ==/UserScript==

(function () {
  'use strict';

  let ready = false;
  const handledRequests = new Set();

  function sendDomMessage(data) {
    document.dispatchEvent(new CustomEvent('wat-wa-response', { detail: JSON.stringify(data) }));
  }

  function sendBridgeMessage(data) {
    // JSON em eventos do documento atravessa os contextos isolados do Tampermonkey.
    sendDomMessage(data);
    window.postMessage(data, '*');
  }

  function reportProgress(request, message) {
    sendBridgeMessage({ source: 'wat-wa-bridge', action: 'request-progress',
      requestId: request.requestId, message });
  }

  function messageId(message) {
    if (typeof message.id === 'string') return message.id;
    for (const candidate of [message.id?._serialized, message.id?.$1, serializedId(message.id)]) {
      if (typeof candidate === 'string' && /^(true|false)_/.test(candidate)) return candidate;
    }
    const remote = serializedId(message.id?.remote);
    return remote && typeof message.id?.id === 'string'
      ? `${message.id.fromMe === true}_${remote}_${message.id.id}` : null;
  }

  function withTimeout(operation, milliseconds, description) {
    let timeout;
    return Promise.race([
      Promise.resolve().then(operation),
      new Promise((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error(description)), milliseconds);
      }),
    ]).finally(() => clearTimeout(timeout));
  }

  function resolveContactName(contactId, fallback, names) {
    if (!names.has(contactId)) {
      names.set(contactId, withTimeout(() => WPP.contact.get(contactId), 1500,
        'Consulta de nome do contato demorou demais.').then(contact =>
        [contact?.name, contact?.pushname, contact?.formattedName, contact?.shortName, contact?.notifyName, fallback]
          .find(value => typeof value === 'string' && value.trim())
      ).catch(() => fallback));
    }
    return names.get(contactId);
  }

  async function audioDetails(message, names = new Map()) {
    const fullId = messageId(message);
    if (!fullId || !['ptt', 'audio'].includes(message.type)) return null;
    const fromMe = message.id?.fromMe === true || message.fromMe === true || fullId.startsWith('true_');
    const remote = serializedId(message.id?.remote) || fullId.split('_')[1] || '';
    const contactId = serializedId(message.author) || remote;
    const contactName = fromMe ? 'Voc\u00ea' : await resolveContactName(contactId, contactId.split('@')[0] || 'Contato desconhecido', names);
    return { fullId, contactName, fromMe, type: message.type, duration: message.duration,
      timestamp: Number(message.t ?? message.timestamp) || 0 };
  }

  function announceReady() {
    sendBridgeMessage({
      source: 'wat-wa-bridge',
      action: 'ready',
      bridgeVersion: '0.5.1',
      version: WPP.version
    });
  }

  function serializedId(value) {
    if (typeof value === 'string') return value;
    if (typeof value?._serialized === 'string') return value._serialized;
    const text = value?.toString?.();
    return typeof text === 'string' && text !== '[object Object]' ? text : '';
  }

  async function conversationDetails(message, chatId, names) {
    const fullId = messageId(message);
    if (!fullId) return null;
    const fromMe = message.id?.fromMe === true || message.fromMe === true || fullId.startsWith('true_');
    const senderId = serializedId(message.author) || serializedId(message.from) ||
      (!chatId.endsWith('@g.us') ? chatId : '');
    let contactName = 'Voc\u00ea';
    if (!fromMe) {
      const fallback = message.notifyName || senderId.split('@')[0] || 'Remetente desconhecido';
      contactName = await resolveContactName(senderId, fallback, names);
    }
    // body de midia pode conter dados internos; apenas chat usa o corpo textual.
    const text = message.type === 'chat' ? (message.body ?? message.text ?? '') : (message.caption ?? '');
    return { fullId, contactName, fromMe, type: message.type || 'unknown', mimetype: typeof message.mimetype === 'string' ? message.mimetype : '',
      text: typeof text === 'string' ? text : '', duration: Number(message.duration) || 0,
      timestamp: Number(message.t ?? message.timestamp) || 0 };
  }

  function latestChatSnapshot(chat) {
    let known = [];
    try {
      const collection = chat.msgs;
      const models = collection?.getModelsArray?.() || collection?.models || [];
      if (Array.isArray(models)) known = models.filter(message => messageId(message));
      const last = chat.getLastTimestampMsg?.();
      if (last && messageId(last)) known.push(last);
    } catch { /* Keep the public history API as fallback. */ }
    known.sort((a, b) => Number(a.t ?? a.timestamp ?? 0) - Number(b.t ?? b.timestamp ?? 0));
    let anchor = known.length ? messageId(known[known.length - 1]) : '';
    try {
      const key = serializedId(chat.getLastMsgKeyForAction?.());
      if (/^(true|false)_/.test(key)) anchor = key;
    } catch { /* A loaded message can still anchor the query. */ }
    return { known, anchor };
  }

  function visibleAvatarSources() {
    const header = document.querySelector?.('#main header, #main [role="banner"], [role="main"] header, [data-testid="conversation-header"], [data-testid="conversation-info-header"]');
    if (!header) return [];
    const sources = [];
    for (const img of header.querySelectorAll('img')) {
      const src = img.currentSrc || img.src;
      if (src && !/emoji|\.svg(?:\?|$)/i.test(src)) sources.push(src);
    }
    for (const node of header.querySelectorAll('[data-testid*="avatar"], [data-testid*="profile"], [style*="background"]')) {
      const background = document.defaultView?.getComputedStyle(node).backgroundImage || '';
      const match = /^url\(["']?(.*?)["']?\)$/.exec(background);
      if (match?.[1]) sources.push(match[1]);
    }
    return [...new Set(sources)].slice(0, 4);
  }

  async function readAvatarData(url) {
    if (typeof fetch !== 'function') return '';
    const blob = await withTimeout(async () => {
      const response = await fetch(url, { credentials: 'omit' });
      if (!response.ok) throw new Error('N\u00e3o foi poss\u00edvel ler o avatar vis\u00edvel.');
      return response.blob();
    }, 7000, 'Tempo limite ao ler o avatar vis\u00edvel.');
    if (!/^image\//.test(blob.type) || blob.size > 5 * 1024 * 1024) throw new Error('Avatar inv\u00e1lido.');
    return withTimeout(() => new Promise((resolve, reject) => {
      const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob);
    }), 5000, 'Tempo limite ao preparar o avatar vis\u00edvel.');
  }

  async function handleBridgeRequest(event) {
    if (event.data?.source !== 'wat-ui') return;
    const { requestId } = event.data;
    if (requestId) {
      if (handledRequests.has(requestId)) return;
      handledRequests.add(requestId);
      if (handledRequests.size > 200) handledRequests.delete(handledRequests.values().next().value);
    }

    if (event.data.action === 'status') {
      sendBridgeMessage({ source: 'wat-wa-bridge', action: 'bridge-status', ready, bridgeVersion: '0.5.1' });
      if (ready) announceReady();
      return;
    }

    if (event.data.action === 'pdf-asset') {
      const response = { source: 'wat-wa-bridge', action: 'pdf-asset-result', requestId, chatId: event.data.chatId };
      try {
        if (!ready) throw new Error('WhatsApp ainda est\u00e1 carregando.');
        const activeId = serializedId(WPP.chat.getActiveChat()?.id);
        if (!activeId || activeId !== event.data.chatId) throw new Error('A conversa aberta mudou.');
        if (event.data.kind === 'avatar') {
          const urls = visibleAvatarSources();
          const domUrl = urls[0];
          let imageDataUrl = '', warning = '';
          if (urls[0]) imageDataUrl = await readAvatarData(urls[0]).catch(() => '');
          if (!imageDataUrl) {
            for (const full of [true, false]) {
              try {
                const result = await withTimeout(() => WPP.contact.getProfilePictureUrl(activeId, full), 5000, 'Tempo limite ao consultar o avatar.');
                const url = typeof result === 'string' ? result : result?.url || result?.imgFull || result?.img;
                if (typeof url === 'string' && !urls.includes(url)) urls.push(url);
              } catch (error) { warning = error?.message || 'Consulta de avatar indispon\u00edvel.'; }
            }
            const apiUrl = urls.find(url => url !== domUrl);
            if (apiUrl) imageDataUrl = await readAvatarData(apiUrl).catch(() => '');
          }
          if (serializedId(WPP.chat.getActiveChat()?.id) !== activeId) throw new Error('A conversa aberta mudou.');
          sendBridgeMessage({ ...response, imageDataUrl, urls: [...new Set(urls)].slice(0, 4), url: urls[0] || '', warning });
          return;
        }
        const message = await withTimeout(() => WPP.chat.getMessageById(event.data.fullId), 8000, 'Mensagem indispon\u00edvel.');
        const messageChat = serializedId(message.chat?.id || message.id?.remote || messageId(message)?.split('_')[1]);
        if (messageChat !== activeId) throw new Error('A m\u00eddia n\u00e3o pertence \u00e0 conversa aberta.');
        const thumbnail = [message.thumbnail, message.thumbnailBase64, message.mediaData?.preview].find(value => typeof value === 'string' && value.length > 0);
        const preview = thumbnail && (/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(thumbnail) ? thumbnail : /^[A-Za-z0-9+/=]+$/.test(thumbnail) ? `data:image/jpeg;base64,${thumbnail}` : '');
        if (message.type === 'video') {
          if (!preview) throw new Error('Pr\u00e9via do v\u00eddeo indispon\u00edvel.');
          sendBridgeMessage({ ...response, imageDataUrl: preview, preview: true });
          return;
        }
        if (!['image', 'sticker'].includes(message.type) && !(message.type === 'document' && /^image\//.test(message.mimetype || ''))) throw new Error('Esta mensagem n\u00e3o \u00e9 uma imagem.');
        try {
          const blob = await withTimeout(() => WPP.chat.downloadMedia(event.data.fullId), 25000, 'Tempo limite ao baixar a imagem.');
          if (!blob || !/^image\//.test(blob.type) || blob.size > 25 * 1024 * 1024) throw new Error('Imagem inv\u00e1lida ou maior que 25 MB.');
          const imageDataUrl = await withTimeout(() => new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(new Error('N\u00e3o foi poss\u00edvel ler a imagem.'));
            reader.readAsDataURL(blob);
          }), 5000, 'Tempo limite ao ler a imagem.');
          if (serializedId(WPP.chat.getActiveChat()?.id) !== activeId) throw new Error('A conversa aberta mudou.');
          sendBridgeMessage({ ...response, imageDataUrl, preview: false });
        } catch (error) {
          if (serializedId(WPP.chat.getActiveChat()?.id) !== activeId) throw new Error('A conversa aberta mudou.');
          if (preview) sendBridgeMessage({ ...response, imageDataUrl: preview, preview: true });
          else throw error;
        }
      } catch (error) {
        sendBridgeMessage({ ...response, error: error?.message || 'M\u00eddia indispon\u00edvel para PDF.' });
      }
      return;
    }

    if (event.data.action === 'resolve-dom-message-ids') {
      const rows = Array.isArray(event.data.rows) ? event.data.rows.slice(0, 40) : [];
      const mappings = [];
      const normalizeChat = value => serializedId(value).replace(/@s\.whatsapp\.net$/, '@c.us');
      if (ready && typeof WPP.chat.getMessageById === 'function') {
        await Promise.all(rows.map(async row => {
          if (typeof row.domId !== 'string' || !Array.isArray(row.candidates)) return;
          try {
            const serialized = /^(true|false)_/.test(row.domId);
            const visible = serialized ? await withTimeout(() => WPP.chat.getMessageById(row.domId), 1500, 'Mensagem n\u00e3o localizada.') : null;
            const activeChat = normalizeChat(WPP.chat.getActiveChat()?.id);
            for (const candidate of row.candidates.slice(0, 4)) {
              if (typeof candidate !== 'string') continue;
              if (visible && messageId(visible) === candidate) { mappings.push({ domId: row.domId, fullId: candidate }); break; }
              const message = await withTimeout(() => WPP.chat.getMessageById(candidate), 1500, 'Mensagem n\u00e3o localizada.');
              const canonical = messageId(message);
              const sameMessage = visible && (message === visible || (canonical && canonical === messageId(visible)));
              const inActiveChat = activeChat && normalizeChat(message.chat?.id || message.id?.remote || canonical?.split('_')[1]) === activeChat;
              const stanza = typeof message.id?.id === 'string' ? message.id.id : canonical?.split('_')[2];
              if (sameMessage || (!serialized && inActiveChat && stanza === row.domId)) {
                mappings.push({ domId: row.domId, fullId: candidate }); break;
              }
            }
          } catch { /* N\u00e3o associa um ID sem confirma\u00e7\u00e3o da ponte. */ }
        }));
      }
      sendBridgeMessage({ source: 'wat-wa-bridge', action: 'resolve-dom-message-ids-result', requestId, mappings });
      return;
    }

    if (event.data.action === 'conversation-history') {
      const response = { source: 'wat-wa-bridge', action: 'conversation-history-result', requestId: event.data.requestId };
      try {
        reportProgress(event.data, 'Ponte recebeu a busca. Identificando a conversa aberta\u2026');
        if (!ready) throw new Error('WhatsApp ainda est\u00e1 carregando. Aguarde e tente novamente.');
        const chat = WPP.chat.getActiveChat();
        if (!chat) throw new Error('Abra a conversa que deseja exportar.');
        const chatId = serializedId(chat.id);
        if (!chatId) throw new Error('N\u00e3o foi poss\u00edvel identificar a conversa aberta. Recarregue o WhatsApp e atualize a ponte WA Bridge.');
        if (event.data.chatId && event.data.chatId !== chatId) {
          throw new Error('A conversa aberta mudou. Volte \u00e0 conversa anterior ou clique em Nova conversa.');
        }
        const options = { count: 100, direction: 'before' };
        if (event.data.before) options.id = event.data.before;
        const latest = event.data.before ? null : latestChatSnapshot(chat);
        if (latest?.anchor) options.id = latest.anchor;
        reportProgress(event.data, 'Consultando o hist\u00f3rico no WhatsApp\u2026');
        let messages = await withTimeout(() => WPP.chat.getMessages(chatId, options), 20000,
          'O WhatsApp n\u00e3o respondeu \u00e0 busca de mensagens. Recarregue a p\u00e1gina e tente novamente.');
        if (!Array.isArray(messages)) throw new Error('O WhatsApp devolveu um hist\u00f3rico inv\u00e1lido. Atualize os dois scripts.');
        if (latest) {
          const merged = new Map(messages.map(message => [messageId(message), message]));
          for (const message of latest.known) merged.set(messageId(message), message);
          if (latest.anchor && !merged.has(latest.anchor) && typeof WPP.chat.getMessageById === 'function') {
            try { const anchor = await withTimeout(() => WPP.chat.getMessageById(latest.anchor), 3000, '\u00daltima mensagem indispon\u00edvel.'); if (messageId(anchor)) merged.set(messageId(anchor), anchor); } catch { /* Preserve the messages already found. */ }
          }
          messages = [...merged.values()].sort((a, b) => Number(a.t ?? a.timestamp ?? 0) - Number(b.t ?? b.timestamp ?? 0)).slice(-100);
        }
        reportProgress(event.data, `${messages.length} mensagem(ns) recebida(s). Preparando textos e remetentes\u2026`);
        // A ordem retornada pelo WhatsApp determina o cursor, inclusive quando
        // varias mensagens compartilham o mesmo segundo.
        messages.sort((a, b) => Number(a.t ?? a.timestamp ?? 0) - Number(b.t ?? b.timestamp ?? 0));
        const before = messages.length ? messageId(messages[0]) : null;
        const names = new Map();
        const records = (await Promise.all(messages.map(message => conversationDetails(message, chatId, names)))).filter(Boolean);
        sendBridgeMessage({ ...response, chatId, chatName: String(chat.name || chat.formattedTitle || chatId),
          messages: records, before, hasMore: !!before && before !== event.data.before });
      } catch (error) {
        sendBridgeMessage({ ...response, error: error?.message || 'N\u00e3o foi poss\u00edvel carregar a conversa.' });
      }
      return;
    }

    if (event.data.action === 'history') {
      const response = { source: 'wat-wa-bridge', action: 'history-result', requestId: event.data.requestId };
      try {
        reportProgress(event.data, 'Ponte recebeu a busca. Identificando a conversa aberta\u2026');
        if (!ready) throw new Error('WhatsApp ainda est\u00e1 carregando. Aguarde e tente novamente.');
        const chat = WPP.chat.getActiveChat();
        if (!chat) throw new Error('Abra uma conversa no WhatsApp para buscar seus \u00e1udios.');
        const chatId = serializedId(chat.id);
        if (!chatId) throw new Error('N\u00e3o foi poss\u00edvel identificar a conversa aberta. Recarregue o WhatsApp e atualize a ponte WA Bridge.');
        if (event.data.chatId && event.data.chatId !== chatId) {
          throw new Error('A conversa aberta mudou. Clique em Buscar \u00e1udios da conversa para iniciar outra busca.');
        }
        const options = { count: 100, direction: 'before' };
        if (event.data.before) options.id = event.data.before;
        reportProgress(event.data, 'Consultando o hist\u00f3rico no WhatsApp\u2026');
        const messages = await withTimeout(() => WPP.chat.getMessages(chatId, options), 20000,
          'O WhatsApp n\u00e3o respondeu \u00e0 busca de \u00e1udios. Recarregue a p\u00e1gina e tente novamente.');
        if (!Array.isArray(messages)) throw new Error('O WhatsApp devolveu um hist\u00f3rico inv\u00e1lido. Atualize os dois scripts.');
        reportProgress(event.data, `${messages.length} mensagem(ns) recebida(s). Procurando \u00e1udios\u2026`);
        messages.sort((a, b) => Number(a.t ?? a.timestamp ?? 0) - Number(b.t ?? b.timestamp ?? 0));
        const before = messages.length ? messageId(messages[0]) : null;
        const names = new Map();
        const audios = (await Promise.all(messages.map(message => audioDetails(message, names)))).filter(Boolean);
        sendBridgeMessage({ ...response, chatId, chatName: String(chat.name || chat.formattedTitle || chatId),
          audios, before, hasMore: !!before && before !== event.data.before,
          scanned: messages.length });
      } catch (error) {
        sendBridgeMessage({ ...response, error: error?.message || 'N\u00e3o foi poss\u00edvel buscar os \u00e1udios.' });
      }
      return;
    }

    if (event.data.action !== 'download' || !ready) return;

    try {
      const blob = await WPP.chat.downloadMedia(event.data.fullId);
      const response = { source: 'wat-wa-bridge', action: 'download-result', requestId: event.data.requestId };
      // O canal DOM usa texto tambem para audios: nao compartilha objetos Blob
      // entre os contextos da pagina e do userscript com grants.
      const reader = new FileReader();
      reader.onload = () => sendDomMessage({ ...response, audioDataUrl: reader.result });
      reader.onerror = () => sendDomMessage({ ...response, error: 'N\u00e3o foi poss\u00edvel ler o \u00e1udio baixado.' });
      reader.readAsDataURL(blob);
      window.postMessage({
        ...response,
        blob
      }, '*');
    } catch (error) {
      sendBridgeMessage({
        source: 'wat-wa-bridge',
        action: 'download-result',
        requestId: event.data.requestId,
        error: error?.message || 'N\u00e3o foi poss\u00edvel baixar o \u00e1udio'
      });
    }
  }

  document.addEventListener('wat-ui-request', event => {
    if (typeof event.detail !== 'string') return;
    let data;
    try { data = JSON.parse(event.detail); } catch { return; }
    return handleBridgeRequest({ data });
  });
  window.addEventListener('message', event => {
    if (event.source !== window) return;
    return handleBridgeRequest(event);
  });

  WPP.loader.onReady(() => {
    ready = true;
    console.log('[TRANSCRIBER:WA]', `Bridge WA-JS pronto (${WPP.version})`);
    announceReady();

    WPP.on('chat.new_message', async (message) => {
      console.log('[TRANSCRIBER:WA]', 'Nova mensagem observada', {
        type: message.type,
        fromMe: message.id?.fromMe
      });

      const details = await audioDetails(message);
      if (!details) return;
      console.log('[TRANSCRIBER:WA]', '?udio detectado', details.fullId);
      sendBridgeMessage({ source: 'wat-wa-bridge', action: 'new-audio', ...details });
    });
  });
})();
