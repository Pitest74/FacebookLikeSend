/**
 * Moteur d'automatisation.
 *
 * Boucle principale :
 *   1. repérer la publication suivante dans le fil de la Page ;
 *   2. ouvrir la liste des personnes qui ont réagi ;
 *   3. cliquer « Inviter » sur chaque ligne, en scrollant pour charger la suite ;
 *   4. (option) faire la même chose pour les personnes qui ont commenté ;
 *   5. fermer, publication suivante, jusqu'à épuisement ou quota atteint.
 *
 * Le rythme est volontairement irrégulier et entrecoupé de pauses : une
 * cadence de robot déclenche un blocage d'action côté Facebook en quelques
 * dizaines de clics.
 */
window.FBAI = window.FBAI || {};

FBAI.engine = (() => {
  const U = FBAI.utils;
  const D = FBAI.dom;
  const store = FBAI.store;

  const DEFAULTS = {
    maxPosts: 20,
    maxInvites: 200,
    delayMin: 2500,
    delayMax: 6000,
    batchSize: 20,
    batchPauseMin: 45000,
    batchPauseMax: 90000,
    dailyCap: 300,
    includeCommenters: false,
    skipAlreadyInvited: true,
    stopOnBlock: true,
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

  let config = { ...DEFAULTS };
  let invitedCache = new Set();
  let listeners = [];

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

  /** Attend si l'utilisateur a mis en pause ; renvoie false si arrêt demandé. */
  async function checkpoint() {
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

  /* ------------------------------------------------------------------ */
  /* Rythme                                                              */
  /* ------------------------------------------------------------------ */

  /** Attente entre deux invitations, plus une pause longue tous les N envois. */
  async function pace() {
    await U.humanPause(config.delayMin, config.delayMax);

    if (config.batchSize > 0 && state.invites > 0 && state.invites % config.batchSize === 0) {
      const ms = U.randInt(config.batchPauseMin, config.batchPauseMax);
      const until = Date.now() + ms;
      while (Date.now() < until && !state.stopRequested) {
        const left = Math.ceil((until - Date.now()) / 1000);
        emit(`Pause de sécurité — reprise dans ${left} s (lot de ${config.batchSize} envoyé).`);
        await U.sleep(1000);
        if (!(await checkpoint())) return;
      }
    }
  }

  /** Retourne true s'il faut arrêter (blocage détecté). */
  function guardBlock() {
    const hit = D.detectBlock();
    if (hit && config.stopOnBlock) {
      state.error = `Facebook a affiché un message de blocage (« ${hit} »).`;
      stop(`Arrêt automatique : ${state.error}`);
      return true;
    }
    return false;
  }

  function quotaReached() {
    return state.invites >= config.maxInvites;
  }

  /* ------------------------------------------------------------------ */
  /* Invitations dans une modale                                         */
  /* ------------------------------------------------------------------ */

  /**
   * Clique un bouton « Inviter » et vérifie que l'état a bien changé.
   * Sans cette vérification, un clic avalé par Facebook serait compté à tort.
   */
  async function clickInvite(button) {
    const person = D.personOf(button);

    if (config.skipAlreadyInvited && person.id && invitedCache.has(person.id)) {
      button.dataset.fbaiSkip = '1';
      state.skipped += 1;
      emit(`Déjà invité précédemment : ${person.name || person.id}`);
      return 'skipped';
    }

    emit(`Invitation de ${person.name || 'un contact'}…`);
    button.scrollIntoView({ block: 'center', behavior: 'instant' });
    await U.sleep(U.randInt(180, 450));
    U.realClick(button);

    // Le bouton doit devenir « Invité » (ou disparaître) dans les secondes qui suivent.
    const changed = await U.waitFor(() => !button.isConnected || !D.isInviteButton(button), {
      timeout: 4000,
      interval: 250,
    });

    if (!changed) {
      button.dataset.fbaiSkip = '1';
      state.failed += 1;
      emit(`Invitation non confirmée pour ${person.name || 'ce contact'} — ignoré.`);
      return 'failed';
    }

    if (button.isConnected) button.dataset.fbaiDone = '1';
    state.invites += 1;

    if (person.id) {
      invitedCache.add(person.id);
      // Awaité : deux écritures concurrentes sur chrome.storage s'écraseraient.
      await store.addInvited([person.id]);
    }
    await store.bumpDailyCount(1);
    emit(`Invitation envoyée à ${person.name || 'un contact'} (${state.invites}).`);
    return 'invited';
  }

  /**
   * Parcourt une modale : clique tous les boutons visibles, scrolle pour
   * charger la suite, s'arrête quand plus rien n'apparaît.
   */
  async function inviteEveryoneIn(dialog) {
    const scroller = D.findScroller(dialog);
    let idleRounds = 0;

    while (!state.stopRequested && idleRounds < 5 && !quotaReached()) {
      if (!(await checkpoint())) return;
      if (guardBlock()) return;

      const buttons = D.findInviteButtons(dialog);

      if (buttons.length === 0) {
        // Rien à cliquer : on charge la suite de la liste.
        const before = scroller.scrollTop;
        scroller.scrollTop = scroller.scrollHeight;
        emit(`Chargement de la suite de la liste… (${idleRounds + 1}/5)`);
        await U.sleep(U.randInt(1200, 2200));
        const grew = D.findInviteButtons(dialog).length > 0 || scroller.scrollTop > before;
        idleRounds = grew ? 0 : idleRounds + 1;
        continue;
      }

      idleRounds = 0;
      for (const button of buttons) {
        if (state.stopRequested || quotaReached()) break;
        if (!(await checkpoint())) return;
        if (!button.isConnected || !D.isInviteButton(button)) continue;

        const result = await clickInvite(button);
        if (guardBlock()) return;
        if (result === 'invited') await pace();
        else await U.sleep(U.randInt(300, 800));
      }
    }
  }

  /**
   * Ferme une modale précise (bouton de fermeture, sinon Échap).
   * On vise la modale qu'on a ouverte, jamais « la dernière visible » : sinon
   * on refermerait les volets latéraux de Facebook restés ouverts.
   */
  async function closeDialog(dialog) {
    if (!dialog || !dialog.isConnected) return;
    const close = D.findCloseButton(dialog);
    if (close) U.realClick(close);
    else {
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true })
      );
    }
    await U.waitFor(() => !dialog.isConnected || !U.isVisible(dialog), {
      timeout: 4000,
      interval: 200,
    });
    await U.sleep(U.randInt(400, 900));
  }

  /* ------------------------------------------------------------------ */
  /* Traitement d'une publication                                        */
  /* ------------------------------------------------------------------ */

  /** Ouvre la liste des réactions d'une publication et invite tout le monde. */
  async function processReactions(article) {
    const button = D.findReactionsButton(article);
    if (!button) {
      emit('Publication sans réactions détectables — ignorée.');
      return false;
    }

    button.scrollIntoView({ block: 'center', behavior: 'instant' });
    await U.sleep(U.randInt(500, 1100));

    // On mémorise les modales déjà ouvertes AVANT le clic. Facebook déclare ses
    // volets latéraux (notifications, messages) en role="dialog" : sans ce
    // repère, on prendrait le volet des notifications pour la liste des
    // réactions, et on n'y trouverait évidemment aucun bouton « Inviter ».
    const before = new Set(D.listDialogs());
    U.realClick(button);

    const dialog = await U.waitFor(() => D.findNewDialog(before), {
      timeout: 8000,
      interval: 250,
    });
    if (!dialog) {
      emit('La fenêtre des réactions ne s’est pas ouverte — publication suivante.');
      return false;
    }

    await U.sleep(U.randInt(700, 1400));

    if (!D.looksLikePeopleList(dialog)) {
      emit('La fenêtre ouverte n’est pas une liste de personnes — publication suivante.');
      await closeDialog(dialog);
      return false;
    }

    emit('Liste des réactions ouverte, envoi des invitations…');
    await inviteEveryoneIn(dialog);
    await closeDialog(dialog);
    return true;
  }

  /**
   * Commentateurs : Facebook ne place pas de bouton « Inviter » dans le fil des
   * commentaires. On ouvre donc la carte de profil au survol, qui l'expose
   * parfois. C'est volontairement du « meilleur effort » — beaucoup de
   * commentateurs ont de toute façon aussi réagi, et sont déjà couverts.
   */
  async function processCommenters(article) {
    // On déplie d'abord les commentaires masqués.
    for (let i = 0; i < 3 && !state.stopRequested; i += 1) {
      const more = D.findMoreCommentsButtons(article);
      if (!more.length) break;
      U.realClick(more[0]);
      emit('Affichage des commentaires masqués…');
      await U.sleep(U.randInt(1200, 2000));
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

      person.link.scrollIntoView({ block: 'center', behavior: 'instant' });
      const before = new Set(D.listDialogs());
      U.hover(person.link);
      await U.sleep(U.randInt(1400, 2200));

      // La carte de profil est une modale : on y cherche un bouton d'invitation.
      const card = D.findNewDialog(before);
      const button = card ? D.findInviteButtons(card)[0] : null;

      if (button) {
        await clickInvite(button);
        if (guardBlock()) return;
        await pace();
      } else {
        state.skipped += 1;
        emit(`Pas de bouton d’invitation pour ${person.name || 'ce commentateur'}.`);
      }

      // On referme la carte en déplaçant le curseur ailleurs.
      U.hover(document.body);
      await U.sleep(U.randInt(500, 900));
    }
  }

  /* ------------------------------------------------------------------ */
  /* Boucle principale                                                   */
  /* ------------------------------------------------------------------ */

  /** Scrolle le fil pour charger de nouvelles publications. */
  async function loadMorePosts(knownCount) {
    const before = document.documentElement.scrollHeight;
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
    emit('Chargement de publications plus anciennes…');
    await U.sleep(U.randInt(1800, 3000));
    const grew =
      document.documentElement.scrollHeight > before || D.findPosts().length > knownCount;
    return grew;
  }

  async function run(userConfig = {}) {
    if (state.running) return snapshot();

    config = { ...DEFAULTS, ...userConfig };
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

    FBAI.hud.show({ onStop: () => stop('Arrêt demandé.'), onPause: togglePause });
    emit('Démarrage…');

    try {
      invitedCache = config.skipAlreadyInvited ? await store.getInvited() : new Set();

      // Plafond journalier : il vaut pour toutes les sessions cumulées du jour.
      const alreadyToday = await store.getDailyCount();
      if (config.dailyCap > 0 && alreadyToday >= config.dailyCap) {
        state.error = `Plafond journalier déjà atteint (${alreadyToday}/${config.dailyCap}).`;
        emit(state.error);
        return finish();
      }
      if (config.dailyCap > 0) {
        config.maxInvites = Math.min(config.maxInvites, config.dailyCap - alreadyToday);
      }

      const processed = new Set();
      let barrenScrolls = 0;

      while (!state.stopRequested && state.posts < config.maxPosts && !quotaReached()) {
        if (!(await checkpoint())) break;
        if (guardBlock()) break;

        const posts = D.findPosts();
        const next = posts.find((p) => !processed.has(D.postKey(p)));

        if (!next) {
          const grew = await loadMorePosts(posts.length);
          barrenScrolls = grew ? 0 : barrenScrolls + 1;
          if (barrenScrolls >= 3) {
            emit('Plus aucune publication à charger.');
            break;
          }
          continue;
        }

        barrenScrolls = 0;
        processed.add(D.postKey(next));
        state.posts += 1;
        emit(`Publication ${state.posts}/${config.maxPosts} — ouverture des réactions…`);

        await processReactions(next);
        if (state.stopRequested) break;

        if (config.includeCommenters) {
          await processCommenters(next);
          if (state.stopRequested) break;
        }

        await U.humanPause(1500, 3500);
      }
    } catch (err) {
      state.error = err && err.message ? err.message : String(err);
      emit(`Erreur : ${state.error}`);
    }

    return finish();
  }

  function finish() {
    state.running = false;
    state.paused = false;
    const summary = state.error
      ? `Arrêté — ${state.invites} invitation(s) envoyée(s). ${state.error}`
      : `Terminé — ${state.invites} invitation(s) sur ${state.posts} publication(s).`;
    emit(summary);
    return snapshot();
  }

  return { run, stop, togglePause, snapshot, onUpdate, DEFAULTS };
})();
