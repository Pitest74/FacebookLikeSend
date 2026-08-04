/**
 * Repérage des éléments Facebook.
 *
 * Chaque fonction essaie plusieurs stratégies, de la plus fiable (rôles ARIA,
 * libellés) à la plus approximative (heuristique sur le compteur de réactions).
 * Si Facebook change son interface, c'est ce fichier qu'il faut ajuster.
 */
window.FBAI = window.FBAI || {};

FBAI.dom = (() => {
  const { text, isVisible, deburr, profileIdFromHref } = FBAI.utils;
  const i18n = FBAI.i18n;

  /* ------------------------------------------------------------------ */
  /* Publications                                                        */
  /* ------------------------------------------------------------------ */

  /** Toutes les publications actuellement dans le DOM, dans l'ordre d'affichage. */
  function findPosts() {
    const articles = Array.from(document.querySelectorAll('div[role="article"]'));
    return articles.filter((a) => {
      // Les commentaires sont eux aussi des role="article" : on écarte ceux
      // qui sont imbriqués dans une autre publication.
      if (a.parentElement && a.parentElement.closest('div[role="article"]')) return false;
      // Et ceux qui sont dans une modale (fenêtre des réactions, photo, etc.).
      if (a.closest('div[role="dialog"]')) return false;
      return isVisible(a);
    });
  }

  /**
   * Clé stable pour ne pas retraiter deux fois la même publication.
   * On la mémorise sur l'élément : sans permalien, la clé dérive du texte, qui
   * change quand des commentaires se chargent — la publication serait alors
   * traitée une seconde fois.
   */
  function postKey(article) {
    if (article.dataset.fbaiKey) return article.dataset.fbaiKey;
    const key = computePostKey(article);
    article.dataset.fbaiKey = key;
    return key;
  }

  function computePostKey(article) {
    const link = article.querySelector(
      'a[href*="/posts/"], a[href*="/permalink/"], a[href*="story_fbid="], a[href*="/videos/"]'
    );
    if (link && link.href) {
      try {
        const url = new URL(link.href, location.origin);
        const fbid = url.searchParams.get('story_fbid');
        if (fbid) return `story:${fbid}`;
        return `path:${url.pathname}`;
      } catch (_) {
        /* on retombe sur l'empreinte texte */
      }
    }
    return `txt:${text(article).slice(0, 160)}`;
  }

  /* ------------------------------------------------------------------ */
  /* Barre de réactions                                                  */
  /* ------------------------------------------------------------------ */

  /** Remonte jusqu'au conteneur cliquable le plus proche. */
  function closestClickable(el) {
    if (!el) return null;
    return el.closest('[role="button"], a[role="link"], button') || null;
  }

  /**
   * Bouton qui ouvre la liste des personnes ayant réagi.
   * Trois stratégies, de la plus explicite à la plus heuristique.
   */
  function findReactionsButton(article) {
    // 1. aria-label explicite (« Voir qui a réagi à cette publication », etc.)
    const labelled = Array.from(article.querySelectorAll('[aria-label]')).find((el) => {
      const label = deburr((el.getAttribute('aria-label') || '').toLowerCase());
      return (
        (label.includes('reaction') || label.includes('reagi') || label.includes('reacted')) &&
        isVisible(el)
      );
    });
    const fromLabel = closestClickable(labelled);
    if (fromLabel) return fromLabel;

    // 2. Les icônes de réaction (j'aime, j'adore…) : on remonte au bouton parent.
    const icon = Array.from(
      article.querySelectorAll('img[src*="reaction"], [data-visualcompletion="css-img"]')
    ).find((el) => isVisible(el) && el.getBoundingClientRect().width <= 24);
    const fromIcon = closestClickable(icon);
    if (fromIcon && /\d/.test(text(fromIcon))) return fromIcon;

    // 3. Dernier recours : un bouton dont le texte n'est qu'un compteur (« 62 », « 1,2 K »).
    const counter = Array.from(article.querySelectorAll('[role="button"], span[role="button"]')).find(
      (el) => {
        if (!isVisible(el)) return false;
        const t = text(el);
        return /^[\d\s., ]+\s*[kmKM]?$/.test(t) && t.length <= 10;
      }
    );
    return counter || null;
  }

  /* ------------------------------------------------------------------ */
  /* Boîtes de dialogue                                                  */
  /* ------------------------------------------------------------------ */

  /** Toutes les boîtes de dialogue visibles. */
  function listDialogs() {
    return Array.from(document.querySelectorAll('div[role="dialog"]')).filter(isVisible);
  }

  /**
   * La modale ouverte la plus récente (la dernière du DOM).
   * À NE PAS utiliser pour récupérer une modale qu'on vient d'ouvrir : Facebook
   * déclare aussi ses volets latéraux (notifications, messages) en role="dialog",
   * et cette fonction les renverrait à leur place. Utiliser `waitForNewDialog`.
   */
  function currentDialog() {
    const dialogs = listDialogs();
    return dialogs.length ? dialogs[dialogs.length - 1] : null;
  }

  /**
   * Attend l'apparition d'une modale absente de `before`.
   * C'est le seul repérage fiable après un clic : on ignore ainsi tout ce qui
   * était déjà ouvert avant.
   */
  function findNewDialog(before) {
    return listDialogs().find((d) => !before.has(d)) || null;
  }

  /**
   * Une modale ressemble-t-elle à une liste de personnes ?
   * Sert de garde-fou si le clic a ouvert autre chose (visionneuse photo,
   * menu contextuel…) plutôt que la liste des réactions.
   */
  function looksLikePeopleList(dialog) {
    if (!dialog) return false;
    const links = Array.from(dialog.querySelectorAll('a[href]')).filter((a) =>
      profileIdFromHref(a.getAttribute('href'))
    );
    return links.length > 0;
  }

  /** Conteneur défilant d'une modale — c'est lui qu'il faut scroller, pas la page. */
  function findScroller(root) {
    const candidates = Array.from(root.querySelectorAll('div')).filter((el) => {
      const style = window.getComputedStyle(el);
      const scrollable = /(auto|scroll)/.test(style.overflowY);
      return scrollable && el.scrollHeight > el.clientHeight + 40;
    });
    // Le plus « profond » et le plus haut : c'est la liste des personnes.
    candidates.sort((a, b) => b.clientHeight - a.clientHeight);
    return candidates[0] || root;
  }

  /** Bouton de fermeture d'une modale. */
  function findCloseButton(dialog) {
    return (
      Array.from(dialog.querySelectorAll('[aria-label]')).find((el) => {
        const label = (el.getAttribute('aria-label') || '').toLowerCase();
        return i18n.isExactly(label, i18n.CLOSE_ARIA) && isVisible(el);
      }) || null
    );
  }

  /* ------------------------------------------------------------------ */
  /* Boutons « Inviter »                                                 */
  /* ------------------------------------------------------------------ */

  /**
   * Un élément est-il un bouton d'invitation encore actionnable ?
   * On refuse tout ce qui ressemble à « Invité », « Invitation envoyée »,
   * « Aime déjà la Page »… pour ne jamais annuler une invitation déjà envoyée.
   */
  function isInviteButton(el) {
    if (!isVisible(el)) return false;
    if (el.dataset.fbaiDone === '1' || el.dataset.fbaiSkip === '1') return false;
    if (el.getAttribute('aria-disabled') === 'true' || el.disabled) return false;

    const label = (el.getAttribute('aria-label') || '').trim().toLowerCase();
    const inner = text(el);

    // Un libellé « déjà traité » l'emporte toujours.
    if (i18n.isExactly(inner, i18n.ALREADY_INVITED_EXACT)) return false;
    if (i18n.isExactly(label, i18n.ALREADY_INVITED_EXACT)) return false;
    if (i18n.contains(label, ['invité', 'invitée', 'invited', 'annuler'])) return false;

    if (i18n.isExactly(inner, i18n.INVITE_EXACT)) return true;
    if (i18n.isExactly(label, i18n.INVITE_EXACT)) return true;

    // aria-label du type « Inviter Marie Dupont à aimer la Page ».
    if (label) {
      const startsWithInvite = i18n.INVITE_ARIA_PREFIX.some((p) => label.startsWith(p + ' '));
      if (startsWithInvite && i18n.contains(label, i18n.INVITE_ARIA_HINT)) return true;
    }
    return false;
  }

  /** Tous les boutons d'invitation encore cliquables dans un conteneur. */
  function findInviteButtons(root) {
    const nodes = Array.from(root.querySelectorAll('[role="button"], button, a[role="link"]'));
    return nodes.filter(isInviteButton);
  }

  /** Ligne (personne) à laquelle appartient un bouton, pour en extraire le profil. */
  function rowOf(button) {
    return (
      button.closest('[role="listitem"]') ||
      button.closest('li') ||
      button.parentElement?.parentElement?.parentElement ||
      button.parentElement
    );
  }

  /** Identité approximative de la personne visée par un bouton d'invitation. */
  function personOf(button) {
    const row = rowOf(button);
    if (!row) return { id: null, name: '' };

    const link = Array.from(row.querySelectorAll('a[href]')).find((a) =>
      profileIdFromHref(a.getAttribute('href'))
    );
    const id = link ? profileIdFromHref(link.getAttribute('href')) : null;
    const name = link ? text(link) : text(row).split('inviter')[0].slice(0, 60);
    return { id, name: (name || '').trim() };
  }

  /* ------------------------------------------------------------------ */
  /* Commentaires                                                        */
  /* ------------------------------------------------------------------ */

  /** Boutons « voir plus de commentaires » dans une publication. */
  function findMoreCommentsButtons(article) {
    return Array.from(article.querySelectorAll('[role="button"], span[role="button"]')).filter(
      (el) => isVisible(el) && i18n.contains(text(el), i18n.MORE_COMMENTS)
    );
  }

  /** Auteurs des commentaires d'une publication (lien de profil + nom). */
  function findCommenterLinks(article) {
    const comments = Array.from(article.querySelectorAll('div[role="article"]')).filter(
      (c) => c !== article
    );
    const out = [];
    const seen = new Set();

    for (const comment of comments) {
      const label = (comment.getAttribute('aria-label') || '').toLowerCase();
      // On privilégie les blocs explicitement marqués comme commentaires,
      // mais on accepte aussi les articles imbriqués sans aria-label.
      if (label && !i18n.contains(label, i18n.COMMENT_ARIA_PREFIX)) continue;

      const link = Array.from(comment.querySelectorAll('a[href]')).find((a) => {
        const id = profileIdFromHref(a.getAttribute('href'));
        return id && text(a).length > 1 && isVisible(a);
      });
      if (!link) continue;

      const id = profileIdFromHref(link.getAttribute('href'));
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push({ id, name: text(link), link });
    }
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* Blocages                                                            */
  /* ------------------------------------------------------------------ */

  /**
   * Facebook affiche-t-il un message de blocage / ralentissement ?
   * On ne scanne que les modales et les zones d'alerte : lire tout le body à
   * chaque invitation coûterait cher et produirait des faux positifs.
   */
  function detectBlock() {
    const scopes = [
      ...document.querySelectorAll('div[role="dialog"], [role="alert"], [role="alertdialog"]'),
    ].filter(isVisible);

    for (const scope of scopes) {
      const t = text(scope).slice(0, 2000);
      const hit = i18n.BLOCK_PHRASES.find((p) => t.includes(p));
      if (hit) return hit;
    }
    return null;
  }

  return {
    findPosts,
    postKey,
    findReactionsButton,
    listDialogs,
    currentDialog,
    findNewDialog,
    looksLikePeopleList,
    findScroller,
    findCloseButton,
    isInviteButton,
    findInviteButtons,
    personOf,
    findMoreCommentsButtons,
    findCommenterLinks,
    detectBlock,
  };
})();
