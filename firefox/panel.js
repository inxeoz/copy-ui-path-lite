(function () {
  'use strict';

  const api = typeof browser !== 'undefined' ? browser : chrome;
  const BINARY_TYPES = /^(?:image\/(?!svg\+xml)|audio\/|video\/|font\/|application\/(?:pdf|octet-stream))/i;
  const MAX_ENTRIES = 500;

  const requestsEl = document.getElementById('requests');
  const summaryEl = document.getElementById('summary');
  const detailEl = document.getElementById('detail-body');
  const searchEl = document.getElementById('search');
  const methodEl = document.getElementById('method');
  const clearBtn = document.getElementById('clear');
  const statusEl = document.getElementById('status');
  const menuEl = document.getElementById('menu');
  const copyBtn = document.getElementById('copy');
  const menuCopyBtn = document.getElementById('menu-copy');

  const entries = [];
  const bodyCache = new Map();
  const settledCache = new WeakSet();
  let selected = null;
  let pinned = false;
  let activeTab = 'headers';
  let filterText = '';
  let filterMethod = 'ALL';
  let statusTimer = null;
  let renderQueued = false;
  let lastDetailKey = '';

  function setStatus(text) {
    statusEl.textContent = text;
    clearTimeout(statusTimer);
    if (text) {
      statusTimer = setTimeout(function () {
        if (statusEl.textContent === text) statusEl.textContent = '';
      }, 1500);
    }
  }

  function scheduleRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(function () {
      renderQueued = false;
      render();
    });
  }

  function addEntry(entry) {
    const url = String((entry.request && entry.request.url) || '');
    if (!/^https?:\/\//i.test(url)) return;
    entries.push(entry);
    let removed = null;
    if (entries.length > MAX_ENTRIES) removed = entries.shift();
    if (selected === removed) {
      selected = null;
      pinned = false;
    }
    const previous = selected;
    if (!pinned || !selected) selected = entry;
    if (filterText || filterMethod !== 'ALL') {
      scheduleRender();
      return;
    }
    const first = requestsEl.firstChild;
    if (first && first.classList && first.classList.contains('empty-row')) requestsEl.replaceChildren();
    else if (removed && first) requestsEl.removeChild(first);
    if (previous && previous !== selected) {
      Array.from(requestsEl.children).forEach(function (child) {
        if (child._curlEntry === previous) child.classList.remove('selected');
      });
    }
    requestsEl.appendChild(createRow(entry));
    renderDetails();
  }

  function displayPath(entry) {
    if (entry._curlPath !== undefined) return entry._curlPath;
    const url = String((entry.request && entry.request.url) || '');
    try {
      const u = new URL(url);
      entry._curlPath = u.pathname + u.search;
    } catch (e) {
      entry._curlPath = url;
    }
    return entry._curlPath;
  }

  function matches(entry) {
    const method = String(entry.request.method || 'GET').toUpperCase();
    if (filterMethod !== 'ALL' && method !== filterMethod) return false;
    if (!filterText) return true;
    const status = (entry.response && entry.response.status) || '-';
    return [method, String(status), entry.request.url].join(' ').toLowerCase().includes(filterText);
  }

  function rowText(entry) {
    const method = String(entry.request.method || 'GET').toUpperCase();
    const status = (entry.response && entry.response.status) || '-';
    const time = typeof entry.time === 'number' ? '  ' + Math.round(entry.time) + ' ms' : '';
    return method + '  ' + status + '  ' + displayPath(entry) + time;
  }

  function createRow(entry) {
    const row = document.createElement('div');
    row.className = 'request-row' + (entry === selected ? ' selected' : '');
    row._curlEntry = entry;
    row.tabIndex = 0;
    row.setAttribute('role', 'option');
    row.textContent = rowText(entry);
    row.addEventListener('click', function () { select(entry); });
    row.addEventListener('dblclick', function () { select(entry); copySelected(); });
    row.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        select(entry);
      }
    });
    row.addEventListener('contextmenu', function (e) {
      e.preventDefault();
      select(entry);
      showMenu(e.clientX, e.clientY);
    });
    return row;
  }

  function render() {
    requestsEl.replaceChildren();
    const visible = entries.filter(matches);
    if (!visible.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-row';
      empty.textContent = entries.length ? 'No matching requests' : 'No requests captured yet';
      requestsEl.appendChild(empty);
      renderDetails();
      return;
    }
    visible.forEach(function (entry) { requestsEl.appendChild(createRow(entry)); });
    renderDetails();
  }

  function select(entry) {
    selected = entry;
    pinned = true;
    responseBody(entry).catch(function () {});
    scheduleRender();
  }

  function headersText(headers) {
    return (headers || []).map(function (h) { return String(h.name) + ': ' + String(h.value); });
  }

  function formatHeaders(entry) {
    const lines = [
      'URL: ' + entry.request.url,
      'Method: ' + String(entry.request.method || 'GET').toUpperCase(),
      'Status: ' + ((entry.response && entry.response.status) || '-'),
      'Time: ' + (typeof entry.time === 'number' ? Math.round(entry.time) + ' ms' : '-'),
      '',
      'Request headers',
      ...headersText(entry.request.headers),
      '',
      'Response headers',
      ...headersText((entry.response && entry.response.headers) || [])
    ];
    return lines.join('\n');
  }

  function formatRequest(entry) {
    const post = entry.request.postData && entry.request.postData.text;
    return String(entry.request.method || 'GET').toUpperCase() + ' ' + entry.request.url + '\n\n' +
      (post ? formatBody(post) : '[No Request Body]');
  }

  function renderDetails() {
    const detailKey = (selected ? entries.indexOf(selected) : -1) + ':' + activeTab;
    if (detailKey === lastDetailKey) return;
    lastDetailKey = detailKey;
    if (!selected) {
      summaryEl.textContent = 'Select a request';
      detailEl.textContent = 'Select a request to inspect it.';
      return;
    }
    const entry = selected;
    summaryEl.textContent = rowText(entry) + '\n' + entry.request.url;
    if (activeTab === 'headers') {
      detailEl.textContent = formatHeaders(entry);
    } else if (activeTab === 'request') {
      detailEl.textContent = displayText(formatRequest(entry));
    } else {
      detailEl.textContent = 'Loading…';
      responseBody(entry).then(function (text) {
        if (selected === entry && activeTab === 'response') detailEl.textContent = displayText(text);
      }).catch(function () {
        if (selected === entry && activeTab === 'response') detailEl.textContent = '[Response unavailable]';
      });
    }
  }

  function quote(value) {
    return "'" + String(value).replace(/'/g, "'\\''") + "'";
  }

  function buildCurl(entry) {
    const parts = ['curl -X ' + String(entry.request.method || 'GET').toUpperCase() + ' ' + quote(entry.request.url)];
    const headers = entry.request.headers || [];
    headers.forEach(function (h) {
      const name = String(h.name || '');
      if (name.charAt(0) === ':') return;
      parts.push('  -H ' + quote(name + ': ' + String(h.value || '')));
    });
    const post = entry.request.postData && entry.request.postData.text;
    if (post !== undefined && post !== null && post !== '') {
      parts.push('  --data-raw ' + quote(post));
    }
    return parts.join(' \\\n');
  }

  function getContent(entry) {
    const harEncoding = String(((entry.response && entry.response.content) || {}).encoding || '').toLowerCase();
    return new Promise(function (resolve) {
      let settled = false;
      function finish(body, second) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const encoding = String(second || '').toLowerCase() === 'base64' ? 'base64' : harEncoding;
        resolve({ body: body || '', encoding: encoding });
      }
      const timer = setTimeout(function () { finish('', ''); }, 8000);
      try {
        const result = entry.getContent();
        if (result && typeof result.then === 'function') {
          result.then(function (data) {
            if (Array.isArray(data)) finish(data[0] || '', data[1]);
            else finish((data && (data.content || data.body)) || '', (data && data.encoding) || '');
          }).catch(function () { finish('', ''); });
          return;
        }
        if (result === undefined) {
          entry.getContent(finish);
          return;
        }
        finish(result, '');
      } catch (e) {
        try { entry.getContent(finish); } catch (e2) { finish('', ''); }
      }
    });
  }

  function byteLength(base64) {
    const clean = String(base64).replace(/\s/g, '');
    const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
    return Math.max(0, Math.floor(clean.length * 3 / 4) - padding);
  }

  function formatBody(text) {
    const first = String(text).trimStart().charAt(0);
    if (first !== '{' && first !== '[') return text;
    try {
      return JSON.stringify(JSON.parse(text), null, 2);
    } catch (e) {
      return text;
    }
  }

  const MAX_DISPLAY_CHARS = 200000;

  function displayText(text) {
    return text.length > MAX_DISPLAY_CHARS
      ? text.slice(0, MAX_DISPLAY_CHARS) + '\n[Truncated for display; copy includes the full response]'
      : text;
  }

  const MAX_CACHE_ENTRIES = 5;

  function responseBody(entry) {
    if (!bodyCache.has(entry)) {
      const pending = computeResponseBody(entry).then(function (text) {
        settledCache.add(entry);
        return text;
      }, function (err) {
        settledCache.add(entry);
        throw err;
      });
      bodyCache.set(entry, pending);
      if (bodyCache.size > MAX_CACHE_ENTRIES) {
        for (const key of bodyCache.keys()) {
          if (settledCache.has(key)) {
            bodyCache.delete(key);
            break;
          }
        }
      }
    }
    return bodyCache.get(entry);
  }

  async function computeResponseBody(entry) {
    const data = await getContent(entry);
    const mime = String(((entry.response && entry.response.content) || {}).mimeType || '').toLowerCase();
    const status = (entry.response && entry.response.status) || 0;
    if (!data.body && (status === 204 || status === 205 || status === 304 || status === 0)) {
      return '[No Response Body]';
    }
    if (BINARY_TYPES.test(mime)) {
      const size = data.encoding === 'base64'
        ? byteLength(data.body)
        : ((((entry.response && entry.response.content) || {}).size) || data.body.length);
      return '[Binary content omitted: ' + (mime || 'unknown type') + ', ' + size + ' bytes]';
    }
    if (data.encoding === 'base64') {
      try {
        const raw = atob(String(data.body).replace(/\s/g, ''));
        const bytes = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
        return formatBody(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      } catch (e) {
        return '[Binary content omitted: ' + (mime || 'unknown type') + ', ' + byteLength(data.body) + ' bytes]';
      }
    }
    return data.body ? formatBody(data.body) : '[No Response Body]';
  }

  async function copySelected() {
    if (!selected) {
      setStatus('No request captured');
      return;
    }
    try {
      const output = buildCurl(selected) + '\n\n# response\n\n' + await responseBody(selected) + '\n';
      await writeClipboard(output);
      setStatus('Copied!');
    } catch (e) {
      setStatus('Copy failed');
    }
  }

  async function writeClipboard(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return;
      }
    } catch (e) { /* use fallback below */ }
    const field = document.createElement('textarea');
    field.value = text;
    field.setAttribute('readonly', '');
    field.style.position = 'fixed';
    field.style.top = '-1000px';
    document.body.appendChild(field);
    field.focus();
    field.select();
    let copied = false;
    try { copied = document.execCommand('copy'); } catch (e) { copied = false; }
    document.body.removeChild(field);
    if (!copied) throw new Error('clipboard unavailable');
  }

  function hideMenu() { menuEl.hidden = true; }

  function showMenu(x, y) {
    menuEl.hidden = false;
    menuEl.style.left = Math.max(0, Math.min(x, window.innerWidth - 200)) + 'px';
    menuEl.style.top = Math.max(0, Math.min(y, window.innerHeight - 44)) + 'px';
  }

  api.devtools.network.onRequestFinished.addListener(addEntry);

  copyBtn.addEventListener('click', function () { hideMenu(); copySelected(); });
  menuCopyBtn.addEventListener('click', function () { hideMenu(); copySelected(); });
  searchEl.addEventListener('input', function () {
    filterText = searchEl.value.trim().toLowerCase();
    scheduleRender();
  });
  methodEl.addEventListener('change', function () {
    filterMethod = methodEl.value;
    scheduleRender();
  });
  clearBtn.addEventListener('click', function () {
    entries.length = 0;
    selected = null;
    pinned = false;
    bodyCache.clear();
    scheduleRender();
    setStatus('Cleared');
  });
  document.querySelectorAll('.tab').forEach(function (tab) {
    tab.addEventListener('click', function () {
      activeTab = tab.dataset.tab;
      document.querySelectorAll('.tab').forEach(function (t) { t.classList.toggle('active', t === tab); });
      renderDetails();
    });
  });
  document.addEventListener('click', function (e) {
    if (!menuEl.contains(e.target)) hideMenu();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') hideMenu();
  });

  render();
})();
