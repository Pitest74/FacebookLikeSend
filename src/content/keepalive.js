/**
 * Maintien en éveil quand l'onglet passe en arrière-plan.
 *
 * Deux obstacles distincts empêchent une extension de travailler dans un
 * onglet masqué, et il faut traiter les deux :
 *
 *  1. Le moteur s'arrête lui-même — c'est un choix de prudence, désactivable
 *     par le réglage « continuer en arrière-plan ».
 *  2. Chrome ralentit les minuteurs de l'onglet caché : un déclenchement par
 *     seconde, puis un par minute après cinq minutes. Une attente de 4 s
 *     deviendrait 60 s. Ce module y répond de deux façons.
 *
 * L'horloge passe par un Web Worker, dont les minuteurs échappent au
 * ralentissement agressif. En complément, un son inaudible fait considérer
 * l'onglet comme « en train de jouer de l'audio », ce qui l'exempte
 * entièrement du ralentissement — mais le navigateur exige un geste de
 * l'utilisateur dans la page pour démarrer le son, ce qu'on ne peut pas
 * fabriquer. Le son est donc un bonus, le worker la garantie.
 */
window.FBAI = window.FBAI || {};

FBAI.keepalive = (() => {
  let worker = null;
  let audio = null;
  let actif = false;
  let prochainId = 1;
  const enAttente = new Map();

  /* ------------------------------------------------------------------ */
  /* Horloge par Web Worker                                              */
  /* ------------------------------------------------------------------ */

  function demarrerWorker() {
    if (worker) return true;
    try {
      worker = new Worker(chrome.runtime.getURL('src/content/tick-worker.js'));
      worker.addEventListener('message', (e) => {
        const resoudre = enAttente.get(e.data?.id);
        if (resoudre) {
          enAttente.delete(e.data.id);
          resoudre();
        }
      });
      // new Worker() n'échoue PAS de façon synchrone quand le fichier est
      // introuvable ou refusé : l'erreur arrive plus tard. Sans ce
      // gestionnaire, `worker` resterait défini, les attentes ne seraient
      // jamais résolues, et le moteur gèlerait entièrement.
      worker.addEventListener('error', () => arreterWorker());
      return true;
    } catch (_) {
      // Worker indisponible (politique de sécurité de la page) : on retombe
      // sur setTimeout, plus lent en arrière-plan mais fonctionnel.
      worker = null;
      return false;
    }
  }

  function arreterWorker() {
    if (!worker) return;
    worker.terminate();
    worker = null;
    // Les attentes en cours ne doivent pas rester suspendues indéfiniment.
    enAttente.forEach((resoudre) => resoudre());
    enAttente.clear();
  }

  /* ------------------------------------------------------------------ */
  /* Son inaudible                                                       */
  /* ------------------------------------------------------------------ */

  /**
   * Un onglet qui joue de l'audio est exempté du ralentissement des minuteurs.
   * Le navigateur refuse de démarrer le son sans geste de l'utilisateur : on
   * tente au lancement, puis on retente au premier vrai clic dans la page.
   */
  function demarrerSon() {
    if (audio) return;
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const oscillateur = ctx.createOscillator();
      const volume = ctx.createGain();
      volume.gain.value = 0; // strictement inaudible
      oscillateur.connect(volume).connect(ctx.destination);
      oscillateur.start();
      audio = { ctx, oscillateur };

      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
        // Un vrai clic de l'utilisateur suffira à l'autoriser.
        document.addEventListener(
          'pointerdown',
          (e) => {
            if (e.isTrusted) ctx.resume().catch(() => {});
          },
          { once: true, capture: true }
        );
      }
    } catch (_) {
      audio = null;
    }
  }

  function arreterSon() {
    if (!audio) return;
    try {
      audio.oscillateur.stop();
      audio.ctx.close();
    } catch (_) {
      /* déjà fermé */
    }
    audio = null;
  }

  /* ------------------------------------------------------------------ */
  /* Interface                                                           */
  /* ------------------------------------------------------------------ */

  function activer() {
    if (actif) return;
    actif = true;
    demarrerWorker();
    demarrerSon();
  }

  function desactiver() {
    if (!actif) return;
    actif = false;
    arreterWorker();
    arreterSon();
  }

  /**
   * Attente déléguée au worker quand le maintien est actif.
   * Utilisée par FBAI.utils.sleep, donc par tout le reste du moteur.
   */
  function dormir(ms) {
    if (!actif || !worker) return new Promise((r) => setTimeout(r, ms));

    return new Promise((resoudre) => {
      const id = prochainId++;
      let fini = false;
      const terminer = () => {
        if (fini) return;
        fini = true;
        enAttente.delete(id);
        resoudre();
      };

      enAttente.set(id, terminer);
      // Filet de sécurité : quelle que soit la raison pour laquelle le worker
      // ne répondrait pas, une attente ne doit jamais geler le moteur. Mieux
      // vaut avancer un peu tard que rester bloqué.
      setTimeout(terminer, ms + 2000);
      worker.postMessage({ id, ms });
    });
  }

  /** Le son a-t-il réellement démarré ? Sert à informer, pas à décider. */
  const sonActif = () => !!audio && audio.ctx.state === 'running';

  return { activer, desactiver, dormir, sonActif, estActif: () => actif };
})();
