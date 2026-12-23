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

  const BOUTONS = '[role="button"], button';

  /** Libellé accessible, dé-accentué, apostrophes droites. */
  const aria = (el) =>
    deburr((el.getAttribute('aria-label') || '').toLowerCase())
      .replace(/[’ʼ]/g, "'")
      .replace(/\s+/g, ' ')
      .trim();

  /**
   * Texte d'un élément, ou '' s'il est trop long pour être un bouton.
   * innerText force un calcul de mise en page : l'appeler sur chaque bloc d'un
   * fil Facebook figeait l'onglet plusieurs secondes.
   */
  const texteCourt = (el) =>
    (el.textContent || '').length > 160 ? '' : deburr(text(el)).replace(/[’ʼ]/g, "'");

  /** L'élément est-il dans un commentaire (ou une réponse) ? */
  function dansUnCommentaire(el) {
    const article = el.closest('[role="article"][aria-label]');
    return (
      !!article &&
      i18n.contains((article.getAttribute('aria-label') || '').toLowerCase(), i18n.COMMENT_ARIA_PREFIX)
    );
  }

  /* ------------------------------------------------------------------ */
  /* Publications                                                        */
  /* ------------------------------------------------------------------ */

  /**
   * Mise en page compacte (relevée sur la Page réelle le 23 décembre 2026) :
   * « Réagir avec J’aime à la publication de <Page> ». Le nombre de réactions
   * est DANS ce bouton : cliquer dessus aimerait la publication.
   */
  const LIKE_COMPACT =
    /^(reagir|react|supprimer|modifier|changer|remove|change)\b.*\b(publication de|post by|'s post)\b/;
  const COMMENT_COMPACT = /^(commenter la publication de|comment on )/;

  /**
   * Bouton qui AIME la publication (déjà utilisé ou non).
   * « J'aime : 22 personnes » contient un chiffre : c'est un bouton de
   * consultation, pas une action.
   */
  function isLikeButton(el) {
    const l = aria(el);
    if (LIKE_COMPACT.test(l)) return true;
    if (/\d/.test(l) || l.length > 60) return false;
    if (i18n.LIKE_WORDS.includes(texteCourt(el)) || i18n.LIKE_WORDS.includes(l)) return true;
    return (
      i18n.LIKE_ARIA_PREFIXES.some((p) => l === p || l.startsWith(p + ' ')) &&
      (/^(reagir|react)/.test(l) || i18n.LIKE_WORDS.some((m) => l.includes(m)))
    );
  }

  /** Bouton « Commenter », en toutes lettres ou réduit à une icône. */
  function isCommentButton(el) {
    if (el.getAttribute('aria-disabled') === 'true') return false; // envoi d'un commentaire vide
    if (i18n.COMMENT_WORDS.includes(texteCourt(el))) return true;
    const l = aria(el);
    if (COMMENT_COMPACT.test(l)) return true;
    if (!l || l.length > 40) return false;
    return i18n.COMMENT_ARIA_PREFIXES.some((p) => l === p || l.startsWith(p + ' '));
  }

  /**
   * Rangées « J'aime / Commenter » de la page : une par publication.
   *
   * On part du bouton « Commenter », unique par publication, et non de
   * « J'aime », que chaque commentaire possède aussi.
   */
  function actionRows(root = document) {
    const rangees = [];
    for (const bouton of root.querySelectorAll(BOUTONS)) {
      if (!isCommentButton(bouton) || !isVisible(bouton)) continue;
      if (bouton.closest('div[role="dialog"]') || dansUnCommentaire(bouton)) continue;

      let noeud = bouton.parentElement;
      for (let i = 0; noeud && i < 8; i += 1, noeud = noeud.parentElement) {
        const aJaime = Array.from(noeud.querySelectorAll(BOUTONS)).some(
          (b) => isLikeButton(b) && !dansUnCommentaire(b)
        );
        if (aJaime) {
          if (!rangees.includes(noeud)) rangees.push(noeud);
          break;
        }
      }
    }
    // Une rangée qui en contient une autre n'est pas une rangée.
    return rangees.filter((r) => !rangees.some((autre) => autre !== r && r.contains(autre)));
  }

  const hasActionRow = (el) => actionRows(el).length > 0;

  /** Conteneurs qu'une publication ne doit jamais englober. */
  const estUneFrontiere = (el) =>
    !el || el === document.body || el.matches('[role="main"], [role="feed"], main');

  /**
   * Publications du fil, dans l'ordre d'affichage.
   *
   * role="article" n'entre pas en compte : sur la Page réelle les publications
   * ne le portent pas, alors que les COMMENTAIRES le portent. S'y fier faisait
   * traiter les commentaires comme des publications.
   *
   * Chaque publication est le plus petit bloc qui contient sa rangée d'actions
   * et son compteur, sans jamais déborder sur la rangée voisine.
   */
  function findPosts() {
    const rangees = actionRows();
    const posts = rangees.map((rangee) => {
      if (estCompacte(rangee)) return blocCompact(rangee, rangees);
      let noeud = rangee;
      for (let i = 0; i < 12 && findReactionsCandidates(noeud, rangee).length === 0; i += 1) {
        const parent = noeud.parentElement;
        if (estUneFrontiere(parent)) break;
        if (rangees.some((r) => r !== rangee && parent.contains(r))) break;
        noeud = parent;
      }
      noeud.__fbaiRangee = rangee;
      return noeud;
    });
    return posts.sort((x, y) =>
      x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
    );
  }

  const rangeeDe = (post) => post.__fbaiRangee || actionRows(post)[0] || null;

  /* ------------------------------------------------------------------ */
  /* Mise en page compacte                                               */
  /* ------------------------------------------------------------------ */

  const boutonJaimeCompact = (rangee) =>
    Array.from(rangee.querySelectorAll(BOUTONS)).find((b) => LIKE_COMPACT.test(aria(b))) || null;

  const estCompacte = (rangee) => !!rangee && !!boutonJaimeCompact(rangee);

  /** La publication utilise-t-elle la rangée où le nombre est dans « J'aime » ? */
  const isCompactPost = (post) => estCompacte(rangeeDe(post));

  /**
   * Bloc d'une publication compacte : de son en-tête (menu « Actions pour cette
   * publication ») à sa rangée d'actions. Remonter plus haut engloberait les
   * titres voisins, et la clé changerait à chaque réaffichage du fil.
   */
  function blocCompact(rangee, rangees) {
    let noeud = rangee;
    for (let i = 0; i < 25; i += 1) {
      const menu = Array.from(noeud.querySelectorAll('[aria-label]')).some((el) =>
        i18n.POST_MENU_PREFIXES.some((p) => aria(el).startsWith(p))
      );
      if (menu) break;
      const parent = noeud.parentElement;
      if (estUneFrontiere(parent)) break;
      if (rangees.some((r) => r !== rangee && parent.contains(r))) break;
      noeud = parent;
    }
    noeud.__fbaiRangee = rangee;
    return noeud;
  }

  /** Une publication compacte sans réaction n'affiche aucun nombre. */
  function compactHasReactions(post) {
    const bouton = boutonJaimeCompact(rangeeDe(post));
    return !!bouton && /\d/.test(bouton.textContent || '');
  }

  /**
   * « 1 572 vues » : ouvre les statistiques de la publication, seul endroit où
   * cette mise en page donne accès à la liste des réactions.
   */
  function findInsightsButton(post) {
    const rangee = rangeeDe(post);
    if (!rangee) return null;
    return (
      Array.from(rangee.querySelectorAll(BOUTONS)).find(
        (b) =>
          isVisible(b) &&
          !isEngagementAction(b) &&
          /^\d[\d\s.,]*(k|m)?\s*(vues?|views?)/.test(deburr((b.textContent || '').toLowerCase()).trim())
      ) || null
    );
  }

  /** Icônes « J'aime : 4 personnes » de la barre « Voir qui a réagi ». */
  function findInsightsReactions() {
    return Array.from(document.querySelectorAll('[role="toolbar"]'))
      .filter((barre) => i18n.VIEW_REACTIONS_HINTS.some((h) => aria(barre).includes(h)))
      .filter((barre) => !barre.closest('[role="dialog"]') && !dansUnCommentaire(barre))
      .flatMap((barre) => Array.from(barre.querySelectorAll(BOUTONS)))
      .filter((b) => isVisible(b) && isReactionIconButton(b) && !isEngagementAction(b));
  }

  /** Onglet « Toutes » s'il n'est pas déjà affiché : une icône n'ouvre que la sienne. */
  const findAllTab = (dialog) =>
    Array.from(dialog.querySelectorAll('[role="tab"]')).find(
      (t) =>
        isVisible(t) &&
        t.getAttribute('aria-selected') === 'false' &&
        i18n.isExactly(text(t), i18n.ALL_TAB)
    ) || null;

  /** Empreinte des personnes affichées dans une fenêtre ('' si aucune). */
  const peopleIn = (dialog) =>
    Array.from(
      new Set(
        Array.from(dialog.querySelectorAll('a[href]'))
          .map((a) => profileIdFromHref(a.getAttribute('href')))
          .filter(Boolean)
      )
    ).join('|');

  /**
   * Clé d'une publication compacte : sa date complète et sa première phrase, à
   * défaut ses images. Facebook glisse aussi dans la carte des chaînes sans
   * espaces, brouillées à chaque affichage : elles sont ignorées.
   */
  function clesCompactes(post) {
    const rangee = rangeeDe(post);
    const avant = (n) => rangee.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_PRECEDING;
    let date = '';
    const marcheur = document.createTreeWalker(post, NodeFilter.SHOW_TEXT);
    for (let n = marcheur.nextNode(); n; n = marcheur.nextNode()) {
      const t = n.data.replace(/\s+/g, ' ').trim();
      if (t.length < 20 || t.split(' ').length < 4 || !avant(n)) continue;
      if (/\b20\d\d\b.*\d{1,2}:\d\d/.test(t) && t.length < 60) date = date || t;
      else if (t.length >= 25 && !n.parentElement.closest(BOUTONS)) return [`texte:${date}|${t.slice(0, 120)}`];
    }
    if (date) return [`date:${date}`];
    const images = Array.from(post.querySelectorAll('img[src]'))
      .filter((img) => avant(img) && img.getBoundingClientRect().width >= 120)
      .slice(0, 2)
      .map((img) => img.src.split('?')[0].split('/').pop().slice(-60));
    return images.length ? [`image:${images.join('|')}`] : [];
  }

  /**
   * Clés d'une publication, pour ne pas la traiter deux fois.
   *
   * Plusieurs clés plutôt qu'une : Facebook remplace souvent le permalien par
   * « # » jusqu'au survol, et détruit puis recrée les publications sorties de
   * l'écran. Il suffit qu'UNE clé soit déjà connue.
   */
  function postKeys(post) {
    if (isCompactPost(post)) {
      const compactes = clesCompactes(post);
      if (compactes.length) return compactes;
    }
    const cles = [];
    let zone = post;
    for (let i = 0; i < 10 && (zone.textContent || '').length < 200; i += 1) {
      const parent = zone.parentElement;
      if (estUneFrontiere(parent) || actionRows(parent).length > 1) break;
      zone = parent;
    }
    const lien = Array.from(
      zone.querySelectorAll(
        'a[href*="/posts/"], a[href*="/permalink/"], a[href*="story_fbid="], a[href*="/videos/"], a[href*="/reel/"]'
      )
    ).find((a) => !dansUnCommentaire(a));
    if (lien) {
      const url = new URL(lien.getAttribute('href'), location.origin);
      cles.push(url.searchParams.get('story_fbid') || url.pathname);
    }

    // Le contenu : phrases et images. Les libellés courts (heure, compteurs)
    // sont ignorés — ils changent, et ils sont identiques d'une publication à
    // l'autre, ce qui en faisait passer deux pour la même.
    const morceaux = [];
    const marcheur = document.createTreeWalker(zone, NodeFilter.SHOW_TEXT);
    for (let n = marcheur.nextNode(); n && morceaux.length < 3; n = marcheur.nextNode()) {
      const t = n.data.replace(/\s+/g, ' ').trim();
      const parent = n.parentElement;
      if (t.length < 25 || parent.closest(BOUTONS) || dansUnCommentaire(parent)) continue;
      morceaux.push(t.slice(0, 120));
    }
    for (const img of zone.querySelectorAll('img[src]')) {
      if (morceaux.length >= 5) break;
      if (img.getBoundingClientRect().width < 120 || dansUnCommentaire(img)) continue;
      morceaux.push(img.src.split('?')[0].split('/').pop().slice(-60));
    }
    if (!morceaux.length) {
      const reste = (zone.textContent || '').replace(/[\d\s]+/g, ' ').trim().slice(0, 200);
      if (reste) morceaux.push(reste);
    }
    if (morceaux.length) cles.push(`contenu:${morceaux.join('|')}`);
    return cles;
  }

  /* ------------------------------------------------------------------ */
  /* Compteur de réactions                                               */
  /* ------------------------------------------------------------------ */

  /**
   * Boutons d'action : à ne JAMAIS cliquer. « J'aime » ferait aimer la
   * publication au nom de la Page.
   */
  function isEngagementAction(el) {
    if (isLikeButton(el) || isCommentButton(el)) return true;
    if (i18n.isExactly(text(el), i18n.POST_ACTIONS)) return true;
    const l = aria(el);
    // « J'aime : 22 personnes » commence comme une action, mais la consulte.
    if (/^[^\d]+:\s*\d/.test(l)) return false;
    return i18n.ACTION_LABEL_PREFIXES.some((p) => l === p || l.startsWith(p + ' '));
  }

  /** « 435 », « 1,2 K », « 👍❤️ 88 », « 28 Toutes les réactions : 28 ». */
  function isCountText(t) {
    if (!t || t.length > 80) return false;
    const reste = deburr(t.toLowerCase())
      .replace(/[\p{Extended_Pictographic}️‍]/gu, ' ')
      .replace(/toutes les reactions|all reactions|:/g, ' ')
      .trim();
    return /^\d[\d\s.,  ]*(k|m|mille)?(\s+\d[\d\s.,  ]*(k|m|mille)?)*$/.test(reste);
  }

  /** « Caroline et 27 autres personnes ». */
  const isPeoplePhrase = (t) => /\b(et|and)\s+\d[\d\s.,]*\s*(k|m)?\s*(autres?|others?)\b/.test(t);

  /** Icône « J'aime : 22 personnes » : ouvre la liste, limitée à cette réaction. */
  const isReactionIconButton = (el) => {
    const l = aria(el);
    return /:\s*\d/.test(l) && i18n.LIKE_WORDS.some((m) => l.startsWith(m));
  };

  /**
   * Éléments susceptibles d'ouvrir la liste des réactions, du plus sûr au plus
   * incertain. Le moteur les essaie dans l'ordre.
   *
   * Le journal du 6 août a tranché l'ordre : l'élément étiqueté « Voir qui a
   * réagi » est une simple barre (role="toolbar") qui n'ouvre RIEN. C'est le
   * nombre placé juste après elle qui ouvre la liste complète.
   */
  function findReactionsCandidates(post, rangee = rangeeDe(post)) {
    const acceptable = (el) =>
      isVisible(el) &&
      !el.closest('a[href]') &&
      !dansUnCommentaire(el) &&
      !(rangee && (rangee.contains(el) || el.contains(rangee))) &&
      !isEngagementAction(el);

    const consulte = (el) => i18n.VIEW_REACTIONS_HINTS.some((h) => aria(el).includes(h));
    const barres = Array.from(post.querySelectorAll('[role="toolbar"], [aria-label]')).filter(
      (el) => consulte(el) && acceptable(el)
    );
    const boutons = Array.from(
      post.querySelectorAll('[role="button"], button, [tabindex="0"]')
    ).filter(acceptable);

    /** Voisin direct d'une barre de réactions (trois niveaux au plus). */
    const presDUneBarre = (el) =>
      barres.some((barre) => {
        if (barre.contains(el)) return false;
        let zone = barre.parentElement;
        for (let i = 0; zone && i < 3; i += 1, zone = zone.parentElement) {
          if (zone.contains(el)) return true;
        }
        return false;
      });
    const autreCompteur = (el) => i18n.OTHER_COUNTERS.test(`${texteCourt(el)} ${aria(el)}`);
    const nombre = (el) => {
      const t = texteCourt(el);
      return isCountText(t) || isPeoplePhrase(t);
    };

    const rangs = [
      boutons.filter((el) => nombre(el) && presDUneBarre(el)),
      boutons.filter((el) => nombre(el) && !autreCompteur(el)),
      boutons.filter((el) => isReactionIconButton(el)),
      boutons.filter((el) => presDUneBarre(el) && !autreCompteur(el) && texteCourt(el)),
      barres.filter((el) => el.matches(BOUTONS)),
      barres,
    ];
    if (!rangs.some((r) => r.length)) {
      // Aucun rôle ARIA exploitable : un nombre au curseur « main ».
      rangs.push(
        Array.from(post.querySelectorAll('span, div')).filter(
          (el) =>
            (el.textContent || '').length <= 24 &&
            isCountText(texteCourt(el)) &&
            window.getComputedStyle(el).cursor === 'pointer' &&
            acceptable(el)
        )
      );
    }

    // Un même widget produit plusieurs candidats imbriqués : on ne garde que le
    // mieux classé, sinon les essais retombent tous au même endroit.
    const distincts = [];
    for (const el of rangs.flat()) {
      if (!distincts.some((d) => d.contains(el) || el.contains(d))) distincts.push(el);
    }
    return distincts;
  }

  /** Le meilleur candidat, ou null. */
  const findReactionsButton = (post) => findReactionsCandidates(post)[0] || null;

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
   * Une fenêtre a-t-elle un contenu exploitable, ou n'est-ce qu'un chargement ?
   *
   * Le bouton de fermeture ne compte pas : l'écran de chargement de Facebook
   * l'affiche déjà, et le prendre pour du contenu ferait saisir la fenêtre
   * avant que la liste n'arrive.
   */
  function isFilledDialog(d) {
    if (!d || !d.isConnected) return false;
    if (findInviteButtons(d).length > 0) return true;

    const interactifs = Array.from(
      d.querySelectorAll('[role="button"], button, a, [role="link"]')
    ).filter((el) => !i18n.isExactly((el.getAttribute('aria-label') || '').toLowerCase(), i18n.CLOSE_ARIA));

    return interactifs.length > 0;
  }

  /**
   * Fenêtre nouvelle ET remplie.
   *
   * Facebook affiche d'abord un écran de chargement — une fenêtre sans texte,
   * réduite à un indicateur d'attente — puis la remplit ou la remplace. La
   * saisir dès son apparition revient à travailler sur une coquille vide :
   * c'est ce qui faisait conclure « aucune personne à inviter » devant une
   * liste pourtant pleine de boutons « Inviter ».
   *
   * En dernier recours, on accepte une fenêtre déjà présente avant le clic :
   * Facebook réutilise parfois le même nœud au lieu d'en créer un.
   */
  function findUsableDialog(before) {
    const visibles = listDialogs().filter(isFilledDialog);
    const nouvelles = visibles.filter((d) => !before.has(d));

    // La plus intérieure : Facebook empile parfois un conteneur et son contenu.
    const plusInterieure = (liste) =>
      liste.find((d) => !liste.some((autre) => autre !== d && d.contains(autre))) ||
      liste[liste.length - 1] ||
      null;

    if (nouvelles.length) return plusInterieure(nouvelles);

    const recyclees = visibles.filter((d) => findInviteButtons(d).length > 0);
    return plusInterieure(recyclees);
  }

  /**
   * Une modale ressemble-t-elle à une liste de personnes ?
   * Sert de garde-fou si le clic a ouvert autre chose (visionneuse photo,
   * menu contextuel…) plutôt que la liste des réactions.
   */
  function looksLikePeopleList(dialog) {
    if (!dialog) return false;

    // Un bouton d'invitation tranche à lui seul.
    if (findInviteButtons(dialog).length > 0) return true;

    // Des liens de profil classiques.
    const liens = Array.from(dialog.querySelectorAll('a[href]')).filter((a) =>
      profileIdFromHref(a.getAttribute('href'))
    );
    if (liens.length > 0) return true;

    // Facebook n'utilise PAS toujours <a href> pour les noms : selon la version
    // de la Page, une ligne est un div[role="link"] ou un simple span cliquable.
    // Exiger un href rejetait des listes de réactions parfaitement valides.
    if (dialog.querySelectorAll('[role="listitem"], li').length > 0) return true;
    if (dialog.querySelectorAll('[role="link"]').length >= 2) return true;

    // Des photos de profil : une liste de personnes en affiche toujours.
    const avatars = Array.from(dialog.querySelectorAll('image, img, svg')).filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width >= 24 && r.width <= 64 && Math.abs(r.width - r.height) <= 6;
    });
    if (avatars.length >= 2) return true;

    // Dernier recours : l'en-tête de la fenêtre annonce des réactions.
    return i18n.contains(text(dialog).slice(0, 120), i18n.REACTIONS_DIALOG_HINTS);
  }

  /**
   * Le clic a-t-il ouvert la publication elle-même (ses commentaires) plutôt
   * que la liste des réactions ? Seule la première a un bouton « Commenter ».
   */
  const isPostDialog = (dialog) => Array.from(dialog.querySelectorAll(BOUTONS)).some(isCommentButton);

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

  /**
   * Bouton de fermeture d'une modale. Quand Facebook empile deux fenêtres, la
   * croix appartient à celle du dehors : on remonte donc si besoin.
   */
  function findCloseButton(dialog) {
    for (let d = dialog; d; d = d.parentElement?.closest('[role="dialog"]')) {
      const croix = Array.from(d.querySelectorAll('[aria-label]')).find(
        (el) => i18n.isExactly(el.getAttribute('aria-label'), i18n.CLOSE_ARIA) && isVisible(el)
      );
      if (croix) return croix;
    }
    return null;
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

  /**
   * Personne visée par un bouton d'invitation.
   *
   * On remonte jusqu'au premier bloc qui contient un lien de profil, en
   * s'arrêtant avant d'englober la ligne d'une autre personne. Remonter d'un
   * nombre fixe de niveaux donnait soit personne, soit — pire — la première
   * personne de la liste pour tout le monde : les suivantes étaient alors
   * écartées comme « déjà invitées ».
   */
  function personOf(button) {
    for (let bloc = button.parentElement, i = 0; bloc && i < 10; bloc = bloc.parentElement, i += 1) {
      if (bloc.matches('[role="dialog"]')) break;
      const liens = Array.from(bloc.querySelectorAll('a[href]'))
        .map((a) => ({ a, id: profileIdFromHref(a.getAttribute('href')) }))
        .filter((l) => l.id);
      const ids = new Set(liens.map((l) => l.id));
      if (ids.size > 1) break;
      if (ids.size === 1) {
        const nom = liens.map((l) => text(l.a) || l.a.getAttribute('aria-label') || '').find(Boolean);
        return { id: liens[0].id, name: (nom || '').trim() };
      }
    }
    return { id: null, name: '' };
  }

  /**
   * La liste est-elle vue depuis un profil personnel ? « Ajouter » (en ami)
   * tranche : une Page n'a pas d'amis. Encore faut-il qu'aucune invitation ne
   * soit proposée ni déjà faite.
   */
  function isPersonalView(dialog) {
    const libelles = Array.from(dialog.querySelectorAll(BOUTONS)).filter(isVisible).map((b) => text(b));
    const a = (liste) => libelles.some((t) => i18n.isExactly(t, liste));
    return a(i18n.FRIEND_BUTTONS) && !a(i18n.INVITE_EXACT) && !a(i18n.INVITED_EXACT);
  }

  /**
   * Facebook a-t-il pris l'invitation en compte ? Le libellé doit avoir changé.
   * Un bouton simplement grisé est peut-être encore en attente de réponse.
   */
  const inviteLabelChanged = (button) =>
    !button.isConnected ||
    !(
      i18n.isExactly(text(button), i18n.INVITE_EXACT) ||
      i18n.isExactly(button.getAttribute('aria-label'), i18n.INVITE_EXACT)
    );

  /** Personnes déjà invitées ou déjà abonnées dans une liste. */
  const countDone = (dialog) =>
    Array.from(dialog.querySelectorAll(BOUTONS)).filter(
      (b) => isVisible(b) && i18n.isExactly(text(b), i18n.ALREADY_INVITED_EXACT)
    ).length;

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
    // Les commentaires sont affichés SOUS la rangée d'actions : le bloc minimal
    // de la publication ne les contient pas toujours.
    let zone = article;
    for (let i = 0; i < 6; i += 1) {
      const parent = zone.parentElement;
      if (estUneFrontiere(parent) || actionRows(parent).length > 1) break;
      zone = parent;
    }
    const comments = Array.from(zone.querySelectorAll('div[role="article"]')).filter(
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
      // Un avertissement est court. Au-delà, c'est un volet de notifications ou
      // une liste de personnes, où ces mots peuvent apparaître par hasard.
      if ((scope.textContent || '').length > 1500 || findInviteButtons(scope).length) continue;
      const t = text(scope);
      const hit = i18n.BLOCK_PHRASES.find((p) => t.includes(p));
      if (hit) return hit;
    }
    return null;
  }

  return {
    findPosts,
    actionRows,
    hasActionRow,
    rangeeDe,
    postKeys,
    isCountText,
    findReactionsButton,
    findReactionsCandidates,
    isCompactPost,
    compactHasReactions,
    findInsightsButton,
    findInsightsReactions,
    findAllTab,
    peopleIn,
    isEngagementAction,
    listDialogs,
    currentDialog,
    findNewDialog,
    findUsableDialog,
    isFilledDialog,
    looksLikePeopleList,
    isPostDialog,
    findScroller,
    findCloseButton,
    isInviteButton,
    findInviteButtons,
    personOf,
    isPersonalView,
    inviteLabelChanged,
    countDone,
    findMoreCommentsButtons,
    findCommenterLinks,
    detectBlock,
  };
})();
