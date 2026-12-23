/**
 * L'extension travaille-t-elle quand l'onglet Facebook est VRAIMENT masqué ?
 *
 * Sans Playwright : dès qu'il se branche, Chrome déclare l'onglet visible, et le
 * test ne prouve plus rien. On pilote donc Chrome directement (CDP), et un petit
 * serveur local tient lieu de www.facebook.com.
 *
 *   node tests/arriere-plan.test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const { spawn, execFileSync } = require('child_process');

const RACINE = process.env.EXTENSION || path.join(__dirname, '..');
const CHROME = process.env.CHROME_PATH || '/opt/pw-browsers/chromium';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

let echecs = 0;

/** Évalue une expression dans une cible (page ou service worker). */
function evaluer(cible, expression) {
  return new Promise((resoudre, rejeter) => {
    const ws = new WebSocket(cible.webSocketDebuggerUrl);
    ws.onerror = () => rejeter(new Error('cible injoignable'));
    ws.onopen = () =>
      ws.send(JSON.stringify({
        id: 1, method: 'Runtime.evaluate',
        params: { expression, awaitPromise: true, returnByValue: true },
      }));
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id !== 1) return;
      ws.close();
      const d = m.result?.exceptionDetails;
      if (d) rejeter(new Error(d.exception?.description || d.text));
      else resoudre(m.result?.result?.value);
    };
  });
}

async function scenario(nom, params, reglages, verifier) {
  if (process.argv[2] && !nom.includes(process.argv[2])) return;
  const debut = Date.now();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fbai-ap-'));
  const lignes = [];
  const ok = (quoi, obtenu, attendu) => {
    const bon = JSON.stringify(obtenu) === JSON.stringify(attendu);
    if (!bon) echecs += 1;
    lignes.push(`  ${bon ? 'ok ' : 'KO '} ${quoi}${bon ? '' : ` → ${JSON.stringify(obtenu)} au lieu de ${JSON.stringify(attendu)}`}`);
  };
  let chrome;
  let serveur;
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2',
      '-subj', '/CN=www.facebook.com', '-keyout', `${tmp}/k.pem`, '-out', `${tmp}/c.pem`], { stdio: 'ignore' });
    const html = fs.readFileSync(path.join(__dirname, 'fixtures', 'facebook-reel.html'));
    serveur = https.createServer(
      { key: fs.readFileSync(`${tmp}/k.pem`), cert: fs.readFileSync(`${tmp}/c.pem`) },
      (_, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(html)
    );
    await new Promise((r) => serveur.listen(0, '127.0.0.1', r));

    chrome = spawn(CHROME, [
      '--headless=new', '--no-sandbox', '--no-first-run', '--window-size=1400,900', '--no-proxy-server',
      '--ignore-certificate-errors', `--host-resolver-rules=MAP www.facebook.com 127.0.0.1:${serveur.address().port}`,
      '--remote-debugging-port=0', `--user-data-dir=${tmp}/profil`,
      `--disable-extensions-except=${RACINE}`, `--load-extension=${RACINE}`,
      `https://www.facebook.com/profile.php?id=1${params}`,
    ], { stdio: ['ignore', 'ignore', 'pipe'] });
    const port = await new Promise((r) => {
      let s = '';
      chrome.stderr.on('data', (d) => { s += d; const m = s.match(/ws:\/\/[^:]+:(\d+)/); if (m) r(m[1]); });
    });
    const cibles = async () => (await fetch(`http://127.0.0.1:${port}/json`)).json();
    const trouver = async (f) => {
      for (let i = 0; i < 40; i += 1) {
        const c = (await cibles()).find(f);
        if (c) return c;
        await pause(250);
      }
      throw new Error('cible absente');
    };
    const fb = await trouver((c) => c.url.startsWith('https://www.facebook.com'));
    const sw = await trouver((c) => c.url.endsWith('/src/background.js'));
    await pause(1500);

    const onglet = "(await chrome.tabs.query({url:'https://www.facebook.com/*'}))[0]";
    const config = { maxPosts: 30, maxInvites: 500, hourlyCap: 0, dailyCap: 0, batchSize: 0,
      delayMin: 200, delayMax: 500, diviseurTest: 3, ...reglages };
    await evaluer(sw, `(async()=>{const t=${onglet};
      await chrome.tabs.sendMessage(t.id,{type:'FBAI_START',config:${JSON.stringify(config)}});
      await chrome.tabs.create({windowId:t.windowId,active:true,url:'about:blank'});})()`);
    await pause(700);
    ok('l’onglet est bien masqué', await evaluer(fb, 'document.hidden'), true);

    const etat = () => evaluer(sw, `(async()=>(await chrome.tabs.sendMessage(${onglet}.id,{type:'FBAI_STATE'})).state)()`);
    const jusqua = async (f, maxS) => {
      const limite = Date.now() + maxS * 1000;
      let s;
      do { await pause(400); s = await etat(); } while (!f(s) && Date.now() < limite);
      return s;
    };
    const revenir = () => evaluer(sw, `(async()=>{await chrome.tabs.update(${onglet}.id,{active:true})})()`);
    await verifier({ ok, fb: (e) => evaluer(fb, e), sw: (e) => evaluer(sw, e), onglet, jusqua, revenir });
  } catch (err) {
    echecs += 1;
    lignes.push(`  KO  ${err.message}`);
  } finally {
    if (chrome) {
      const fin = new Promise((r) => chrome.once('exit', r));
      chrome.kill('SIGKILL');
      await fin;
    }
    serveur?.close();
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
  }
  console.log(`\n${nom} (${Math.round((Date.now() - debut) / 1000)} s)\n${lignes.join('\n')}`);
}

