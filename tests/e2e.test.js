/**
 * Test de bout en bout dans un vrai Chromium.
 *
 * Charge le code réel des content scripts dans une réplique du DOM de Facebook
 * (tests/fixtures/facebook-page.html) et fait tourner le moteur.
 *
 * Ce que ce test attrape et que jsdom ne peut pas attraper : la géométrie
 * réelle des éléments, document.elementFromPoint, le défilement animé, la
 * superposition du HUD, et le fait qu'un évènement émis sur les mauvaises
 * coordonnées n'atteint jamais sa cible.
 *
 * Usage : node tests/e2e.test.js [--headed] [--slow]
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src', 'content');
const FIXTURE = 'file://' + path.join(__dirname, 'fixtures', 'facebook-page.html');

// Chromium fourni par l'environnement ; Playwright en attend une autre révision.
const CHROME = process.env.CHROME_PATH || '/opt/pw-browsers/chromium-1194/chrome-linux/chrome';

const SCRIPTS = [
  'utils.js',
  'keepalive.js',
  'human.js',
  'i18n.js',
  'dom.js',
  'store.js',
  'hud.js',
  'diag.js',
  'engine.js',
];

const SOURCE_WORKER = fs.readFileSync(path.join(SRC, 'tick-worker.js'), 'utf8');

/** Faux API chrome.* : stockage en mémoire, messagerie inerte. */
const CHROME_STUB = `
  window.__SOURCE_WORKER = ${JSON.stringify(SOURCE_WORKER)};
  (() => {
    const memoire = {};
    const zone = () => ({
      get: async (cle) => {
        const cles = Array.isArray(cle) ? cle : [cle];
        const out = {};
        cles.forEach((k) => { if (k in memoire) out[k] = memoire[k]; });
        return out;
      },
      set: async (obj) => { Object.assign(memoire, obj); },
      remove: async (cles) => { [].concat(cles).forEach((k) => delete memoire[k]); },
    });
    window.chrome = {
      storage: { local: zone(), sync: zone() },
      runtime: {
        sendMessage: async () => {},
        onMessage: { addListener: () => {} },
        getManifest: () => ({ version: 'test' }),
        // Le maintien en arrière-plan charge un Worker par cette URL. On sert
        // le vrai code via un blob : ainsi le test exerce le chemin réel, et
        // pas le repli sur setTimeout.
        getURL: () =>
          URL.createObjectURL(new Blob([window.__SOURCE_WORKER], { type: 'text/javascript' })),
      },
    };
    window.__MEMOIRE = memoire;
  })();
`;

/* ------------------------------------------------------------------ */

let failures = 0;
const check = (nom, obtenu, attendu) => {
  const ok = JSON.stringify(obtenu) === JSON.stringify(attendu);
  if (!ok) failures++;
  console.log(
    `${ok ? 'ok  ' : 'FAIL'}  ${nom} -> ${JSON.stringify(obtenu)} (attendu ${JSON.stringify(attendu)})`
  );
};
const checkTrue = (nom, obtenu) => check(nom, !!obtenu, true);

/* ------------------------------------------------------------------ */

async function preparerPage(browser) {
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });

  page.on('pageerror', (err) => {
    failures++;
    console.log(`FAIL  erreur JS dans la page : ${err.message}`);
  });

  await page.goto(FIXTURE);
  await page.addScriptTag({ content: CHROME_STUB });
  await page.addStyleTag({ content: fs.readFileSync(path.join(SRC, 'hud.css'), 'utf8') });

  for (const f of SCRIPTS) {
    await page.addScriptTag({ content: fs.readFileSync(path.join(SRC, f), 'utf8') });
  }
  return page;
}

/** Réglages rapides : on teste la logique, pas la durée des pauses. */
const CONFIG_RAPIDE = {
  maxPosts: 10,
  maxInvites: 50,
  hourlyCap: 0,
  dailyCap: 0,
  delayMin: 1,
  delayMax: 30,
  batchSize: 0,
  batchPauseMin: 0,
  batchPauseMax: 0,
  skipAlreadyInvited: true,
  stopOnBlock: true,
  includeCommenters: false,
};

