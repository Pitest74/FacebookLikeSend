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
  continuerEnArrierePlan: true,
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
  continuerEnArrierePlan: el('continuerEnArrierePlan'),
};

/* ------------------------------------------------------------------ */
/* Réglages                                                            */
/* ------------------------------------------------------------------ */

async function loadSettings() {
  const stored = await chrome.storage.sync.get('config');
  const cfg = { ...DEFAULTS, ...(stored.config || {}) };
  // Avant la 1.11, l'arrière-plan était désactivé d'office : ce « non » n'était
  // pas un choix. Une seule fois, on passe donc au nouveau réglage par défaut.
  if (!stored.config?.fondParDefaut) cfg.continuerEnArrierePlan = true;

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
  fields.continuerEnArrierePlan.checked = cfg.continuerEnArrierePlan;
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
    continuerEnArrierePlan: fields.continuerEnArrierePlan.checked,
    fondParDefaut: true,
  };
}

async function saveSettings() {
  await chrome.storage.sync.set({ config: readSettings() });
}

// « input » et non « change » : la popup se ferme au premier clic à côté, et un
// chiffre à peine tapé serait perdu.
Object.values(fields).forEach((input) => input.addEventListener('input', saveSettings));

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

/** Met le journal en forme lisible : une entrée par bloc, détails indentés. */
function formaterJournal(journal) {
  const lignes = [
    '=== FB Auto Invite — journal d’exécution ===',
    `Généré le ${new Date().toLocaleString('fr-FR')}`,
    `${journal.length} entrée(s)`,
    '',
  ];

  for (const e of journal) {
    const heure = new Date(e.t).toLocaleTimeString('fr-FR');
    lignes.push(`[${heure}] pub ${e.publication} | ${e.invitations} invit. | ${e.echecs} échec(s)`);
    lignes.push(`  ${e.message}`);
    if (e.details) {
      JSON.stringify(e.details, null, 2)
        .split('\n')
        .forEach((l) => lignes.push(`    ${l}`));
    }
    lignes.push('');
  }
  return lignes.join('\n');
}

el('export-log').addEventListener('click', async () => {
  const res = await send('POPUP_LOG');
  const journal = res?.response?.journal || [];

  if (!journal.length) {
    el('phase').textContent = 'Journal vide — lance d’abord un test à blanc.';
    return;
  }

  // Téléchargement via un Blob : aucune permission supplémentaire requise.
  const blob = new Blob([formaterJournal(journal)], { type: 'text/plain;charset=utf-8' });
  const lien = document.createElement('a');
  lien.href = URL.createObjectURL(blob);
  lien.download = `fb-auto-invite-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.txt`;
  lien.click();
  setTimeout(() => URL.revokeObjectURL(lien.href), 10000);

  el('phase').textContent = `Journal téléchargé (${journal.length} entrées).`;
});

el('reset-memory').addEventListener('click', async () => {
  await chrome.storage.local.remove(['invitedProfiles', 'inviteHistory']);
  await send('POPUP_CLEAR_LOG');
  el('phase').textContent = 'Mémoire et journal effacés.';
});

// Mises à jour poussées en direct par le content script.
chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'FBAI_STATUS_BROADCAST') render(message.payload);
});

(async () => {
  await loadSettings();
  // On interroge la page elle-même : un état mémorisé peut dater d'avant un
  // rechargement, et laisser « Lancer » grisé alors que rien ne tourne.
  await send('POPUP_STATE');
})();