const FOND = { continuerEnArrierePlan: true };

Promise.all([
  scenario('Réglage activé : tout se fait onglet masqué', '&posts=4&lignes=3', FOND, async (x) => {
    const fin = await x.jusqua((e) => /Reviens un instant/.test(e.phase), 55);
    x.ok('tout le travail est annoncé fini', /Reviens un instant/.test(fin.phase) || fin.phase, true);
    x.ok('il l’est resté jusqu’au bout', await x.fb('document.hidden'), true);
    x.ok('les 4 publications sont traitées', await x.fb('__OUVERTES'), [0, 1, 2, 3]);
    x.ok('les 8 personnes sont invitées', await x.fb('__INVITES.length'), 8);
    x.ok('aucun clic interdit', await x.fb('__INTERDITS'), []);

    // Dix attentes de 100 ms : la minuterie de la page en met environ dix fois plus.
    const ms = await x.sw(`(async()=>{const t=${x.onglet};
      const [r]=await chrome.scripting.executeScript({target:{tabId:t.id},func:async()=>{
        const d=Date.now();for(let i=0;i<10;i++)await FBAI.keepalive.dormir(100);return Date.now()-d;}});
      return r.result;})()`);
    x.ok('l’horloge n’est pas ralentie', ms < 2500, true);

    await x.revenir();
    const s = await x.jusqua((e) => !e.running, 20);
    x.ok('se termine normalement au retour', [s.running, s.error], [false, null]);
  }),

  scenario('Longue liste, chargée en plusieurs fois, onglet masqué', '&posts=1&lignes=16', FOND, async (x) => {
    await x.jusqua((e) => !e.running, 50);
    x.ok('les 15 personnes sont invitées', await x.fb('__INVITES.length'), 15);
  }),

  scenario('Facebook ne charge la suite que si l’onglet est affiché', '&posts=5&lignes=3&io=1', FOND, async (x) => {
    let s = await x.jusqua((e) => /Reviens un instant/.test(e.phase) || !e.running, 50);
    x.ok('il demande de revenir au lieu d’abandonner', [s.running, /Reviens/.test(s.phase)], [true, true]);
    await x.revenir();
    s = await x.jusqua((e) => !e.running, 40);
    x.ok('puis termine seul', await x.fb('__OUVERTES'), [0, 1, 2, 3, 4]);
  }),

  scenario('Réglage désactivé : pause tant que l’onglet est masqué', '&posts=2&lignes=3', {}, async (x) => {
    await pause(5000);
    x.ok('rien n’est envoyé', await x.fb('__INVITES.length'), 0);
    await x.revenir();
    await x.jusqua((e) => !e.running, 40);
    x.ok('reprise au retour', await x.fb('__INVITES.length'), 4);
  }),
]).then(() => {
  console.log(echecs ? `\n${echecs} échec(s).` : '\nTous les tests passent.');
  process.exit(echecs ? 1 : 0);
});
