/**
 * Service worker : relais entre la popup et le content script.
 *
 * Il conserve le dernier état connu pour que la popup, qui se ferme à chaque
 * clic en dehors, retrouve les compteurs à jour à sa réouverture.
 */

const FB_URL_PATTERN = /^https:\/\/(www|web)\.facebook\.com\//;

let lastStatus = null;

/** Onglet Facebook actif de la fenêtre courante. */
async function findFacebookTab() {
  const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (active && FB_URL_PATTERN.test(active.url || '')) return active;

  const tabs = await chrome.tabs.query({ url: ['https://www.facebook.com/*', 'https://web.facebook.com/*'] });
  return tabs[0] || null;
}

/**
 * Envoie un message au content script, en le réinjectant s'il n'est pas là.
 * Cas typique : l'extension vient d'être installée et l'onglet Facebook était
 * déjà ouvert, donc aucun content script n'y tourne encore.
 */
async function sendToTab(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch (_) {
    await chrome.scripting.insertCSS({ target: { tabId }, files: ['src/content/hud.css'] });
    await chrome.scripting.executeScript({
      target: { tabId },
      files: [
        'src/content/utils.js',
        'src/content/keepalive.js',
        'src/content/human.js',
        'src/content/i18n.js',
        'src/content/dom.js',
        'src/content/store.js',
        'src/content/hud.js',
        'src/content/diag.js',
        'src/content/engine.js',
        'src/content/main.js',
      ],
    });
    return chrome.tabs.sendMessage(tabId, message);
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Statut poussé par le content script : on le mémorise et on le relaie.
  if (message?.type === 'FBAI_STATUS') {
    lastStatus = { ...message.payload, tabId: sender.tab?.id ?? null, at: Date.now() };
    chrome.runtime.sendMessage({ type: 'FBAI_STATUS_BROADCAST', payload: lastStatus }).catch(() => {});
    return false;
  }

  // Commandes venues de la popup.
  if (['POPUP_START', 'POPUP_STOP', 'POPUP_PAUSE', 'POPUP_STATE', 'POPUP_DIAG', 'POPUP_CLOSE', 'POPUP_LOG', 'POPUP_CLEAR_LOG'].includes(message?.type)) {
    (async () => {
      const tab = await findFacebookTab();
      if (!tab) {
        sendResponse({
          ok: false,
          error: 'Aucun onglet Facebook ouvert. Ouvre ta Page Facebook puis relance.',
        });
        return;
      }

      const relay = {
        POPUP_START: { type: 'FBAI_START', config: message.config },
        POPUP_STOP: { type: 'FBAI_STOP' },
        POPUP_PAUSE: { type: 'FBAI_PAUSE' },
        POPUP_STATE: { type: 'FBAI_STATE' },
        POPUP_DIAG: { type: 'FBAI_DIAG' },
        POPUP_CLOSE: { type: 'FBAI_CLOSE' },
        POPUP_LOG: { type: 'FBAI_LOG' },
        POPUP_CLEAR_LOG: { type: 'FBAI_CLEAR_LOG' },
      }[message.type];

      try {
        const response = await sendToTab(tab.id, relay);
        sendResponse({ ok: true, response, lastStatus });
      } catch (err) {
        sendResponse({
          ok: false,
          error: `Impossible de contacter la page (${err.message}). Recharge l’onglet Facebook.`,
        });
      }
    })();
    return true; // réponse asynchrone
  }

  if (message?.type === 'POPUP_LAST_STATUS') {
    sendResponse({ ok: true, lastStatus });
    return false;
  }

  return false;
});
