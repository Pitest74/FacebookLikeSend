/**
 * Service worker : relais entre la popup et le content script.
 *
 * Il conserve le dernier état connu pour que la popup, qui se ferme à chaque
 * clic en dehors, retrouve les compteurs à jour à sa réouverture.
 */

const FB_URL_PATTERN = /^https:\/\/(www|web)\.facebook\.com\//;

let lastStatus = null;

/**
 * Onglet Facebook à piloter : celui qu'on regarde, sinon le dernier consulté.
 * Prendre « le premier trouvé » lançait l'automatisation dans un vieil onglet
 * oublié, sans que rien ne bouge à l'écran.
 */
async function findFacebookTab() {
  const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (active && FB_URL_PATTERN.test(active.url || '')) return { tab: active };
  if (active && /^https:\/\/[^/]*\bfacebook\.com\//.test(active.url || '')) {
    return {
      error:
        'Cette adresse Facebook n’est pas prise en charge (Business Suite, version mobile…). Ouvre ta Page sur www.facebook.com puis relance.',
    };
  }

  const tabs = await chrome.tabs.query({
    url: ['https://www.facebook.com/*', 'https://web.facebook.com/*'],
  });
  tabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
  return tabs[0]
    ? { tab: tabs[0] }
    : { error: 'Aucun onglet Facebook ouvert. Ouvre ta Page Facebook puis relance.' };
}

/** Un onglet rechargé ou fermé n'a plus de session : son état n'est plus vrai. */
function oublierEtat(tabId) {
  if (lastStatus?.tabId === tabId) lastStatus = null;
}
chrome.tabs.onRemoved.addListener(oublierEtat);
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status === 'loading' && !info.url) oublierEtat(tabId);
});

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
  // Horloge des onglets en arrière-plan (voir keepalive.js).
  if (message?.type === 'FBAI_SLEEP') {
    setTimeout(() => sendResponse({ ok: true }), Math.min(25000, Math.max(0, message.ms || 0)));
    return true;
  }

  // Statut poussé par le content script : on le mémorise et on le relaie.
  if (message?.type === 'FBAI_STATUS') {
    lastStatus = { ...message.payload, tabId: sender.tab?.id ?? null, at: Date.now() };
    chrome.runtime.sendMessage({ type: 'FBAI_STATUS_BROADCAST', payload: lastStatus }).catch(() => {});
    return false;
  }

  // Commandes venues de la popup.
  if (['POPUP_START', 'POPUP_STOP', 'POPUP_PAUSE', 'POPUP_STATE', 'POPUP_DIAG', 'POPUP_CLOSE', 'POPUP_LOG', 'POPUP_CLEAR_LOG'].includes(message?.type)) {
    (async () => {
      const { tab, error } = await findFacebookTab();
      if (!tab) {
        sendResponse({ ok: false, error });
        return;
      }

      // Chrome peut décharger un onglet inactif pour économiser la mémoire.
      if (message.type === 'POPUP_START' && message.config?.continuerEnArrierePlan) {
        chrome.tabs.update(tab.id, { autoDiscardable: false }).catch(() => {});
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
