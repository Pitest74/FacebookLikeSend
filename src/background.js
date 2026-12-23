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
  relacherOnglet(tabId);
}

/**
 * Garde l'onglet « affiché » quand on le quitte ou qu'on réduit la fenêtre.
 *
 * Chrome cesse de dessiner un onglet masqué, et Facebook n'y charge alors plus
 * rien. Un onglet capturé, lui, continue d'être dessiné. L'image arrive dans un
 * document invisible de l'extension, qui ne l'enregistre ni ne l'envoie.
 *
 * Chrome ne l'accorde qu'à l'onglet où l'on vient d'ouvrir la popup. Sinon,
 * renvoie la raison : le moteur continue avec la seule horloge de secours.
 */
async function garderAffiche(tabId, lancement) {
  try {
    const { ongletCapture } = await chrome.storage.session.get('ongletCapture');
    if (ongletCapture === tabId && (await chrome.offscreen.hasDocument())) {
      await chrome.storage.session.set({ lancement }); // déjà capturé : on garde
      return true;
    }
    await relacherOnglet();
    const id = await identifiantDeCapture(tabId);
    await chrome.offscreen.createDocument({
      url: 'src/offscreen/offscreen.html',
      reasons: ['USER_MEDIA'],
      justification: 'Garder l’onglet Facebook actif pendant que l’on travaille ailleurs.',
    });
    await chrome.storage.session.set({ ongletCapture: tabId, lancement });
    const r = await chrome.runtime.sendMessage({ type: 'FBAI_CAPTURE', id });
    if (!r?.ok) throw new Error(r?.error || 'capture refusée');
    return true;
  } catch (err) {
    await relacherOnglet();
    return err.message;
  }
}

/** Chrome met un instant à libérer une capture qui vient de s'arrêter. */
async function identifiantDeCapture(tabId) {
  for (let essai = 1; ; essai += 1) {
    try {
      return await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
    } catch (err) {
      if (essai >= 10 || !/active stream/i.test(err.message)) throw err;
      await new Promise((r) => setTimeout(r, 300));
    }
  }
}

/** Arrête la capture ; avec un identifiant, seulement si c'est cet onglet. */
async function relacherOnglet(tabId) {
  const { ongletCapture } = await chrome.storage.session.get('ongletCapture');
  if (tabId !== undefined && ongletCapture !== tabId) return;
  await chrome.storage.session.remove('ongletCapture');
  await chrome.offscreen.closeDocument().catch(() => {});
}

/** Lance le moteur dans l'onglet, en le gardant actif si c'est demandé. */
async function demarrer(tabId, config) {
  let ongletGarde = false;
  const lancement = Date.now();
  if (config?.continuerEnArrierePlan) {
    // Chrome peut décharger un onglet inactif pour économiser la mémoire.
    chrome.tabs.update(tabId, { autoDiscardable: false }).catch(() => {});
    ongletGarde = await garderAffiche(tabId, lancement);
  }
  return sendToTab(tabId, { type: 'FBAI_START', config: { ...config, ongletGarde, lancement } });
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
    if (message.payload?.running === false && sender.tab) {
      // Relancer aussitôt après un arrêt : la fin de l'ancien lancement ne doit
      // pas couper la capture du nouveau.
      chrome.storage.session.get('lancement').then(({ lancement }) => {
        if (message.payload.config?.lancement === lancement) relacherOnglet(sender.tab.id);
      });
    }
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

      const relay = {
        POPUP_STOP: { type: 'FBAI_STOP' },
        POPUP_PAUSE: { type: 'FBAI_PAUSE' },
        POPUP_STATE: { type: 'FBAI_STATE' },
        POPUP_DIAG: { type: 'FBAI_DIAG' },
        POPUP_CLOSE: { type: 'FBAI_CLOSE' },
        POPUP_LOG: { type: 'FBAI_LOG' },
        POPUP_CLEAR_LOG: { type: 'FBAI_CLEAR_LOG' },
      }[message.type];

      try {
        const response =
          message.type === 'POPUP_START'
            ? await demarrer(tab.id, message.config)
            : await sendToTab(tab.id, relay);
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
