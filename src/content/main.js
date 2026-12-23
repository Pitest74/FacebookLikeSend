/**
 * Point d'entrée du content script : relie le moteur à la popup via le
 * service worker, et restaure le HUD si une session est déjà en cours.
 */
(() => {
  const engine = FBAI.engine;

  /** Remonte chaque changement d'état au service worker (qui alimente la popup). */
  engine.onUpdate((snapshot) => {
    try {
      chrome.runtime.sendMessage({ type: 'FBAI_STATUS', payload: snapshot }).catch(() => {});
    } catch (_) {
      /* le service worker peut être endormi : sans conséquence */
    }
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    switch (message?.type) {
      case 'FBAI_PING':
        sendResponse({ ok: true, state: engine.snapshot() });
        return false;

      case 'FBAI_START':
        // On répond sans attendre la fin : la boucle peut durer plusieurs minutes.
        engine.run(message.config || {});
        sendResponse({ ok: true, started: true, state: engine.snapshot() });
        return false;

      case 'FBAI_STOP':
        engine.stop('Arrêt demandé depuis la popup.');
        sendResponse({ ok: true });
        return false;

      case 'FBAI_PAUSE':
        engine.togglePause();
        sendResponse({ ok: true, state: engine.snapshot() });
        return false;

      case 'FBAI_CLOSE':
        engine.shutdown('Fermé depuis la popup.');
        sendResponse({ ok: true });
        return false;

      case 'FBAI_LOG':
        FBAI.store.getLog().then((journal) => sendResponse({ ok: true, journal }));
        return true; // réponse asynchrone

      case 'FBAI_CLEAR_LOG':
        FBAI.store.clearLog().then(() => sendResponse({ ok: true }));
        return true;

      case 'FBAI_DIAG':
        sendResponse({ ok: true, report: FBAI.diag.run() });
        return false;

      case 'FBAI_STATE':
        sendResponse({ ok: true, state: engine.snapshot() });
        return false;

      default:
        return false;
    }
  });
})();