async function main() {
  const browser = await chromium.launch({
    executablePath: CHROME,
    headless: !process.argv.includes('--headed'),
  });

  /* === 1. Repérage : mesure des boutons et des fenêtres ============ */

  console.log('--- Repérage des éléments ---');
  {
    const page = await preparerPage(browser);

    const reperes = await page.evaluate(() => {
      const D = window.FBAI.dom;
      const posts = D.findPosts();
      return {
        nbPosts: posts.length,
        boutons: posts.map((p) => {
          const b = D.findReactionsButton(p);
          if (!b) return null;
          // elementFromPoint ne répond que dans le viewport : on amène l'élément
          // à l'écran, exactement comme le fait le moteur avant de cliquer.
          b.scrollIntoView({ block: 'center', behavior: 'instant' });
          const r = b.getBoundingClientRect();
          return {
            post: p.dataset.testid,
            texte: (b.innerText || '').replace(/\s+/g, ' ').trim(),
            aria: b.getAttribute('aria-label'),
            // Le point que viserait un clic est-il bien sur le bouton ?
            cibleAuCentre: (() => {
              const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
              return el ? (el.closest('[data-role="ouvrir-reactions"]') ? 'compteur' : el.tagName) : null;
            })(),
          };
        }),
        candidats: posts.map((p) => D.findReactionsCandidates(p).length),
        dialoguesOuverts: D.listDialogs().length,
      };
    });

    // La publication sans role="article" doit être trouvée par sa rangée d'actions.
    check('publications détectées', reperes.nbPosts, 7);
    check('compteur trouvé sur la publication à 435 réactions',
      reperes.boutons[0] && reperes.boutons[0].texte, '435');
    check('compteur trouvé sur la publication à 4 réactions',
      reperes.boutons[1] && reperes.boutons[1].texte, '4');
    check('compteur trouvé quand les pictogrammes sont du texte',
      reperes.boutons[3] && reperes.boutons[3].texte.replace(/\s+/g, ' ').trim(), '👍❤️ 88');
    check('publication sans réaction : aucun bouton', reperes.boutons[6], null);
    check('un seul candidat par widget (pas de spans imbriqués en double)',
      reperes.candidats, [1, 1, 1, 1, 1, 1, 0]);
    check('le volet de notifications compte comme dialogue', reperes.dialoguesOuverts, 1);

    // Le point visé doit tomber sur le compteur, pas sur autre chose.
    reperes.boutons.slice(0, 4).forEach((b, i) => {
      checkTrue(`point de clic sur le compteur (publication ${i + 1})`,
        b && b.cibleAuCentre === 'compteur');
    });

    // Aucun bouton repéré ne doit être le bouton « J'aime ».
    reperes.boutons.filter(Boolean).forEach((b, i) => {
      checkTrue(`le bouton repéré n’est pas « J’aime » (publication ${i + 1})`,
        !(b.aria || '').startsWith('Réagir'));
    });

    await page.close();
  }

  /* === 2. Un clic simulé ouvre-t-il réellement la fenêtre ? ======== */

  console.log('\n--- Clic simulé sur le compteur ---');
  {
    const page = await preparerPage(browser);

    const resultat = await page.evaluate(async () => {
      const D = window.FBAI.dom;
      const H = window.FBAI.human;
      const post = D.findPosts()[0];
      const bouton = D.findReactionsButton(post);
      const avant = new Set(D.listDialogs());

      await H.click(bouton);

      // On mesure d'abord ce que voit un code naïf : la fenêtre existe déjà,
      // mais elle est encore vide.
      await new Promise((r) => setTimeout(r, 200));
      const prematuree = D.findNewDialog(avant);
      const videAuDepart = prematuree ? !D.isFilledDialog(prematuree) : false;

      await new Promise((r) => setTimeout(r, 1500));
      const nouvelle = D.findUsableDialog(avant);
      return {
        modaleOuverte: window.__OUVERTURES_MODALE.length,
        nouvelleDetectee: !!nouvelle,
        estListeDePersonnes: nouvelle ? D.looksLikePeopleList(nouvelle) : false,
        boutonsInviter: nouvelle ? D.findInviteButtons(nouvelle).length : 0,
        clicsJaimeParasites: window.__CLICS_JAIME.length,
        videAuDepart,
      };
    });

    check('le clic simulé ouvre la fenêtre', resultat.modaleOuverte, 1);
    check('la fenêtre est bien vide à son apparition (écran de chargement)',
      resultat.videAuDepart, true);
    checkTrue('la nouvelle fenêtre est détectée', resultat.nouvelleDetectee);
    checkTrue('reconnue comme liste de personnes', resultat.estListeDePersonnes);
    check('boutons « Inviter » actionnables trouvés', resultat.boutonsInviter, 5);
    check('aucun clic parasite sur « J’aime »', resultat.clicsJaimeParasites, 0);

    await page.close();
  }

  /* === 3. Exécution complète du moteur ============================ */

  console.log('\n--- Exécution complète ---');
  {
    const page = await preparerPage(browser);

    const bilan = await page.evaluate(async (config) => {
      const etat = await window.FBAI.engine.run(config);
      return {
        invitations: etat.invites,
        publications: etat.posts,
        echecs: etat.failed,
        erreur: etat.error,
        envoyees: window.__INVITATIONS_ENVOYEES,
        ouvertures: window.__OUVERTURES_MODALE,
        clicsJaime: window.__CLICS_JAIME,
        modalesRestantes: document.querySelectorAll('.backdrop').length,
        memoire: (window.__MEMOIRE.invitedProfiles || []).length,
        historique: (window.__MEMOIRE.inviteHistory || []).length,
      };
    }, CONFIG_RAPIDE);

    // 5 invitables sur la publication à 435 (dont 2 chargés au défilement… voir
    // ci-dessous), 2 sur celle à 4 réactions, 0 sur celle entièrement grisée.
    // Publication à 435 réactions : 5 invitables visibles + 3 chargés au
    // défilement = 8. Les 2 invitables de la publication à 4 réactions
    // (Véronique Brandini, Marcel Burlet) sont les MÊMES personnes : l'anti-
    // doublon les écarte. Le total attendu est donc 8, pas 10.
    // 8 sur la publication à 435 réactions (5 visibles + 3 au défilement),
    // plus Émile Rousseau et Fanny Colin sur celle aux pictogrammes texte.
    check('toutes les personnes invitables, chargement progressif compris',
      bilan.invitations, 12);
    check('personnes chargées au défilement bien invitées',
      ['Claire Dumont', 'Nadia Lefevre', 'Hugo Marchand'].filter((n) => bilan.envoyees.includes(n)),
      ['Claire Dumont', 'Nadia Lefevre', 'Hugo Marchand']);
    check('doublons entre deux publications écartés',
      bilan.envoyees.filter((n) => n === 'Véronique Brandini').length, 1);
    check('les 6 publications avec réactions ont été ouvertes',
      bilan.ouvertures,
      ['post-435', 'post-4', 'post-tout-grise', 'post-emoji-texte', 'post-sans-href',
       'post-sans-role-article']);
    check('aucun clic sur « J’aime »', bilan.clicsJaime, []);
    check('aucune fenêtre laissée ouverte', bilan.modalesRestantes, 0);
    check('aucun échec de confirmation', bilan.echecs, 0);
    check('une publication sans réaction n’est pas comptée comme un échec',
      bilan.ouvertures.includes('post-sans-reaction'), false);

    // Personne de déjà grisé ne doit avoir été invité.
    const interdits = ['Catherine Coeurdevey', 'Guillaume Bovet', 'Anne Girard', 'Yves Rolland'];
    check('aucune personne déjà suivie ou invitée n’a été recliquée',
      bilan.envoyees.filter((n) => interdits.includes(n)), []);

    // Chaque personne ne doit apparaître qu'une fois.
    const doublons = bilan.envoyees.filter((n, i) => bilan.envoyees.indexOf(n) !== i);
    check('aucun doublon dans la même session', doublons, []);

    // Le cas de la capture : fenêtre sans <a href>, sans bouton « Inviter ».
    // Elle doit être RECONNUE et parcourue, jamais rejetée.
    check('aucun échec : la fenêtre sans href est bien reconnue', bilan.echecs, 0);
    check('mémoire des profils alimentée', bilan.memoire, bilan.invitations);
    check('publications trouvées sans role="article"',
      bilan.ouvertures.includes('post-sans-role-article'), true);
    check('historique des envois alimenté', bilan.historique, bilan.invitations);

    console.log(`      → ${bilan.invitations} invitation(s) : ${bilan.envoyees.join(', ')}`);

    await page.close();
  }

  /* === 4. Anti-doublon d'une session à l'autre ===================== */

  console.log('\n--- Anti-doublon entre deux sessions ---');
  {
    const page = await preparerPage(browser);

    const deux = await page.evaluate(async (config) => {
      // Première session.
      const un = await window.FBAI.engine.run(config);
      const apresUn = window.__INVITATIONS_ENVOYEES.slice();

      // On remet la page dans son état initial mais on GARDE le stockage :
      // c'est exactement ce qui se passe au rechargement de Facebook.
      document.querySelectorAll('.backdrop').forEach((n) => n.remove());
      window.__INVITATIONS_ENVOYEES = [];
      window.__OUVERTURES_MODALE = [];
      document.querySelectorAll('[data-fbai-key]').forEach((n) => {
        delete n.dataset.fbaiKey;
      });

      const deuxieme = await window.FBAI.engine.run(config);
      return {
        session1: un.invites,
        session2: deuxieme.invites,
        ignores2: deuxieme.skipped,
        envoyees1: apresUn,
        envoyees2: window.__INVITATIONS_ENVOYEES,
      };
    }, CONFIG_RAPIDE);

    checkTrue('la première session envoie des invitations', deux.session1 > 0);
    // Les boutons sont restés « Invité » dans le DOM : rien ne doit repartir.
    check('la seconde session n’envoie aucun doublon', deux.envoyees2, []);
    check('compteur de la seconde session à zéro', deux.session2, 0);

    await page.close();
  }

  /* === 5. Blocage Facebook : arrêt immédiat ======================== */

  console.log('\n--- Détection de blocage ---');
  {
    const page = await preparerPage(browser);

    const blocage = await page.evaluate(async (config) => {
      // On fait apparaître le message de blocage après la première invitation.
      const original = window.__INVITATIONS_ENVOYEES;
      const piege = [];
      Object.defineProperty(window, '__INVITATIONS_ENVOYEES', {
        get: () => piege,
        configurable: true,
      });
      const observateur = setInterval(() => {
        if (piege.length >= 1) {
          clearInterval(observateur);
          const alerte = document.createElement('div');
          alerte.setAttribute('role', 'alert');
          alerte.textContent = 'Vous allez trop vite, réessayez plus tard';
          document.body.appendChild(alerte);
        }
      }, 20);

      const etat = await window.FBAI.engine.run(config);
      clearInterval(observateur);
      return { invitations: etat.invites, erreur: etat.erreur || etat.error, total: original.length };
    }, CONFIG_RAPIDE);

    checkTrue('le moteur s’arrête sur message de blocage',
      /bloc/i.test(blocage.erreur || ''));
    checkTrue('l’arrêt intervient tôt', blocage.invitations <= 3);
    console.log(`      → arrêté après ${blocage.invitations} invitation(s) : ${blocage.erreur}`);

    await page.close();
  }

  /* === 6. Fermeture : tout doit s'arrêter et disparaître ========== */

  console.log('\n--- Fermeture du panneau ---');
  {
    const page = await preparerPage(browser);

    const fermeture = await page.evaluate(async (config) => {
      const engine = window.FBAI.engine;
      // On lance sans attendre : la boucle tourne pendant qu'on ferme.
      const course = engine.run({ ...config, delayMin: 300, delayMax: 600 });
      await new Promise((r) => setTimeout(r, 700));

      const panneauPendant = !!document.getElementById('fbai-hud');
      const tournait = engine.snapshot().running;

      // Clic réel sur la croix du panneau, comme le ferait l'utilisateur.
      document.querySelector('#fbai-hud .fbai-close').click();
      await course;
      await new Promise((r) => setTimeout(r, 400));

      return {
        panneauPendant,
        tournait,
        panneauApres: !!document.getElementById('fbai-hud'),
        tourneEncore: engine.snapshot().running,
        modalesRestantes: document.querySelectorAll('.backdrop').length,
      };
    }, CONFIG_RAPIDE);

    checkTrue('le panneau est présent pendant l’exécution', fermeture.panneauPendant);
    checkTrue('le moteur tournait bien', fermeture.tournait);
    check('le panneau disparaît du DOM après la croix', fermeture.panneauApres, false);
    check('le moteur est arrêté', fermeture.tourneEncore, false);
    check('aucune fenêtre Facebook laissée ouverte', fermeture.modalesRestantes, 0);

    await page.close();
  }

  /* === 7. Test à blanc : rien ne doit être envoyé ================= */

  console.log('\n--- Test à blanc ---');
  {
    const page = await preparerPage(browser);

    const blanc = await page.evaluate(async (config) => {
      const etat = await window.FBAI.engine.run({ ...config, dryRun: true });
      return {
        prevues: etat.invites,
        publications: etat.posts,
        ouvertures: window.__OUVERTURES_MODALE.length,
        // Le journal de la fausse page n'enregistre que les VRAIS clics.
        reellementEnvoyees: window.__INVITATIONS_ENVOYEES.length,
        clicsJaime: window.__CLICS_JAIME.length,
        memoire: (window.__MEMOIRE.invitedProfiles || []).length,
        historique: (window.__MEMOIRE.inviteHistory || []).length,
        marquesRestantes: document.querySelectorAll('[data-fbai-done], [data-fbai-skip]').length,
      };
    }, CONFIG_RAPIDE);

    check('le test à blanc compte les mêmes invitations qu’un vrai run', blanc.prevues, 12);
    check('les fenêtres sont bien ouvertes et parcourues', blanc.ouvertures, 6);
    check('AUCUNE invitation réellement envoyée', blanc.reellementEnvoyees, 0);
    check('aucun clic sur « J’aime »', blanc.clicsJaime, 0);
    check('la mémoire n’est pas polluée', blanc.memoire, 0);
    check('l’historique des envois reste vide', blanc.historique, 0);
    check('les marques de simulation sont nettoyées', blanc.marquesRestantes, 0);
    console.log(`      → ${blanc.prevues} invitation(s) prévues, 0 envoyée`);

    await page.close();
  }

  /* === 8. Onglet masqué : bloquer ou continuer, au choix ========== */

  console.log('\n--- Onglet en arrière-plan ---');
  {
    const page = await preparerPage(browser);

    // On force document.hidden : c'est l'état d'un onglet qui n'est plus au
    // premier plan. Playwright ne le simule pas, on le redéfinit.
    const masquer = () =>
      page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { get: () => true, configurable: true });
        Object.defineProperty(document, 'visibilityState', {
          get: () => 'hidden', configurable: true,
        });
      });

    await masquer();

    // a) Réglage par défaut : le moteur attend le retour de l'utilisateur.
    const bloque = await page.evaluate(async (config) => {
      const course = window.FBAI.engine.run({ ...config, maxPosts: 2 });
      await new Promise((r) => setTimeout(r, 2500));
      const etat = window.FBAI.engine.snapshot();
      window.FBAI.engine.stop('fin du test');
      await course;
      return { invitations: etat.invites, phase: etat.phase };
    }, CONFIG_RAPIDE);

    check('par défaut, rien n’est envoyé onglet masqué', bloque.invitations, 0);
    checkTrue('et la raison est annoncée',
      /arrière-plan/i.test(bloque.phase || ''));

    await page.close();
  }

  {
    const page = await preparerPage(browser);
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { get: () => true, configurable: true });
      Object.defineProperty(document, 'visibilityState', {
        get: () => 'hidden', configurable: true,
      });
    });

    // b) Réglage activé : le parcours complet doit se dérouler malgré tout.
    const continue_ = await page.evaluate(async (config) => {
      const course = window.FBAI.engine.run({ ...config, continuerEnArrierePlan: true });

      // L'horloge se mesure PENDANT l'exécution : finish() la désactive, et la
      // lire après coup la trouverait forcément éteinte.
      await new Promise((r) => setTimeout(r, 1500));
      const horlogeActive = window.FBAI.keepalive.estActif();

      const etat = await course;
      return {
        horlogeActive,
        invitations: etat.invites,
        publications: etat.posts,
        envoyees: window.__INVITATIONS_ENVOYEES.length,
        clicsJaime: window.__CLICS_JAIME.length,
        // Vérifie que l'horloge du worker répond vraiment.
        horlogeRepond: await (async () => {
          const t0 = Date.now();
          await window.FBAI.keepalive.dormir(300);
          const ecoule = Date.now() - t0;
          return ecoule >= 250 && ecoule < 2000;   // ni instantané, ni le filet
        })(),
      };
    }, CONFIG_RAPIDE);

    check('onglet masqué, les invitations partent quand même',
      continue_.invitations, 12);
    check('elles sont réellement cliquées', continue_.envoyees, 12);
    check('aucun clic parasite', continue_.clicsJaime, 0);
    check('l’horloge de secours tourne pendant l’exécution', continue_.horlogeActive, true);
    check('et elle est bien arrêtée à la fin',
      await page.evaluate(() => window.FBAI.keepalive.estActif()), false);
    check('et le worker répond bien (pas le filet de sécurité)',
      continue_.horlogeRepond, true);
    console.log(`      → ${continue_.invitations} invitation(s) onglet masqué`);

    await page.close();
  }

  await browser.close();

  console.log(failures === 0 ? '\nTous les tests passent.' : `\n${failures} échec(s).`);
  process.exit(failures ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
