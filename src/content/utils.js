/**
 * Utilitaires génériques (temporisation, hasard, texte).
 * Tous les fichiers de content script partagent le même contexte isolé :
 * on accroche donc tout sur window.FBAI pour éviter les collisions.
 */
window.FBAI = window.FBAI || {};

FBAI.utils = (() => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /** Entier aléatoire dans [min, max] — sert à casser la régularité des clics. */
  const randInt = (min, max) => Math.floor(min + Math.random() * (max - min + 1));

  /** Attente aléatoire, avec un léger jitter supplémentaire. */
  const humanPause = (min, max) => sleep(randInt(min, max));

  /**
   * Attend qu'une condition soit vraie. Renvoie la valeur retournée par `fn`
   * (donc utilisable pour attendre l'apparition d'un élément) ou null si timeout.
   */
  async function waitFor(fn, { timeout = 10000, interval = 200 } = {}) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      let value;
      try {
        value = fn();
      } catch (_) {
        value = null;
      }
      if (value) return value;
      await sleep(interval);
    }
    return null;
  }

  /** Texte visible normalisé : minuscules, espaces compactés. Les accents sont CONSERVÉS. */
  function text(el) {
    if (!el) return '';
    return (el.innerText || el.textContent || '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  /** Version sans accents — à n'utiliser QUE là où « invité » vs « invite » n'est pas en jeu. */
  function deburr(s) {
    return (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  /** Un élément est-il réellement affiché et cliquable ? */
  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return false;
    const style = window.getComputedStyle(el);
    if (style.visibility === 'hidden' || style.display === 'none' || style.opacity === '0') {
      return false;
    }
    return true;
  }

  /**
   * Clic « réaliste » : Facebook écoute pointerdown/mouseup autant que click.
   * On envoie donc la séquence complète, sinon certains boutons ne réagissent pas.
   */
  function realClick(el) {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const base = { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y };

    try {
      el.dispatchEvent(new PointerEvent('pointerover', base));
      el.dispatchEvent(new MouseEvent('mouseover', base));
      el.dispatchEvent(new PointerEvent('pointerdown', { ...base, button: 0 }));
      el.dispatchEvent(new MouseEvent('mousedown', { ...base, button: 0 }));
      el.dispatchEvent(new PointerEvent('pointerup', { ...base, button: 0 }));
      el.dispatchEvent(new MouseEvent('mouseup', { ...base, button: 0 }));
      el.dispatchEvent(new MouseEvent('click', { ...base, button: 0 }));
    } catch (_) {
      el.click();
    }
    return true;
  }

  /** Survol seul — utilisé pour faire apparaître les cartes de profil des commentateurs. */
  function hover(el) {
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const base = {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    };
    el.dispatchEvent(new PointerEvent('pointerover', base));
    el.dispatchEvent(new MouseEvent('mouseover', base));
    el.dispatchEvent(new MouseEvent('mousemove', base));
  }

  /** Identifiant stable d'un profil à partir d'un lien Facebook. */
  function profileIdFromHref(href) {
    if (!href) return null;
    try {
      const url = new URL(href, location.origin);
      const id = url.searchParams.get('id');
      if (id) return `id:${id}`;
      const seg = url.pathname.split('/').filter(Boolean)[0];
      if (!seg) return null;
      if (['photo', 'photo.php', 'permalink.php', 'groups', 'watch', 'events'].includes(seg)) {
        return null;
      }
      return `u:${decodeURIComponent(seg)}`;
    } catch (_) {
      return null;
    }
  }

  return {
    sleep,
    randInt,
    humanPause,
    waitFor,
    text,
    deburr,
    isVisible,
    realClick,
    hover,
    profileIdFromHref,
  };
})();
