// Content-Script (MAIN-World, document_start) auf www.chess.com/courses/*: schneidet die Antworten der beiden Kurs-RPCs
// mit, die die Seite beim Öffnen einer Variante selbst abruft (GetCourseLearningSession = Kursstruktur,
// GetCourseTrainingForLearning = eine Variante mit Zügen und Kommentaren), und reicht den ANTWORT-Text per postMessage
// an die isolierte Welt (chesscom-course-activity.js) weiter. Keine Header, kein Token, kein Request-Rumpf — nur die
// Antwort und die Adresse. Kein eigener Abruf, nichts wird verändert: der fetch der Seite läuft unverändert durch.
// Seit v1.77.0. Jeder globale Name hier ist für die Seite sichtbar → alles in der IIFE, ein einziges Merkzeichen.
(function () {
  'use strict';
  if (window.__repcheckChesscomCapture) return;
  try { Object.defineProperty(window, '__repcheckChesscomCapture', { value: true }); } catch (e) { return; }

  const PFAD = '/service/courses/rpc/chesscom.courses.v1.CoursesTrainingService/';
  const RELEVANT = /\/(GetCourseLearningSession|GetCourseTrainingForLearning)(?:[?#]|$)/;
  const MAX_TEXT = 8 * 1024 * 1024;
  const orig = window.fetch;
  if (typeof orig !== 'function') return;

  function adresse(input) {
    try {
      if (typeof input === 'string') return input;
      if (input && typeof input.url === 'string') return input.url;
      return String(input);
    } catch (e) { return ''; }
  }

  function weiter(url, text) {
    try {
      if (typeof text !== 'string' || !text || text.length > MAX_TEXT) return;
      window.postMessage({ __repcheck: 'chesscom-course-capture', url: String(url), body: text }, location.origin);
    } catch (e) { /* nie die Seite stören */ }
  }

  const wrapped = function (input, init) {
    const p = orig.apply(this, arguments);
    try {
      const url = adresse(input);
      if (url.indexOf(PFAD) >= 0 && RELEVANT.test(url)) {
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
})();
