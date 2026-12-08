// ==UserScript==
// @name         WhatsApp Audio Transcriber
// @namespace    whatsapp-audio-transcriber
// @version      0.9.1
// @description  Envia audios recebidos no WhatsApp Web para transcricao local.
// @match        https://web.whatsapp.com/*
// @connect      127.0.0.1
// @connect      pps.whatsapp.net
// @connect      mmg.whatsapp.net
// @connect      whatsapp.net
// @connect      fbcdn.net
// @grant        GM_xmlhttpRequest
// @grant        GM_setClipboard
// @grant        GM_getValue
// @grant        GM_setValue
// @require      https://cdnjs.cloudflare.com/ajax/libs/pdfmake/0.2.20/pdfmake.min.js
// @require      https://cdnjs.cloudflare.com/ajax/libs/pdfmake/0.2.20/vfs_fonts.js
// @sandbox      DOM
// ==/UserScript==

(function () {
  "use strict";

  const API_URL = "http://127.0.0.1:3210/transcribe";
  const DIAGNOSTICS_URL = "http://127.0.0.1:3210/diagnostics";
  const SETTINGS_URL = "http://127.0.0.1:3210/settings";
  const UI_VERSION = "0.9.1";
  let includeOwnAudios = typeof GM_getValue === "function" && GM_getValue("transcribe-own-audios", false) === true;
  const DEBUG = true;
  const processedMessages = new Set();
  const transcriptionQueue = [];
  let processingQueue = false;
  const pendingDownloads = new Map();
  const pdfAssetRequests = new Map();
  const queueItems = new Map();
  const inlineNotes = new Map();
  const inlineAliases = new Map();
  const inlineResolutionRequests = new Map();
  const inlineResolutionAttempts = new Set();
  const historyAudios = new Map();
  let historyPage = null;
  let historyRequest = null;
  const conversationMessages = new Map();
  let conversationPage = null;
  let conversationPhoto = "";
  let activeChatKey = "";
  let chatEpoch = 0;
  let exportBusy = false;
  let quickExport = null;
  let conversationLoading = false;
  let conversationStop = false;
  let conversationRequest = null;
  const conversationCursors = new Set();
  let lastEventId = 0;
  let lastServerUptime = 0;
  let settingsSaving = false;
  let settingsDirty = false;
  let settingsLoading = false;
  let settingsAvailable = false;
  let closeActiveModal = null;
  let backendOnline = false;
  let bridgeReady = false;
  let workerFailed = false;

  const log = (scope, ...args) => {
    if (DEBUG) console.log(`[TRANSCRIBER${scope ? `:${scope}` : ""}]`, ...args);
  };

  function sendBridgeRequest(data) {
    document.dispatchEvent(new CustomEvent("wat-ui-request", { detail: JSON.stringify(data) }));
    // Mantem compatibilidade com pontes anteriores; a ponte nova deduplica pelo ID.
    window.postMessage(data, "*");
  }

  // ============================================================
  // CAMADAS DIN\u00c2MICAS \u2014 TRANSCRIBER x FAUSTO TOOLKIT
  // ============================================================

  function bringTranscriberToFront() {
    const panel = document.querySelector("#wat-panel");

    if (panel) {
      panel.style.zIndex = "2147483647";
    }

    const toolkitHost = document.getElementById("fausto-toolkit-host");
    const toolkitShadow = toolkitHost?.shadowRoot;

    const toolkitPanel = toolkitShadow?.querySelector(".painel");
    const toolkitLauncher = toolkitShadow?.querySelector(".launcher");

    if (toolkitPanel) {
      toolkitPanel.style.zIndex = "2147483646";
    }

    if (toolkitLauncher) {
      toolkitLauncher.style.zIndex = "2147483646";
    }
  }

  function createPanel() {
    const style = document.createElement("style");
    style.textContent = `
      #wat-panel {
        position: fixed;
        right: 18px;
        top: 76px;
        z-index: 2147483647;

        display: flex;
        flex-direction: column;

        width: min(360px, calc(100vw - 36px));
        max-height: calc(100vh - 94px);
        overflow: hidden;

        color: #222;
        background: #fff;

        border: 1px solid #bbb;
        border-radius: 10px;

        box-shadow: 0 6px 24px rgba(0,0,0,.30);

        font-family: Arial, sans-serif;
        font-size: 11px;
        line-height: 1.4;
      }

      #wat-panel,
      #wat-panel * {
        box-sizing: border-box;
      }

      #wat-title {
        flex: 0 0 auto;

        display: flex;
        flex-direction: column;
        gap: 5px;

        padding: 10px 12px;

        background: #f8f9fa;
        border-bottom: 1px solid #ddd;

        cursor: grab;
        user-select: none;
        touch-action: none;
      }

      #wat-title-row {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 6px;
        min-width: 0;
      }

      #wat-heading {
        flex: 1 1 110px;
        min-width: 0;
        display: flex;
        align-items: center;
        gap: 7px;

        color: #222;
        font-size: 14px;
        font-weight: bold;
        white-space: nowrap;
      }

      #wat-actions {
        display: flex;
        align-items: center;
        flex: 0 1 auto;
        flex-wrap: wrap;
        max-width: 100%;
        margin-left: auto;
        gap: 4px;
      }

      #wat-connection {
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;

        color: #777;
        font-size: 9px;
        font-weight: 400;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      #wat-connection::before {
        content: '';
        flex: 0 0 auto;

        width: 7px;
        height: 7px;

        border-radius: 50%;
        background: #999;
      }

      #wat-connection.online::before {
        background: #198754;
        box-shadow: 0 0 0 3px rgba(25,135,84,.12);
      }

      #wat-connection.offline::before {
        background: #dc3545;
        box-shadow: 0 0 0 3px rgba(220,53,69,.10);
      }

      #wat-panel.wat-dragging #wat-title {
        cursor: grabbing;
      }

      #wat-clear,
      #wat-settings-toggle,
      #wat-export-toggle,
      #wat-copy-conversation,
      #wat-quick-export,
      #wat-own-audios,
      #wat-toggle,
      #wat-logs-toggle,
      #wat-reset-position {
        height: 26px;

        border: 1px solid #bbb;
        border-radius: 6px;

        background: #fff;
        color: #444;

        cursor: pointer;

        font-family: Arial, sans-serif;
        font-size: 10px;
        line-height: 1;
      }

      #wat-clear,
      #wat-settings-toggle,
      #wat-export-toggle,
      #wat-copy-conversation,
      #wat-quick-export,
      #wat-own-audios,
      #wat-toggle,
      #wat-reset-position {
        width: 26px;
        padding: 0;
        font-size: 14px;
      }

      #wat-logs-toggle {
        padding: 0 7px;
        font-weight: bold;
      }

      #wat-clear:hover,
      #wat-settings-toggle:hover,
      #wat-export-toggle:hover,
      #wat-copy-conversation:hover,
      #wat-quick-export:hover,
      #wat-own-audios:hover,
      #wat-toggle:hover,
      #wat-logs-toggle:hover,
      #wat-reset-position:hover {
        background: #f1f3f5;
        border-color: #aaa;
        color: #222;
      }

      #wat-list {
        overflow-y: auto;
        min-height: 0;
        flex: 1 1 auto;
        background: #fff;
      }

      #wat-panel.wat-collapsed #wat-list,
      #wat-panel.wat-collapsed #wat-settings,
      #wat-panel.wat-collapsed #wat-diagnostics,
      #wat-panel.wat-collapsed #wat-connection,
      #wat-panel.wat-collapsed #wat-manual {
        display: none;
      }

      #wat-panel.wat-collapsed #wat-title {
        border-bottom: 0;
      }

      #wat-list:empty::after {
        content: 'Aguardando novos \u00e1udios\u2026';
        display: block;

        margin: 10px;
        padding: 10px;

        color: #666;
        background: #f5f5f5;

        border: 1px solid #ddd;
        border-radius: 7px;

        text-align: center;
        font-size: 10px;
      }

      .wat-item {
        margin: 8px 10px;
        padding: 9px;

        background: #fff;

        border: 1px solid #d5d5d5;
        border-radius: 8px;
      }

      .wat-contact {
        margin-bottom: 4px;

        color: #222;
        font-size: 12px;
        font-weight: bold;
      }

      .wat-status {
        color: #198754;
        font-size: 10px;
        font-weight: bold;
      }

      .wat-text {
        margin-top: 7px;
        padding: 7px;

        background: #f5f5f5;

        border: 1px solid #ddd;
        border-radius: 6px;

        color: #333;
        font-size: 11px;

        white-space: pre-wrap;
        overflow-wrap: anywhere;
      }

      .wat-text:empty {
        display: none;
      }

      .wat-meta {
        margin-top: 5px;

        color: #777;
        font-size: 9px;
      }

      .wat-retry {
        width: 100%;

        margin-top: 8px;
        padding: 7px;

        border: 0;
        border-radius: 6px;

        background: #198754;
        color: #fff;

        cursor: pointer;

        font-size: 10px;
        font-weight: bold;
      }

      .wat-retry:hover {
        filter: brightness(.96);
      }

      .wat-copy {
        display: block;
        margin-top: 8px;
        padding: 4px 8px;
        border: 1px solid #777;
        border-radius: 5px;
        background: transparent;
        color: inherit;
        cursor: pointer;
        font-size: 10px;
      }

      .wat-copy[hidden] { display: none; }

      #wat-diagnostics {
        display: none;
        flex: 0 0 auto;

        max-height: 210px;
        overflow-y: auto;

        padding: 8px 10px;

        border-top: 1px solid #ddd;

        background: #fafafa;
        color: #666;

        font: 10px/1.45 Consolas, monospace;
      }

      #wat-diagnostics.open {
        display: block;
      }

      #wat-system-status { display: inline-block; flex: 0 0 auto; width: 9px; height: 9px; border-radius: 50%; background: #dc3545; cursor: help; }
      #wat-system-status[data-state="online"] { background: #198754; box-shadow: 0 0 0 3px rgba(25,135,84,.12); }
      #wat-system-status:focus-visible { outline: 2px solid #495057; outline-offset: 4px; }
      #wat-export-toggle, #wat-copy-conversation { display: grid; place-items: center; }
      #wat-copy-status { font: 11px/1.4 Arial, sans-serif; color: #444; cursor: default; user-select: text; }
      #wat-quick-export { font-size: 9px; font-weight: bold; }
      #wat-own-audios { font-size: 10px; font-weight: bold; }
      #wat-own-audios[aria-pressed="true"] { background: #198754; border-color: #198754; color: white; }
      #wat-own-audios-status { font: 11px/1.4 Arial, sans-serif; color: #444; }
      .wat-inline-host { flex-wrap: wrap !important; overflow: visible !important; height: auto !important; max-height: none !important; }
      .wat-inline-slot { display: flex; flex: 0 0 100%; grid-column: 1 / -1; order: 999; width: 100%; min-width: 0; max-width: 100%; box-sizing: border-box; padding-bottom: 12px; background: transparent; }
      .wat-inline-transcription { display: block !important; position: relative !important; flex: 0 1 auto; box-sizing: border-box; width: min(var(--wat-inline-width, 360px), 100%) !important; min-width: 0; max-width: 100%; height: auto !important; max-height: none !important; overflow: visible !important; margin-top: 7px; padding: 0; border: 1px solid #b4c7bd; border-radius: 6px; background: var(--incoming-background, #f0f5f2); color: var(--message-primary, #20342d); font: 13px/1.5 Arial, sans-serif; white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; }
      .wat-inline-transcription > strong { display: block; padding: 6px 10px; border-bottom: 1px solid #bed5c9; border-radius: 5px 5px 0 0; background: #dcece5; color: #245744; font-size: 11px; font-weight: 700; line-height: 1.4; letter-spacing: .2px; }
      .wat-inline-transcription > div { padding: 8px 10px; }
      #wat-quick-export-status { font: 11px/1.4 Arial, sans-serif; color: #444; cursor: default; user-select: text; }
      #wat-settings[hidden] { display: none; }
      .wat-modal-layer[hidden] { display: none !important; }
      .wat-modal-layer { position: fixed; inset: 0; z-index: 2147483647; display: grid; place-items: center; padding: 20px; background: rgba(0, 0, 0, .38); color: #222; font: 12px/1.5 Arial, sans-serif; }
      .wat-modal-layer, .wat-modal-layer * { box-sizing: border-box; }
      .wat-modal-card { width: min(560px, calc(100vw - 40px)); max-height: calc(100vh - 40px); max-height: calc(100dvh - 40px); overflow-y: auto; border: 1px solid #bbb; border-radius: 12px; box-shadow: 0 12px 48px rgba(0,0,0,.3); }
      #wat-txt-period { padding: 20px; background: #fff; }
      #wat-txt-period h2 { margin: 0; font-size: 17px; }
      #wat-txt-period-top { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
      #wat-txt-period-options { display: flex; flex-wrap: wrap; gap: 8px; }
      #wat-txt-period button { padding: 9px 14px; border: 1px solid #bbb; border-radius: 7px; background: white; color: #124b3c; font: inherit; cursor: pointer; }
      #wat-txt-period-options button:hover { background: #e8f3ed; border-color: #198754; }
      .wat-modal-layer button:focus-visible, .wat-modal-layer select:focus-visible { outline: 2px solid #198754; outline-offset: 2px; }
      #wat-settings { min-height: 0; padding: 18px; background: #fafafa; }
      #wat-settings h2 { margin: 0; font-size: 16px; }
      #wat-settings h3 { font-size: 12px; margin: 16px 0 8px; }
      #wat-settings-top { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
      #wat-settings button { border: 1px solid #bbb; border-radius: 6px; background: white; color: #333; padding: 7px 10px; cursor: pointer; font: inherit; }
      #wat-settings button:disabled { opacity: .55; cursor: default; }
      #wat-settings-form label { display: block; margin: 9px 0 4px; font-weight: bold; }
      #wat-settings-form select { width: 100%; padding: 8px; border: 1px solid #bbb; border-radius: 6px; background: white; color: #222; font: inherit; }
      #wat-settings-form p { font-size: 10px; color: #666; }
      #wat-settings #wat-settings-save { width: 100%; margin-top: 7px; background: #198754; color: white; border-color: #198754; }
      #wat-settings-message { white-space: pre-wrap; margin: 8px 0; font-size: 10px; }
      #wat-settings-message[data-error="true"] { color: #b42318; }
      #wat-settings dl { display: grid; grid-template-columns: 95px minmax(0, 1fr); gap: 6px 8px; margin: 0; font-size: 12px; }
      #wat-settings dt { color: #666; }
      #wat-settings dd { margin: 0; white-space: normal; overflow-wrap: anywhere; }
      #wat-settings-tools { display: flex; flex-wrap: wrap; gap: 6px; }
      #wat-settings-tools button { width: auto; height: auto; line-height: 1.3; }
      #wat-settings #wat-diagnostics { margin-top: 8px; padding: 8px; border: 1px solid #ddd; border-radius: 6px; }

      .wat-log {
        margin-bottom: 5px;
        overflow-wrap: anywhere;
      }

      .wat-log.error {
        color: #dc3545;
      }

      #wat-manual {
        flex: 0 0 auto;

        margin: 10px;
        padding: 8px;

        background: #f5f5f5;

        border: 1px solid #ddd;
        border-radius: 7px;
      }

      #wat-history-heading {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
      }

      #wat-history-controls {
        display: flex;
        flex-shrink: 0;
        gap: 3px;
      }

      #wat-history-body {
        height: var(--wat-search-height, 260px);
        max-height: max(80px, calc(100vh - 310px));
        overflow-y: auto;
        overflow-x: hidden;
        min-width: 0;

        margin-top: 7px;
        padding-top: 7px;

        border-top: 1px solid #ddd;
      }

      #wat-history-body[hidden] {
        display: none;
      }

      #wat-manual button {
        margin: 3px 3px 3px 0;
        padding: 7px 8px;

        border: 1px solid #bbb;
        border-radius: 6px;

        background: #fff;
        color: #444;

        cursor: pointer;

        font-family: Arial, sans-serif;
        font-size: 10px;
      }

      #wat-manual button:hover:not(:disabled) {
        background: #f1f3f5;
      }

      #wat-manual button:disabled {
        opacity: .5;
        cursor: default;
      }

      #wat-history-search {
        flex: 1;

        border: 0 !important;

        background: #495057 !important;
        color: #fff !important;

        font-weight: bold;
      }

      #wat-history-search:hover:not(:disabled) {
        background: #41484e !important;
      }

      #wat-history-submit {
        width: 100%;

        border: 0 !important;

        background: #0d6efd !important;
        color: #fff !important;

        font-weight: bold;
      }

      #wat-history-more {
        width: 100%;
      }

      #wat-history-status {
        margin-bottom: 6px;

        color: #666;
        font-size: 10px;

        white-space: pre-wrap;
        overflow-wrap: anywhere;
      }

      #wat-history-list {
        min-height: 0;
        min-width: 0;
        width: 100%;
        max-width: 100%;
        overflow-x: hidden;
      }

      #wat-export[hidden] { display: none; }
      #wat-export { padding: 18px; background: #fff; }
      #wat-export-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 16px; }
      #wat-export-top h2 { margin: 0; font-size: 16px; }
      #wat-export h3 { margin: 16px 0 8px; font-size: 12px; }
      #wat-export button { padding: 8px 12px; border: 1px solid #bbb; border-radius: 6px; background: white; color: #333; cursor: pointer; font: inherit; }
      #wat-export button:disabled { opacity: .55; cursor: default; }
      #wat-export button:hover:not(:disabled) { background: #f1f3f5; }
      .wat-export-actions { display: flex; flex-wrap: wrap; gap: 8px; }
      #wat-export #wat-export-txt { background: #198754; border-color: #198754; color: white; }
      #wat-export-status { padding: 10px; border: 1px solid #ddd; border-radius: 6px; background: #f8f9fa; }
      #wat-export-status, #wat-export-hint { font-size: 12px; white-space: pre-wrap; overflow-wrap: anywhere; margin: 12px 0; }
      #wat-export-hint { color: #666; font-size: 11px; }

      #wat-export { width: min(760px, calc(100vw - 40px)); color: #24352f; background: #f7faf9; padding: 24px; }
      #wat-export-top { border-bottom: 1px solid #dce7e2; padding-bottom: 15px; }
      #wat-export-top h2 { font-size: 21px; color: #124b3c; }
      #wat-export .wat-export-actions { gap: 8px; }
      #wat-export .wat-export-actions button { border-color: #c9d9d2; border-radius: 9px; font-weight: 600; }
      #wat-export #wat-export-pdf { background: #124b3c; color: white; border-color: #124b3c; }
      #wat-export #wat-export-txt { background: white; color: #124b3c; border-color: #124b3c; }
      .wat-export-section { background: white; border: 1px solid #dce7e2; border-radius: 12px; padding: 14px; margin: 12px 0; }
      #wat-export .wat-export-section h3 { margin: 0 0 10px; font-size: 14px; }
      #wat-export-summary { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin: 12px 0; }
      #wat-export-summary span { background: #e8f2ee; padding: 10px; border-radius: 8px; text-align: center; }
      #wat-export-summary strong { display: block; font-size: 21px; color: #124b3c; }
      #wat-history-select-all { font-weight: bold; }
      .wat-choice {
        display: flex;
        align-items: flex-start;
        gap: 7px;

        width: 100%;
        max-width: 100%;
        min-width: 0;

        padding: 7px;

        border-bottom: 1px solid #ddd;

        color: #444;
        font-size: 10px;
        overflow: hidden;
      }

      .wat-choice span {
        min-width: 0;
        overflow-wrap: anywhere;
        word-break: break-word;
      }

      .wat-choice:last-child {
        border-bottom: 0;
      }

      .wat-choice:hover {
        background: #fafafa;
      }

      .wat-choice input {
        flex: 0 0 auto;
        margin-top: 2px;
      }
`;
    document.head.appendChild(style);

    const panel = document.createElement("section");
    panel.id = "wat-panel";
    panel.innerHTML = `
      <div id="wat-title" title="Arraste para mover o painel">
        <div id="wat-title-row">
          <span id="wat-heading">\ud83c\udfa4 Transcritor<span id="wat-system-status" data-state="offline" role="img" tabindex="0" aria-label="Verificando sistema" title="Verificando sistema\u2026"></span></span>
          <div id="wat-actions">
            <button id="wat-reset-position" type="button" title="Voltar \u00e0 posi\u00e7\u00e3o original" aria-label="Voltar \u00e0 posi\u00e7\u00e3o original">\u21ba</button>
            <button id="wat-export-toggle" type="button" title="Exportar conversa" aria-label="Exportar conversa" aria-haspopup="dialog" aria-controls="wat-export" aria-expanded="false"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 3v12m-4-4 4 4 4-4M5 16v4h14v-4"/></svg></button>
            <button id="wat-copy-conversation" type="button" title="Copiar conversa inteira e transcri\u00e7\u00f5es carregadas" aria-label="Copiar conversa inteira"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h3"/></svg></button>
            <button id="wat-quick-export" type="button" title="Exportar TXT: escolher per\u00edodo" aria-label="Exportar TXT por per\u00edodo" aria-haspopup="dialog" aria-controls="wat-txt-period" aria-expanded="false">TXT</button>
            <button id="wat-own-audios" type="button" title="Meus \u00e1udios" aria-label="Transcrever meus \u00e1udios" aria-pressed="${includeOwnAudios}">Eu</button>
            <button id="wat-settings-toggle" type="button" title="Configura\u00e7\u00f5es" aria-label="Abrir configura\u00e7\u00f5es" aria-haspopup="dialog" aria-controls="wat-settings" aria-expanded="false">\u2699</button>
            <button id="wat-toggle" type="button" title="Minimizar painel" aria-label="Minimizar painel" aria-expanded="true">\u2212</button>
          </div>
        </div>
        <div id="wat-copy-status" role="status" aria-live="polite" hidden></div>
        <div id="wat-quick-export-status" role="status" aria-live="polite" hidden></div>
        <div id="wat-own-audios-status" role="status" aria-live="polite" hidden></div>
      </div>
      <section id="wat-txt-period" class="wat-modal-card" hidden role="dialog" aria-modal="true" aria-labelledby="wat-txt-period-heading">
        <div id="wat-txt-period-top"><h2 id="wat-txt-period-heading">Qual per\u00edodo exportar em TXT?</h2><button id="wat-txt-period-close" type="button">Cancelar</button></div>
        <p>Escolha o per\u00edodo para buscar mensagens, transcrever os \u00e1udios pendentes e baixar o arquivo.</p>
        <div id="wat-txt-period-options">
          <button type="button" data-period="1">Hoje</button><button type="button" data-period="3">3 dias</button><button type="button" data-period="7">7 dias</button><button type="button" data-period="30">30 dias</button><button type="button" data-period="all">Tudo</button>
        </div>
        <p>Os dias incluem hoje, desde meia-noite no hor\u00e1rio deste computador at\u00e9 o momento da escolha. \u201cTudo\u201d busca o m\u00e1ximo dispon\u00edvel da conversa aberta.</p>
      </section>
      <section id="wat-settings" class="wat-modal-card" hidden role="dialog" aria-modal="true" aria-labelledby="wat-settings-heading">
        <div id="wat-settings-top"><h2 id="wat-settings-heading">Configura\u00e7\u00f5es</h2><button id="wat-settings-close" type="button" aria-label="Fechar configura\u00e7\u00f5es">Fechar</button></div>
        <form id="wat-settings-form">
          <label for="wat-model">Modelo de transcri\u00e7\u00e3o</label>
          <select id="wat-model" disabled><option>Carregando\u2026</option></select>
          <p>Modelos maiores usam mais mem\u00f3ria. O primeiro \u00e1udio com um modelo novo pode exigir um download.</p>
          <label for="wat-language">Idioma dos \u00e1udios</label>
          <select id="wat-language" disabled><option>Carregando\u2026</option></select>
          <button id="wat-settings-save" type="submit" disabled>Salvar altera\u00e7\u00f5es</button>
        </form>
        <div id="wat-settings-message" role="status" aria-live="polite"></div>
        <h3>Status do sistema</h3>
        <dl>
          <dt>Backend</dt><dd id="wat-connection">Verificando\u2026</dd>
          <dt>WhatsApp</dt><dd id="wat-wa-status">WhatsApp: verificando ponte\u2026</dd>
          <dt>Na conversa</dt><dd id="wat-inline-status">Aguardando transcri\u00e7\u00f5es.</dd>
          <dt>Motor</dt><dd id="wat-worker-status">Aguardando backend</dd>
          <dt>Modelo atual</dt><dd id="wat-current-model">\u2014</dd>
          <dt>Execu\u00e7\u00e3o</dt><dd id="wat-device">\u2014</dd>
          <dt>Solicita\u00e7\u00f5es</dt><dd id="wat-pending">\u2014</dd>
          <dt>Ativo h\u00e1</dt><dd id="wat-uptime">\u2014</dd>
        </dl>
        <h3>Vers\u00f5es</h3>
        <dl>
          <dt>Painel</dt><dd>${UI_VERSION}</dd>
          <dt>Ponte</dt><dd id="wat-bridge-version">Aguardando ponte</dd>
          <dt>WA-JS</dt><dd id="wat-wajs-version">Aguardando WhatsApp</dd>
          <dt>Backend</dt><dd id="wat-backend-version">\u2014</dd>
          <dt>Node.js</dt><dd id="wat-node-version">\u2014</dd>
          <dt>Python</dt><dd id="wat-python-version">\u2014</dd>
          <dt>faster-whisper</dt><dd id="wat-whisper-version">\u2014</dd>
        </dl>
        <h3>Diagn\u00f3stico e painel</h3>
        <div id="wat-settings-tools">
          <button id="wat-settings-refresh" type="button">Atualizar status</button>
          <button id="wat-logs-toggle" type="button" aria-expanded="false" aria-controls="wat-diagnostics">Ver logs</button>
          <button id="wat-clear" type="button">Limpar transcri\u00e7\u00f5es</button>
        </div>
        <div id="wat-diagnostics" aria-live="polite"></div>
      </section>
      <div id="wat-manual">
        <div id="wat-history-heading">
          <button id="wat-history-search" type="button">Buscar \u00e1udios da conversa</button>
          <div id="wat-history-controls">
            <button id="wat-history-smaller" type="button" aria-label="Reduzir altura da busca" title="Reduzir altura da busca">\u2212</button>
            <button id="wat-history-larger" type="button" aria-label="Aumentar altura da busca" title="Aumentar altura da busca">+</button>
            <button id="wat-history-toggle" type="button" aria-controls="wat-history-body" aria-expanded="false">Expandir</button>
          </div>
        </div>
        <div id="wat-history-body" hidden>
        <div id="wat-history-status" role="status" aria-live="polite"></div>
        <label class="wat-choice"><input id="wat-history-select-all" type="checkbox" disabled><span>Selecionar todos os \u00e1udios carregados</span></label>
        <div id="wat-history-list"></div>
        <button id="wat-history-more" type="button" hidden>Buscar mais antigos</button>
        <button id="wat-history-submit" type="button" disabled>Transcrever selecionados (0)</button>
        </div>
        <section id="wat-export" class="wat-modal-card" hidden role="dialog" aria-modal="true" aria-labelledby="wat-export-heading">
          <div id="wat-export-top"><h2 id="wat-export-heading">Copiar ou exportar conversa</h2><button id="wat-export-close" type="button" aria-label="Fechar exporta\u00e7\u00e3o">Fechar</button></div>
          <p>Copie ou exporte as mensagens e transcri\u00e7\u00f5es carregadas em ordem cronol\u00f3gica, com identifica\u00e7\u00e3o dos remetentes.</p>
          <div id="wat-export-summary"><span><strong id="wat-count-msg">0</strong>Mensagens</span><span><strong id="wat-count-audio">0</strong>\u00c1udios</span><span><strong id="wat-count-done">0</strong>Transcritos</span></div>
          <div class="wat-export-section"><h3>1. Hist\u00f3rico da conversa</h3>
          <div class="wat-export-actions">
          <button id="wat-export-load" type="button">Carregar mensagens</button>
          <button id="wat-export-max" type="button">Carregar m\u00e1ximo retroativo</button>
          <button id="wat-export-stop" type="button" disabled>Parar busca</button>
          <button id="wat-export-reset" type="button">Nova conversa</button>
          </div><div id="wat-export-status" role="status" aria-live="polite">Abra uma conversa para come\u00e7ar.</div></div>
          <div class="wat-export-section"><h3>2. Transcri\u00e7\u00f5es dos \u00e1udios</h3>
          <div class="wat-export-actions"><button id="wat-export-transcribe" type="button" disabled>Transcrever pendentes</button><button id="wat-export-retranscribe" type="button" disabled>Retranscrever todos</button></div>
          <p id="wat-export-audio-status" role="status">Carregue o hist\u00f3rico para localizar \u00e1udios.</p></div>
          <div class="wat-export-section"><h3>3. Copiar ou baixar</h3>
          <label><input id="wat-export-photo" type="checkbox" checked> Incluir foto do contato no PDF, se dispon\u00edvel</label>
          <div class="wat-export-actions" style="margin-top:12px">
          <button id="wat-export-pdf" type="button">Baixar PDF</button>
          <button id="wat-export-txt" type="button">Baixar TXT</button>
          <button id="wat-export-html" type="button">Baixar HTML</button>
          <button id="wat-export-copy" type="button">Copiar conversa e transcri\u00e7\u00f5es</button></div>
          <p>Para copiar mensagens mais antigas, use \u201cCarregar mais antigas\u201d ou \u201cCarregar m\u00e1ximo retroativo\u201d antes de copiar. Use \u201cTranscrever pendentes\u201d e aguarde a fila terminar para incluir os \u00e1udios. Depois, cole com Ctrl+V onde desejar.</p>
          <p id="wat-export-hint">O PDF \u00e9 baixado diretamente, sem abrir a impress\u00e3o. Se n\u00e3o houver hist\u00f3rico carregado, ser\u00e3o buscadas as \u00faltimas mensagens. \u00c1udios sem transcri\u00e7\u00e3o ser\u00e3o identificados. O hist\u00f3rico dispon\u00edvel pode ser parcial.</p></div>
        </section>
      </div>
      <div id="wat-list"></div>
    `;
    document.body.appendChild(panel);

    // Qualquer clique/toque no Transcriber traz o painel para frente.
    panel.addEventListener("pointerdown", bringTranscriberToFront, true);
    const statusIndicator = panel.querySelector("#wat-system-status");
    const loadStatusDetails = () => {
      if (!settingsAvailable) void loadSettings();
    };
    statusIndicator.addEventListener("mouseenter", loadStatusDetails);
    statusIndicator.addEventListener("focus", loadStatusDetails);
    panel.querySelector("#wat-settings-form").addEventListener("change", () => {
      settingsDirty = true;
    });
    panel.querySelector("#wat-settings-form").addEventListener("submit", (event) => {
      event.preventDefault();
      void saveUserSettings();
    });
    panel.querySelector("#wat-settings-refresh").addEventListener("click", () => {
      void loadSettings();
      void refreshDiagnostics();
      sendBridgeRequest({ source: "wat-ui", action: "status", requestId: crypto.randomUUID() });
    });

    panel.querySelector("#wat-export-load").addEventListener("click", () => void loadConversation(false));
    panel.querySelector("#wat-export-max").addEventListener("click", () => void loadConversation(true));
    panel.querySelector("#wat-export-stop").addEventListener("click", () => {
      conversationStop = true;
      document.querySelector("#wat-export-status").textContent = "Parando ap\u00f3s o lote atual. As mensagens carregadas ser\u00e3o preservadas\u2026";
    });
    panel.querySelector("#wat-export-reset").addEventListener("click", () => {
      if (conversationLoading) return;
      conversationMessages.clear();
      conversationCursors.clear();
      conversationPage = null;
      conversationPhoto = "";
      updateConversationControls();
      document.querySelector("#wat-export-status").textContent = "Abra uma conversa. Voc\u00ea pode exportar mesmo sem \u00e1udios.";
    });
    panel.querySelector("#wat-export-txt").addEventListener("click", () => void exportConversation("txt"));
    panel.querySelector("#wat-export-html").addEventListener("click", () => void exportConversation("html"));
    panel.querySelector("#wat-export-pdf").addEventListener("click", () => void exportConversation("pdf"));
    panel.querySelector("#wat-export-copy").addEventListener("click", () => void exportConversation("clipboard"));
    panel.querySelector("#wat-copy-conversation").addEventListener("click", () => void exportConversation("clipboard", panel.querySelector("#wat-copy-status")));
    const ownAudiosButton = panel.querySelector("#wat-own-audios");
    const updateOwnAudiosButton = () => {
      ownAudiosButton.setAttribute("aria-pressed", String(includeOwnAudios));
      ownAudiosButton.title = `Transcrever meus \u00e1udios: ${includeOwnAudios ? "ativado" : "desativado"}. Clique para alternar.`;
    };
    updateOwnAudiosButton();
    ownAudiosButton.addEventListener("click", () => {
      const status = panel.querySelector("#wat-own-audios-status");
      status.hidden = false;
      try {
        const next = !includeOwnAudios;
        GM_setValue("transcribe-own-audios", next);
        includeOwnAudios = next;
        updateOwnAudiosButton();
        updateHistorySelection();
        status.textContent = `Transcri\u00e7\u00e3o dos meus \u00e1udios ${next ? "ativada" : "desativada"}. A prefer\u00eancia foi salva neste navegador. \u00c1udios j\u00e1 na fila continuam.`;
      } catch (error) {
        status.textContent = `N\u00e3o foi poss\u00edvel salvar a prefer\u00eancia: ${error.message}`;
      }
    });
    panel.querySelector("#wat-quick-export").addEventListener("click", (event) => {
      if (!quickExport) return;
      event.stopImmediatePropagation();
      quickExport.cancel();
    }, true);
    for (const button of panel.querySelectorAll("#wat-txt-period-options button")) {
      button.addEventListener("click", () => {
        document.querySelector("#wat-txt-period-close").click();
        void quickExportTxt(button.dataset.period);
      });
    }
    panel.querySelector("#wat-export-transcribe").addEventListener("click", () => queueExportAudios(false));
    panel.querySelector("#wat-export-retranscribe").addEventListener("click", () => queueExportAudios(true));
    panel.querySelector("#wat-history-select-all").addEventListener("change", (event) => {
      for (const { checkbox } of historyAudios.values()) if (!checkbox.disabled) checkbox.checked = event.target.checked;
      updateHistorySelection();
    });
    const historyBody = panel.querySelector("#wat-history-body");
    const historyToggle = panel.querySelector("#wat-history-toggle");
    const smaller = panel.querySelector("#wat-history-smaller");
    const larger = panel.querySelector("#wat-history-larger");
    let searchHeight = 260;
    const updateSearchSize = () => {
      historyBody.style.setProperty("--wat-search-height", `${searchHeight}px`);
      historyToggle.textContent = historyBody.hidden ? "Expandir" : "Recolher";
      historyToggle.setAttribute("aria-expanded", String(!historyBody.hidden));
      smaller.disabled = historyBody.hidden || searchHeight <= 140;
      larger.disabled = !historyBody.hidden && searchHeight >= 620;
    };
    historyToggle.addEventListener("click", () => {
      historyBody.hidden = !historyBody.hidden;
      updateSearchSize();
    });
    smaller.addEventListener("click", () => {
      searchHeight = Math.max(140, searchHeight - 60);
      updateSearchSize();
    });
    larger.addEventListener("click", () => {
      historyBody.hidden = false;
      searchHeight = Math.min(620, searchHeight + 60);
      updateSearchSize();
    });
    updateSearchSize();
    panel.querySelector("#wat-history-search").addEventListener("click", () => {
      historyBody.hidden = false;
      updateSearchSize();
      searchHistory(false);
    });
    panel.querySelector("#wat-history-more").addEventListener("click", () => searchHistory(true));
    panel.querySelector("#wat-history-list").addEventListener("change", updateHistorySelection);
    panel.querySelector("#wat-history-submit").addEventListener("click", () => {
      let count = 0;
      for (const { message, checkbox } of historyAudios.values()) {
        if (checkbox.checked && !checkbox.disabled && enqueueAudio(message, true)) count++;
      }
      updateHistorySelection();
      document.querySelector("#wat-history-status").textContent = `${count} \u00e1udio(s) enviado(s) para a fila.`;
      void processQueue();
    });
    panel.querySelector("#wat-clear").addEventListener("click", () => {
      panel.querySelector("#wat-list").replaceChildren();
      log("", "Painel limpo");
    });
    const toggle = panel.querySelector("#wat-toggle");
    panel.querySelector("#wat-logs-toggle").addEventListener("click", () => {
      const open = document.querySelector("#wat-diagnostics").classList.toggle("open");
      document.querySelector("#wat-logs-toggle").setAttribute("aria-expanded", String(open));
      document.querySelector("#wat-logs-toggle").textContent = open ? "Ocultar logs" : "Ver logs";
    });
    toggle.addEventListener("click", () => {
      const collapsed = panel.classList.toggle("wat-collapsed");
      toggle.textContent = collapsed ? "+" : "\u2212";
      toggle.title = collapsed ? "Expandir painel" : "Minimizar painel";
      toggle.setAttribute("aria-expanded", String(!collapsed));
    });
    // O arraste e um recurso opcional: uma falha nele nao pode impedir buscas.
    try {
      setupPanelDragging(panel);
    } catch (error) {
      log("UI", "N\u00e3o foi poss\u00edvel configurar o arraste do painel.", error.message);
    }
    setupCenteredDialog(panel, "wat-settings", "wat-settings-toggle", "wat-settings-close", () => void loadSettings());
    setupCenteredDialog(panel, "wat-txt-period", "wat-quick-export", "wat-txt-period-close");
    setupCenteredDialog(panel, "wat-export", "wat-export-toggle", "wat-export-close", () => {
      syncActiveChat();
      if (!conversationMessages.size && !conversationLoading) void loadConversation(false);
    });
    return panel.querySelector("#wat-list");
  }

  function setupCenteredDialog(panel, dialogId, openerId, closeId, onOpen = () => {}) {
    const dialog = panel.querySelector(`#${dialogId}`);
    const opener = panel.querySelector(`#${openerId}`);
    const closeButton = dialog.querySelector(`#${closeId}`);
    const layer = document.createElement("div");
    layer.id = `${dialogId}-layer`;
    layer.className = "wat-modal-layer";
    layer.hidden = true;
    layer.append(dialog);
    document.body.append(layer);
    const close = (restoreFocus = true) => {
      layer.hidden = true;
      dialog.hidden = true;
      opener.setAttribute("aria-expanded", "false");
      if (closeActiveModal === close) closeActiveModal = null;
      if (restoreFocus) opener.focus();
    };
    opener.addEventListener("click", () => {
      if (!layer.hidden) {
        close();
        return;
      }
      if (closeActiveModal) closeActiveModal(false);
      closeActiveModal = close;
      layer.hidden = false;
      dialog.hidden = false;
      opener.setAttribute("aria-expanded", "true");
      onOpen();
      closeButton.focus();
    });
    closeButton.addEventListener("click", () => close());
    layer.addEventListener("pointerdown", bringTranscriberToFront, true);
    layer.addEventListener("click", (event) => {
      if (event.target === layer) close();
    });
    layer.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
        return;
      }
      if (event.key !== "Tab") return;
      const controls = [...dialog.querySelectorAll('button:not(:disabled), select:not(:disabled), input:not(:disabled), [tabindex="0"]')].filter((element) => !element.closest("[hidden]"));
      const first = controls[0],
        last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    });
  }

  function setupPanelDragging(panel) {
    const handle = panel.querySelector("#wat-title");
    let drag = null;
    let moved = false;

    function setPosition(left, top) {
      const rect = panel.getBoundingClientRect();
      const maxLeft = Math.max(0, document.documentElement.clientWidth - rect.width);
      const maxTop = Math.max(0, document.documentElement.clientHeight - rect.height);
      panel.style.left = `${Math.min(Math.max(0, left), maxLeft)}px`;
      panel.style.top = `${Math.min(Math.max(0, top), maxTop)}px`;
      panel.style.right = "auto";
    }

    function keepInView() {
      if (!moved) return;
      const rect = panel.getBoundingClientRect();
      setPosition(rect.left, rect.top);
    }

    function stopDragging(event) {
      if (!drag || (event && event.pointerId !== drag.pointerId)) return;
      const { pointerId } = drag;
      drag = null;
      panel.classList.remove("wat-dragging");
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
    }

    panel.querySelector("#wat-reset-position").addEventListener("click", () => {
      stopDragging();
      moved = false;
      panel.style.removeProperty("left");
      panel.style.removeProperty("top");
      panel.style.removeProperty("right");
    });

    handle.addEventListener("pointerdown", (event) => {
      if (drag || !event.isPrimary || event.button !== 0 || event.target.closest("button")) return;
      const rect = panel.getBoundingClientRect();
      drag = { pointerId: event.pointerId, offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top };
      handle.setPointerCapture(event.pointerId);
      panel.classList.add("wat-dragging");
      event.preventDefault();
    });

    handle.addEventListener("pointermove", (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      moved = true;
      setPosition(event.clientX - drag.offsetX, event.clientY - drag.offsetY);
    });
    handle.addEventListener("pointerup", stopDragging);
    handle.addEventListener("pointercancel", stopDragging);
    handle.addEventListener("lostpointercapture", stopDragging);
    window.addEventListener("blur", () => stopDragging());
    window.addEventListener("resize", keepInView);
    if (typeof ResizeObserver === "function") new ResizeObserver(keepInView).observe(panel);
  }

  const list = createPanel();
  let inlineRenderScheduled = false;
  const scheduleInlineTranscriptions = () => {
    if (inlineRenderScheduled) return;
    inlineRenderScheduled = true;
    Promise.resolve().then(() => {
      inlineRenderScheduled = false;
      renderInlineTranscriptions();
    });
  };
  const inlineObserver = new MutationObserver(scheduleInlineTranscriptions);
  let inlineResizeObserver;
  try {
    if (typeof ResizeObserver === "function") inlineResizeObserver = new ResizeObserver(scheduleInlineTranscriptions);
  } catch { /* Window resize and DOM updates remain available. */ }
  document.defaultView?.addEventListener("resize", scheduleInlineTranscriptions);
  inlineObserver.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-id", "data-message-id", "data-msg-id"] });
  scheduleInlineTranscriptions();
  setInterval(syncActiveChat, 350);
  log("", "Interface iniciada; aguardando a ponte WA-JS");
  const bridgeStatusTimeout = setTimeout(() => {
    bridgeReady = false;
    document.querySelector("#wat-wa-status").textContent = "WhatsApp: ponte sem resposta. Atualize e habilite o WA Bridge no Tampermonkey e recarregue a p\u00e1gina.";
    updateSystemIndicator();
  }, 5000);

  function updateHistorySelection() {
    let count = 0;
    for (const { message, checkbox } of historyAudios.values()) {
      const item = queueItems.get(message.fullId);
      checkbox.disabled = !!item?.busy || !shouldTranscribeAudio(message);
      if (checkbox.disabled) checkbox.checked = false;
      if (checkbox.checked) count++;
    }
    const button = document.querySelector("#wat-history-submit");
    button.disabled = count === 0;
    button.textContent = `Transcrever / retranscrever (${count})`;
    const master = document.querySelector("#wat-history-select-all");
    const eligible = [...historyAudios.values()].filter((x) => !x.checkbox.disabled).length;
    master.disabled = !eligible;
    master.checked = eligible > 0 && count === eligible;
    master.indeterminate = count > 0 && count < eligible;
    updateExportAudioControls();
  }

  function enqueueAudio(message, manual = false) {
    const { fullId } = message;
    if (!fullId || !shouldTranscribeAudio(message)) return false;
    let item = queueItems.get(fullId);
    if (processedMessages.has(fullId)) {
      if (!manual || !item || item.busy) return false;
      if (!item.element.isConnected) list.append(item.element);
      setItemState(item, "\ud83c\udfa4 \u00c1udio recebido \u00b7 Na fila");
    } else {
      processedMessages.add(fullId);
      item = createQueueItem(message, fullId);
      queueItems.set(fullId, item);
    }
    item.busy = true;
    item.completion = new Promise((resolve) => { item.resolveCompletion = resolve; });
    transcriptionQueue.push(item);
    updateHistorySelection();
    return true;
  }

  function searchHistory(older) {
    if (syncActiveChat() && older) return;
    if (historyRequest || (older && !historyPage?.hasMore)) return;
    if (!older) {
      historyPage = null;
      historyAudios.clear();
      document.querySelector("#wat-history-list").replaceChildren();
      document.querySelector("#wat-history-more").hidden = true;
      updateHistorySelection();
    }
    const requestId = crypto.randomUUID();
    const timeout = setTimeout(
      () =>
        finishHistory({
          requestId,
          error: historyRequest?.progress ? `A busca demorou demais. \u00daltima etapa: ${historyRequest.progress}` : "A ponte do WhatsApp n\u00e3o confirmou a busca. Atualize os dois scripts no Tampermonkey e recarregue a p\u00e1gina.",
        }),
      30000,
    );
    const connectionTimeout = setTimeout(() => {
      if (historyRequest?.requestId === requestId && !historyRequest.progress) {
        finishHistory({ requestId, error: "A ponte n\u00e3o respondeu. Habilite o script WhatsApp Audio Transcriber - WA Bridge no Tampermonkey e recarregue a p\u00e1gina." });
      }
    }, 5000);
    historyRequest = { requestId, timeout, connectionTimeout };
    document.querySelector("#wat-history-search").disabled = true;
    document.querySelector("#wat-history-more").disabled = true;
    document.querySelector("#wat-history-status").textContent = "Buscando \u00e1udios recebidos\u2026";
    sendBridgeRequest({
      source: "wat-ui",
      action: "history",
      requestId,
      chatId: older ? historyPage.chatId : undefined,
      before: older ? historyPage.before : undefined,
    });
  }

  function finishHistory(result) {
    syncActiveChat();
    if (result.requestId !== historyRequest?.requestId) return;
    clearTimeout(historyRequest.timeout);
    clearTimeout(historyRequest.connectionTimeout);
    historyRequest = null;
    document.querySelector("#wat-history-search").disabled = false;
    document.querySelector("#wat-history-more").disabled = false;
    const status = document.querySelector("#wat-history-status");
    if (result.error) {
      status.textContent = result.error;
      return;
    }
    if (!Array.isArray(result.audios)) {
      status.textContent = "A ponte devolveu uma resposta inv\u00e1lida. Atualize os dois scripts no Tampermonkey.";
      return;
    }
    status.textContent = "Organizando os \u00e1udios encontrados\u2026";
    historyPage = result;
    for (const message of result.audios) {
      if (historyAudios.has(message.fullId)) continue;
      const label = document.createElement("label");
      label.className = "wat-choice";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      const text = document.createElement("span");
      const date = message.timestamp ? new Date(message.timestamp * 1000).toLocaleString("pt-BR") : "Data indispon\u00edvel";
      text.textContent = `${message.contactName} \u00b7 ${date} \u00b7 ${formatDuration(message.duration)}`;
      label.append(checkbox, text);
      document.querySelector("#wat-history-list").append(label);
      historyAudios.set(message.fullId, { message, checkbox });
    }
    status.textContent =
      `${result.chatName}: ${historyAudios.size} \u00e1udio(s) encontrado(s).\n` +
      (result.hasMore ? "Busca em lotes de 100 mensagens. Use Buscar mais antigos para continuar." : "Fim do hist\u00f3rico dispon\u00edvel.") +
      "\n\u00c1udios conclu\u00eddos podem ser retranscritos. Apenas \u00e1udios em processamento ou na fila ficam bloqueados.";
    document.querySelector("#wat-history-more").hidden = !result.hasMore;
    updateHistorySelection();
  }

  function updateConversationControls() {
    document.querySelector("#wat-export-load").disabled = !!quickExport || conversationLoading || conversationPage?.hasMore === false;
    document.querySelector("#wat-export-load").textContent = conversationPage ? "Carregar mais antigas" : "Carregar mensagens";
    document.querySelector("#wat-export-max").disabled = !!quickExport || conversationLoading || conversationPage?.hasMore === false;
    document.querySelector("#wat-export-stop").disabled = !conversationLoading || conversationStop;
    document.querySelector("#wat-export-reset").disabled = !!quickExport || conversationLoading;
    for (const id of ["#wat-export-txt", "#wat-export-html", "#wat-export-pdf", "#wat-export-copy", "#wat-copy-conversation"]) {
      document.querySelector(id).disabled = !!quickExport || (conversationLoading && conversationMessages.size === 0);
    }
    updateExportAudioControls();
  }

  function requestConversationPage(latest = false) {
    return new Promise((resolve, reject) => {
      const requestId = crypto.randomUUID();
      const timeout = setTimeout(() => {
        const progress = conversationRequest?.progress;
        clearTimeout(conversationRequest?.connectionTimeout);
        conversationRequest = null;
        reject(new Error(progress ? `A busca demorou demais. \u00daltima etapa: ${progress}` : "A ponte do WhatsApp n\u00e3o confirmou a busca. Atualize os dois scripts no Tampermonkey e recarregue a p\u00e1gina."));
      }, 60000);
      const connectionTimeout = setTimeout(() => {
        if (conversationRequest?.requestId !== requestId || conversationRequest.progress) return;
        clearTimeout(timeout);
        conversationRequest = null;
        reject(new Error("A ponte n\u00e3o respondeu. Habilite o script WhatsApp Audio Transcriber - WA Bridge no Tampermonkey e recarregue a p\u00e1gina."));
      }, 5000);
      conversationRequest = { requestId, timeout, connectionTimeout, resolve, reject };
      sendBridgeRequest({ source: "wat-ui", action: "conversation-history", requestId, chatId: conversationPage?.chatId, before: latest ? undefined : conversationPage?.before });
    });
  }

  function acceptConversationPage(result) {
    if (result.requestId !== conversationRequest?.requestId) return;
    const pending = conversationRequest;
    clearTimeout(pending.timeout);
    clearTimeout(pending.connectionTimeout);
    conversationRequest = null;
    if (result.error) pending.reject(new Error(result.error));
    else if (!Array.isArray(result.messages)) pending.reject(new Error("A ponte devolveu uma resposta inv\u00e1lida. Atualize os dois scripts."));
    else pending.resolve(result);
  }

  async function loadConversation(maximum, since = null) {
    syncActiveChat();
    const epoch = chatEpoch;
    if (conversationLoading || conversationPage?.hasMore === false) return;
    conversationLoading = true;
    conversationStop = false;
    updateConversationControls();
    const status = document.querySelector("#wat-export-status");
    try {
      do {
        status.textContent = `Carregando mensagens antigas\u2026 ${conversationMessages.size} mensagem(ns) dispon\u00edvel(is). Voc\u00ea pode parar a busca.`;
        const result = await requestConversationPage();
        syncActiveChat();
        if (epoch !== chatEpoch) return;
        if (!conversationPage) conversationPhoto = captureContactPhoto(result.chatName)?.data || "";
        if (conversationPage && result.chatId !== conversationPage.chatId) throw new Error("A conversa mudou. Inicie uma nova busca.");
        for (const message of result.messages) {
          if (!conversationMessages.has(message.fullId)) conversationMessages.set(message.fullId, message);
        }
        // Evita repeticoes infinitas se o WhatsApp devolver o mesmo lote/cursor.
        result.hasMore = !!result.hasMore && !!result.before && result.messages.length > 0 && !conversationCursors.has(result.before);
        if (result.before) conversationCursors.add(result.before);
        conversationPage = result;
        updateConversationControls();
        status.textContent = `${result.chatName}: ${conversationMessages.size} mensagem(ns) carregada(s).`;
        if (quickExport?.phase === "history") quickExport.status.textContent = `Buscando o m\u00e1ximo de mensagens\u2026 ${conversationMessages.size} carregada(s). Clique em \u25a0 para cancelar.`;
        if (since !== null && result.messages.some((m) => Number(m.timestamp) > 0 && Number(m.timestamp) < since)) {
          if (quickExport) quickExport.rangeReached = true;
          break;
        }
        if (!maximum || !result.hasMore || conversationStop) break;
        await new Promise((resolve) => setTimeout(resolve, 250));
      } while (!conversationStop && epoch === chatEpoch);
      if (epoch !== chatEpoch) return;
      status.textContent += conversationStop
        ? "\nBusca interrompida. Voc\u00ea pode continuar ou exportar este trecho."
        : conversationPage.hasMore
          ? "\nVoc\u00ea pode carregar mais antigas ou exportar este trecho."
          : "\nFim do hist\u00f3rico disponibilizado pelo WhatsApp. Isso pode ser apenas parte da conversa completa.";
    } catch (error) {
      if (epoch === chatEpoch) status.textContent = `${error.message}\n${conversationMessages.size} mensagem(ns) preservada(s) para exporta\u00e7\u00e3o.`;
    } finally {
      if (epoch === chatEpoch) {
        conversationLoading = false;
        updateConversationControls();
      }
    }
  }

  async function refreshConversationLatest() {
    if (conversationLoading || conversationRequest) throw new Error("Aguarde a busca terminar antes de exportar o PDF.");
    const epoch = chatEpoch;
    const previousPage = conversationPage;
    document.querySelector("#wat-export-status").textContent = "Atualizando as mensagens mais recentes antes de gerar o PDF\u2026";
    conversationLoading = true;
    updateConversationControls();
    try {
      const result = await requestConversationPage(true);
      if (epoch !== chatEpoch || syncActiveChat() || result.chatId !== previousPage?.chatId) throw new Error("Conversa alterada. Exporte novamente.");
      for (const message of result.messages) conversationMessages.set(message.fullId, message);
      conversationPage = { ...previousPage, chatName: result.chatName || previousPage.chatName };
    } finally {
      if (epoch === chatEpoch) { conversationLoading = false; updateConversationControls(); }
    }
  }

  function isAudio(message) {
    return ["ptt", "audio"].includes(message.type);
  }
  function shouldTranscribeAudio(message) {
    const fromMe = message.fromMe === true || String(message.fullId || "").startsWith("true_");
    return !fromMe || includeOwnAudios;
  }
  function exportAudios() {
    return [...conversationMessages.values()].filter(isAudio);
  }
  function updateExportAudioControls() {
    const audios = exportAudios();
    const done = audios.filter((m) => typeof queueItems.get(m.fullId)?.transcription === "string").length;
    const busy = audios.filter((m) => queueItems.get(m.fullId)?.busy).length;
    for (const [id, value] of [
      ["msg", conversationMessages.size],
      ["audio", audios.length],
      ["done", done],
    ]) {
      const el = document.querySelector(`#wat-count-${id}`);
      if (el) el.textContent = value;
    }
    const eligible = audios.filter(shouldTranscribeAudio);
    const pending = eligible.filter((m) => !queueItems.get(m.fullId)?.busy && typeof queueItems.get(m.fullId)?.transcription !== "string").length;
    const a = document.querySelector("#wat-export-transcribe"),
      b = document.querySelector("#wat-export-retranscribe");
    if (!a || !b) return;
    a.disabled = !!quickExport || !pending;
    b.disabled = !!quickExport || !eligible.some((m) => !queueItems.get(m.fullId)?.busy);
    a.textContent = `Transcrever pendentes (${pending})`;
    b.textContent = `Retranscrever todos (${eligible.filter((m) => !queueItems.get(m.fullId)?.busy).length})`;
    document.querySelector("#wat-export-audio-status").textContent = `${done} transcrito(s) \u00b7 ${busy} na fila/processando \u00b7 ${pending} pendente(s).`;
  }
  function queueExportAudios(all) {
    if (syncActiveChat()) return;
    for (const message of exportAudios()) {
      if (all || typeof queueItems.get(message.fullId)?.transcription !== "string") enqueueAudio(message, true);
    }
    updateExportAudioControls();
    void processQueue();
  }
  function chatHeader() {
    return document.querySelector('#main header, #main [role="banner"], [role="main"] header, [data-testid="conversation-header"], [data-testid="conversation-info-header"]');
  }
  function headerName() {
    const h = chatHeader();
    if (!h) return "";
    const el = h.querySelector('[data-testid="conversation-info-header-chat-title"], [data-testid="conversation-info-header"] span[title], span[title][dir="auto"], span[title]');
    return (el?.getAttribute("title") || el?.textContent || h.querySelector('span[dir="auto"]')?.textContent || "").trim();
  }
  function syncActiveChat() {
    const name = headerName();
    const selected = document.querySelector('#pane-side [aria-selected="true"]');
    const id = selected?.closest("[data-id]")?.getAttribute("data-id") || selected?.getAttribute("data-id") || "";
    const key = name ? `${name}|${id}` : "";
    if (!key) return false;
    if (!activeChatKey) {
      activeChatKey = key;
      return false;
    }
    if (key === activeChatKey) return false;
    activeChatKey = key;
    chatEpoch++;
    inlineAliases.clear();
    inlineResolutionAttempts.clear();
    for (const pending of pdfAssetRequests.values()) {
      clearTimeout(pending.timeout);
      pending.reject(new Error("Conversa alterada durante a prepara\u00e7\u00e3o do PDF."));
    }
    pdfAssetRequests.clear();
    quickExport?.cancel();
    if (historyRequest) {
      clearTimeout(historyRequest.timeout);
      clearTimeout(historyRequest.connectionTimeout);
      historyRequest = null;
    }
    if (conversationRequest) {
      const pending = conversationRequest;
      conversationRequest = null;
      clearTimeout(pending.timeout);
      clearTimeout(pending.connectionTimeout);
      pending.reject(new Error("Conversa alterada"));
    }
    conversationStop = true;
    conversationLoading = false;
    historyPage = null;
    historyAudios.clear();
    conversationPage = null;
    conversationMessages.clear();
    conversationCursors.clear();
    conversationPhoto = "";
    document.querySelector("#wat-history-list").replaceChildren();
    document.querySelector("#wat-history-more").hidden = true;
    document.querySelector("#wat-history-more").disabled = false;
    document.querySelector("#wat-history-search").disabled = false;
    document.querySelector("#wat-history-status").textContent = `Conversa atual: ${name}. Busque os \u00e1udios deste contato.`;
    document.querySelector("#wat-export-status").textContent = `Conversa atual: ${name}. Carregue o hist\u00f3rico.`;
    updateHistorySelection();
    updateConversationControls();
    if (!document.querySelector("#wat-history-body").hidden) searchHistory(false);
    if (!document.querySelector("#wat-export").hidden) void loadConversation(false);
    return true;
  }
  function captureContactPhoto(expectedName, verifiedChat = false) {
    const h = chatHeader(),
      name = headerName();
    const normalize = (v) =>
      String(v || "")
        .normalize("NFKC")
        .trim()
        .replace(/\s+/g, " ")
        .toLowerCase();
    if (!h || (!verifiedChat && (!name || normalize(name) !== normalize(expectedName)))) return null;
    const images = [...h.querySelectorAll("img")].filter((i) => i.complete && i.naturalWidth > 0 && i.naturalHeight > 0 && i.getBoundingClientRect().width >= 24 && i.getBoundingClientRect().height >= 24);
    const preferred = images.filter((i) => i.closest('[data-testid*="avatar"], [data-testid*="profile"], [data-icon*="avatar"]'));
    const img = preferred.length === 1 ? preferred[0] : images.length === 1 ? images[0] : null;
    if (!img) return null;
    try {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 200;
      const ctx = canvas.getContext("2d"),
        side = Math.min(img.naturalWidth, img.naturalHeight);
      ctx.beginPath();
      ctx.arc(100, 100, 100, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 200, 200);
      return { data: canvas.toDataURL("image/png") };
    } catch (error) {
      log("PHOTO", error.message);
      return null;
    }
  }
  function requestPdfAsset(kind, chatId, fullId) {
    return new Promise((resolve, reject) => {
      const requestId = crypto.randomUUID();
      const timeout = setTimeout(() => {
        pdfAssetRequests.delete(requestId);
        reject(new Error("A ponte n\u00e3o respondeu ao pedido de imagem. Atualize os dois scripts."));
      }, 45000);
      pdfAssetRequests.set(requestId, { resolve, reject, timeout, chatId });
      sendBridgeRequest({ source: "wat-ui", action: "pdf-asset", kind, chatId, fullId, requestId });
    });
  }

  function pdfImageFromSource(source, avatar = false, transparent = false) {
    return new Promise((resolve, reject) => {
      const image = document.createElement("img");
      const timeout = setTimeout(() => { image.src = ""; reject(new Error("Tempo limite ao preparar a imagem.")); }, 12000);
      image.crossOrigin = "anonymous";
      image.onerror = () => { clearTimeout(timeout); reject(new Error("N\u00e3o foi poss\u00edvel carregar a imagem.")); };
      image.onload = () => {
        clearTimeout(timeout);
        try {
          const width = image.naturalWidth, height = image.naturalHeight;
          if (!width || !height) throw new Error("Imagem sem dimens\u00f5es v\u00e1lidas.");
          const canvas = document.createElement("canvas");
          const scale = Math.min(1, 1280 / Math.max(width, height));
          canvas.width = avatar ? 200 : Math.max(1, Math.round(width * scale));
          canvas.height = avatar ? 200 : Math.max(1, Math.round(height * scale));
          const ctx = canvas.getContext("2d");
          if (avatar) {
            ctx.beginPath(); ctx.arc(100, 100, 100, 0, Math.PI * 2); ctx.clip();
            const side = Math.min(width, height);
            ctx.drawImage(image, (width - side) / 2, (height - side) / 2, side, side, 0, 0, 200, 200);
          } else {
            if (!transparent) { ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, canvas.width, canvas.height); }
            ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
          }
          const data = canvas.toDataURL(avatar || transparent ? "image/png" : "image/jpeg", .86);
          if (!/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(data)) throw new Error("A imagem n\u00e3o p\u00f4de ser convertida para PDF.");
          resolve(data);
        } catch (error) { reject(error); }
      };
      image.src = source;
    });
  }

  async function rasterizePdfImage(source, avatar = false, transparent = false) {
    const safeData = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(source || "");
    const url = safeData ? null : new URL(source, "https://web.whatsapp.com/");
    const safeBlob = url?.protocol === "blob:" && url.origin === "https://web.whatsapp.com";
    const safeRemote = url?.protocol === "https:" && ["whatsapp.net", "fbcdn.net"].some(domain => url.hostname === domain || url.hostname.endsWith(`.${domain}`));
    if (!safeData && !safeBlob && !safeRemote) throw new Error("Origem de imagem n\u00e3o suportada.");
    try { return await pdfImageFromSource(source, avatar, transparent); }
    catch (error) {
      if (!safeRemote) throw error;
      // O pedido da extens\u00e3o evita canvas contaminado por CORS no avatar.
      const blob = await new Promise((resolve, reject) => GM_xmlhttpRequest({
        method: "GET", url: source, responseType: "arraybuffer", timeout: 15000,
        onload(response) {
          if (response.status !== 200 || !response.response?.byteLength || response.response.byteLength > 25 * 1024 * 1024) { reject(new Error("Download do avatar inv\u00e1lido.")); return; }
          const type = /content-type:\s*(image\/[a-z0-9.+-]+)/i.exec(response.responseHeaders || "")?.[1] || "image/jpeg";
          resolve(new Blob([response.response], { type }));
        },
        onerror: () => reject(new Error("N\u00e3o foi poss\u00edvel baixar o avatar.")),
        ontimeout: () => reject(new Error("Tempo limite ao baixar o avatar.")),
      }));
      const data = await new Promise((resolve, reject) => {
        const reader = new document.defaultView.FileReader();
        reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob);
      });
      return pdfImageFromSource(data, avatar, transparent);
    }
  }

  function isPdfMedia(message) {
    return ["image", "sticker", "video"].includes(message.type) || (message.type === "document" && /^image\//.test(message.mimetype || ""));
  }

  async function preparePdfAssets(messages, chatId, name, includeAvatar, status, epoch) {
    const assets = { photo: "", images: new Map(), failed: 0, previews: 0, avatarWarning: "" };
    const assertCurrent = () => {
      if (epoch !== chatEpoch || syncActiveChat() || conversationPage?.chatId !== chatId) throw new Error("Conversa alterada. Exporte o PDF novamente.");
    };
    assertCurrent();
    if (includeAvatar) {
      status.textContent = "Preparando avatar do contato\u2026";
      assets.photo = captureContactPhoto(name, true)?.data || "";
      let verifiedChat = false;
      try { if (!assets.photo) {
        const result = await requestPdfAsset("avatar", chatId);
        assertCurrent();
        verifiedChat = true;
        const sources = [...new Set([result.imageDataUrl, ...(Array.isArray(result.urls) ? result.urls : []), result.url].filter(source => typeof source === "string" && source))];
        for (const source of sources) {
          try { assets.photo = await rasterizePdfImage(source, true); assertCurrent(); if (assets.photo) break; }
          catch (error) { assertCurrent(); assets.avatarWarning = error.message; }
        }
        if (!assets.photo) assets.photo = captureContactPhoto(name, true)?.data || "";
        if (!assets.photo) assets.avatarWarning ||= result.warning || "A foto n\u00e3o foi fornecida pelo WhatsApp.";
      } } catch (error) {
        assertCurrent();
        assets.photo = captureContactPhoto(name, verifiedChat)?.data || "";
        assets.avatarWarning = error.message;
      }
      if (!assets.photo) assets.avatarWarning ||= "Avatar indispon\u00edvel ou protegido pela privacidade do contato.";
    }
    const media = messages.filter(isPdfMedia);
    let cursor = 0, completed = 0;
    const worker = async () => {
      while (cursor < media.length) {
        const message = media[cursor++];
        assertCurrent();
        status.textContent = `Preparando imagens do PDF\u2026 ${completed}/${media.length}.`;
        try {
          const result = await requestPdfAsset("image", chatId, message.fullId);
          assertCurrent();
          const data = await rasterizePdfImage(result.imageDataUrl, false, message.type === "sticker");
          assertCurrent();
          assets.images.set(message.fullId, { data, preview: !!result.preview });
          if (result.preview) assets.previews++;
        } catch (error) {
          assertCurrent();
          assets.images.set(message.fullId, { error: error.message });
          assets.failed++;
        }
        completed++;
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, media.length) }, worker));
    assertCurrent();
    return assets;
  }

  function conversationText(message) {
    if (isAudio(message)) {
      const item = queueItems.get(message.fullId);
      const text = typeof item?.transcription === "string" ? item.transcription || "[Transcri\u00e7\u00e3o sem fala identificada]" : "[Sem transcri\u00e7\u00e3o dispon\u00edvel nesta sess\u00e3o]";
      return `[\u00c1UDIO \u00b7 Dura\u00e7\u00e3o: ${message.duration == null ? "indispon\u00edvel" : formatDuration(message.duration)}]\nTranscri\u00e7\u00e3o: ${text}`;
    }
    if (message.type === "chat") return message.text || "[Texto indispon\u00edvel]";
    const types = { image: "Imagem", video: "V\u00eddeo", document: "Documento", sticker: "Figurinha", revoked: "Mensagem apagada", ciphertext: "Mensagem indispon\u00edvel", location: "Localiza\u00e7\u00e3o", vcard: "Contato" };
    return `[${types[message.type] || "Mensagem sem texto"}]${message.text ? ` ${message.text}` : ""}`;
  }
  function conversationDate(timestamp) {
    return timestamp ? new Date(timestamp * 1000).toLocaleString("pt-BR", { hour12: false }) : "Data/hora indispon\u00edvel";
  }
  function escapeExportHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  }
  function buildConversationExport(rich, selectedMessages) {
    const messages = [...(selectedMessages || conversationMessages.values())].sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
    const name = conversationPage.chatName || "Conversa";
    const title = `Conversa: ${name}`;
    const audios = messages.filter(isAudio);
    const done = audios.filter((m) => typeof queueItems.get(m.fullId)?.transcription === "string").length;
    const note = `Exportado em ${new Date().toLocaleString("pt-BR")} \u00b7 ${Intl.DateTimeFormat().resolvedOptions().timeZone}`;
    const warning = "Hist\u00f3rico disponibilizado pelo WhatsApp Web; pode ser parcial. Transcri\u00e7\u00f5es autom\u00e1ticas podem conter erros e n\u00e3o substituem os \u00e1udios originais.";
    const range = `${conversationDate(messages[0]?.timestamp)} \u2014 ${conversationDate(messages.at(-1)?.timestamp)}`;
    if (!rich)
      return (
        `${title}\n${note}\nPer\u00edodo: ${range}\n${messages.length} mensagens | ${audios.length} \u00e1udios | ${done} transcritos\n${warning}\n${"=".repeat(60)}\n\n` +
        messages.map((m) => `[${conversationDate(m.timestamp)}] ${String(m.contactName || "Remetente desconhecido").replace(/[\r\n]/g, " ")}\n${conversationText(m)}`).join("\n\n" + "-".repeat(44) + "\n\n") +
        "\n"
      );
    const e = escapeExportHtml;
    const photo = document.querySelector("#wat-export-photo")?.checked && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(conversationPhoto) ? `<img class="avatar" src="${conversationPhoto}" alt="Foto do contato">` : `<div class="avatar fallback">${e(name.trim().slice(0, 2).toUpperCase())}</div>`;
    let day = null;
    const blocks = messages
      .map((m) => {
        const d = m.timestamp ? new Date(m.timestamp * 1000).toLocaleDateString("pt-BR") : "Data indispon\u00edvel";
        const divider = day !== d ? `<h2 class="day">${e(d)}</h2>` : "";
        day = d;
        const audio = isAudio(m),
          direction = typeof m.fromMe === "boolean" ? (m.fromMe ? "Enviada" : "Recebida") : "";
        const lines = conversationText(m);
        return `${divider}<article class="message ${audio ? "audio" : ""}"><header><strong>${e(m.contactName || "Remetente desconhecido")}</strong><span>${e(direction)} ${e(conversationDate(m.timestamp))}</span></header>${audio ? `<div class="audio-label">${e(lines.split("\n")[0])}</div><div class="body transcription">${e(lines.slice(lines.indexOf("\n") + 1))}</div>` : `<div class="body">${e(lines)}</div>`}</article>`;
      })
      .join("\n");
    return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${e(title)}</title><style>
    *{box-sizing:border-box}body{font:11pt/1.55 Arial,sans-serif;color:#20342d;margin:0;background:#eef4f1}main{max-width:850px;margin:24px auto;background:white;padding:32px}h1{font-size:25pt;line-height:1.15;margin:5px 0;color:#124b3c;overflow-wrap:anywhere}.hero{border-top:7px solid #124b3c;padding:20px 0 12px;display:flex;align-items:center;gap:18px}.avatar{width:76px;height:76px;border-radius:50%;object-fit:cover;flex:none}.fallback{display:grid;place-items:center;background:#e1eee8;color:#124b3c;font-size:24pt;font-weight:bold}.eyebrow{font-size:9pt;letter-spacing:1.7px;color:#48786a;font-weight:bold}.meta{font-size:9pt;color:#53665e}.stats{display:flex;gap:8px;margin:14px 0}.stat{flex:1;border:1px solid #cbded5;background:#f1f7f4;border-radius:8px;padding:10px;text-align:center;font-size:9pt}.stat b{display:block;font-size:19pt;color:#124b3c}.notice{font-size:9pt;color:#53665e;border-bottom:1px solid #cbded5;padding-bottom:14px}.day{font-size:10pt;color:#356657;background:#eaf3ee;padding:6px 10px;margin:18px 0 8px;border-radius:4px;break-after:avoid}.message{border:1px solid #dce6e1;border-left:3px solid #a9c6b7;border-radius:6px;margin:8px 0;padding:10px 12px;overflow-wrap:anywhere}.message header{display:flex;justify-content:space-between;gap:12px;align-items:baseline;flex-wrap:wrap;break-after:avoid}.message header span{font-size:8.5pt;color:#53665e}.body{white-space:pre-wrap;overflow-wrap:anywhere;margin-top:5px;orphans:3;widows:3}.audio{border-left-color:#18836b;background:#f7fbf9}.audio-label{font-size:9pt;font-weight:bold;color:#12634e;margin-top:7px;break-after:avoid}.transcription{padding-left:10px;border-left:2px solid #c2ddd1}.footer{border-top:1px solid #cbded5;margin-top:22px;padding-top:10px;font-size:9pt;color:#53665e}@page{size:A4;margin:15mm 14mm}@media print{body{background:white}main{margin:0;padding:0;max-width:none}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}.hero,.stats,.notice{break-inside:avoid}.message{break-inside:auto}.message header{break-after:avoid}} </style></head><body><main><div class="hero">${photo}<div><div class="eyebrow">WHATSAPP \u00b7 REGISTRO DE CONVERSA</div><h1>${e(name)}</h1><div class="meta">${e(note)}</div></div></div><div class="meta">Per\u00edodo: ${e(range)}</div><div class="stats"><div class="stat"><b>${messages.length}</b>Mensagens</div><div class="stat"><b>${audios.length}</b>\u00c1udios</div><div class="stat"><b>${done}</b>Transcritos</div></div><div class="notice">${e(warning)}</div>${blocks}<div class="footer">Fim do trecho exportado \u00b7 WhatsApp Audio Transcriber ${UI_VERSION}</div></main></body></html>`;
  }
  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob),
      anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  function makePdf(messages, name, photo, images = new Map()) {
    const library = typeof pdfMake !== "undefined" ? pdfMake : globalThis.pdfMake;
    if (!library?.createPdf) throw new Error("Biblioteca pdfMake indispon\u00edvel. Salve o script e recarregue o WhatsApp.");
    const green = "#124b3c",
      muted = "#53665e";
    const audios = messages.filter(isAudio),
      done = audios.filter((m) => typeof queueItems.get(m.fullId)?.transcription === "string").length;
    const stat = (n, t) => ({
      stack: [
        { text: String(n), fontSize: 21, bold: true, color: green },
        { text: t, fontSize: 9, color: muted },
      ],
      alignment: "center",
      margin: [0, 9, 0, 9],
    });
    const avatar = photo
      ? { image: photo, width: 56, height: 56 }
      : {
          text: name
            .trim()
            .split(/\s+/)
            .slice(0, 2)
            .map((x) => x[0])
            .join("")
            .toUpperCase(),
          fontSize: 25,
          bold: true,
          color: green,
          width: 56,
          alignment: "center",
          margin: [0, 12, 0, 0],
        };
    const content = [
      { canvas: [{ type: "rect", x: 0, y: 0, w: 511, h: 5, color: green }], margin: [0, 0, 0, 16] },
      {
        columns: [
          avatar,
          {
            width: "*",
            stack: [
              { text: "WHATSAPP | REGISTRO DE CONVERSA", fontSize: 9, bold: true, color: muted },
              { text: name, fontSize: 23, bold: true, color: green, margin: [0, 4, 0, 4] },
              { text: "Exportado em " + new Date().toLocaleString("pt-BR"), fontSize: 9, color: muted },
            ],
          },
        ],
        columnGap: 14,
      },
      { text: "Per\u00edodo: " + conversationDate(messages[0]?.timestamp) + " \u2014 " + conversationDate(messages.at(-1)?.timestamp), fontSize: 9, color: muted, margin: [0, 12, 0, 8] },
      { table: { widths: ["*", "*", "*"], body: [[stat(messages.length, "Mensagens"), stat(audios.length, "\u00c1udios"), stat(done, "Transcritos")]] }, layout: { fillColor: () => "#eef5f1", hLineWidth: () => 0, vLineWidth: () => 1, vLineColor: () => "#ffffff" } },
      { text: "Hist\u00f3rico dispon\u00edvel no WhatsApp Web; pode ser parcial. Transcri\u00e7\u00f5es autom\u00e1ticas podem conter erros. Fuso: " + Intl.DateTimeFormat().resolvedOptions().timeZone, fontSize: 8, color: muted, margin: [0, 10, 0, 14] },
    ];
    let day = "";
    for (const m of messages) {
      const date = m.timestamp ? new Date(m.timestamp * 1000).toLocaleDateString("pt-BR") : "Data indispon\u00edvel";
      if (date !== day) {
        day = date;
        content.push({ text: date, alignment: "center", bold: true, color: muted, fontSize: 10, margin: [0, 12, 0, 7], headlineLevel: 1 });
      }
      const audio = isAudio(m),
        text = conversationText(m),
        direction = typeof m.fromMe === "boolean" ? (m.fromMe ? "Enviada" : "Recebida") + " | " : "";
      // Separate rows allow very long transcriptions to span pages.
      const header = {
        columns: [
          { text: m.contactName || "Remetente desconhecido", bold: true, color: green, width: "*" },
          { text: direction + conversationDate(m.timestamp), fontSize: 8, color: muted, width: "auto", alignment: "right" },
        ],
        columnGap: 8,
      };
      const rows = [[header]];
      if (audio) {
        const split = text.indexOf("\n");
        rows.push([{ text: text.slice(0, split), bold: true, color: green, fontSize: 9 }]);
        rows.push([{ text: "Transcri\u00e7\u00e3o autom\u00e1tica", bold: true, fontSize: 9, color: green, fillColor: "#dcece5" }]);
        rows.push([{ text: text.slice(split + 1).replace(/^Transcri\u00e7\u00e3o:\s*/, ""), fontSize: 10.5, lineHeight: 1.25 }]);
      } else if (isPdfMedia(m)) {
        const image = images.get(m.fullId);
        if (image?.data) {
          rows.push([{ image: image.data, fit: m.type === "sticker" ? [150, 150] : [360, 300], alignment: "center", margin: [0, 4, 0, 4] }]);
          if (image.preview || m.type === "video") rows.push([{ text: m.type === "video" ? "V\u00eddeo \u00b7 pr\u00e9via est\u00e1tica" : "Pr\u00e9via \u00b7 imagem original indispon\u00edvel", fontSize: 8, color: muted }]);
        } else rows.push([{ text: `[${m.type === "video" ? "Pr\u00e9via do v\u00eddeo" : "Imagem"} indispon\u00edvel no WhatsApp]`, fontSize: 9, color: muted }]);
        if (m.text) rows.push([{ text: m.text, fontSize: 10.5, lineHeight: 1.25 }]);
      } else rows.push([{ text, fontSize: 10.5, lineHeight: 1.25 }]);
      content.push({
        table: { widths: ["*"], headerRows: 1, keepWithHeaderRows: 1, body: rows },
        layout: {
          fillColor: () => (m.fromMe ? "#d9fdd3" : "#ffffff"),
          hLineWidth: (i) => (i === 0 || i === rows.length ? 0.5 : 0),
          vLineWidth: (i) => (i === 0 ? 2 : 0.5),
          hLineColor: () => "#d8e4de",
          vLineColor: () => (audio ? "#24836b" : "#d8e4de"),
          paddingLeft: () => 10,
          paddingRight: () => 10,
          paddingTop: () => 5,
          paddingBottom: () => 5,
        },
        margin: m.fromMe ? [80, 0, 0, 10] : [0, 0, 80, 10],
      });
    }
    return new Promise((resolve, reject) => {
      try {
        library
          .createPdf({
            pageSize: "A4",
            pageMargins: [42, 45, 42, 45],
            info: { title: "WhatsApp - " + name, author: "WhatsApp Audio Transcriber" },
            defaultStyle: { font: "Roboto", fontSize: 10, color: "#20342d" },
            background: (_page, size) => ({ canvas: [{ type: "rect", x: 0, y: 0, w: size.width, h: size.height, color: "#efeae2" }] }),
            header: (page) => (page > 1 ? { text: "WHATSAPP | " + name, fontSize: 8, color: muted, margin: [42, 20, 42, 0] } : null),
            footer: (page, total) => ({
              columns: [
                { text: "Registro de conversa | " + UI_VERSION, color: muted },
                { text: `P\u00e1gina ${page} de ${total}`, alignment: "right", color: muted },
              ],
              fontSize: 8,
              margin: [42, 12, 42, 0],
            }),
            pageBreakBefore: (node, following) => node.headlineLevel === 1 && following.length === 0,
            content,
          })
          .getBlob(resolve);
      } catch (e) {
        reject(e);
      }
    });
  }
  function updateQuickExportProgress() {
    if (quickExport?.phase !== "transcribing") return;
    const audios = quickExport.audios;
    const busy = audios.filter((m) => queueItems.get(m.fullId)?.busy).length;
    const done = audios.filter((m) => typeof queueItems.get(m.fullId)?.transcription === "string").length;
    quickExport.status.textContent = `Preparando TXT (${quickExport.period.label}): ${quickExport.messages.length} mensagem(ns), ${done}/${audios.length} \u00e1udio(s) transcrito(s), ${busy} na fila/processando. Clique em \u25a0 para cancelar.`;
  }

  function txtExportPeriod(value, now = new Date()) {
    if (value === "all") return { label: "Tudo", since: null, until: null };
    if (!["1", "3", "7", "30"].includes(value)) throw new Error("Per\u00edodo inv\u00e1lido.");
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - (Number(value) - 1));
    return { label: value === "1" ? "Hoje" : `${value} dias`, since: start.getTime() / 1000, until: Math.floor(now.getTime() / 1000) };
  }

  async function quickExportTxt(value) {
    if (quickExport || exportBusy) return;
    syncActiveChat();
    const status = document.querySelector("#wat-quick-export-status");
    status.hidden = false;
    if (conversationLoading) {
      status.textContent = "H\u00e1 uma busca em andamento. Aguarde ou pare a busca no painel antes de iniciar o TXT completo.";
      return;
    }
    const button = document.querySelector("#wat-quick-export");
    const epoch = chatEpoch;
    let cancelWait;
    const cancelled = new Promise((resolve) => { cancelWait = resolve; });
    const operation = {
      phase: "history", status, audios: [], messages: [], period: txtExportPeriod(value), rangeReached: false, cancelled: false,
      cancel() {
        operation.cancelled = true;
        conversationStop = true;
        cancelWait();
        status.textContent = "TXT autom\u00e1tico cancelado. O hist\u00f3rico foi preservado; \u00e1udios j\u00e1 na fila continuam. Nenhum arquivo ser\u00e1 baixado.";
      },
    };
    const stillCurrent = () => !operation.cancelled && epoch === chatEpoch && !syncActiveChat();
    quickExport = operation;
    button.textContent = "\u25a0";
    button.title = "Cancelar TXT autom\u00e1tico";
    button.setAttribute("aria-label", "Cancelar TXT autom\u00e1tico");
    updateConversationControls();
    status.textContent = `Buscando mensagens (${operation.period.label}) da conversa aberta\u2026 Clique em \u25a0 para cancelar.`;
    try {
      // Recome\u00e7a nas mais recentes, preservando mensagens e transcri\u00e7\u00f5es j\u00e1 obtidas.
      conversationPage = null;
      conversationCursors.clear();
      await Promise.race([loadConversation(true, operation.period.since), cancelled]);
      if (!stillCurrent()) return;
      operation.messages = [...conversationMessages.values()].filter((m) => operation.period.since === null || (Number(m.timestamp) >= operation.period.since && Number(m.timestamp) <= operation.period.until));
      if (!operation.messages.length) throw new Error(conversationMessages.size ? "Nenhuma mensagem no per\u00edodo escolhido." : document.querySelector("#wat-export-status").textContent || "Nenhuma mensagem dispon\u00edvel.");
      const incomplete = !operation.rangeReached && conversationPage?.hasMore !== false;
      operation.phase = "transcribing";
      operation.audios = operation.messages.filter(isAudio).filter(shouldTranscribeAudio);
      for (const message of operation.audios) {
        if (typeof queueItems.get(message.fullId)?.transcription !== "string") enqueueAudio(message, true);
      }
      updateQuickExportProgress();
      const pending = operation.audios.map((m) => queueItems.get(m.fullId)).filter((item) => item?.busy).map((item) => item.completion);
      void processQueue();
      await Promise.race([Promise.all(pending), cancelled]);
      if (!stillCurrent()) return;
      const done = operation.audios.filter((m) => typeof queueItems.get(m.fullId)?.transcription === "string").length;
      const count = operation.messages.length;
      const downloaded = await exportConversation("txt", status, operation.messages);
      if (downloaded && stillCurrent()) status.textContent = `TXT baixado (${operation.period.label}): ${count} mensagem(ns), ${done}/${operation.audios.length} \u00e1udio(s) transcrito(s).${incomplete ? " Busca interrompida ou incompleta; foi salvo o trecho dispon\u00edvel." : " Per\u00edodo consultado no hist\u00f3rico disponibilizado pelo WhatsApp Web."}${done < operation.audios.length ? " \u00c1udios que falharam est\u00e3o identificados no arquivo; tente novamente para complet\u00e1-los." : ""}`;
    } catch (error) {
      if (stillCurrent()) status.textContent = `N\u00e3o foi poss\u00edvel preparar o TXT: ${error.message}`;
    } finally {
      if (quickExport === operation) quickExport = null;
      button.textContent = "TXT";
      button.title = "Exportar TXT: escolher per\u00edodo";
      button.setAttribute("aria-label", "Exportar TXT por per\u00edodo");
      updateConversationControls();
    }
  }

  async function exportConversation(format, feedback, selectedMessages) {
    if (quickExport && feedback !== quickExport.status) return false;
    if (exportBusy) return;
    syncActiveChat();
    const epoch = chatEpoch;
    const status = feedback || document.querySelector("#wat-export-status");
    if (feedback) {
      status.hidden = false;
      status.textContent = format === "clipboard" ? "Copiando conversa\u2026" : "Gerando arquivo\u2026";
    }
    exportBusy = true;
    try {
      if (format === "pdf" && (conversationLoading || conversationRequest)) throw new Error("Aguarde a busca de mensagens terminar antes de exportar o PDF.");
      const hadHistory = conversationMessages.size > 0;
      if (!conversationMessages.size && !conversationLoading) await loadConversation(false);
      if (format === "pdf" && hadHistory) await refreshConversationLatest();
      if (epoch !== chatEpoch || syncActiveChat()) throw new Error("Conversa alterada. Copie ou exporte novamente.");
      if (!conversationPage || !conversationMessages.size) throw new Error("Nenhuma mensagem dispon\u00edvel para copiar ou exportar.");
      if (format === "clipboard") {
        const count = conversationMessages.size;
        const content = buildConversationExport(false);
        await GM_setClipboard(content, "text");
        if (epoch === chatEpoch) status.textContent = feedback
          ? `${count} mensagem(ns) carregada(s) e transcri\u00e7\u00f5es copiadas. Cole com Ctrl+V. Para incluir mais antigas, abra o painel de exporta\u00e7\u00e3o.`
          : `${count} mensagem(ns) e as transcri\u00e7\u00f5es conclu\u00eddas copiadas para a \u00e1rea de transfer\u00eancia. Cole com Ctrl+V. O conte\u00fado corresponde ao hist\u00f3rico carregado at\u00e9 o clique.`;
        return;
      }
      const name = String(conversationPage.chatName || "Conversa");
      const filename = `WhatsApp-${name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").slice(0, 100)}-${new Date().toISOString().slice(0, 10)}.${format}`;
      const freshPhoto = captureContactPhoto(name);
      if (freshPhoto) conversationPhoto = freshPhoto.data;
      let pdfSummary = "";
      if (format === "pdf") {
        const messages = [...(selectedMessages || conversationMessages.values())].sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
        const includeAvatar = document.querySelector("#wat-export-photo").checked;
        const assets = await preparePdfAssets(messages, conversationPage.chatId, name, includeAvatar, status, epoch);
        if (assets.photo) conversationPhoto = assets.photo;
        status.textContent = "Montando PDF com mensagens, imagens e transcri\u00e7\u00f5es\u2026";
        const blob = await makePdf(messages, name, assets.photo, assets.images);
        if (epoch !== chatEpoch || syncActiveChat()) throw new Error("Conversa alterada. Exporte novamente.");
        downloadBlob(blob, filename);
        pdfSummary = `${assets.photo ? "Avatar inclu\u00eddo." : includeAvatar ? `Avatar indispon\u00edvel: ${assets.avatarWarning}` : "Avatar desativado."} ${assets.images.size - assets.failed} imagem(ns) inclu\u00edda(s).${assets.failed ? ` ${assets.failed} m\u00eddia(s) indispon\u00edvel(is), identificada(s) no PDF.` : ""}${assets.previews ? ` ${assets.previews} pr\u00e9via(s) est\u00e1tica(s).` : ""}`;
      } else {
        const content = buildConversationExport(format === "html", selectedMessages);
        downloadBlob(new Blob(["\uFEFF", content.replace(/\r?\n/g, "\r\n")], { type: format === "html" ? "text/html;charset=utf-8" : "text/plain;charset=utf-8" }), filename);
      }
      status.textContent = `Arquivo ${format.toUpperCase()} gerado. ${pdfSummary}`;
      return true;
    } catch (error) {
      if (epoch === chatEpoch) status.textContent = format === "clipboard" ? `N\u00e3o foi poss\u00edvel copiar a conversa: ${error.message}` : error.message;
    } finally {
      exportBusy = false;
    }
  }

  function formatDuration(seconds) {
    const value = Number(seconds) || 0;
    return `${Math.floor(value / 60)}:${String(Math.floor(value % 60)).padStart(2, "0")}`;
  }

  function inlineMessageKey(value) {
    const match = /^(true|false)_([^_]+)_([^_]+)(?:_.*)?$/.exec(String(value || ""));
    return match ? { direction: match[1], remote: match[2].replace(/@s\.whatsapp\.net$/, "@c.us"), stanza: match[3] } : null;
  }

  function requestInlineResolution(rows) {
    const unresolved = rows.filter((row) => !inlineResolutionAttempts.has(JSON.stringify(row))).slice(0, 40);
    for (const row of unresolved) {
      inlineResolutionAttempts.add(JSON.stringify(row));
      if (inlineResolutionAttempts.size > 1000) inlineResolutionAttempts.delete(inlineResolutionAttempts.values().next().value);
    }
    if (!unresolved.length) return;
    const requestId = crypto.randomUUID();
    const timeout = setTimeout(() => inlineResolutionRequests.delete(requestId), 10000);
    inlineResolutionRequests.set(requestId, { rows: unresolved, timeout, epoch: chatEpoch });
    sendBridgeRequest({ source: "wat-ui", action: "resolve-dom-message-ids", requestId, rows: unresolved });
  }

  function sizeInlineTranscription(entry, item) {
    const { host, slot, note } = entry;
    const candidates = [...host.querySelectorAll('[data-testid="audio-message"], [data-testid="ptt-message"], [data-testid="audio-content"], [data-testid="msg-container"], .audio-player, audio')];
    const control = host.querySelector('[data-icon="audio-play"], [data-icon="audio-pause"], [data-icon="ptt"], button[aria-label*="Reproduzir"], button[aria-label*="Play"]');
    for (let node = control?.parentElement; node && host.contains(node); node = node.parentElement) {
      if (node !== host) candidates.push(node);
      if (node === host) break;
    }
    let media = null;
    let bounds = null;
    for (const candidate of candidates) {
      if (candidate.closest(".wat-inline-slot")) continue;
      const rect = candidate.getBoundingClientRect();
      if (rect.width >= 120 && rect.width <= 600 && rect.height <= 280 && (!bounds || rect.width > bounds.width)) {
        media = candidate;
        bounds = rect;
      }
    }
    const width = bounds ? Math.min(bounds.width + 24, 624) : 360;
    const desiredWidth = `${Math.round(width)}px`;
    if (note.style.getPropertyValue("--wat-inline-width") !== desiredWidth) note.style.setProperty("--wat-inline-width", desiredWidth);
    const outgoing = item.message.fromMe === true || item.fullId.startsWith("true_");
    const hostBounds = host.getBoundingClientRect();
    const rawInset = bounds && hostBounds.width > 0 ? Math.max(0, outgoing ? hostBounds.right - bounds.right : bounds.left - hostBounds.left) : 0;
    const inset = Math.min(rawInset, Math.max(0, hostBounds.width - Math.min(width, hostBounds.width)));
    slot.style.justifyContent = outgoing ? "flex-end" : "flex-start";
    slot.style.paddingLeft = outgoing ? "0px" : `${Math.round(inset)}px`;
    slot.style.paddingRight = outgoing ? `${Math.round(inset)}px` : "0px";
    const resizeTarget = media || host;
    if (entry.resizeTarget !== resizeTarget) {
      if (entry.resizeTarget) inlineResizeObserver?.unobserve?.(entry.resizeTarget);
      inlineResizeObserver?.observe(resizeTarget);
      entry.resizeTarget = resizeTarget;
    }
  }

  function renderInlineTranscriptions() {
    const root = document.querySelector('#main, [data-testid="conversation-panel-body"], [data-testid="conversation-panel-wrapper"], [data-testid="conversation-panel-messages"], [role="main"]') || document.body;
    const selector = "[data-id], [data-message-id], [data-msg-id]";
    const domId = (row) => row.getAttribute("data-id") || row.getAttribute("data-message-id") || row.getAttribute("data-msg-id");
    const live = new Set();
    const unresolved = [];
    const indexed = [...queueItems.values()].map((item) => ({ item, key: inlineMessageKey(item.fullId) }));
    let visibleRows = 0;
    for (const row of root?.querySelectorAll(selector) || []) {
      if (row.closest('#wat-panel, .wat-modal-layer, .wat-inline-transcription, [data-testid="quoted-message"], [data-testid="quoted-message-container"]')) continue;
      const id = domId(row);
      if ([...row.querySelectorAll(selector)].some((child) => domId(child) === id)) continue;
      visibleRows++;
      const key = inlineMessageKey(id);
      let item = queueItems.get(id) || queueItems.get(inlineAliases.get(id));
      if (!item && key) {
        const matches = indexed.filter((entry) => entry.key && entry.key.direction === key.direction && entry.key.remote === key.remote && entry.key.stanza === key.stanza);
        if (matches.length === 1) item = matches[0].item;
      }
      if (!item) {
        const candidates = indexed.filter((entry) => entry.key && (key ? entry.key.direction === key.direction && entry.key.stanza === key.stanza : entry.key.stanza === id)).map((entry) => entry.item.fullId);
        if (candidates.length) unresolved.push({ domId: id, candidates: candidates.slice(0, 4) });
        continue;
      }
      live.add(row);
      // O cont\u00eainer de \u00e1udio tem altura fixa e overflow:hidden em algumas vers\u00f5es.
      // Insere como \u00faltimo bloco da mensagem, fora do player e do msg-container.
      const host = row.closest(".message-in, .message-out") || row.querySelector(".message-in, .message-out") || row;
      let entry = inlineNotes.get(row);
      if (entry && (entry.itemId !== item.fullId || entry.host !== host)) {
        entry.slot.remove();
        if (entry.resizeTarget) inlineResizeObserver?.unobserve?.(entry.resizeTarget);
        if (!entry.host.querySelector(".wat-inline-transcription")) entry.host.classList.remove("wat-inline-host");
        entry = null;
      }
      if (!entry) {
        const note = document.createElement("section");
        note.className = "wat-inline-transcription";
        note.setAttribute("role", "note");
        const slot = document.createElement("div");
        slot.className = "wat-inline-slot";
        slot.append(note);
        entry = { note, slot, itemId: item.fullId, host };
        inlineNotes.set(row, entry);
      }
      const { note } = entry;
      if (note.children.length !== 2) note.replaceChildren(document.createElement("strong"), document.createElement("div"));
      host.classList.add("wat-inline-host");
      if (note.parentElement !== entry.slot) entry.slot.replaceChildren(note);
      if (entry.slot.parentElement !== host || (host.lastElementChild !== entry.slot && !host.lastElementChild?.classList.contains("wat-inline-slot"))) host.append(entry.slot);
      sizeInlineTranscription(entry, item);
      const heading = item.busy ? "Transcri\u00e7\u00e3o autom\u00e1tica \u00b7 em andamento" : "Transcri\u00e7\u00e3o autom\u00e1tica";
      const content = typeof item.transcription === "string" ? item.transcription || "[Sem fala identificada]" : [item.element.querySelector(".wat-status")?.textContent, item.element.querySelector(".wat-text")?.textContent].filter(Boolean).join("\n");
      if (note.firstElementChild.textContent !== heading) note.firstElementChild.textContent = heading;
      if (note.lastElementChild.textContent !== content) note.lastElementChild.textContent = content;
    }
    for (const [row, entry] of inlineNotes) {
      if (live.has(row)) continue;
      entry.slot.remove();
      if (entry.resizeTarget) inlineResizeObserver?.unobserve?.(entry.resizeTarget);
      if (!entry.host.querySelector(".wat-inline-transcription")) entry.host.classList.remove("wat-inline-host");
      inlineNotes.delete(row);
    }
    requestInlineResolution(unresolved);
    const status = document.querySelector("#wat-inline-status");
    const summary = live.size ? `${live.size} transcri\u00e7\u00e3o(\u00f5es) na conversa aberta.` : `${visibleRows} mensagem(ns) vis\u00edvel(is); nenhuma transcri\u00e7\u00e3o associada nesta conversa.`;
    if (status && status.textContent !== summary) status.textContent = summary;
  }

  function createQueueItem(message, fullId) {
    const element = document.createElement("article");
    element.className = "wat-item";
    element.innerHTML = `
      <div class="wat-contact"></div>
      <div class="wat-status">\ud83c\udfa4 \u00c1udio recebido \u00b7 Na fila</div>
      <div class="wat-text"></div>
      <div class="wat-meta">\u00c1udio: ${formatDuration(message.duration)}</div>
      <button class="wat-copy" type="button" hidden>Copiar</button>
    `;
    element.querySelector(".wat-contact").textContent = message.contactName || "Contato desconhecido";
    list.append(element);
    list.scrollTop = list.scrollHeight;
    const item = { message, fullId, element };
    const copyButton = element.querySelector(".wat-copy");
    copyButton.title = "Copiar remetente, transcri\u00e7\u00e3o, data, hora e dura\u00e7\u00e3o do \u00e1udio";
    copyButton.addEventListener("click", async () => {
      copyButton.disabled = true;
      try {
        const duration = message.duration == null ? "Indispon\u00edvel" : formatDuration(message.duration);
        const content = `Remetente: ${message.contactName || "Remetente desconhecido"}\n` + `Data e hora: ${conversationDate(message.timestamp)}\nDura\u00e7\u00e3o: ${duration}\n\n` + `Transcri\u00e7\u00e3o:\n${item.transcription}`;
        await GM_setClipboard(content, "text");
        copyButton.textContent = "Copiado!";
      } catch (error) {
        copyButton.textContent = "Falha ao copiar. Tentar novamente";
      } finally {
        copyButton.disabled = false;
        setTimeout(() => {
          copyButton.textContent = "Copiar";
        }, 2500);
      }
    });
    return item;
  }

  function setItemState(item, status, text = "", canRetry = false) {
    item.canRetry = canRetry;
    item.busy = !canRetry && !status.startsWith("\ud83d\udcdd");
    if (!item.busy) {
      item.resolveCompletion?.();
      item.resolveCompletion = null;
      updateQuickExportProgress();
    }
    updateHistorySelection();
    const statusElement = item.element.querySelector(".wat-status");
    const textElement = item.element.querySelector(".wat-text");
    if (!statusElement || !textElement) return;
    statusElement.textContent = status;
    textElement.textContent = text;
    scheduleInlineTranscriptions();
    item.element.querySelector(".wat-copy").hidden = typeof item.transcription !== "string";
    item.element.querySelector(".wat-retry")?.remove();

    if (canRetry || !item.busy) {
      const button = document.createElement("button");
      button.className = "wat-retry";
      button.type = "button";
      button.textContent = canRetry ? "Tentar novamente" : "Retranscrever \u00e1udio";
      button.addEventListener(
        "click",
        () => {
          if (!enqueueAudio(item.message, true)) return;
          void processQueue();
        },
        { once: true },
      );
      item.element.appendChild(button);
    }
  }

  function gmRequest(options) {
    return new Promise((resolve, reject) =>
      GM_xmlhttpRequest({
        ...options,
        responseType: "json",
        onload: resolve,
        ontimeout: () => reject(new TypeError("Tempo limite ao acessar o backend local")),
        onerror: () => reject(new TypeError("N\u00e3o foi poss\u00edvel acessar o backend local")),
      }),
    );
  }

  function settingsMessage(text, error = false) {
    const message = document.querySelector("#wat-settings-message");
    message.textContent = text;
    message.dataset.error = String(error);
  }

  function updateSettingsControls() {
    for (const id of ["#wat-model", "#wat-language", "#wat-settings-save"]) {
      document.querySelector(id).disabled = !settingsAvailable || settingsLoading || settingsSaving;
    }
    document.querySelector("#wat-settings-save").textContent = settingsSaving ? "Salvando\u2026" : "Salvar altera\u00e7\u00f5es";
    document.querySelector("#wat-settings-refresh").disabled = settingsLoading || settingsSaving;
  }

  async function settingsRequest(method, settings) {
    const response = await gmRequest({ method, url: SETTINGS_URL, timeout: 8000, ...(settings ? { headers: { "Content-Type": "application/json" }, data: JSON.stringify(settings) } : {}) });
    const result = typeof response.response === "string" ? JSON.parse(response.response) : response.response;
    if (response.status === 404) throw new Error("Reinicie o backend para disponibilizar as configura\u00e7\u00f5es desta atualiza\u00e7\u00e3o.");
    if (response.status !== 200 || !result?.success) throw new Error(result?.error || "N\u00e3o foi poss\u00edvel acessar as configura\u00e7\u00f5es do backend.");
    return result;
  }

  function updateSystemIndicator() {
    const indicator = document.querySelector("#wat-system-status");
    const online = backendOnline && bridgeReady && !workerFailed;
    indicator.dataset.state = online ? "online" : "offline";
    const value = (id) => document.querySelector(`#${id}`)?.textContent || "\u2014";
    const details = [
      online ? "Sistema conectado" : "Sistema com pend\u00eancias",
      `Backend: ${value("wat-connection")}`,
      value("wat-wa-status"),
      `Motor: ${value("wat-worker-status")}`,
      `Modelo: ${value("wat-current-model")}`,
      `Execu\u00e7\u00e3o: ${value("wat-device")}`,
      `Solicita\u00e7\u00f5es pendentes: ${value("wat-pending")}`,
      `Ativo h\u00e1: ${value("wat-uptime")}`,
      "",
      "Vers\u00f5es",
      `Painel: ${UI_VERSION} \u00b7 Ponte: ${value("wat-bridge-version")}`,
      `WA-JS: ${value("wat-wajs-version")} \u00b7 Backend: ${value("wat-backend-version")}`,
      `Node.js: ${value("wat-node-version")} \u00b7 Python: ${value("wat-python-version")}`,
      `faster-whisper: ${value("wat-whisper-version")}`,
    ].join("\n");
    indicator.title = details;
    indicator.setAttribute("aria-label", details);
  }

  function renderSystemStatus(status) {
    const worker = status.worker || {};
    workerFailed = worker.status === "error";
    const states = { ready: "Pronto", loading: "Carregando modelo\u2026", stopped: "Aguardando o pr\u00f3ximo \u00e1udio", error: "Erro no motor", "not-required": "Modo de teste (mock)" };
    document.querySelector("#wat-worker-status").textContent = worker.lastError || states[worker.status] || "Indispon\u00edvel";
    document.querySelector("#wat-current-model").textContent = status.settings?.model || worker.model || "\u2014";
    document.querySelector("#wat-device").textContent = [worker.device, worker.computeType].filter(Boolean).join(" \u00b7 ") || "\u2014";
    document.querySelector("#wat-pending").textContent = String(status.pendingRequests ?? 0);
    if (status.uptimeSeconds !== undefined) {
      const seconds = Math.floor(status.uptimeSeconds);
      document.querySelector("#wat-uptime").textContent = `${Math.floor(seconds / 3600)}h ${Math.floor(seconds / 60) % 60}min ${seconds % 60}s`;
    }
    if (status.version) document.querySelector("#wat-backend-version").textContent = status.version;
    updateSystemIndicator();
  }

  async function loadSettings() {
    if (settingsLoading || settingsSaving) return;
    settingsLoading = true;
    updateSettingsControls();
    settingsMessage("Carregando configura\u00e7\u00f5es\u2026");
    try {
      const result = await settingsRequest("GET");
      if (!result.settings || !Array.isArray(result.options?.models) || !Array.isArray(result.options?.languages)) {
        throw new Error("O backend precisa ser atualizado para oferecer estas configura\u00e7\u00f5es.");
      }
      for (const [id, options, selected] of [
        ["#wat-model", result.options.models, result.settings.model],
        ["#wat-language", result.options.languages, result.settings.language],
      ]) {
        const select = document.querySelector(id);
        const previous = settingsDirty ? select.value : selected;
        select.replaceChildren(
          ...options.map((item) => {
            const option = document.createElement("option");
            option.value = item.value;
            option.textContent = item.label;
            return option;
          }),
        );
        select.value = options.some((item) => item.value === previous) ? previous : selected;
      }
      for (const [id, key] of [
        ["backend", "backend"],
        ["node", "node"],
        ["python", "python"],
        ["whisper", "fasterWhisper"],
      ]) {
        document.querySelector(`#wat-${id}-version`).textContent = result.versions?.[key] || "Indispon\u00edvel";
      }
      settingsAvailable = true;
      backendOnline = true;
      renderSystemStatus({ ...result.status, settings: result.settings });
      settingsMessage(settingsDirty ? "H\u00e1 altera\u00e7\u00f5es ainda n\u00e3o salvas." : "As prefer\u00eancias ficam salvas neste computador e valem para os pr\u00f3ximos \u00e1udios.");
    } catch (error) {
      settingsAvailable = false;
      settingsMessage(error.message, true);
    } finally {
      settingsLoading = false;
      updateSettingsControls();
    }
    void refreshDiagnostics();
  }

  async function saveUserSettings() {
    if (!settingsAvailable || settingsSaving || settingsLoading) return;
    if (processingQueue || transcriptionQueue.length) {
      settingsMessage("Aguarde a fila de transcri\u00e7\u00f5es terminar antes de alterar as configura\u00e7\u00f5es.", true);
      return;
    }
    const settings = { model: document.querySelector("#wat-model").value, language: document.querySelector("#wat-language").value };
    settingsSaving = true;
    updateSettingsControls();
    settingsMessage("Salvando configura\u00e7\u00f5es\u2026");
    try {
      const result = await settingsRequest("POST", settings);
      settingsDirty = false;
      document.querySelector("#wat-model").value = result.settings.model;
      document.querySelector("#wat-language").value = result.settings.language;
      renderSystemStatus({ ...result.status, settings: result.settings });
      settingsMessage("Configura\u00e7\u00f5es salvas. O modelo ser\u00e1 carregado quando chegar o pr\u00f3ximo \u00e1udio.");
      void refreshDiagnostics();
    } catch (error) {
      settingsMessage(error.message, true);
    } finally {
      settingsSaving = false;
      updateSettingsControls();
      void processQueue();
    }
  }

  async function refreshDiagnostics() {
    const indicator = document.querySelector("#wat-connection");
    const diagnostics = document.querySelector("#wat-diagnostics");
    try {
      const response = await gmRequest({ method: "GET", url: `${DIAGNOSTICS_URL}?after=${lastEventId}`, timeout: 3000 });
      const result = typeof response.response === "string" ? JSON.parse(response.response) : response.response;
      if (response.status !== 200 || !result?.success) throw new Error("Resposta de diagn\u00f3stico inv\u00e1lida");
      if (lastServerUptime && result.status.uptimeSeconds < lastServerUptime) lastEventId = 0;
      lastServerUptime = result.status.uptimeSeconds;
      const worker = result.status.worker;
      backendOnline = true;
      renderSystemStatus(result.status);
      const workerLabel = worker.status === "loading" ? " \u00b7 modelo carregando" : worker.status === "ready" ? ` \u00b7 ${worker.model} pronto` : worker.status === "error" ? " \u00b7 worker com erro" : "";
      indicator.textContent = `Backend conectado${workerLabel}`;
      indicator.className = "online";
      updateSystemIndicator();
      for (const event of result.events || []) {
        lastEventId = Math.max(lastEventId, event.id);
        const line = document.createElement("div");
        line.className = `wat-log ${event.level}`;
        const time = new Date(event.timestamp).toLocaleTimeString("pt-BR");
        line.textContent = `${time} [${event.scope}] ${event.message}${event.details ? ` \u2014 ${event.details}` : ""}`;
        diagnostics.append(line);
      }
      while (diagnostics.children.length > 100) diagnostics.firstElementChild.remove();
      diagnostics.scrollTop = diagnostics.scrollHeight;
    } catch (error) {
      indicator.textContent = "Backend desconectado";
      indicator.className = "offline";
      backendOnline = false;
      document.querySelector("#wat-worker-status").textContent = "Backend indispon\u00edvel";
      updateSystemIndicator();
    }
  }

  void refreshDiagnostics();
  setInterval(refreshDiagnostics, 5000);

  async function sendToBackend(blob) {
    const formData = new FormData();
    formData.append("audio", blob, `audio-${Date.now()}.ogg`);
    log("API", "Enviando \u00e1udio ao backend");

    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: "POST",
        url: API_URL,
        data: formData,
        responseType: "json",
        timeout: 10 * 60 * 1000,
        onload: (response) => {
          let result = response.response;
          if (typeof result === "string") {
            try {
              result = JSON.parse(result);
            } catch {
              result = {};
            }
          }

          if (response.status < 200 || response.status >= 300 || !result?.success) {
            reject(new Error(result?.error || `Backend respondeu com HTTP ${response.status}`));
            return;
          }
          resolve(result.text);
        },
        ontimeout: () => reject(new TypeError("Tempo limite ao acessar o backend local")),
        onerror: () => reject(new TypeError("N\u00e3o foi poss\u00edvel acessar o backend local")),
      });
    });
  }

  async function processItem(item) {
    setItemState(item, "\u2b07 Baixando \u00e1udio do WhatsApp...");
    log("WA", "Baixando m\u00eddia", item.fullId);
    const blob = await requestMediaDownload(item.fullId);
    if (!(blob instanceof Blob) || blob.size === 0) throw new Error("M\u00eddia vazia ou indispon\u00edvel");
    setItemState(item, "\u2b06 Enviando ao backend...");
    const startedAt = Date.now();
    const timer = setInterval(() => {
      const elapsed = Math.floor((Date.now() - startedAt) / 1000);
      setItemState(item, `\u23f3 Transcrevendo no Whisper \u00b7 ${elapsed}s`);
    }, 1000);
    let text;
    try {
      text = await sendToBackend(blob);
    } finally {
      clearInterval(timer);
    }
    if (typeof text !== "string") throw new Error("Transcri\u00e7\u00e3o inv\u00e1lida retornada pelo backend");
    item.transcription = text;
    setItemState(item, "\ud83d\udcdd Transcri\u00e7\u00e3o", text);
    log("QUEUE", "Transcri\u00e7\u00e3o conclu\u00edda", item.fullId);
  }

  async function processQueue() {
    if (processingQueue || settingsSaving) return;
    processingQueue = true;
    try {
      while (transcriptionQueue.length > 0) {
        const item = transcriptionQueue.shift();
        try {
          await processItem(item);
        } catch (error) {
          const offline = error instanceof TypeError;
          const status = offline ? "\u26a0 Servi\u00e7o de transcri\u00e7\u00e3o offline" : "\u26a0 N\u00e3o foi poss\u00edvel transcrever";
          setItemState(item, status, offline ? "" : error.message, true);
          log("QUEUE", "Falha no processamento", item.fullId, error.message);
        }
      }
    } finally {
      processingQueue = false;
    }
  }

  function requestMediaDownload(fullId) {
    const requestId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        pendingDownloads.delete(requestId);
        reject(new Error("Tempo limite ao baixar o \u00e1udio do WhatsApp"));
      }, 30000);
      pendingDownloads.set(requestId, { resolve, reject, timeout });
      sendBridgeRequest({ source: "wat-ui", action: "download", requestId, fullId });
    });
  }

  function handleBridgeMessage(event) {
    if (event.data?.source !== "wat-wa-bridge") return;

    if (event.data.action === "pdf-asset-result") {
      const pending = pdfAssetRequests.get(event.data.requestId);
      if (!pending) return;
      clearTimeout(pending.timeout);
      pdfAssetRequests.delete(event.data.requestId);
      if (event.data.chatId !== pending.chatId) pending.reject(new Error("Resposta de m\u00eddia de outra conversa."));
      else if (event.data.error) pending.reject(new Error(event.data.error));
      else pending.resolve(event.data);
      return;
    }

    if (event.data.action === "resolve-dom-message-ids-result") {
      const pending = inlineResolutionRequests.get(event.data.requestId);
      if (!pending) return;
      clearTimeout(pending.timeout);
      inlineResolutionRequests.delete(event.data.requestId);
      if (pending.epoch !== chatEpoch) return;
      for (const mapping of Array.isArray(event.data.mappings) ? event.data.mappings : []) {
        const row = pending.rows.find((entry) => entry.domId === mapping.domId);
        if (row?.candidates.includes(mapping.fullId) && queueItems.has(mapping.fullId)) inlineAliases.set(mapping.domId, mapping.fullId);
      }
      scheduleInlineTranscriptions();
      return;
    }

    if (event.data.action === "request-progress") {
      const { requestId, message } = event.data;
      if (typeof message !== "string") return;
      if (requestId === historyRequest?.requestId) {
        clearTimeout(historyRequest.connectionTimeout);
        historyRequest.progress = message;
        document.querySelector("#wat-history-status").textContent = message;
      }
      if (requestId === conversationRequest?.requestId) {
        clearTimeout(conversationRequest.connectionTimeout);
        conversationRequest.progress = message;
        document.querySelector("#wat-export-status").textContent = `${message}\n${conversationMessages.size} mensagem(ns) j\u00e1 carregada(s).`;
      }
      return;
    }

    if (event.data.action === "bridge-status" || event.data.action === "ready") {
      clearTimeout(bridgeStatusTimeout);
      const ready = event.data.action === "ready" || event.data.ready;
      bridgeReady = Boolean(ready);
      document.querySelector("#wat-bridge-version").textContent = event.data.bridgeVersion || "Vers\u00e3o anterior; atualize a ponte";
      if (event.data.version) document.querySelector("#wat-wajs-version").textContent = event.data.version;
      document.querySelector("#wat-wa-status").textContent = ready ? `WhatsApp: ponte pronta${event.data.bridgeVersion ? ` (${event.data.bridgeVersion})` : " \u00b7 atualize o WA Bridge"}` : "WhatsApp: ponte ativa, aguardando o carregamento do WhatsApp\u2026";
      updateSystemIndicator();
    }

    if (event.data.action === "conversation-history-result") {
      acceptConversationPage(event.data);
      return;
    }

    if (event.data.action === "ready") {
      log("WA", `Bridge pronto (${event.data.version ?? "vers\u00e3o desconhecida"})`);
      return;
    }

    if (event.data.action === "new-audio") {
      enqueueAudio(event.data);
      void processQueue();
      return;
    }

    if (event.data.action === "history-result") {
      finishHistory(event.data);
      return;
    }

    if (event.data.action === "download-result") {
      const pending = pendingDownloads.get(event.data.requestId);
      if (!pending) return;
      clearTimeout(pending.timeout);
      pendingDownloads.delete(event.data.requestId);
      if (event.data.error) pending.reject(new Error(event.data.error));
      else if (typeof event.data.audioDataUrl === "string") {
        try {
          const match = /^data:([^,]*);base64,([A-Za-z0-9+/=]*)$/.exec(event.data.audioDataUrl);
          if (!match) throw new Error("O \u00e1udio recebido da ponte est\u00e1 inv\u00e1lido.");
          const bytes = Uint8Array.from(atob(match[2]), (char) => char.charCodeAt(0));
          pending.resolve(new Blob([bytes], { type: match[1] || "audio/ogg" }));
        } catch (error) {
          pending.reject(error);
        }
      } else pending.resolve(event.data.blob);
    }
  }

  document.addEventListener("wat-wa-response", (event) => {
    if (typeof event.detail !== "string") return;
    let data;
    try {
      data = JSON.parse(event.detail);
    } catch {
      return;
    }
    handleBridgeMessage({ data });
  });
  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    handleBridgeMessage(event);
  });

  sendBridgeRequest({ source: "wat-ui", action: "status", requestId: crypto.randomUUID() });
})();
