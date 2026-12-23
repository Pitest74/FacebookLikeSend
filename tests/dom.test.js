/**
 * Teste les vraies fonctions de src/content/dom.js dans un DOM jsdom,
 * plutôt qu'une reproduction de leur logique.
 */
const fs = require('fs');
const { JSDOM } = require('jsdom');

const path = require('path');
const SRC = path.join(__dirname, '..', 'src', 'content');

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'https://www.facebook.com/MaPage',
  pretendToBeVisual: true,
  runScripts: 'outside-only',
});
const { window } = dom;

// jsdom ne calcule pas les dimensions : on rend tout « visible » par défaut.
window.Element.prototype.getBoundingClientRect = function () {
  return { width: 100, height: 30, top: 0, left: 0, right: 100, bottom: 30, x: 0, y: 0 };
};

for (const f of ['utils.js', 'i18n.js', 'dom.js']) {
  window.eval(fs.readFileSync(path.join(SRC, f), 'utf8'));
}
const D = window.FBAI.dom;

let failures = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name} -> ${JSON.stringify(got)} (attendu ${JSON.stringify(want)})`);
};

/* --- 1. Reconnaissance des boutons d'invitation ------------------- */

const buttons = [
  ['Inviter', null, true],
  ['Invite', null, true],
  ['Invité', null, false],
  ['Invitée', null, false],
  ['Invited', null, false],
  ['Invitation envoyée', null, false],
  ['Invite sent', null, false],
  ['Aime déjà', null, false],
  ['', 'Inviter Marie Dupont à aimer la Page', true],
  ['', 'Invite Marie Dupont to like Page', true],
  ['', 'Marie Dupont a été invitée', false],
  ['', 'Annuler l’invitation', false],
  ['Suivre', null, false],
  ['Partager', null, false],
  ['Voir le profil', null, false],
];

for (const [text, aria, want] of buttons) {
  const b = window.document.createElement('div');
  b.setAttribute('role', 'button');
  b.textContent = text;
  if (aria) b.setAttribute('aria-label', aria);
  window.document.body.appendChild(b);
  check(`isInviteButton texte="${text}" aria="${aria || ''}"`, D.isInviteButton(b), want);
}

// Un bouton déjà cliqué ou marqué à ignorer ne doit plus jamais ressortir.
const done = window.document.createElement('div');
done.setAttribute('role', 'button');
done.textContent = 'Inviter';
done.dataset.fbaiDone = '1';
window.document.body.appendChild(done);
check('bouton déjà traité (data-fbai-done)', D.isInviteButton(done), false);

const disabled = window.document.createElement('div');
disabled.setAttribute('role', 'button');
disabled.setAttribute('aria-disabled', 'true');
disabled.textContent = 'Inviter';
window.document.body.appendChild(disabled);
check('bouton désactivé (aria-disabled)', D.isInviteButton(disabled), false);

/* --- 2. Extraction du profil depuis une ligne de la liste --------- */

window.document.body.innerHTML = `
  <div role="dialog">
    <div role="listitem">
      <a href="/marie.dupont">Marie Dupont</a>
      <div role="button">Inviter</div>
    </div>
    <div role="listitem">
      <a href="/profile.php?id=100093">Jean Martin</a>
      <div role="button">Invité</div>
    </div>
  </div>`;

const dialog = window.document.querySelector('div[role="dialog"]');
const found = D.findInviteButtons(dialog);
check('un seul bouton cliquable dans la modale', found.length, 1);
check('profil (nom d’utilisateur)', D.personOf(found[0]), { id: 'u:marie.dupont', name: 'marie dupont' });

const secondRow = window.document.querySelectorAll('[role="listitem"]')[1];
check('profil (profile.php?id=)', D.personOf(secondRow.querySelector('[role="button"]')), {
  id: 'id:100093',
  name: 'jean martin',
});

/* --- 3. Publications vs commentaires imbriqués -------------------- */

// Une publication réaliste porte sa rangée « J'aime / Commenter / Partager » :
// c'est elle qui la distingue d'un bloc quelconque marqué role="article".
const RANGEE = `
  <div role="button" aria-label="Réagir à cette publication : J’aime">J’aime</div>
  <div role="button">Commenter</div>
  <div role="button">Partager</div>`;

window.document.body.innerHTML = `
  <div role="article">
    <a href="/MaPage/posts/123456">il y a 2 h</a>
    ${RANGEE}
    <div role="article" aria-label="Commentaire de Sophie Bernard">
      <a href="/sophie.bernard">Sophie Bernard</a>
    </div>
    <div role="article" aria-label="Commentaire de Luc Petit">
      <a href="/profile.php?id=777">Luc Petit</a>
    </div>
  </div>
  <div role="article">
    <a href="/MaPage/posts/999">il y a 1 j</a>
    ${RANGEE}
  </div>`;

check('findPosts ignore les commentaires imbriqués', D.findPosts().length, 2);

// Le cas rapporté : Facebook ne marque pas toujours ses publications.
window.document.body.innerHTML = `
  <div class="feed">
    <div class="post"><a href="/MaPage/posts/555">hier</a>${RANGEE}</div>
    <div class="post"><a href="/MaPage/posts/556">avant-hier</a>${RANGEE}</div>
  </div>`;
check('publications trouvées sans role="article"', D.findPosts().length, 2);
check('un bloc sans rangée d’actions n’est pas une publication',
  (() => {
    window.document.body.innerHTML = '<div role="article"><span>rien du tout</span></div>';
    return D.findPosts().length;
  })(),
  0);

window.document.body.innerHTML = `
  <div role="article">
    <a href="/MaPage/posts/123456">il y a 2 h</a>
    ${RANGEE}
    <div role="article" aria-label="Commentaire de Sophie Bernard">
      <a href="/sophie.bernard">Sophie Bernard</a>
    </div>
    <div role="article" aria-label="Commentaire de Luc Petit">
      <a href="/profile.php?id=777">Luc Petit</a>
    </div>
  </div>`;
check('clé tirée du permalien', D.postKeys(D.findPosts()[0])[0], '/MaPage/posts/123456');

// Sans permalien, la clé vient du contenu : ni l'heure, ni les compteurs, ni un
// commentaire arrivé après ne doivent la changer.
const sansLien = (texte, heure, commentaire = '') => `
  <div><div><a href="#">${heure}</a><p>${texte}</p>${RANGEE}</div>${commentaire}</div>`;
const cle = (html) => {
  window.document.body.innerHTML = html;
  return D.postKeys(D.findPosts()[0])[0];
};
const JOUR1 = 'Le marché de Noël ouvre, jour 1 sur la place';
const JOUR2 = 'Le marché de Noël ouvre, jour 2 sur la place';
check('clé insensible à l’heure et aux commentaires',
  cle(sansLien(JOUR1, '2 h')) ===
    cle(sansLien(JOUR1, '3 h', '<div role="article" aria-label="Commentaire de Luc">Bravo pour cette belle initiative !</div>')),
  true);
check('deux publications presque identiques restent distinctes',
  cle(sansLien(JOUR1, '2 h')) === cle(sansLien(JOUR2, '2 h')), false);

// Rangée d'actions réduite à des icônes, et réaction déjà posée.
window.document.body.innerHTML = `<div><div role="button" aria-label="Modifier la réaction J’adore"><i></i></div>
  <div role="button" aria-label="Laisser un commentaire"><i></i></div></div>`;
check('rangée d’icônes reconnue', D.findPosts().length, 1);

for (const [t, attendu] of [
  ['435', true], ['1,2 K', true], ['👍❤️ 88', true], ['28 Toutes les réactions : 28', true],
  ['12 commentaires', false], ['672 vues', false], ['3 j', false],
]) check(`isCountText « ${t} »`, D.isCountText(t), attendu);

for (const [h, attendu] of [
  ['#', null], ['https://exemple.fr/subscribe', null], ['/hashtag/noel', null],
  ['/profile.php?id=9', 'id:9'], ['/marie.dupont?comment_id=5', 'u:marie.dupont'],
]) check(`profil de « ${h} »`, window.FBAI.utils.profileIdFromHref(h), attendu);

window.document.body.innerHTML = `
  <div role="article">
    <a href="/MaPage/posts/123456">il y a 2 h</a>
    ${RANGEE}
    <div role="article" aria-label="Commentaire de Sophie Bernard">
      <a href="/sophie.bernard">Sophie Bernard</a>
    </div>
    <div role="article" aria-label="Commentaire de Luc Petit">
      <a href="/profile.php?id=777">Luc Petit</a>
    </div>
  </div>`;

check(
  'commentateurs détectés',
  D.findCommenterLinks(D.findPosts()[0]).map((c) => c.id),
  ['u:sophie.bernard', 'id:777']
);

/* --- 3 bis. Mise en page compacte (relevé réel, 23 décembre 2026) --- */

const compacte = (texte, heure, n = '6', vues = '1 572 vues') => `
  <div class="carte">
    <div>${heure}<div role="button" aria-label="Actions pour cette publication de Ma Page 74">…</div></div>
    <p>${texte}</p>
    <div class="barre">
      <div><div role="button" aria-label="Réagir avec J’aime à la publication de Ma Page 74">${n}</div>
        <div role="button" aria-label="Réagir à la publication de Ma Page 74"></div></div>
      <div><div role="button" aria-label="Commenter la publication de Ma Page 74">2</div></div>
      <div><div role="button">${vues}</div></div>
    </div>
  </div>`;
const TITRES = '<div>Ce ne sera visible que si vous épinglez quelque chose.</div>';
window.document.body.innerHTML = TITRES + compacte(JOUR1, '1 h') + compacte(JOUR2, '2 h', '');
let compacts = D.findPosts();
check('publications compactes trouvées', compacts.map(D.isCompactPost), [true, true]);
check('bloc limité à la carte', compacts.map((p) => p.className), ['carte', 'carte']);
check('réactions présentes ou non', compacts.map(D.compactHasReactions), [true, false]);
check('« J’aime » avec un nombre reste une action interdite',
  Array.from(window.document.querySelectorAll('[aria-label^="Réagir"], [aria-label^="Commenter"]')).every(D.isEngagementAction), true);
check('compteur de vues trouvé', D.findInsightsButton(compacts[0]).textContent, '1 572 vues');
check('clés distinctes', D.postKeys(compacts[0])[0] === D.postKeys(compacts[1])[0], false);
const cleAvant = D.postKeys(compacts[0]);
window.document.body.innerHTML = TITRES + compacte(JOUR1, '3 h', '9', '2 K vues');
check('clé stable quand le fil est reconstruit', D.postKeys(D.findPosts()[0]), cleAvant);

window.document.body.innerHTML = `
  <span role="toolbar" aria-label="Voir qui a réagi"><div role="button" aria-label="J’aime : 4 personnes"></div></span>
  <div role="button" aria-label="J’aime"></div>
  <div role="dialog"><div role="tab" aria-selected="false">Toutes</div><div role="tab" aria-selected="true">4</div></div>`;
check('icônes de consultation, jamais « J’aime »',
  D.findInsightsReactions().map((b) => b.getAttribute('aria-label')), ['J’aime : 4 personnes']);
const fenetre = window.document.querySelector('[role="dialog"]');
check('onglet « Toutes » à ouvrir', D.findAllTab(fenetre)?.textContent, 'Toutes');
fenetre.firstChild.setAttribute('aria-selected', 'true');
check('onglet « Toutes » déjà affiché', D.findAllTab(fenetre), null);

/* --- 4. Détection de blocage ------------------------------------- */

window.document.body.innerHTML = '<div>Vous allez trop vite, réessayez plus tard</div>';
check('pas de blocage hors modale/alerte', D.detectBlock(), null);

window.document.body.innerHTML =
  '<div role="alert">Vous avez été temporairement bloqué</div>';
check('blocage détecté dans une alerte', D.detectBlock(), 'temporairement bloqué');

window.document.body.innerHTML = '<div role="dialog">Liste des réactions</div>';
check('pas de faux positif sur une modale normale', D.detectBlock(), null);

/* --- 5. Volet déjà ouvert vs modale nouvellement ouverte ---------- */
// Reproduit la capture d'écran : le volet des notifications de Facebook est
// déclaré role="dialog" et reste ouvert. Le moteur ne doit pas le prendre pour
// la liste des réactions.
window.document.body.innerHTML = `
  <div role="dialog" id="notifications">
    <a href="/marie.dupont">Marie Dupont</a> a réagi à votre publication
  </div>`;

const before = new Set(D.listDialogs());
check('volet de notifications compté comme dialogue ouvert', before.size, 1);
check('aucune modale nouvelle avant le clic', D.findNewDialog(before), null);

// currentDialog() renverrait le volet — c'était la cause des 0 invitation.
check('currentDialog attrape le volet (comportement à éviter)',
  window.document.querySelector('#notifications') === D.currentDialog(), true);

// Après le clic, la vraie liste des réactions apparaît.
const reactions = window.document.createElement('div');
reactions.setAttribute('role', 'dialog');
reactions.id = 'reactions';
reactions.innerHTML =
  '<div role="listitem"><a href="/lea.martin">Léa Martin</a><div role="button">Inviter</div></div>';
window.document.body.appendChild(reactions);

const opened = D.findNewDialog(before);
check('findNewDialog cible bien la liste des réactions', opened && opened.id, 'reactions');
check('liste de personnes reconnue', D.looksLikePeopleList(opened), true);
check('bouton Inviter trouvé dans la bonne modale', D.findInviteButtons(opened).length, 1);

// Un menu contextuel sans profil ne doit pas être pris pour une liste.
const menu = window.document.createElement('div');
menu.setAttribute('role', 'dialog');
menu.innerHTML = '<div role="button">Masquer la publication</div>';
window.document.body.appendChild(menu);
check('menu sans profil rejeté', D.looksLikePeopleList(menu), false);

console.log(failures === 0 ? '\nTous les tests passent.' : `\n${failures} échec(s).`);
process.exit(failures ? 1 : 0);
