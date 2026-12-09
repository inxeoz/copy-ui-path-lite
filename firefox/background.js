console.log('[copy-ui-path-lite] background loaded');

var NATIVE_HOST = 'com_copy_ui_path_lite';
var SERVER_URL = 'http://127.0.0.1:18765/save';

function saveViaServer(dataUrl) {
  return fetch(SERVER_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dataUrl: dataUrl })
  }).then(function (res) { return res.json(); })
    .then(function (res) { return { path: res && res.path ? res.path : null, error: res && res.error ? res.error : null }; })
    .catch(function (err) { return { path: null, error: String(err && err.message || err) }; });
}

browser.runtime.onMessage.addListener(function (msg, sender) {
  if (!msg || msg.action !== 'ctp-capture-visible') return;
  var opts = { format: 'png' };
  try {
    return browser.tabs.captureVisibleTab(browser.windows.WINDOW_ID_CURRENT, opts)
      .then(function (dataUrl) { return { dataUrl: dataUrl }; })
      .catch(function (err) { return { dataUrl: null, error: String(err && err.message || err) }; });
  } catch (e) {
    return browser.tabs.captureVisibleTab(opts)
      .then(function (dataUrl) { return { dataUrl: dataUrl }; })
      .catch(function (err) { return { dataUrl: null, error: String(err && err.message || err) }; });
  }
});

browser.runtime.onMessage.addListener(function (msg) {
  if (!msg || msg.action !== 'ctp-save-image') return;
  return browser.runtime.sendNativeMessage(NATIVE_HOST, { action: 'save-image', dataUrl: msg.dataUrl })
    .then(function (res) {
      if (res && res.path) return { path: res.path, error: null };
      return saveViaServer(msg.dataUrl);
    })
    .catch(function () { return saveViaServer(msg.dataUrl); });
});

// ── Inject picker into a tab ──────────────────────────────────────

function injectPicker(tabId) {
  console.log('[copy-ui-path-lite] injecting picker into tab', tabId);
  browser.tabs.executeScript(tabId, { file: 'picker.js' })
    .then(function () { console.log('[copy-ui-path-lite] picker injected OK'); })
    .catch(function (err) { console.error('[copy-ui-path-lite] injection failed:', err.message); });
}

// ── Icon click ────────────────────────────────────────────────────

if (browser && browser.browserAction && browser.browserAction.onClicked) {
  browser.browserAction.onClicked.addListener(function (tab) { injectPicker(tab.id); });
}

// ── Keyboard shortcut (Ctrl+Shift+X) ─────────────────────────────

if (browser && browser.commands && browser.commands.onCommand) {
  browser.commands.onCommand.addListener(function (command) {
    console.log('[copy-ui-path-lite] command received:', command);
    if (command === 'pick-element') {
      browser.tabs.query({ active: true, currentWindow: true }).then(function (tabs) {
        if (tabs[0]) injectPicker(tabs[0].id);
      });
    }
  });
}

// ── Right-click context menu ──────────────────────────────────────

if (browser && browser.contextMenus) {
  function createContextMenus() {
    try {
      browser.contextMenus.removeAll(function () {
        browser.contextMenus.create({ id: 'copy-path-lite', title: 'Copy Path', contexts: ['all'] }, function () {
          if (browser.runtime.lastError) { /* ignore */ }
        });
      });
    } catch (e) {}
  }
  browser.runtime.onInstalled.addListener(createContextMenus);
  createContextMenus();
  if (browser.contextMenus.onClicked) {
    browser.contextMenus.onClicked.addListener(function (info, tab) {
      if (info.menuItemId === 'copy-path-lite' && tab) {
        injectPicker(tab.id);
      }
    });
  }
}