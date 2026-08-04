/**
 * Teste la logique des plafonds glissants et la distribution des temporisations.
 * Ce sont des calculs purs : on les exécute dans un contexte minimal, avec un
 * faux `chrome.storage` en mémoire.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = path.join(__dirname, '..', 'src', 'content');

/* --- Contexte minimal façon navigateur ----------------------------- */

const memory = {};
const ctx = vm.createContext({
  console,
  setTimeout,
  Math,
  Date,
  JSON,
  location: { origin: 'https://www.facebook.com' },
  URL,
  chrome: {
    storage: {
      local: {
        get: async (key) => ({ [key]: memory[key] }),
        set: async (obj) => Object.assign(memory, obj),
        remove: async (keys) => [].concat(keys).forEach((k) => delete memory[k]),
      },
    },
  },
});
vm.runInContext('var window = this;', ctx);

for (const f of ['utils.js', 'store.js']) {
  vm.runInContext(fs.readFileSync(path.join(SRC, f), 'utf8'), ctx);
}
const store = vm.runInContext('FBAI.store', ctx);
const utils = vm.runInContext('FBAI.utils', ctx);

let failures = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name} -> ${JSON.stringify(got)} (attendu ${JSON.stringify(want)})`);
};
const near = (name, got, want, tol) => {
  const ok = Math.abs(got - want) <= tol;
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name} -> ${got} (attendu ${want} ± ${tol})`);
};

/* --- 1. Plafond horaire glissant ----------------------------------- */

const MIN = 60 * 1000;
const now = Date.now();

// Sous le plafond : aucune attente.
check('3 envois, plafond 25 → pas d’attente',
  store.msUntilHourlySlot([now - 5 * MIN, now - 3 * MIN, now - MIN], 25), 0);

// Plafond atteint : on attend que le plus ancien sorte de la fenêtre d'une heure.
// Le plus ancien date de 50 min → il reste 10 min.
near('plafond 3 atteint → attend la sortie du plus ancien',
  store.msUntilHourlySlot([now - 50 * MIN, now - 20 * MIN, now - 5 * MIN], 3),
  10 * MIN, 2000);

// Avec plus d'envois que le plafond, c'est le (n-cap+1)ᵉ qui libère la place.
// Envois à -55, -50, -20, -5 min, plafond 3 : le 2ᵉ plus ancien (-50 min)
// doit sortir → il reste 10 min.
near('4 envois, plafond 3 → attend le 2ᵉ plus ancien',
  store.msUntilHourlySlot([now - 55 * MIN, now - 50 * MIN, now - 20 * MIN, now - 5 * MIN], 3),
  10 * MIN, 2000);

// Les envois de plus d'une heure ne comptent plus.
check('envois vieux de plus d’une heure ignorés',
  store.msUntilHourlySlot([now - 90 * MIN, now - 80 * MIN, now - 70 * MIN], 3), 0);

check('plafond désactivé (0) → jamais d’attente',
  store.msUntilHourlySlot([now - MIN, now - MIN, now - MIN], 0), 0);

/* --- 2. Historique persistant --------------------------------------- */

(async () => {
  memory.inviteHistory = [now - 30 * 60 * 60 * 1000, now - 2 * 60 * MIN, now - 10 * MIN];

  const usage = await store.getUsage();
  check('historique élagué à 24 h', usage.lastDay, 2);
  check('comptage de la dernière heure', usage.lastHour, 1);

  await store.recordInvite();
  const after = await store.getUsage();
  check('un envoi enregistré incrémente les deux fenêtres',
    [after.lastHour, after.lastDay], [2, 3]);

  /* --- 3. Distribution des temporisations -------------------------- */

  // On ne teste pas `human.delay` en temps réel (ce serait plusieurs minutes) :
  // on rejoue sa formule pour vérifier la forme de la distribution.
  const draw = () => {
    let ms = 4000 + (11000 - 4000) * Math.pow(Math.random(), 1.6);
    const roll = Math.random();
    if (roll < 0.15) ms += 1200 + Math.random() * 2800;
    else if (roll > 0.97) ms += 15000 + Math.random() * 30000;
    return ms;
  };

  const samples = Array.from({ length: 20000 }, draw);
  const sorted = [...samples].sort((a, b) => a - b);
  const median = sorted[Math.floor(samples.length / 2)];

  check('aucune temporisation sous le minimum', sorted[0] >= 4000, true);
  // Distribution asymétrique : la médiane doit pencher vers le bas de la plage,
  // et non tomber au milieu comme le ferait un tirage uniforme.
  check('médiane dans le bas de la plage (asymétrie)', median < 7500, true);
  check('longues interruptions présentes', sorted[sorted.length - 1] > 20000, true);

  // Signature d'une distribution asymétrique à droite : la médiane est
  // nettement sous la moyenne, celle-ci étant tirée vers le haut par les rares
  // longues interruptions. Un tirage uniforme les confondrait.
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  check('médiane sensiblement sous la moyenne (asymétrie à droite)',
    mean - median > 500, true);

  // Et plus de valeurs sous le milieu de la plage que ne le ferait un tirage
  // uniforme, qui en mettrait exactement la moitié.
  const shareBelow = samples.filter((s) => s < (4000 + 11000) / 2).length / samples.length;
  check('plus de valeurs basses qu’un tirage uniforme', shareBelow > 0.53, true);

  // Et le rythme ne doit jamais se répéter à l'identique d'un envoi au suivant.
  const consecutiveEqual = samples.filter((s, i) => i > 0 && s === samples[i - 1]).length;
  check('aucun intervalle répété à l’identique', consecutiveEqual, 0);

  /* --- 4. Identifiants de profil ----------------------------------- */

  check('profil ignoré pour une URL de photo',
    utils.profileIdFromHref('https://www.facebook.com/photo/?fbid=123'), null);
  check('profil extrait d’un nom d’utilisateur',
    utils.profileIdFromHref('https://www.facebook.com/marie.dupont'), 'u:marie.dupont');

  console.log(failures === 0 ? '\nTous les tests passent.' : `\n${failures} échec(s).`);
  process.exit(failures ? 1 : 0);
})();
