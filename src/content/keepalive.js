/**
 * Maintien en éveil quand l'onglet passe en arrière-plan.
 *
 * Chrome ralentit les minuteurs d'un onglet caché : un déclenchement par
 * seconde, puis un par minute après cinq minutes. Une attente de 4 s
 * deviendrait 60 s.
 *
 * L'horloge est donc tenue par le service worker de l'extension, qui n'est pas
 * soumis à ce ralentissement et répond quand le délai est écoulé. (Un Web
 * Worker créé depuis la page ne convient pas : Chrome refuse d'en charger un
 * dont le script appartient à l'extension — SecurityError.)
 *
 * En complément, un son inaudible fait considérer l'onglet comme « en train de
 * jouer de l'audio ». Le navigateur exige un geste de l'utilisateur dans la
 * page pour le démarrer : c'est un bonus, le service worker est la garantie.
 */
window.FBAI = window.FBAI || {};

FBAI.keepalive = (() => {
  let audio = null;
  let actif = false;

  /** Au-delà, Chrome peut endormir le service worker : on découpe l'attente. */
  const TRANCHE_MS = 20000;

  /** Attente tenue par le service worker ; ne se résout pas s'il ne répond pas. */
  const horlogeExterne = (ms) =>
    new Promise((resoudre) => {
      try {
        chrome.runtime.sendMessage({ type: 'FBAI_SLEEP', ms }).then(
          (r) => r?.ok && resoudre('service-worker'),
          () => {}
        );
      } catch (_) {
        /* extension rechargée : la minuterie locale prendra le relais */
      }
    });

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
    demarrerSon();
  }

  function desactiver() {
    if (!actif) return;
    actif = false;
    arreterSon();
  }

  /**
   * Attente insensible au ralentissement. La première horloge qui sonne gagne :
   * la minuterie locale au premier plan, le service worker en arrière-plan.
   * Une panne de l'un ne peut donc jamais geler le moteur.
   */
  async function dormir(ms) {
    let gagnant = 'local';
    for (let reste = ms; reste > 0 || reste === ms; reste -= TRANCHE_MS) {
      const tranche = Math.max(0, Math.min(reste, TRANCHE_MS));
      gagnant = await Promise.race([
        horlogeExterne(tranche),
        new Promise((r) => setTimeout(() => r('local'), tranche)),
      ]);
    }
    return gagnant;
  }

  /** Le son a-t-il réellement démarré ? Sert à informer, pas à décider. */
  const sonActif = () => !!audio && audio.ctx.state === 'running';

  return { activer, desactiver, dormir, sonActif, estActif: () => actif };
})();
