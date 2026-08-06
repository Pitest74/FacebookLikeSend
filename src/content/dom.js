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
  /**
   * L'élément contient-il la rangée d'actions d'une publication ?
   *
   * « J'aime » ET « Commenter » côte à côte : c'est la signature d'une vraie
   * publication, et elle ne dépend d'aucun attribut que Facebook fait varier.
   */
  function hasActionRow(el) {
    const libelles = Array.from(el.querySelectorAll('[role="button"], button'))
      .filter(isVisible)
      .map((b) => text(b));
    return (
      libelles.some((t) => i18n.isExactly(t, i18n.LIKE_LABELS)) &&
      libelles.some((t) => i18n.isExactly(t, i18n.COMMENT_LABELS))
    );
  }

  /**
   * Reconstitue les publications à partir de leur rangée d'actions.
   *
   * Repli indispensable : selon la version de la Page, Facebook n'utilise pas
   * role="article" pour ses publications. S'y fier seul faisait conclure
   * « aucune publication » sur un fil pourtant rempli.
   */
  /** Nombre de boutons « J'aime » visibles dans un sous-arbre. */
  function compterJaime(el) {
    return Array.from(el.querySelectorAll('[role="button"], button')).filter(
      (b) => isVisible(b) && i18n.isExactly(text(b), i18n.LIKE_LABELS)
    ).length;
  }

  function findPostsByActionRow() {
    const boutonsJaime = Array.from(document.querySelectorAll('[role="button"], button')).filter(
      (el) => isVisible(el) && i18n.isExactly(text(el), i18n.LIKE_LABELS)
    );

    const trouves = [];

    for (const bouton of boutonsJaime) {
      if (bouton.closest('div[role="dialog"]')) continue;

      // On remonte jusqu'au plus petit bloc contenant toute la rangée…
      let noeud = bouton.parentElement;
      let depth = 0;
      while (noeud && depth < 12 && !hasActionRow(noeud)) {
        noeud = noeud.parentElement;
        depth += 1;
      }
      if (!noeud) continue;

      // … puis encore un peu, pour englober le compteur de réactions qui se
      // trouve juste au-dessus de la rangée. On s'arrête net avant un ancêtre
      // qui contiendrait un second « J'aime » : il engloberait la publication
      // voisine, et les deux n'en feraient plus qu'une.
      let extra = 0;
      while (
        noeud.parentElement &&
        extra < 4 &&
        findReactionsCandidates(noeud).length === 0 &&
        compterJaime(noeud.parentElement) <= 1
      ) {
        noeud = noeud.parentElement;
        extra += 1;
      }

      if (!trouves.some((t) => t.contains(noeud) || noeud.contains(t))) trouves.push(noeud);
    }
    return trouves;
  }

  /**
   * Publications du fil, dans l'ordre d'affichage.
   * On privilégie role="article" quand il désigne de vraies publications, et on
   * retombe sur la signature structurelle sinon.
   */
  function findPosts() {
    const articles = Array.from(document.querySelectorAll('div[role="article"]')).filter((a) => {
      // Les commentaires sont eux aussi des role="article" : on écarte ceux
      // qui sont imbriqués dans une autre publication.
      if (a.parentElement && a.parentElement.closest('div[role="article"]')) return false;
      // Et ceux qui sont dans une modale (fenêtre des réactions, photo, etc.).
      if (a.closest('div[role="dialog"]')) return false;
      return isVisible(a);
    });

    // Union des deux sources plutôt qu'un choix : une page peut mélanger des
    // publications marquées role="article" et d'autres qui ne le sont pas.
    // Ne garder qu'une seule source ferait disparaître les secondes.
    // Une publication est qualifiée par sa rangée d'actions OU par la présence
    // d'un compteur de réactions : exiger les deux rejetterait une publication
    // dont la rangée n'est pas encore rendue.
    const articlesUtiles = articles.filter(
      (a) => hasActionRow(a) || findReactionsCandidates(a).length > 0
    );
    const candidats = [...articlesUtiles, ...findPostsByActionRow()];

    const tous = [];
    for (const el of candidats) {
      if (tous.some((t) => t === el || t.contains(el) || el.contains(t))) continue;
      tous.push(el);
    }

    // Ordre d'affichage : le moteur traite les publications de haut en bas.
    tous.sort((a, b) =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
    );
    return tous;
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
   * Un élément est-il l'un des boutons d'action de la publication
   * (« J'aime », « Commenter », « Partager ») ?
   *
   * Ce garde-fou est le plus important du fichier. Le bouton « J'aime » porte
   * un aria-label du type « Réagir à cette publication : J'aime ». Une fois
   * dé-accentué, « reagir » contient « reagi » — exactement le fragment qui
   * servait à repérer le compteur de réactions. Sans cette exclusion,
   * l'extension clique « J'aime » : elle aime la publication au nom de la Page
   * et n'ouvre évidemment aucune liste.
   */
  function isEngagementAction(el) {
    if (i18n.isExactly(text(el), i18n.POST_ACTIONS)) return true;

    const label = deburr((el.getAttribute('aria-label') || '').toLowerCase());
    if (!label) return false;
    return i18n.ACTION_LABEL_PREFIXES.some(
      (p) => label === p || label.startsWith(p + ' ') || label.startsWith(p + ' :')
    );
  }

  /**
   * Le texte est-il un compteur (« 435 », « 1,2 K ») ?
   *
   * Facebook rend parfois les pictogrammes de réaction sous forme d'images,
   * parfois directement en texte dans le même nœud (« 👍❤️ 435 »). On les
   * retire avant de tester, sans quoi un compteur parfaitement valide serait
   * rejeté et la publication déclarée « sans réactions ».
   */
  function isCountText(t) {
    if (!t || t.length > 24) return false;
    const nettoye = t.replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '').trim();
    return /^\d[\d\s.,\u00a0\u202f]*\s*[kKmM]?$/.test(nettoye) && nettoye.length <= 10;
  }

  /** Cette icône est-elle identifiable comme une icône de réaction ? */
  function isReactionIcon(icon) {
    const alt = deburr(
      (icon.getAttribute('alt') || icon.getAttribute('aria-label') || '').toLowerCase()
    );
    if (alt && i18n.REACTION_NAMES.some((n) => alt.includes(n))) return true;
    return /reaction|emoji/i.test(icon.getAttribute('src') || '');
  }

  /** Petite image décorative, sans identification possible. */
  function hasSmallIcon(el) {
    return Array.from(
      el.querySelectorAll('img, [data-visualcompletion="css-img"], svg, i')
    ).some((icon) => {
      const r = icon.getBoundingClientRect();
      return r.width > 0 && r.width <= 28 && r.height <= 28;
    });
  }

  const hasReactionIcon = (el) =>
    Array.from(el.querySelectorAll('img, [aria-label], [data-visualcompletion="css-img"]')).some(
      isReactionIcon
    );

  /**
   * Candidats pour ouvrir la liste des personnes ayant réagi, du plus sûr au
   * plus incertain. Le moteur les essaie dans l'ordre : si le premier n'ouvre
   * rien, il passe au suivant plutôt que d'abandonner la publication.
   *
   * Exclusions appliquées à tous :
   *  - les boutons d'action (« J'aime » et compagnie) ;
   *  - tout élément porteur d'un href — cliquer le lien horodaté de l'en-tête,
   *    qui affiche lui aussi une petite icône et des chiffres, ferait quitter
   *    la page au lieu d'ouvrir une fenêtre ;
   *  - tout ce qui appartient à un commentaire imbriqué plutôt qu'à la
   *    publication elle-même.
   */
  function findReactionsCandidates(article) {
    const base = Array.from(
      article.querySelectorAll('[role="button"], button, [tabindex="0"], span, div')
    ).filter((el) => {
      if (!isVisible(el)) return false;
      if (el.closest('a[href]')) return false;
      if (isEngagementAction(el)) return false;
      // L'élément doit appartenir à CETTE publication et non à un commentaire
      // imbriqué. Comparer à role="article" ne marche que si la publication en
      // est un ; on écarte donc seulement ce qui est dans un article IMBRIQUÉ.
      const proche = el.closest('div[role="article"]');
      return !(proche && proche !== article && article.contains(proche));
    });

    const cliquable = (el) =>
      el.matches('[role="button"], button, [tabindex="0"]') ||
      window.getComputedStyle(el).cursor === 'pointer';

    const rangs = [
      // 1. Libellé de CONSULTATION explicite (« voir qui a réagi », « 435 réactions »).
      (el) => {
        const label = deburr((el.getAttribute('aria-label') || '').toLowerCase());
        return label && i18n.VIEW_REACTIONS_HINTS.some((h) => label.includes(h));
      },
      // 2. Compteur pur accompagné d'icônes de réaction identifiées.
      (el) => isCountText(text(el)) && hasReactionIcon(el) && cliquable(el),
      // 3. Compteur pur accompagné d'une petite icône quelconque.
      (el) => isCountText(text(el)) && hasSmallIcon(el) && cliquable(el),
      // 4. Compteur pur cliquable, sans icône.
      (el) => isCountText(text(el)) && cliquable(el),
    ];

    const vus = new Set();
    const ordonnes = [];
    for (const correspond of rangs) {
      for (const el of base) {
        if (vus.has(el) || !correspond(el)) continue;
        vus.add(el);
        ordonnes.push(el);
      }
    }

    // Un même widget produit plusieurs candidats : le conteneur cliquable et
    // les spans qu'il contient. On ne garde que le mieux classé de chaque
    // groupe, sinon les trois essais du moteur retombent tous au même endroit
    // et un candidat réellement différent n'est jamais tenté.
    const distincts = [];
    for (const el of ordonnes) {
      if (distincts.some((d) => d.contains(el) || el.contains(d))) continue;
      distincts.push(el);
    }
    return distincts;
  }

  /** Le meilleur candidat, ou null. */
  function findReactionsButton(article) {
    return findReactionsCandidates(article)[0] || null;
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
    hasActionRow,
    findPostsByActionRow,
    postKey,
    findReactionsButton,
    findReactionsCandidates,
    isEngagementAction,
    listDialogs,
    currentDialog,
    findNewDialog,
    findUsableDialog,
    isFilledDialog,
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
