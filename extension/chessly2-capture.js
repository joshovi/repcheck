// Content-Script (MAIN-World, document_start) auf chessly.com (Chessly 2.0, v1.81.0): schneidet die Antworten mit, die die
// Seite beim Öffnen eines Kurses bzw. einer Study selbst lädt — Kursverzeichnis (cag.chessly.com/beta/openings/courses),
// Kurs-Metadaten und -Struktur (…/courses/<kurs>, …/<kurs>/tree), Züge und Kommentare einer Study (…/studies/<id>/moves,
// …/comments) und den Zugang (…/users/current/access) — und reicht den ANTWORT-Text per postMessage an die isolierte Welt
// (chessly2-activity.js) weiter. Beobachtet werden fetch und XMLHttpRequest, nur GET; keine Header, keine Cookies, kein
// Request-Rumpf, kein eigener Abruf, nichts wird verändert. Jeder globale Name hier ist für die Seite sichtbar → alles in der
// IIFE, ein einziges Merkzeichen.
(function () {
  'use strict';
  if (window.__repcheckChessly2Capture) return;
  try { Object.defineProperty(window, '__repcheckChessly2Capture', { value: true }); } catch (e) { return; }

  const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
  const RELEVANT = new RegExp('^https://cag\\.chessly\\.com/beta/(?:openings/courses(?:/' + UUID + '(?:/tree)?'
    + '|/studies/' + UUID + '/(?:moves|comments))?|users/current/access'
    // Nicht-Eröffnungskurse (v1.82.0): Verzeichnis, Kurs, Kapitel, Lektionslisten, Lektionen.
    + '|legacy/courses(?:/' + UUID + '(?:/chapters)?|/chapters/' + UUID + '/lessons|/lessons/' + UUID + ')?)/?(?:[?#]|$)');
  const MAX_TEXT = 8 * 1024 * 1024;

  function absolut(u) {
    try { return new URL(String(u), location.href).href; } catch (e) { return ''; }
  }

  function weiter(url, text) {
    try {
      if (typeof text !== 'string' || !text || text.length > MAX_TEXT) return;
      window.postMessage({ __repcheck: 'chessly2-capture', url: String(url), body: text }, location.origin);
    } catch (e) { /* nie die Seite stören */ }
  }

  // ---- XMLHttpRequest ----
  const XHR = window.XMLHttpRequest;
  if (XHR && XHR.prototype) {
    const urls = new WeakMap();
    const origOpen = XHR.prototype.open;
    const origSend = XHR.prototype.send;
    try {
      XHR.prototype.open = function (method, url) {
        try {
          const abs = absolut(url);
          if (String(method || 'GET').toUpperCase() === 'GET' && RELEVANT.test(abs)) urls.set(this, abs);
          else urls.delete(this);
        } catch (e) { /* egal */ }
        return origOpen.apply(this, arguments);
      };
      XHR.prototype.send = function () {
        try {
          const url = urls.get(this);
          if (url) {
            const xhr = this;
            xhr.addEventListener('load', function () {
              try {
                if (xhr.status < 200 || xhr.status >= 300) return;
                const typ = xhr.responseType;
                if (typ === '' || typ === 'text') weiter(url, xhr.responseText);
                else if (typ === 'json' && xhr.response != null) weiter(url, JSON.stringify(xhr.response));
              } catch (e) { /* egal */ }
            });
          }
        } catch (e) { /* egal */ }
        return origSend.apply(this, arguments);
      };
      for (const [f, o] of [[XHR.prototype.open, origOpen], [XHR.prototype.send, origSend]]) {
        try { f.toString = function () { return o.toString(); }; } catch (e) { /* egal */ }
      }
    } catch (e) { /* egal */ }
  }

  // ---- fetch ----
  const orig = window.fetch;
  if (typeof orig === 'function') {
    const wrapped = function (input) {
      const p = orig.apply(this, arguments);
      try {
        const url = absolut(typeof input === 'string' ? input : (input && input.url) || '');
        const method = (arguments[1] && arguments[1].method) || (input && input.method) || 'GET';
        if (String(method).toUpperCase() === 'GET' && RELEVANT.test(url)) {
          p.then((res) => {
            try {
              if (!res || !res.ok) return;
              res.clone().text().then((text) => weiter(url, text), () => {});
            } catch (e) { /* egal */ }
          }, () => {});
        }
      } catch (e) { /* egal */ }
      return p;
    };
    try {
      Object.defineProperty(wrapped, 'name', { value: 'fetch' });
      wrapped.toString = function () { return orig.toString(); };
    } catch (e) { /* egal */ }
    window.fetch = wrapped;
  }
})();
