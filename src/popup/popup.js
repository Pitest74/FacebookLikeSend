/**
 * Popup : réglages, lancement, et affichage en direct de l'avancement.
 * Les commandes transitent par le service worker, qui les relaie à l'onglet
 * Facebook actif (et réinjecte le content script si besoin).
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
  skipAlreadyInvited: true,
  stopOnBlock: true,
  includeCommenters: false,
};

const el = (id) => document.getElementById(id);
const fields = {
  maxPosts: el('maxPosts'),
  maxInvites: el('maxInvites'),
  hourlyCap: el('hourlyCap'),
  dailyCap: el('dailyCap'),
  delayMin: el('delayMin'),
  delayMax: el('delayMax'),
  batchSize: el('batchSize'),
  batchPause: el('batchPause'),
  skipAlreadyInvited: el('skipAlreadyInvited'),
  stopOnBlock: el('stopOnBlock'),
  includeCommenters: el('includeCommenters'),
};

/* ------------------------------------------------------------------ */
/* Réglages                                                            */
/* ------------------------------------------------------------------ */

async function loadSettings() {
  const stored = await chrome.storage.sync.get('config');
  const cfg = { ...DEFAULTS, ...(stored.config || {}) };

  fields.maxPosts.value = cfg.maxPosts;
  fields.maxInvites.value = cfg.maxInvites;
  fields.hourlyCap.value = cfg.hourlyCap;
  fields.dailyCap.value = cfg.dailyCap;
  fields.delayMin.value = cfg.delayMin / 1000;
  fields.delayMax.value = cfg.delayMax / 1000;
  fields.batchSize.value = cfg.batchSize;
  fields.batchPause.value = Math.round(cfg.batchPauseMin / 1000);
  fields.skipAlreadyInvited.checked = cfg.skipAlreadyInvited;
  fields.stopOnBlock.checked = cfg.stopOnBlock;
  fields.includeCommenters.checked = cfg.includeCommenters;
}

/** Lit le formulaire et remet les valeurs dans des bornes sûres. */
function readSettings() {
  const num = (input, fallback) => {
    const v = parseFloat(input.value);
    return Number.isFinite(v) ? v : fallback;
  };

  const delayMin = Math.max(1, num(fields.delayMin, 4)) * 1000;
  const delayMax = Math.max(delayMin / 1000 + 0.5, num(fields.delayMax, 11)) * 1000;
  const batchPause = Math.max(0, num(fields.batchPause, 180)) * 1000;

  return {
    maxPosts: Math.max(1, Math.round(num(fields.maxPosts, 30))),
    maxInvites: Math.max(1, Math.round(num(fields.maxInvites, 40))),
    hourlyCap: Math.max(0, Math.round(num(fields.hourlyCap, 25))),
    dailyCap: Math.max(0, Math.round(num(fields.dailyCap, 80))),
    delayMin,
    delayMax,
    batchSize: Math.max(0, Math.round(num(fields.batchSize, 8))),
    batchPauseMin: batchPause,
    batchPauseMax: Math.round(batchPause * 1.8),
    skipAlreadyInvited: fields.skipAlreadyInvited.checked,
    stopOnBlock: fields.stopOnBlock.checked,
    includeCommenters: fields.includeCommenters.checked,
  };
}

async function saveSettings() {
  await chrome.storage.sync.set({ config: readSettings() });
}

Object.values(fields).forEach((input) => input.addEventListener('change', saveSettings));

/* ------------------------------------------------------------------ */
/* Affichage                                                           */
/* ------------------------------------------------------------------ */

function showError(message) {
  const box = el('error');
  box.hidden = !message;
  box.textContent = message || '';
}

function render(state) {
  if (!state) return;
  el('stat-invites').textContent = state.invites ?? 0;
  el('stat-posts').textContent = state.posts ?? 0;
  el('stat-skipped').textContent = state.skipped ?? 0;
  if (state.phase) el('phase').textContent = state.phase;

  el('start').disabled = !!state.running;
  el('pause').disabled = !state.running;
  el('stop').disabled = !state.running;
  el('pause').textContent = state.paused ? 'Reprendre' : 'Pause';
}

/* ------------------------------------------------------------------ */
/* Commandes                                                           */
/* ------------------------------------------------------------------ */

async function send(type, extra = {}) {
  showError('');
  try {
    const res = await chrome.runtime.sendMessage({ type, ...extra });
    if (!res?.ok) {
      showError(res?.error || 'Commande impossible.');
      return null;
    }
    if (res.response?.state) render(res.response.state);
    else if (res.lastStatus) render(res.lastStatus);
    return res;
  } catch (err) {
    showError(err.message);
    return null;
  }
}

el('start').addEventListener('click', async () => {
  await saveSettings();
  el('start').disabled = true;
  el('phase').textContent = 'Démarrage…';
  const res = await send('POPUP_START', { config: readSettings() });
  if (!res) el('start').disabled = false;
});

el('pause').addEventListener('click', () => send('POPUP_PAUSE'));
el('stop').addEventListener('click', () => send('POPUP_STOP'));

el('close-panel').addEventListener('click', async () => {
  await send('POPUP_CLOSE');
  el('phase').textContent = 'Automatisation arrêtée et panneau fermé.';
});

el('dryrun').addEventListener('click', async () => {
  await saveSettings();
  el('phase').textContent = 'Test à blanc en cours…';
  // Même parcours qu'un vrai lancement, mais aucun clic « Inviter » n'est émis.
  const res = await send('POPUP_START', { config: { ...readSettings(), dryRun: true } });
  if (!res) el('phase').textContent = 'Test à blanc impossible.';
});

el('diag').addEventListener('click', async () => {
  const res = await send('POPUP_DIAG');
  el('phase').textContent = res
    ? 'Rapport affiché sur la page Facebook — clique « Copier » puis colle-le.'
    : 'Diagnostic impossible.';
});

el('reset-memory').addEventListener('click', async () => {
  await chrome.storage.local.remove(['invitedProfiles', 'inviteHistory']);
  el('phase').textContent = 'Mémoire des invitations effacée.';
});

// Mises à jour poussées en direct par le content script.
chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'FBAI_STATUS_BROADCAST') render(message.payload);
});

(async () => {
  await loadSettings();
  const res = await chrome.runtime.sendMessage({ type: 'POPUP_LAST_STATUS' }).catch(() => null);
  if (res?.lastStatus) render(res.lastStatus);
})();
