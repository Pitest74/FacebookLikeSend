/**
 * Mémoire persistante : personnes déjà invitées et quota journalier.
 * Sert à ne pas réinviter les mêmes profils d'une session à l'autre et à
 * respecter un plafond quotidien même si l'extension est relancée plusieurs fois.
 */
window.FBAI = window.FBAI || {};

FBAI.store = (() => {
  const INVITED_KEY = 'invitedProfiles';
  const DAILY_KEY = 'dailyCounter';
  const MAX_REMEMBERED = 20000;

  const today = () => new Date().toISOString().slice(0, 10);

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

  /** Compteur du jour (remis à zéro automatiquement au changement de date). */
  async function getDailyCount() {
    const data = await chrome.storage.local.get(DAILY_KEY);
    const counter = data[DAILY_KEY];
    if (!counter || counter.date !== today()) return 0;
    return counter.count || 0;
  }

  async function bumpDailyCount(delta = 1) {
    const current = await getDailyCount();
    const next = current + delta;
    await chrome.storage.local.set({ [DAILY_KEY]: { date: today(), count: next } });
    return next;
  }

  return { getInvited, addInvited, clearInvited, getDailyCount, bumpDailyCount };
})();
