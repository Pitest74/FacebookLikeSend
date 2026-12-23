/**
 * Test de bout en bout de la VRAIE extension.
 *
 * Le dossier du projet est chargé tel quel dans Chromium (manifest, service
 * worker, popup, monde isolé), et www.facebook.com est remplacé par la réplique
 * tests/fixtures/facebook-reel.html, calquée sur les journaux réels.
 *
 *   node tests/extension.test.js            tous les scénarios, 3 de front
 *   node tests/extension.test.js icones     ceux dont le nom contient « icones »
 */
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const path = require('path');
const { chromium } = require('playwright');

const RACINE = process.env.EXTENSION || path.join(__dirname, '..');
const REPLIQUE = fs.readFileSync(path.join(__dirname, 'fixtures', 'facebook-reel.html'), 'utf8');
const ANCIENNE = fs.readFileSync(path.join(__dirname, 'fixtures', 'facebook-page.html'), 'utf8');
const PAGE = 'https://www.facebook.com/profile.php?id=61585108048970';
const navigateur =
  process.env.CHROME_PATH ||
  [chromium.executablePath(), '/opt/pw-browsers/chromium'].find((p) => fs.existsSync(p));

const REGLAGES = {
  maxPosts: 30, maxInvites: 500, hourlyCap: 0, dailyCap: 0,
  delayMin: 4000, delayMax: 11000, batchSize: 0, batchPauseMin: 0, batchPauseMax: 0,
  skipAlreadyInvited: true, stopOnBlock: true, diviseurTest: 40,
};

/**
 * Chrome est lancé comme un programme ordinaire, avec le mode développeur,
 * puis piloté à distance. (L'onglet masqué a son propre test, arriere-plan :
 * Playwright fait croire à chaque onglet qu'il est au premier plan.)
 */
