/**
 * Panneau flottant injecté dans la page Facebook.
 * La popup de l'extension se ferme dès qu'on clique ailleurs : ce HUD est donc
 * le seul moyen de suivre et d'arrêter l'automatisation pendant qu'elle tourne.
 */
window.FBAI = window.FBAI || {};

FBAI.hud = (() => {
  let root = null;
  let els = {};
  let handlers = { onStop: () => {}, onPause: () => {}, onClose: () => {} };

  function build() {
    if (root) return;
    root = document.createElement('div');
    root.id = 'fbai-hud';
    root.innerHTML = `
      <div class="fbai-head">
        <div class="fbai-dot"></div>
        <div class="fbai-title">FB Auto Invite</div>
        <span class="fbai-badge" hidden>TEST</span>
        <button type="button" class="fbai-close" aria-label="Fermer FB Auto Invite">&times;</button>
      </div>
      <div class="fbai-body">
        <div class="fbai-stats">
          <div class="fbai-stat"><b data-k="invites">0</b><span>invit.</span></div>
          <div class="fbai-stat"><b data-k="posts">0</b><span>posts</span></div>
          <div class="fbai-stat"><b data-k="skipped">0</b><span>ignorés</span></div>
          <div class="fbai-stat"><b data-k="failed">0</b><span>échecs</span></div>
        </div>
        <div class="fbai-phase">En attente…</div>
        <div class="fbai-log"></div>
        <div class="fbai-actions">
          <button type="button" class="fbai-pause">Pause</button>
          <button type="button" class="fbai-stop">Arrêter</button>
        </div>
      </div>`;

    document.documentElement.appendChild(root);

    els = {
      dot: root.querySelector('.fbai-dot'),
      invites: root.querySelector('[data-k="invites"]'),
      posts: root.querySelector('[data-k="posts"]'),
      skipped: root.querySelector('[data-k="skipped"]'),
      failed: root.querySelector('[data-k="failed"]'),
      phase: root.querySelector('.fbai-phase'),
      log: root.querySelector('.fbai-log'),
      pause: root.querySelector('.fbai-pause'),
      stop: root.querySelector('.fbai-stop'),
      close: root.querySelector('.fbai-close'),
      badge: root.querySelector('.fbai-badge'),
    };

    els.stop.addEventListener('click', () => handlers.onStop());
    els.pause.addEventListener('click', () => handlers.onPause());
    // La croix arrête l'automatisation ET retire le panneau : fermer la
    // fenêtre doit tout fermer, pas laisser le moteur tourner en fond.
    els.close.addEventListener('click', () => handlers.onClose());
    makeDraggable(root, root.querySelector('.fbai-head'));
  }

  function makeDraggable(panel, grip) {
    let startX = 0;
    let startY = 0;
    let originLeft = 0;
    let originTop = 0;

    const onMove = (e) => {
      // Un glissement déjà armé par un vrai geste ne doit pas être détourné
      // par les mousemove que le moteur émet le long de ses trajectoires.
      if (!e.isTrusted) return;
      panel.style.left = `${originLeft + e.clientX - startX}px`;
      panel.style.top = `${originTop + e.clientY - startY}px`;
      panel.style.right = 'auto';
      panel.style.bottom = 'auto';
    };
    const onUp = (e) => {
      if (e && !e.isTrusted) return;
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };

    grip.addEventListener('mousedown', (e) => {
      // Les évènements simulés par l'extension ne doivent jamais armer le
      // glissement du panneau : seuls les vrais gestes de l'utilisateur comptent.
      if (!e.isTrusted) return;
      const rect = panel.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      originLeft = rect.left;
      originTop = rect.top;
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
      e.preventDefault();
    });
  }

  function show(callbacks) {
    build();
    if (callbacks) handlers = { ...handlers, ...callbacks };
    root.hidden = false;
  }

  function hide() {
    if (root) root.hidden = true;
  }

  /** Retire complètement le panneau du DOM. */
  function destroy() {
    document.getElementById('fbai-diag')?.remove();
    if (root) {
      root.remove();
      root = null;
      els = {};
    }
  }

  /** Quatre derniers messages distincts, pour ne plus rien perdre. */
  const journal = [];

  function update(state) {
    if (!root) return;
    els.invites.textContent = state.invites ?? 0;
    els.posts.textContent = state.posts ?? 0;
    els.skipped.textContent = state.skipped ?? 0;
    els.failed.textContent = state.failed ?? 0;
    const enTest = !!state.config?.dryRun;
    const enFond = !!state.config?.continuerEnArrierePlan;
    els.badge.hidden = !(enTest || enFond);
    els.badge.textContent = enTest ? 'TEST' : 'FOND';
    els.badge.title = enFond && !enTest
      ? 'Continue même onglet masqué'
      : 'Aucune invitation envoyée';

    if (state.phase && state.phase !== els.phase.textContent) {
      // On archive le message sortant : la ligne courante est écrasée en
      // permanence, et c'est justement l'historique qui permet de comprendre
      // ce qui s'est passé sur les publications précédentes.
      if (els.phase.textContent) {
        journal.unshift(els.phase.textContent);
        journal.length = Math.min(journal.length, 4);
        els.log.textContent = journal.join('\n');
      }
      els.phase.textContent = state.phase;
    }
    els.pause.textContent = state.paused ? 'Reprendre' : 'Pause';
    // Une fois l'exécution terminée, « Arrêter » n'a plus de sens : le bouton
    // devient le moyen de refermer le panneau.
    els.stop.textContent = state.running ? 'Arrêter' : 'Fermer';
    els.pause.disabled = !state.running;
    root.classList.toggle('is-running', !!state.running && !state.paused);
    root.classList.toggle('is-error', !!state.error);
  }

  return { show, hide, destroy, update };
})();
