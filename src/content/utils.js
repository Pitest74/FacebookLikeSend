/**
 * Utilitaires génériques (temporisation, hasard, texte).
 * Tous les fichiers de content script partagent le même contexte isolé :
 * on accroche donc tout sur window.FBAI pour éviter les collisions.
 */
window.FBAI = window.FBAI || {};

FBAI.utils = (() => {
  /**
   * Attente de base. Quand le maintien en arrière-plan est actif, elle passe
   * par le service worker : les minuteurs d'un onglet masqué sont sinon
   * ralentis jusqu'à un déclenchement par minute.
   * Résolution paresseuse — keepalive.js est chargé après ce fichier.
   *
   * `diviseur` vaut toujours 1 en usage réel ; les tests l'augmentent pour ne
   * pas attendre les vraies pauses.
   */
  let diviseur = 1;
  const reglerDiviseur = (n) => {
    diviseur = n > 0 ? n : 1;
  };

  const sleep = (msReel) => {
    const ms = msReel / diviseur;
    const ka = window.FBAI && FBAI.keepalive;
    if (ka && ka.estActif()) return ka.dormir(ms);
    return new Promise((r) => setTimeout(r, ms));
  };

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

  /** Premiers segments d'URL Facebook qui ne désignent pas une personne. */
  const PAS_UN_PROFIL = new Set([
    'photo', 'photo.php', 'permalink.php', 'story.php', 'groups', 'watch', 'events',
    'help', 'hashtag', 'reel', 'reels', 'stories', 'marketplace', 'settings', 'share',
    'sharer', 'l.php', 'policies', 'privacy', 'notifications', 'messages', 'ads', 'business',
    'gaming', 'pages', 'professional_dashboard', 'login', 'media', 'videos', 'posts',
  ]);

  /**
   * Identifiant stable d'un profil à partir d'un lien Facebook.
   * « # » et les liens vers d'autres sites sont écartés : le premier désigne la
   * page courante, et les seconds donnaient de faux profils (« u:subscribe »).
   */
  function profileIdFromHref(href) {
    if (!href || href.startsWith('#')) return null;
    try {
      const url = new URL(href, location.origin);
      if (!/(^|\.)facebook\.com$/.test(url.hostname)) return null;
      const seg = url.pathname.split('/').filter(Boolean)[0];
      if (!seg || PAS_UN_PROFIL.has(seg)) return null;
      if (seg === 'profile.php') {
        const id = url.searchParams.get('id');
        return id ? `id:${id}` : null;
      }
      return `u:${decodeURIComponent(seg)}`;
    } catch (_) {
      return null;
    }
  }

  return {
    sleep,
    reglerDiviseur,
    randInt,
    humanPause,
    waitFor,
    text,
    deburr,
    isVisible,
    profileIdFromHref,
  };
})();