async function ouvrir() {
  const profil = fs.mkdtempSync(path.join(os.tmpdir(), 'fbai-'));
  fs.mkdirSync(path.join(profil, 'Default'));
  // Mode développeur, comme chez quiconque installe une extension non empaquetée.
  fs.writeFileSync(
    path.join(profil, 'Default', 'Preferences'),
    JSON.stringify({ extensions: { ui: { developer_mode: true } } })
  );
  const chrome = spawn(navigateur, [
    '--headless=new', '--no-sandbox', '--no-first-run', '--window-size=1400,900',
    '--remote-debugging-port=0', `--user-data-dir=${profil}`,
    `--disable-extensions-except=${RACINE}`, `--load-extension=${RACINE}`, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  const adresse = await new Promise((resoudre, rejeter) => {
    let sortie = '';
    chrome.stderr.on('data', (d) => {
      sortie += d;
      const m = sortie.match(/ws:\/\/\S+/);
      if (m) resoudre(m[0]);
    });
    chrome.on('exit', () => rejeter(new Error('Chrome ne démarre pas')));
  });
  const nav = await chromium.connectOverCDP(adresse, { noDefaults: true });
  const ctx = nav.contexts()[0];
  await ctx.route(/facebook\.com/, (r) => r.fulfill({
    contentType: 'text/html',
    body: r.request().url().includes('replique=ancienne') ? ANCIENNE : REPLIQUE,
  }));
  // Chrome embarque ses propres extensions : on attend la nôtre.
  const laNotre = (w) => w.url().endsWith('/src/background.js');
  const sw =
    ctx.serviceWorkers().find(laNotre) ||
    (await ctx.waitForEvent('serviceworker', { predicate: laNotre, timeout: 10000 }));
  const popupUrl = `chrome-extension://${sw.url().split('/')[2]}/src/popup/popup.html`;
  const fb = await ctx.newPage();
  const popup = await ctx.newPage();

  const envoyer = (type, config) =>
    popup.evaluate(([t, c]) => chrome.runtime.sendMessage({ type: t, config: c }), [type, config]);
  const etat = async () => (await envoyer('POPUP_STATE')).response?.state;

  return {
    ctx, sw, fb, popup, popupUrl, envoyer, etat,
    async aller(params = '', url = PAGE) {
      await fb.goto(url + params);
      await popup.goto(popupUrl);
      await fb.bringToFront();
    },
    lancer: (config = {}) => envoyer('POPUP_START', { ...REGLAGES, ...config }),
    async finir(maxS = 50) {
      const limite = Date.now() + maxS * 1000;
      let s;
      do {
        await new Promise((r) => setTimeout(r, 300));
        s = await etat();
      } while (s?.running && Date.now() < limite);
      return { ...s, ...(await this.traces()) };
    },
    traces: () =>
      fb.evaluate(() => ({
        ouvertes: window.__OUVERTES || window.__OUVERTURES_MODALE,
        noms: window.__INVITES || window.__INVITATIONS_ENVOYEES,
        interdits: window.__INTERDITS || window.__CLICS_JAIME,
        boites: document.querySelectorAll('[role=dialog]').length,
      })),
    journal: () => popup.evaluate(async () => (await chrome.storage.local.get('runLog')).runLog || []),
    async fermer() {
      const fin = new Promise((r) => chrome.once('exit', r));
      chrome.kill('SIGKILL');
      await fin;
      await nav.close().catch(() => {});
      fs.rmSync(profil, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}

/* ------------------------------------------------------------------ */

const suite = (n) => Array.from({ length: n }, (_, i) => i);

const SCENARIOS = {
  async 'toutes les publications, dans l’ordre'(x, ok) {
    await x.aller('&posts=7&lignes=4');
    await x.lancer();
    const s = await x.finir();
    ok('les 7 publications ouvertes, une seule fois, dans l’ordre', s.ouvertes, suite(7));
    ok('3 personnes invitées par publication', s.noms.length, 21);
    ok('le compteur affiché est exact', s.invites, 21);
    ok('aucun clic interdit', s.interdits, []);
    ok('aucune fenêtre laissée ouverte', s.boites, 0);
    ok('arrêt propre', [s.running, s.error], [false, null]);
  },
  async 'liste longue de 45 personnes'(x, ok) {
    await x.aller('&posts=1&lignes=45');
    await x.lancer();
    const s = await x.finir();
    ok('44 invitations sur 44 possibles', [s.noms.length, new Set(s.noms).size], [44, 44]);
  },
  async 'boutons réduits à des icones'(x, ok) {
    await x.aller('&posts=4&rangee=icones&recouvre=1');
    await x.lancer();
    const s = await x.finir();
    ok('4 publications ouvertes', s.ouvertes, suite(4));
    ok('aucun clic interdit', s.interdits, []);
  },
  async 'mise en page compacte, par les statistiques'(x, ok) {
    await x.aller('&posts=5&lignes=4&rangee=compacte&sansreaction=1');
    await x.lancer({ dryRun: true });
    let s = await x.finir(90);
    ok('les 4 publications avec réactions, dans l’ordre', s.ouvertes, [0, 2, 3, 4]);
    ok('test à blanc : 12 prévues, 0 envoyée', [s.invites, s.noms.length], [12, 0]);
    ok('aucun clic interdit', s.interdits, []);
    ok('revenu sur la Page', new URL(x.fb.url()).pathname, '/profile.php');
    ok('arrêt propre', [s.running, s.error, s.failed], [false, null, 0]);
    await x.lancer({ maxPosts: 1 });
    s = await x.finir();
    ok('vrai lancement : 3 envoyées', s.noms.length, 3);
    ok('toujours aucun clic interdit', s.interdits, []);
  },
  async 'compteur en toutes lettres'(x, ok) {
    await x.aller('&posts=4&compteur=phrase');
    await x.lancer();
    const s = await x.finir();
    ok('4 publications ouvertes', s.ouvertes, suite(4));
    ok('aucun clic interdit', s.interdits, []);
  },
  async 'nombre de publications respecté'(x, ok) {
    await x.aller('&posts=9');
    await x.lancer({ maxPosts: 2 });
    const s = await x.finir();
    ok('2 publications, pas une de plus', s.ouvertes, [0, 1]);
  },
  async 'profil personnel'(x, ok) {
    await x.aller('&posts=6&mode=perso');
    await x.lancer();
    const s = await x.finir();
    ok('arrêt après 2 listes', s.ouvertes, [0, 1]);
    ok('aucune demande d’ami envoyée', s.interdits, []);
    ok('explication affichée', /profil personnel/.test(s.error || ''), true);
  },
  async 'accueil Facebook refusé'(x, ok) {
    await x.aller('', 'https://www.facebook.com/');
    await x.lancer();
    const s = await x.finir(10);
    ok('rien n’est ouvert', s.ouvertes, []);
    ok('explication affichée', /accueil/.test(s.error || ''), true);
  },
  async 'Facebook refuse en silence'(x, ok) {
    await x.aller('&posts=3&lignes=12&limite=4');
    await x.lancer();
    const s = await x.finir();
    ok('arrêt après 3 refus d’affilée', [s.noms.length, s.failed], [4, 3]);
    ok('explication affichée', /n’accepte plus/.test(s.error || ''), true);
  },
  async 'test à blanc puis seconde session'(x, ok) {
    await x.aller('&posts=3');
    await x.lancer({ dryRun: true });
    let s = await x.finir();
    ok('test à blanc : 9 prévues, 0 envoyée', [s.invites, s.noms.length], [9, 0]);
    await x.lancer();
    s = await x.finir();
    ok('vrai lancement : 9 envoyées', s.noms.length, 9);
    await x.aller('&posts=3');
    await x.lancer();
    s = await x.finir();
    ok('relance : 0 doublon', s.noms.length, 0);
  },
  async 'popup : rechargement, fermeture, relance'(x, ok) {
    await x.aller('&posts=4');
    // Taper sans quitter le champ, puis fermer : le réglage doit rester.
    await x.popup.evaluate(() => { document.getElementById('settings').open = true; });
    const avant = await x.popup.inputValue('#maxPosts');
    await x.popup.fill('#maxPosts', '3');
    await x.popup.waitForTimeout(200);
    await x.popup.reload();
    await x.popup.waitForTimeout(500);
    ok('réglage gardé sans quitter le champ', await x.popup.inputValue('#maxPosts'), '3');
    await x.popup.evaluate(() => { document.getElementById('settings').open = true; });
    await x.popup.fill('#maxPosts', avant);
    await x.popup.waitForTimeout(200);

    // Avant la 1.11, l'arrière-plan était désactivé d'office ; ensuite, un « non » est un choix.
    const fond = async (config) => {
      await x.popup.evaluate((c) => chrome.storage.sync.set({ config: c }), config);
      await x.popup.reload();
      await x.popup.waitForFunction(() => document.getElementById('maxPosts').value === '30');
      return x.popup.isChecked('#continuerEnArrierePlan');
    };
    ok('ancien réglage : arrière-plan activé', await fond({ maxPosts: 30, continuerEnArrierePlan: false }), true);
    ok('désactivé exprès : respecté', await fond({ maxPosts: 30, continuerEnArrierePlan: false, fondParDefaut: true }), false);

    await x.lancer();
    await x.fb.waitForTimeout(1200);
    await x.popup.reload();
    await x.popup.waitForTimeout(500);
    const grise = () => x.popup.evaluate(() => document.getElementById('start').disabled);
    ok('« Lancer » grisé pendant l’exécution', await grise(), true);
    await x.fb.reload();
    await x.popup.reload();
    await x.popup.waitForTimeout(500);
    ok('« Lancer » disponible après rechargement de la page', await grise(), false);

    // Fermer puis relancer aussitôt ne doit pas faire tourner deux moteurs.
    await x.lancer();
    await x.fb.waitForTimeout(1500);
    await x.envoyer('POPUP_CLOSE');
    ok('panneau retiré', await x.fb.evaluate(() => !document.getElementById('fbai-hud')), true);
    await x.lancer();
    // Le second moteur attend que le premier ait fini de s'arrêter.
    for (let i = 0; i < 40 && !(await x.etat())?.running; i += 1) await x.fb.waitForTimeout(200);
    const s = await x.finir();
    ok('personne invité deux fois', s.noms.length, new Set(s.noms).size);
    // Le rechargement remet __INVITES à zéro : on compte aussi ceux d'avant.
    ok('toutes les personnes invitées',
      await x.fb.evaluate(() => JSON.parse(sessionStorage.getItem('dejaInvite')).length), 12);
  },
  async 'autres mises en page, volet de notifications ouvert'(x, ok) {
    await x.aller('&replique=ancienne');
    await x.lancer();
    const s = await x.finir();
    ok('6 publications ouvertes, pas celle sans réaction', s.ouvertes, [
      'post-435', 'post-4', 'post-tout-grise', 'post-emoji-texte', 'post-sans-href', 'post-sans-role-article',
    ]);
    ok('12 personnes, aucune deux fois', [s.noms.length, new Set(s.noms).size], [12, 12]);
    ok('personne de déjà abonné ou invité', s.noms.filter((n) =>
      ['Catherine Coeurdevey', 'Guillaume Bovet', 'Anne Girard', 'Yves Rolland'].includes(n)), []);
    ok('aucun « J’aime »', s.interdits, []);
    ok('le volet de notifications est resté ouvert', s.boites, 1);
    ok('aucun échec', s.failed, 0);
  },
  async 'message de blocage et plafond'(x, ok) {
    await x.aller('&posts=2&lignes=10');
    await x.lancer({ dailyCap: 3 });
    let s = await x.finir();
    ok('plafond de 24 h respecté', s.noms.length, 3);
    await x.lancer({ dailyCap: 3 });
    s = await x.finir();
    ok('relance refusée, avec explication', [s.noms.length, /Plafond/.test(s.error || '')], [3, true]);
    await x.fb.evaluate(() => {
      const d = document.body.appendChild(document.createElement('div'));
      d.setAttribute('role', 'alert');
      d.textContent = 'Vous allez trop vite, réessayez plus tard';
    });
    await x.lancer();
    s = await x.finir();
    ok('arrêt immédiat sur message de blocage', [s.noms.length, /blocage/.test(s.error || '')], [3, true]);
  },
  async 'extension rechargée, page déjà ouverte'(x, ok) {
    await x.aller('&posts=3');
    const attente = x.ctx.waitForEvent('serviceworker', { timeout: 15000 }).catch(() => null);
    await x.sw.evaluate(() => { setTimeout(() => chrome.runtime.reload(), 50); });
    await attente;
    await x.fb.waitForTimeout(1500);
    x.popup = await x.ctx.newPage();
    for (let i = 0; i < 20; i += 1) {
      if (await x.popup.goto(x.popupUrl).then(() => true, () => false)) break;
      await x.fb.waitForTimeout(500);
    }
    await x.fb.bringToFront();
    const r = await x.popup.evaluate(
      (c) => chrome.runtime.sendMessage({ type: 'POPUP_START', config: c }), REGLAGES);
    ok('le lancement répond', r?.ok, true);
    let t;
    for (let i = 0; i < 100; i += 1) {
      await x.fb.waitForTimeout(300);
      t = await x.traces();
      if (t.noms.length >= 9) break;
    }
    ok('les 9 personnes sont invitées sans recharger Facebook', t.noms.length, 9);
  },
};

/* ------------------------------------------------------------------ */

async function jouer(nom) {
  const lignes = [];
  let echecs = 0;
  const ok = (quoi, obtenu, attendu) => {
    const bon = JSON.stringify(obtenu) === JSON.stringify(attendu);
    if (!bon) echecs += 1;
    lignes.push(`  ${bon ? 'ok ' : 'KO '} ${quoi}${bon ? '' : ` → ${JSON.stringify(obtenu)} au lieu de ${JSON.stringify(attendu)}`}`);
  };
  const debut = Date.now();
  let x;
  try {
    x = await ouvrir();
    await SCENARIOS[nom](x, ok);
    if (echecs) (await x.journal()).slice(-12).forEach((e) => lignes.push(`       · ${e.message}`));
  } catch (err) {
    echecs += 1;
    lignes.push(`  KO  ${err.message.split('\n')[0]}`);
  } finally {
    await x?.fermer().catch(() => {});
  }
  console.log(`\n${nom} (${Math.round((Date.now() - debut) / 1000)} s)\n${lignes.join('\n')}`);
  return echecs;
}

(async () => {
  const file = Object.keys(SCENARIOS).filter((n) => !process.argv[2] || n.includes(process.argv[2]));
  let echecs = 0;
  const ouvrier = async () => {
    while (file.length) {
      const n = await jouer(file.shift());
      echecs += n; // après l’attente : sinon les ouvriers s’écrasent leur total
    }
  };
  await Promise.all([ouvrier(), ouvrier(), ouvrier()]);
  console.log(echecs ? `\n${echecs} échec(s).` : '\nTous les tests passent.');
  process.exit(echecs ? 1 : 0);
})();
