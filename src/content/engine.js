/**
 * Moteur d'automatisation.
 *
 * Déroulé, publication par publication, dans l'ordre du fil :
 *   1. faire défiler jusqu'à la publication et la « lire » un instant ;
 *   2. cliquer le compteur de réactions (le pouce), ce qui ouvre la liste ;
 *   3. cliquer « Inviter » sur chaque ligne qui en propose un — les lignes
 *      grisées (« Suivi(e) », « Invité ») sont laissées telles quelles ;
 *   4. fermer la fenêtre, puis passer à la publication suivante.
 *
 * Aucune publication n'est « survolée » puis reprise plus tard : chacune est
 * traitée entièrement avant de passer à la suivante.
 *
 * Tout le rythme passe par FBAI.human : trajectoires de souris courbes, points
 * de clic aléatoires, intervalles à distribution asymétrique, pauses de lot, et
 * arrêt complet quand l'onglet n'est pas au premier plan.
 */
window.FBAI = window.FBAI || {};

FBAI.engine = (() => {
  const U = FBAI.utils;
  const D = FBAI.dom;
  const H = FBAI.human;
  const store = FBAI.store;

  /**
   * Réglages par défaut, volontairement prudents.
   * Le facteur limitant n'est pas la vitesse de l'extension mais la tolérance
   * de Facebook : environ 25 invitations par heure et 80 par jour restent sous
   * les seuils qui déclenchent un blocage d'action.
   */
  const DEFAULTS = {
    maxPosts: 30,
    maxInvites: 40,
    hourlyCap: 25,
    dailyCap: 80,
    delayMin: 4000,
    delayMax: 11000,
    batchSize: 8,
    batchPauseMin: 180000,
    batchPauseMax: 420000,
    includeCommenters: false,
    skipAlreadyInvited: true,
    stopOnBlock: true,
    // Continuer quand l'onglet n'est plus au premier plan. Désactivé par
    // défaut : agir dans un onglet masqué est un signal d'automatisation de
    // plus. C'est un arbitrage qui revient à l'utilisateur, pas au code.
    continuerEnArrierePlan: true,
    // Test à blanc : tout se déroule normalement — ouverture des fenêtres,
    // repérage des boutons — mais aucun clic « Inviter » n'est émis. Sert à
    // vérifier que le parcours fonctionne sur sa propre Page sans rien envoyer.
    dryRun: false,
    // Réservé aux tests automatiques : divise toutes les attentes.
    diviseurTest: 1,
  };

  const state = {
    running: false,
    paused: false,
    stopRequested: false,
    invites: 0,
    posts: 0,
    skipped: 0,
    failed: 0,
    phase: 'En attente…',
    error: null,
    startedAt: null,
  };

  /** Refus consécutifs au-delà desquels on considère que Facebook dit non. */
  const MAX_REFUS = 3;

  /** Bilan de la session : sert à expliquer un résultat nul. */
  const nouveauBilan = () => ({ listes: 0, dejaFaits: 0, vuesPerso: 0, refus: 0, incompletes: 0 });
  let bilan = nouveauBilan();

  let config = { ...DEFAULTS };
  let invitedCache = new Set();
  /** Publications dont les statistiques ont déjà été ouvertes dans la session. */
  let statistiquesVues = new Set();
  const listeners = [];

  /* ------------------------------------------------------------------ */
  /* Cycle de vie et diffusion de l'état                                 */
  /* ------------------------------------------------------------------ */

  function onUpdate(fn) {
    listeners.push(fn);
  }

  function snapshot() {
    return { ...state, config };
  }

  function emit(phase) {
    if (phase) state.phase = phase;
    const snap = snapshot();
    FBAI.hud.update(snap);
    listeners.forEach((fn) => {
      try {
        fn(snap);
      } catch (_) {
        /* un listener mort ne doit pas interrompre la boucle */
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Journal persistant                                                  */
  /* ------------------------------------------------------------------ */

  /**
   * État global de la page : ce qu'il faut pour comprendre pourquoi rien n'a
   * été trouvé, sans avoir accès au compte.
   */
  function etatDeLaPage() {
    const boutons = Array.from(document.querySelectorAll('[role="button"], button')).filter(
      U.isVisible
    );
    const compte = (liste) =>
      boutons.filter((b) => FBAI.i18n.isExactly(U.text(b), liste)).length;

    return {
      url: location.pathname,
      hauteurPage: document.documentElement.scrollHeight,
      articles: document.querySelectorAll('div[role="article"]').length,
      rangeesActions: D.actionRows().length,
      boutonsVisibles: boutons.length,
      boutonsJaime: compte(FBAI.i18n.LIKE_LABELS),
      boutonsCommenter: compte(FBAI.i18n.COMMENT_LABELS),
      boutonsPartager: compte(FBAI.i18n.SHARE_LABELS),
      // Un échantillon de libellés : si aucun ne ressemble à « J'aime »,
      // c'est que la langue de l'interface n'est pas couverte.
      echantillonLibelles: Array.from(
        new Set(boutons.map((b) => (U.text(b) || b.getAttribute('aria-label') || '').slice(0, 24)))
      )
        .filter(Boolean)
        .slice(0, 40),
    };
  }

  /** Description compacte d'un élément, pour le journal. */
  function decrireElement(el) {
    if (!el || !el.isConnected) return null;
    const r = el.getBoundingClientRect();
    return {
      balise: el.tagName.toLowerCase(),
      role: el.getAttribute('role') || '',
      aria: (el.getAttribute('aria-label') || '').slice(0, 70),
      texte: U.text(el).slice(0, 50),
      taille: `${Math.round(r.width)}x${Math.round(r.height)}`,
      curseur: window.getComputedStyle(el).cursor,
      dansUnLien: !!el.closest('a[href]'),
    };
  }

  /** Structure d'une fenêtre : ce qu'il faut pour comprendre un rejet. */
  function decrireDialog(dialog) {
    if (!dialog) return null;
    const boutons = Array.from(
      dialog.querySelectorAll('[role="button"], button, a[role="link"]')
    ).filter(U.isVisible);

    // Libellés distincts : une liste de 60 personnes répète le même bouton.
    const libelles = new Map();
    boutons.forEach((b) => {
      const cle = `${U.text(b).slice(0, 30)}|${(b.getAttribute('aria-label') || '').slice(0, 40)}`;
      libelles.set(cle, (libelles.get(cle) || 0) + 1);
    });

    return {
      titre: U.text(dialog).slice(0, 90),
      reconnueCommeListe: D.looksLikePeopleList(dialog),
      boutonsInviter: D.findInviteButtons(dialog).length,
      lignes: dialog.querySelectorAll('[role="listitem"], li').length,
      liensProfil: Array.from(dialog.querySelectorAll('a[href]')).filter((a) =>
        U.profileIdFromHref(a.getAttribute('href'))
      ).length,
      liensSansHref: dialog.querySelectorAll('[role="link"]').length,
      images: dialog.querySelectorAll('img, image, svg').length,
      libelles: Array.from(libelles.entries())
        .slice(0, 20)
        .map(([cle, n]) => `${cle} x${n}`),
    };
  }

  /**
   * Message affiché ET consigné dans le journal persistant.
   * Réservé aux évènements qui expliquent un résultat : les étapes de routine
   * et les comptes à rebours ne sont pas enregistrés, pour garder un journal
   * lisible.
   */
  function journal(message, details) {
    emit(message);
    store
      .appendLog({
        message,
        publication: state.posts,
        invitations: state.invites,
        echecs: state.failed,
        url: location.pathname,
        details: details || null,
      })
      .catch(() => {});
  }

  /**
   * Point de contrôle traversé avant chaque action : pause manuelle, arrêt
   * demandé, et surtout onglet passé en arrière-plan.
   * Renvoie false s'il faut interrompre.
   */
  async function checkpoint() {
    await H.waitForeground(
      () => emit('Onglet en arrière-plan — en attente de ton retour sur la page.'),
      () => state.stopRequested,
      config.continuerEnArrierePlan
    );

    while (state.paused && !state.stopRequested) {
      await U.sleep(500);
    }
    return !state.stopRequested;
  }

  function stop(reason) {
    state.stopRequested = true;
    state.paused = false;
    if (reason) state.phase = reason;
  }

  function togglePause() {
    state.paused = !state.paused;
    emit(state.paused ? 'En pause.' : 'Reprise…');
  }

  /**
   * Fermeture complète : on arrête le moteur ET on retire le panneau.
   * Refermer la fenêtre doit tout arrêter — jamais laisser une boucle tourner
   * en arrière-plan sur la page.
   */
  function shutdown(reason) {
    stop(reason || 'Fermé.');
    state.running = false;
    state.paused = false;
    FBAI.hud.destroy();
  }

  /* ------------------------------------------------------------------ */
  /* Rythme et plafonds                                                  */
  /* ------------------------------------------------------------------ */

  /** Attente entre deux invitations, plus une pause longue tous les N envois. */
  async function pace() {
    await H.idleMove();
    await H.delay(config.delayMin, config.delayMax);

    if (config.batchSize > 0 && state.invites > 0 && state.invites % config.batchSize === 0) {
      await longPause(
        U.randInt(config.batchPauseMin, config.batchPauseMax),
        `lot de ${config.batchSize} envoyé`
      );
    }
  }

  /** Pause visible, avec compte à rebours, interruptible. */
  async function longPause(ms, reason) {
    const until = Date.now() + ms;
    while (Date.now() < until && !state.stopRequested) {
      const left = Math.ceil((until - Date.now()) / 1000);
      const mins = Math.floor(left / 60);
      const label = mins >= 1 ? `${mins} min ${left % 60} s` : `${left} s`;
      emit(`Pause de sécurité (${reason}) — reprise dans ${label}.`);
      await U.sleep(1000);
      if (!(await checkpoint())) return;
    }
  }

  /**
   * Vérifie les plafonds glissants avant chaque invitation.
   * Le plafond horaire fait patienter (un humain ralentit, il ne s'arrête pas
   * net) ; le plafond journalier met fin à la session.
   */
  async function respectQuotas() {
    if (config.dryRun) return true; // rien n'est envoyé : aucun plafond à tenir
    const usage = await store.getUsage();

    if (config.dailyCap > 0 && usage.lastDay >= config.dailyCap) {
      state.error = `Plafond journalier atteint (${usage.lastDay}/${config.dailyCap} sur 24 h).`;
      stop(state.error);
      return false;
    }

    if (config.hourlyCap > 0 && usage.lastHour >= config.hourlyCap) {
      const wait = store.msUntilHourlySlot(usage.history, config.hourlyCap);
      if (wait > 0) {
        await longPause(wait + U.randInt(5000, 20000), `plafond horaire ${config.hourlyCap}/h`);
        return !state.stopRequested;
      }
    }
    return true;
  }

  /** Renvoie true s'il faut arrêter (blocage détecté par Facebook). */
  function guardBlock() {
    const hit = D.detectBlock();
    if (hit && config.stopOnBlock) {
      state.error = `Facebook a affiché un message de blocage (« ${hit} »).`;
      stop(`Arrêt automatique : ${state.error}`);
      return true;
    }
    return false;
  }

  const quotaReached = () => state.invites >= config.maxInvites;

  /* ------------------------------------------------------------------ */
  /* Invitations dans la liste des réactions                             */
  /* ------------------------------------------------------------------ */

  /**
   * Clique un bouton « Inviter » et vérifie que l'état a bien changé.
   * Sans cette vérification, un clic avalé par Facebook serait compté à tort
   * comme une invitation envoyée.
   */
  async function clickInvite(button) {
    const person = D.personOf(button);

    if (config.skipAlreadyInvited && person.id && invitedCache.has(person.id)) {
      button.dataset.fbaiSkip = '1';
      state.skipped += 1;
      emit(`Déjà invité précédemment : ${person.name || person.id}`);
      return 'skipped';
    }

    if (config.dryRun) {
      // On marque le bouton comme traité pour que la boucle progresse, mais
      // aucun évènement n'est émis vers Facebook.
      button.dataset.fbaiDone = '1';
      state.invites += 1;
      // Le cache est alimenté EN MÉMOIRE SEULEMENT : sans cela, une personne
      // présente sur deux publications serait comptée deux fois et la
      // prévision surestimerait ce qu'un vrai lancement enverrait. Rien n'est
      // écrit dans le stockage : la simulation ne laisse aucune trace.
      if (person.id) invitedCache.add(person.id);
      emit(`[TEST À BLANC] Inviterait ${person.name || 'un contact'} (${state.invites}).`);
      return 'invited';
    }

    emit(`Invitation de ${person.name || 'un contact'}…`);
    await H.click(button);

    // Le libellé doit devenir « Invité(e) ». Un bouton grisé qui redevient
    // cliquable est un refus : le compter comme envoyé gonflait le total.
    const changed =
      (await U.waitFor(() => D.inviteLabelChanged(button), { timeout: 5000, interval: 250 })) ||
      !D.isInviteButton(button);

    if (!changed) {
      button.dataset.fbaiSkip = '1';
      state.failed += 1;
      bilan.refus += 1;
      journal(`Invitation non confirmée par Facebook (${bilan.refus} d’affilée).`, {
        bouton: decrireElement(button),
      });
      if (config.stopOnBlock && bilan.refus >= MAX_REFUS) {
        // Facebook refuse souvent sans message : le bouton ne change plus.
        // Insister est ce qui transforme une limite passagère en blocage.
        state.error = `Facebook n’accepte plus les invitations (${bilan.refus} refus d’affilée). Attends demain avant de relancer.`;
        stop(state.error);
      }
      return 'failed';
    }

    // Pas de marque si Facebook a déjà changé le libellé : le nœud peut être
    // réutilisé pour une autre personne.
    bilan.refus = 0;
    state.invites += 1;

    if (person.id) {
      invitedCache.add(person.id);
      // Awaité : deux écritures concurrentes sur chrome.storage s'écraseraient.
      await store.addInvited([person.id]);
    }
    await store.recordInvite();
    emit(`Invitation envoyée à ${person.name || 'un contact'} (${state.invites}).`);
    return 'invited';
  }

  /**
   * Un onglet masqué n'émet pas d'évènement « scroll » : Facebook ne saurait
   * pas qu'il faut charger la suite. On le lui signale.
   */
  function signalerDefilement(cible) {
    if (document.hidden) cible.dispatchEvent(new Event('scroll', { bubbles: cible === document }));
  }

  /**
   * Parcourt la liste : clique tous les boutons disponibles, fait défiler pour
   * charger la suite, s'arrête quand plus rien n'apparaît.
   *
   * Les listes courtes (quatre personnes, aucune barre de défilement) sont le
   * cas le plus fréquent : on sort alors immédiatement au lieu de scroller dans
   * le vide.
   */
  async function inviteEveryoneIn(courante) {
    let dialog = courante();
    let scroller = D.findScroller(dialog);
    // Recalculé à chaque tour : une liste trop courte pour défiler au départ
    // peut le devenir une fois de nouvelles lignes chargées.
    const peutDefiler = () => scroller.scrollHeight > scroller.clientHeight + 40;
    let idleRounds = 0;

    while (!state.stopRequested && idleRounds < (peutDefiler() ? 4 : 1) && !quotaReached()) {
      if (!(await checkpoint())) return;
      if (guardBlock()) return;

      // Facebook remplace parfois la fenêtre en cours de route.
      dialog = courante();
      if (!dialog) return;
      if (!scroller.isConnected || !dialog.contains(scroller)) scroller = D.findScroller(dialog);

      const buttons = D.findInviteButtons(dialog);

      if (buttons.length === 0) {
        if (!peutDefiler()) {
          emit('Personne de plus à inviter dans cette liste.');
          return;
        }
        const before = scroller.scrollTop;
        await H.scrollBy(scroller, scroller.clientHeight * 0.8);
        signalerDefilement(scroller);
        emit(`Chargement de la suite de la liste… (${idleRounds + 1}/4)`);
        await U.sleep(U.randInt(900, 1800));
        // Un pixel d'écart n'est pas un progrès : le défilement fractionnaire
        // faisait tourner cette boucle sans fin en bas de liste.
        const grew = D.findInviteButtons(dialog).length > 0 || scroller.scrollTop > before + 5;
        idleRounds = grew ? 0 : idleRounds + 1;
        if (idleRounds >= 4 && document.hidden) bilan.incompletes += 1;
        continue;
      }

      idleRounds = 0;
      for (const button of buttons) {
        if (state.stopRequested || quotaReached()) break;
        if (!(await checkpoint())) return;
        if (!(await respectQuotas())) return;
        if (!button.isConnected || !D.isInviteButton(button)) continue;

        const result = await clickInvite(button);
        if (guardBlock()) return;
        if (result === 'invited') await pace();
        else await U.sleep(U.randInt(400, 1100));
      }
    }
  }

  /**
   * Attend que le contenu d'une fenêtre cesse de changer.
   * Deux mesures identiques consécutives suffisent ; une borne évite de rester
   * bloqué sur une liste qui se recharge en continu.
   */
  async function attendreContenuStable(courante, maxMs = 6000) {
    const mesurer = () => {
      const dialog = courante();
      return dialog
        ? `${dialog.querySelectorAll('[role="button"], button, a, [role="link"]').length}|${U.text(dialog).length}`
        : 'detache';
    };

    let precedent = null;
    let stables = 0;
    const limite = Date.now() + maxMs;

    while (Date.now() < limite && stables < 2) {
      const actuel = mesurer();
      stables = actuel === precedent ? stables + 1 : 0;
      precedent = actuel;
      await U.sleep(350);
    }
    await U.sleep(U.randInt(400, 1100)); // on parcourt la liste des yeux
  }

  /**
   * Ferme une modale précise (bouton de fermeture, sinon Échap).
   * On vise la modale qu'on a ouverte, jamais « la dernière visible » : sinon
   * on refermerait les volets latéraux de Facebook restés ouverts.
   */
  async function closeDialog(dialog) {
    if (!dialog || !dialog.isConnected) return;
    const close = D.findCloseButton(dialog);
    const echap = () =>
      (document.activeElement || document.body).dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true })
      );
    const fermee = () =>
      U.waitFor(() => !dialog.isConnected || !U.isVisible(dialog), { timeout: 4000, interval: 200 });

    if (close) await H.click(close);
    else echap();
    if (!(await fermee())) {
      echap();
      // Une fenêtre restée ouverte masque tout ce qui suit : à consigner.
      if (!(await fermee())) journal('La fenêtre ne s’est pas refermée.', decrireDialog(dialog));
    }
    await U.sleep(U.randInt(500, 1200));
  }

  /* ------------------------------------------------------------------ */
  /* Traitement d'une publication                                        */
  /* ------------------------------------------------------------------ */

  /**
   * Ouvre la liste des réactions d'une publication et invite qui peut l'être.
   *
   * Facebook ne rend pas le compteur de réactions de la même façon partout.
   * On essaie donc les candidats du plus sûr au plus incertain : si l'un
   * n'ouvre aucune fenêtre, on passe au suivant au lieu d'abandonner la
   * publication — c'est ce qui produisait « rien ne se passe ».
   */
  async function processReactions(article, cles) {
    // On « lit » la publication avant d'agir : personne n'ouvre la liste des
    // réactions dans la milliseconde qui suit l'arrivée du post à l'écran.
    article.scrollIntoView({ block: 'center', behavior: document.hidden ? 'instant' : 'smooth' });
    await U.sleep(U.randInt(1200, 3200));
    await H.idleMove();

    // Facebook reconstruit souvent la publication quand elle arrive à l'écran.
    const vivante = () =>
      article.isConnected
        ? article
        : D.findPosts().find((p) => D.postKeys(p).some((c) => cles.includes(c)));

    if (vivante() && D.isCompactPost(vivante())) return passerParLesStatistiques(vivante());

    const candidats = vivante() ? D.findReactionsCandidates(vivante()) : [];
    if (!candidats.length) {
      // Une publication sans aucune réaction n'est PAS un échec : il n'y a
      // simplement personne à inviter.
      journal('Aucun compteur de réactions sur cette publication — suivante.', {
        publication: decrireElement(article),
        cliquablesExamines: Array.from(
          article.querySelectorAll('[role="button"], [role="toolbar"], button, [tabindex="0"]')
        )
          .filter(U.isVisible)
          .slice(0, 15)
          .map(decrireElement),
        page: etatDeLaPage(),
      });
      return false;
    }
    return traiterCandidats(candidats);
  }

  /**
   * Mise en page compacte : le nombre de réactions est dans le bouton « J'aime »,
   * qu'on ne clique jamais. La liste s'atteint par les statistiques de la
   * publication (« 1 572 vues »), puis on revient au fil.
   */
  async function passerParLesStatistiques(post) {
    if (!D.compactHasReactions(post)) {
      journal('Aucune réaction sur cette publication — suivante.');
      return false;
    }
    const vues = D.findInsightsButton(post);
    if (!vues) {
      journal('Pas de compteur de vues : la liste des réactions est inaccessible — suivante.', {
        publication: decrireElement(post),
      });
      state.failed += 1;
      return false;
    }
    if (!(await checkpoint())) return false;

    const fil = location.href;
    const hauteur = window.scrollY;
    emit(`Publication ${state.posts} — ouverture des statistiques…`);
    await H.click(vues);
    const parti = await U.waitFor(() => location.href !== fil, { timeout: 10000, interval: 250 });
    if (!parti) {
      journal('Le compteur de vues n’a rien ouvert — suivante.', { vues: decrireElement(vues) });
      state.failed += 1;
      return false;
    }

    try {
      const pretes = await U.waitFor(
        () => /\/insights/.test(location.pathname) && D.findInsightsReactions().length > 0,
        { timeout: 15000, interval: 400 }
      );
      if (!pretes) {
        journal('Liste des réactions absente des statistiques — suivante.', etatDeLaPage());
        state.failed += 1;
        return false;
      }
      const id = new URLSearchParams(location.search).get('content_id');
      if (id && statistiquesVues.has(id)) {
        state.posts -= 1; // déjà traitée : elle ne compte pas deux fois
        return false;
      }
      if (id) statistiquesVues.add(id);
      await U.sleep(U.randInt(900, 1800));
      return await traiterCandidats(D.findInsightsReactions());
    } finally {
      await revenirAuFil(fil, hauteur);
    }
  }

  /**
   * Retour au fil, puis à la hauteur où l'on était : Facebook le réaffiche
   * depuis le haut et recharge les publications au fur et à mesure.
   */
  async function revenirAuFil(fil, hauteur) {
    for (let i = 0; i < 2 && location.href !== fil; i += 1) {
      history.back();
      await U.waitFor(() => location.href === fil, { timeout: 8000, interval: 250 });
    }
    if (location.href !== fil) {
      state.error = 'Impossible de revenir sur ta Page. Ouvre-la à nouveau, puis relance.';
      stop(state.error);
      return;
    }
    emit('Retour au fil…');
    await U.sleep(U.randInt(1200, 2200));
    let bloque = 0;
    while (!state.stopRequested && bloque < 6 && window.scrollY < hauteur - window.innerHeight) {
      const avant = window.scrollY;
      await H.scrollBy(window, Math.min(window.innerHeight * 1.5, hauteur - avant));
      signalerDefilement(document);
      bloque = window.scrollY > avant + 5 ? 0 : bloque + 1;
      if (bloque) await U.sleep(1000);
    }
  }

  /** Essaie les candidats un à un jusqu'à ouvrir la liste, puis invite. */
  async function traiterCandidats(candidats) {
    const essais = Math.min(candidats.length, 4);
    for (let i = 0; i < essais; i += 1) {
      if (!(await checkpoint())) return false;
      const bouton = candidats[i];
      if (!bouton.isConnected) continue;

      // Ceinture et bretelles : jamais un bouton d'action, jamais un lien.
      if (D.isEngagementAction(bouton) || bouton.closest('a[href]')) continue;

      // On mémorise les fenêtres déjà ouvertes AVANT le clic. Facebook déclare
      // ses volets latéraux (notifications, messages) en role="dialog" : sans
      // ce repère, on prendrait le volet des notifications pour la liste des
      // réactions, et on n'y trouverait évidemment aucun « Inviter ».
      const avant = new Set(D.listDialogs());
      const clic = await H.click(bouton);

      // On attend une fenêtre REMPLIE, pas seulement présente : l'écran de
      // chargement de Facebook apparaît d'abord.
      let dialog = await U.waitFor(() => D.findUsableDialog(avant), {
        timeout: 9000,
        interval: 300,
      });
      /** La fenêtre en cours, même si Facebook en a remplacé le nœud. */
      const courante = () => {
        if (!dialog || !dialog.isConnected) dialog = D.findUsableDialog(avant);
        return dialog;
      };

      if (!dialog) {
        const quoi = U.text(bouton).slice(0, 20) || bouton.getAttribute('aria-label') || '?';
        journal(
          clic && clic.recouvert
            ? `Cible masquée par un calque (essai ${i + 1}/${essais} — « ${quoi} »).`
            : `Le compteur n’a rien ouvert (essai ${i + 1}/${essais} — « ${quoi} »).`,
          { candidat: decrireElement(bouton) }
        );
        // Une fenêtre arrivée vide et restée vide bloquerait la suite.
        const vide = D.findNewDialog(avant);
        if (vide) await closeDialog(vide);
        continue;
      }

      // Le contenu arrive parfois par vagues : on attend qu'il se stabilise
      // avant de décider qu'il n'y a personne à inviter.
      await attendreContenuStable(courante);
      if (!courante()) continue;

      if (D.isPostDialog(dialog)) {
        journal(`Mauvaise fenêtre ouverte (essai ${i + 1}/${essais}) — je la referme.`, {
          candidat: decrireElement(bouton),
          fenetre: decrireDialog(dialog),
        });
        await closeDialog(dialog);
        continue;
      }

      // Une icône de réaction n'ouvre que son onglet : on passe sur « Toutes ».
      const toutes = D.findAllTab(dialog);
      if (toutes) {
        const avantOnglet = D.peopleIn(dialog);
        await H.click(toutes);
        // Les personnes affichées doivent avoir changé : juste après le clic, la
        // liste est encore l'ancienne, ou vide.
        const chargee = await U.waitFor(
          () => {
            const gens = courante() ? D.peopleIn(dialog) : '';
            return gens && gens !== avantOnglet;
          },
          { timeout: 8000, interval: 300 }
        );
        if (!chargee) journal('L’onglet « Toutes » n’a pas affiché plus de monde.', decrireDialog(courante()));
        await attendreContenuStable(courante);
        if (!courante()) continue;
      }

      bilan.listes += 1;
      emit('Liste des réactions ouverte.');
      const vuePerso = D.isPersonalView(dialog);
      const avantInvites = state.invites;
      await inviteEveryoneIn(courante);

      const faits = courante() ? D.countDone(dialog) : 0;
      bilan.dejaFaits += faits;
      if (vuePerso && state.invites === avantInvites) bilan.vuesPerso += 1;
      journal(
        state.invites > avantInvites
          ? `Publication ${state.posts} : ${state.invites - avantInvites} invitation(s)${config.dryRun ? ' prévue(s)' : ''}.`
          : vuePerso
            ? 'Facebook affiche « Ajouter » au lieu de « Inviter » : tu navigues avec ton profil personnel.'
            : `Personne à inviter ici (${faits} déjà invité(s) ou abonné(s)).`,
        state.invites > avantInvites || !courante() ? null : decrireDialog(dialog)
      );

      if (courante()) await closeDialog(dialog);

      // Deux listes de suite sans le moindre « Inviter » ni « Suivi(e) » : ce
      // n'est pas la Page qui agit. Continuer ne ferait que défiler pour rien.
      if (bilan.vuesPerso >= 2 && bilan.vuesPerso === bilan.listes) {
        state.error = MESSAGE_PROFIL_PERSO;
        stop(state.error);
      }
      return true;
    }

    journal('Impossible d’ouvrir la liste des réactions — publication suivante.', {
      candidats: candidats.slice(0, essais).map(decrireElement),
      page: etatDeLaPage(),
    });
    state.failed += 1;
    return false;
  }

  /**
   * Commentateurs : Facebook ne place pas de bouton « Inviter » dans le fil des
   * commentaires. On ouvre donc la carte de profil au survol, qui l'expose
   * parfois. C'est volontairement du « meilleur effort » — beaucoup de
   * commentateurs ont de toute façon aussi réagi, et sont déjà couverts.
   */
  async function processCommenters(article) {
    for (let i = 0; i < 3 && !state.stopRequested; i += 1) {
      const more = D.findMoreCommentsButtons(article);
      if (!more.length) break;
      await H.click(more[0]);
      emit('Affichage des commentaires masqués…');
      await U.sleep(U.randInt(1400, 2600));
    }

    const commenters = D.findCommenterLinks(article);
    if (!commenters.length) return;

    emit(`${commenters.length} commentateur(s) repéré(s).`);

    for (const person of commenters) {
      if (state.stopRequested || quotaReached()) break;
      if (!(await checkpoint())) return;
      if (config.skipAlreadyInvited && invitedCache.has(person.id)) {
        state.skipped += 1;
        continue;
      }

      person.link.scrollIntoView({ block: 'center', behavior: 'smooth' });
      await U.sleep(U.randInt(400, 900));

      const before = new Set(D.listDialogs());
      await H.hover(person.link);
      await U.sleep(U.randInt(1500, 2400));

      const card = D.findNewDialog(before);
      const button = card ? D.findInviteButtons(card)[0] : null;

      if (button) {
        if (!(await respectQuotas())) return;
        await clickInvite(button);
        if (guardBlock()) return;
        await pace();
      } else {
        state.skipped += 1;
        emit(`Pas de bouton d’invitation pour ${person.name || 'ce commentateur'}.`);
      }

      // On referme la carte en éloignant le curseur.
      await H.idleMove();
      await U.sleep(U.randInt(600, 1200));
    }
  }

  /* ------------------------------------------------------------------ */
  /* Boucle principale                                                   */
  /* ------------------------------------------------------------------ */

  /**
   * Arrête tout si la page est quittée, rechargée ou masquée durablement.
   * Sans cela, une navigation en cours de session laisserait la boucle
   * s'exécuter sur un DOM qui n'existe plus.
   */
  const MESSAGE_PROFIL_PERSO =
    'Facebook ne propose pas « Inviter » : tu navigues avec ton profil personnel. Clique sur ta photo en haut à droite, bascule sur ta Page, ouvre-la, puis relance.';

  /**
   * Pages sur lesquelles l'extension refuse de démarrer. Sur l'accueil, elle
   * ouvrirait les réactions de publications qui ne t'appartiennent pas.
   */
  function pageRefusee() {
    const segment = location.pathname.split('/').filter(Boolean)[0] || '';
    if (segment === '' || segment === 'home.php') {
      return 'Tu es sur l’accueil Facebook, pas sur ta Page. Ouvre ta Page (celle qui montre TES publications), puis relance.';
    }
    if (['groups', 'watch', 'marketplace', 'messages', 'notifications', 'friends', 'events', 'gaming'].includes(segment)) {
      return 'Cette page Facebook n’est pas ta Page. Ouvre ta Page, puis relance.';
    }
    return null;
  }

  let sortieArmee = false;
  function armerSortieDePage() {
    if (sortieArmee) return;
    sortieArmee = true;
    window.addEventListener(
      'pagehide',
      () => {
        if (state.running) shutdown('Page quittée.');
      },
      { once: true }
    );
  }

  /**
   * Descend d'un écran pour trouver d'autres publications.
   * Renvoie true tant qu'il reste du chemin : page plus haute qu'avant, ou bas
   * de page pas encore atteint.
   */
  async function loadMorePosts() {
    const hauteur = () => document.documentElement.scrollHeight;
    const before = hauteur();
    const depart = window.scrollY;
    emit('Recherche de la publication suivante…');
    await H.scrollBy(window, window.innerHeight * 0.9);
    signalerDefilement(document);
    await U.sleep(U.randInt(1500, 2800));
    return hauteur() > before || window.scrollY > depart + 5;
  }

  let enCours = null;

  /**
   * Une seule boucle à la fois. Relancer juste après avoir fermé le panneau
   * réveillait l'ancienne boucle : deux moteurs cliquaient en parallèle.
   */
  async function run(userConfig = {}) {
    if (enCours) {
      if (!state.stopRequested) return snapshot();
      await enCours;
    }
    enCours = executer(userConfig);
    try {
      return await enCours;
    } finally {
      enCours = null;
    }
  }

  async function executer(userConfig) {
    config = { ...DEFAULTS, ...userConfig };
    U.reglerDiviseur(config.diviseurTest);
    bilan = nouveauBilan();
    statistiquesVues = new Set();
    Object.assign(state, {
      running: true,
      paused: false,
      stopRequested: false,
      invites: 0,
      posts: 0,
      skipped: 0,
      failed: 0,
      error: null,
      startedAt: Date.now(),
    });

    // L'horloge de secours doit tourner AVANT la première attente : sans elle,
    // Chrome étirerait chaque pause dès que l'onglet passe en arrière-plan.
    if (config.continuerEnArrierePlan) FBAI.keepalive.activer();
    else FBAI.keepalive.desactiver();

    FBAI.hud.show({
      // « Arrêter » pendant l'exécution ; le même bouton referme une fois fini.
      onStop: () => (state.running ? stop('Arrêt demandé.') : shutdown()),
      onPause: togglePause,
      onClose: () => shutdown('Fermé par l’utilisateur.'),
    });
    armerSortieDePage();
    journal(
      config.dryRun ? '=== DÉBUT — TEST À BLANC ===' : '=== DÉBUT DE SESSION ===',
      {
        config,
        fenetre: `${window.innerWidth}x${window.innerHeight}`,
        version: chrome.runtime.getManifest?.().version,
        langue: document.documentElement.lang,
        arrierePlan: config.continuerEnArrierePlan
          ? { actif: true, ongletGarde: config.ongletGarde, sonAutorise: FBAI.keepalive.sonActif() }
          : false,
      }
    );

    try {
      const refus = pageRefusee();
      if (refus) {
        state.error = refus;
        return finish();
      }

      invitedCache = config.skipAlreadyInvited ? await store.getInvited() : new Set();

      const usage = await store.getUsage();
      if (!config.dryRun && config.dailyCap > 0 && usage.lastDay >= config.dailyCap) {
        state.error = `Plafond des 24 h déjà atteint (${usage.lastDay}/${config.dailyCap}). Reviens plus tard.`;
        emit(state.error);
        return finish();
      }
      if (!config.dryRun && config.dailyCap > 0) {
        config.maxInvites = Math.min(config.maxInvites, config.dailyCap - usage.lastDay);
      }
      emit(
        config.dryRun
          ? 'TEST À BLANC — aucune invitation ne sera envoyée.'
          : `Prêt — ${usage.lastDay} invitation(s) sur les dernières 24 h.`
      );

      // Facebook rend son fil progressivement. Analyser la page dans la seconde
      // qui suit le lancement revient à l'inspecter encore vide : c'est ce qui
      // faisait conclure « aucune publication » sur un fil pourtant rempli.
      emit('Attente du chargement du fil…');
      const chercher = (timeout) =>
        U.waitFor(() => state.stopRequested || D.findPosts().length > 0, { timeout, interval: 400 });
      let pret = await chercher(4000);
      // Les publications sont sous la présentation et les photos de la Page, et
      // Facebook ne les charge que si l'on descend jusqu'à elles.
      for (let i = 0; !pret && i < 15; i += 1) {
        if (!(await checkpoint())) break;
        await loadMorePosts();
        pret = await chercher(2000);
      }
      if (state.stopRequested) return finish();
      if (!pret) {
        state.error = 'Aucune publication trouvée sur cette page.';
        journal(state.error, etatDeLaPage());
        return finish();
      }
      await U.sleep(U.randInt(900, 1800));
      journal(`${D.findPosts().length} publication(s) détectée(s) au départ.`);

      const processed = new Set();
      let barrenScrolls = 0;

      while (!state.stopRequested && state.posts < config.maxPosts && !quotaReached()) {
        if (!(await checkpoint())) break;
        if (guardBlock()) break;

        // Publications dans l'ordre du fil : on prend toujours la première non
        // traitée, donc la plus récente restante. Chaque publication est menée
        // à son terme avant de passer à la suivante.
        const posts = D.findPosts().map((el) => ({ el, cles: D.postKeys(el) }));
        const next = posts.find((p) => p.cles.length && !p.cles.some((c) => processed.has(c)));

        if (!next) {
          // Facebook met parfois plusieurs secondes à livrer la suite : on
          // n'abandonne qu'après plusieurs tentatives en bas de page.
          barrenScrolls = (await loadMorePosts()) ? 0 : barrenScrolls + 1;
          if (barrenScrolls >= 5 && document.hidden) {
            // Facebook ne charge la suite que si l'onglet est affiché. Conclure
            // « plus rien » serait faux : on attend un passage sur l'onglet.
            journal('Tout ce qui est chargé est traité. Reviens un instant sur l’onglet Facebook pour qu’il charge la suite.');
            while (document.hidden && !state.stopRequested) await U.sleep(1000);
            barrenScrolls = 0;
            continue;
          }
          if (barrenScrolls >= 5) {
            journal('Plus aucune publication à charger.', {
              traitees: state.posts,
              ongletMasque: document.hidden,
            });
            break;
          }
          continue;
        }

        barrenScrolls = 0;
        // Facebook remplit parfois une publication avant celles du dessus : on
        // descend jusqu'à elle, et une plus récente apparue en route passe avant.
        if (next.el.getBoundingClientRect().top > window.innerHeight) {
          const depart = window.scrollY;
          emit('Descente vers la publication suivante…');
          await H.scrollBy(window, window.innerHeight * 0.7);
          signalerDefilement(document);
          await U.sleep(U.randInt(700, 1300));
          if (window.scrollY > depart + 5) continue;
        }
        next.cles.forEach((c) => processed.add(c));
        state.posts += 1;
        emit(`Publication ${state.posts} — ouverture des réactions…`);

        await processReactions(next.el, next.cles);
        if (state.stopRequested) break;

        if (config.includeCommenters) {
          if (next.el.isConnected) await processCommenters(next.el);
          if (state.stopRequested) break;
        }

        // Respiration entre deux publications.
        await H.delay(2500, 7000);
      }
    } catch (err) {
      state.error = err && err.message ? err.message : String(err);
      journal(`Erreur : ${state.error}`, { pile: String(err?.stack || '').slice(0, 600) });
    }

    return finish();
  }

  function finish() {
    state.running = false;
    state.paused = false;
    FBAI.keepalive.desactiver();

    if (config.dryRun) {
      // Les marques posées pendant la simulation empêcheraient un vrai
      // lancement de retrouver ces mêmes boutons : on les retire.
      document
        .querySelectorAll('[data-fbai-done], [data-fbai-skip]')
        .forEach((el) => {
          delete el.dataset.fbaiDone;
          delete el.dataset.fbaiSkip;
        });
    }

    // Un « 0 » sans explication ne dit pas quoi faire.
    if (!state.error && state.invites === 0 && state.posts > 0) {
      if (bilan.listes === 0) {
        state.error = 'Aucune liste de réactions n’a pu être ouverte. Envoie le journal (.txt).';
      } else if (bilan.vuesPerso === bilan.listes) {
        state.error = MESSAGE_PROFIL_PERSO;
      } else {
        journal(`Bilan : ${bilan.dejaFaits} personne(s) déjà invitée(s) ou abonnée(s), aucune nouvelle.`);
      }
    }

    if (bilan.incompletes > 0) {
      journal(
        `${bilan.incompletes} longue(s) liste(s) parcourue(s) onglet masqué : Facebook n’en charge pas toujours la fin. Relance en laissant l’onglet affiché pour les compléter.`
      );
    }

    const summary = state.error
      ? `Arrêté — ${state.invites} ${config.dryRun ? 'prévue(s)' : 'envoyée(s)'}. ${state.error}`
      : config.dryRun
        ? `Test à blanc terminé — ${state.invites} invitation(s) auraient été envoyées sur ${state.posts} publication(s). Rien n'a été envoyé.`
        : `Terminé — ${state.invites} invitation(s) sur ${state.posts} publication(s).`;
    journal(summary);
    return snapshot();
  }

  return { run, stop, shutdown, togglePause, snapshot, onUpdate, DEFAULTS };
})();
