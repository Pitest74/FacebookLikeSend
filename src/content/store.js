/**
 * Mémoire persistante : personnes déjà invitées et historique des envois.
 *
 * L'historique est une liste d'horodatages glissante sur 24 h. Elle permet de
 * calculer à tout moment le nombre d'invitations de la dernière heure et des
 * dernières 24 h — un plafond glissant est bien plus sûr qu'un compteur remis à
 * zéro à minuit, qui autoriserait deux pleins quotas à une heure d'intervalle.
 */
window.FBAI = window.FBAI || {};

FBAI.store = (() => {
  const LOG_KEY = 'runLog';
  const MAX_LOG = 600;
  const INVITED_KEY = 'invitedProfiles';
  const HISTORY_KEY = 'inviteHistory';
  const MAX_REMEMBERED = 20000;
  const DAY_MS = 24 * 60 * 60 * 1000;
  const HOUR_MS = 60 * 60 * 1000;

  /* --- Profils déjà invités ---------------------------------------- */

  async function getInvited() {
    const data = await chrome.storage.local.get(INVITED_KEY);
    return new Set(data[INVITED_KEY] || []);
  }

  async function addInvited(ids) {
    if (!ids || !ids.length) return;
    const set = await getInvited();
    ids.forEach((id) => id && set.add(id));
    let list = Array.from(set);
    if (list.length > MAX_REMEMBERED) list = list.slice(list.length - MAX_REMEMBERED);
    await chrome.storage.local.set({ [INVITED_KEY]: list });
  }

  async function clearInvited() {
    await chrome.storage.local.remove(INVITED_KEY);
  }

  /* --- Historique des envois --------------------------------------- */

  /** Horodatages des 24 dernières heures, les plus anciens élagués. */
  async function getHistory() {
    const data = await chrome.storage.local.get(HISTORY_KEY);
    const cutoff = Date.now() - DAY_MS;
    return (data[HISTORY_KEY] || []).filter((t) => t > cutoff);
  }

  async function recordInvite() {
    const history = await getHistory();
    history.push(Date.now());
    await chrome.storage.local.set({ [HISTORY_KEY]: history });
    return history;
  }

  const countSince = (history, ms) => {
    const cutoff = Date.now() - ms;
    return history.filter((t) => t > cutoff).length;
  };

  /** Nombre d'envois sur la dernière heure et les dernières 24 h. */
  async function getUsage() {
    const history = await getHistory();
    return {
      lastHour: countSince(history, HOUR_MS),
      lastDay: history.length,
      history,
    };
  }

  /**
   * Dans combien de temps le plafond horaire se libère-t-il ?
   * C'est l'instant où le (n - cap + 1)ᵉ envoi le plus ancien sort de la
   * fenêtre d'une heure. Renvoie 0 si le plafond n'est pas atteint.
   */
  function msUntilHourlySlot(history, cap) {
    const cutoff = Date.now() - HOUR_MS;
    const inWindow = history.filter((t) => t > cutoff).sort((a, b) => a - b);
    if (cap <= 0 || inWindow.length < cap) return 0;
    const releasing = inWindow[inWindow.length - cap];
    return Math.max(0, releasing + HOUR_MS - Date.now());
  }

  async function clearHistory() {
    await chrome.storage.local.remove(HISTORY_KEY);
  }

  /* --- Journal d'exécution ------------------------------------------ */

  /**
   * Journal persistant : il survit au rechargement de la page et à la
   * fermeture du navigateur. C'est lui qui permet de comprendre après coup
   * pourquoi une publication n'a rien donné, sans avoir à reproduire le cas.
   */
  let ecriture = Promise.resolve();

  /** Une écriture à la fois : deux ajouts simultanés s'écraseraient. */
  function appendLog(entree) {
    const ligne = { t: new Date().toISOString(), ...entree };
    const suivante = ecriture.then(async () => {
      const data = await chrome.storage.local.get(LOG_KEY);
      const journal = data[LOG_KEY] || [];
      journal.push(ligne);
      if (journal.length > MAX_LOG) journal.splice(0, journal.length - MAX_LOG);
      await chrome.storage.local.set({ [LOG_KEY]: journal });
    });
    ecriture = suivante.catch(() => {});
    return suivante;
  }

  async function getLog() {
    const data = await chrome.storage.local.get(LOG_KEY);
    return data[LOG_KEY] || [];
  }

  const clearLog = () => chrome.storage.local.remove(LOG_KEY);

  return {
    appendLog,
    getLog,
    clearLog,
    getInvited,
    addInvited,
    clearInvited,
    getHistory,
    recordInvite,
    getUsage,
    msUntilHourlySlot,
    clearHistory,
    HOUR_MS,
    DAY_MS,
  };
})();
