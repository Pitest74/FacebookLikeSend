# FB Auto Invite

Extension Chrome qui parcourt les publications récentes de **ta** Page Facebook et
envoie automatiquement une invitation à aimer la Page à chaque personne ayant réagi
(ou commenté) ces publications.

Aucune API, aucun token, aucun mot de passe : l'extension pilote la page web
Facebook déjà ouverte dans ton navigateur, avec ta session existante.

---

## Installation

1. Télécharge ou clone ce dépôt sur ton ordinateur.
2. Ouvre Chrome sur `chrome://extensions`.
3. Active **Mode développeur** (en haut à droite).
4. Clique **Charger l'extension non empaquetée** et sélectionne le dossier du projet
   (celui qui contient `manifest.json`).
5. L'icône « FB Auto Invite » apparaît dans la barre d'outils. Épingle-la.

Rien d'autre à installer : `npm install` ne sert qu'à lancer les tests.

## Utilisation

1. Ouvre ta Page Facebook, connecté, sur l'onglet où tes publications sont visibles
   (le fil de la Page, pas le fil d'actualité personnel).
2. Clique l'icône de l'extension, vérifie les réglages, clique **Lancer**.
3. **Ferme les volets latéraux de Facebook** (notifications, Messenger) avant de
   lancer. Facebook les déclare comme des fenêtres modales, au même titre que la
   liste des réactions.
4. Un panneau flottant apparaît en bas à droite de la page : il affiche
   l'avancement en direct et permet de **mettre en pause** ou **d'arrêter** à tout
   moment, même quand la popup est fermée.
5. Laisse l'onglet ouvert. L'extension enchaîne les publications toute seule
   jusqu'à ce qu'elle atteigne la limite fixée ou qu'il n'y ait plus rien à traiter.

Pour chaque publication, l'extension ouvre la liste des personnes qui ont réagi,
clique « Inviter » sur chaque ligne, fait défiler pour charger la suite, puis passe
à la publication suivante. S'il y a 60 réactions, elle envoie les 60 invitations.

## Vérifier avant d'envoyer quoi que ce soit

Deux outils, dans la popup, permettent de s'assurer que tout fonctionne sur ta
Page **sans envoyer une seule invitation**.

### Test à blanc

Le bouton vert **« Test à blanc — vérifier sans rien envoyer »** exécute le
parcours complet : il ouvre chaque publication, ouvre la fenêtre des réactions,
repère les boutons « Inviter », compte les personnes concernées — et ne clique
sur aucun d'eux. Le panneau affiche un badge `TEST` et annonce à la fin :

```
Test à blanc terminé — 12 invitation(s) auraient été envoyées sur
4 publication(s). Rien n'a été envoyé.
```

Ni le stockage ni l'historique des envois ne sont touchés, et les marques
posées pendant la simulation sont effacées à la fin. Si ce chiffre est
plausible, un vrai lancement enverra exactement ces invitations-là.

### Diagnostic

Le bouton **Diagnostic** décrit ce que l'extension voit réellement : pour
chaque publication, les candidats trouvés pour ouvrir les réactions avec la
mention `[CLIQUÉ]` sur celui qui serait retenu et `[repli 1]` sur les suivants ;
pour la fenêtre ouverte, chaque libellé de bouton avec `[INVITER xN]` ou
`[ignoré xN]`. Quand aucun candidat n'est trouvé, il liste les éléments écartés
et le motif (`[action]`, `[lien]`, `[pas un compteur]`).

Le rapport est **anonymisé** : les noms des personnes et leurs liens de profil
sont remplacés par des étiquettes (`Personne 1`, `<NOM>`). Seule la structure,
la seule utile au diagnostic, est conservée — il peut donc être partagé.

Pour un rapport exploitable : ouvre d'abord manuellement la liste des réactions
d'une publication, puis lance le diagnostic.

## Journal d'exécution

Le bouton **« Télécharger le journal (.txt) »** produit un fichier retraçant la
session : chaque publication, chaque fenêtre ouverte, chaque échec — avec, pour
les échecs, la structure exacte de ce que l'extension a vu (libellés des
boutons, nombre de lignes, présence de liens de profil). Le journal est
persistant : il survit au rechargement de la page.

C'est ce fichier qu'il faut joindre quand quelque chose ne marche pas. Il
contient tout ce qu'il faut pour diagnostiquer sans avoir accès au compte.

## Si l'extension n'envoie aucune invitation, ou n'ouvre aucune fenêtre

Le compteur reste à 0 alors que des publications défilent ? Clique **Diagnostic**
dans la popup : un rapport s'affiche sur la page, listant ce que l'extension voit
réellement — publications détectées, fenêtres ouvertes, et le libellé exact de
chaque bouton de la dernière fenêtre, avec la mention `[INVITER]` sur ceux qu'elle
reconnaît.

Pour le rapport le plus utile, ouvre d'abord **manuellement** la liste des
réactions d'une publication, puis lance le diagnostic. Le bouton « Copier » met
tout le rapport dans le presse-papier.

Le panneau flottant affiche quatre compteurs (invitations, publications,
ignorés, **échecs**) et conserve les **quatre derniers messages** sous la ligne
courante. Un échec d'ouverture y est nommé — « Le compteur n'a rien ouvert
(essai 1/3 — « 435 ») », ou « Cible masquée par un calque » — au lieu d'être
écrasé par l'étape suivante. L'extension essaie jusqu'à trois éléments distincts
par publication avant d'abandonner.

Les causes les plus fréquentes :

- **Un volet latéral était ouvert.** Facebook déclare le panneau des
  notifications et celui de Messenger en `role="dialog"`, exactement comme la
  liste des réactions. Ferme-les avant de lancer.
- **Facebook n'affiche pas de bouton « Inviter »** pour ces personnes : elles
  aiment déjà la Page, ont déjà été invitées, ou leurs paramètres l'interdisent.
  Le diagnostic le montre : la fenêtre est trouvée, mais aucun bouton n'est
  reconnu et les libellés listés ne contiennent aucun « Inviter ».
- **Le balisage de ta Page diffère.** Le rapport de diagnostic donne le libellé
  exact de chaque élément : c'est ce qu'il faut pour ajuster
  `src/content/i18n.js`.

## Fermer

Trois façons d'arrêter, toutes équivalentes :

- la **croix** en haut du panneau flottant ;
- le bouton **Arrêter**, qui devient **Fermer** une fois l'exécution terminée ;
- **Fermer le panneau sur la page**, depuis la popup.

Dans tous les cas l'automatisation s'arrête et le panneau disparaît du DOM :
rien ne continue en arrière-plan. Quitter ou recharger l'onglet coupe également
le moteur.

## Réglages

| Réglage | Défaut | Rôle |
| --- | --- | --- |
| Publications à traiter | 30 | Nombre de publications parcourues, des plus récentes aux plus anciennes. |
| Invitations max. par session | 40 | Plafond pour un seul lancement. |
| Plafond par heure | 25 | Glissant sur 60 min. Atteint, l'extension patiente au lieu de s'arrêter. |
| Plafond par 24 h | 80 | Glissant sur 24 h, pas « depuis minuit ». `0` = sans limite. |
| Délai min. / max. | 4 s / 11 s | Plage de l'attente entre deux invitations. |
| Pause tous les… | 8 invitations | Longue pause périodique. |
| Durée de la pause | 180 s | Base de la pause (l'extension tire entre 3 et 7 min). |
| Ne jamais réinviter | activé | Mémorise les profils déjà invités, y compris entre deux sessions. |
| Arrêter si blocage | activé | Coupe tout dès que Facebook affiche un message de blocage. |
| Traiter aussi les commentateurs | désactivé | Voir la limite ci-dessous. |
| Continuer en arrière-plan | désactivé | Poursuivre quand tu changes d'onglet ou de fenêtre. |
| Test à blanc | bouton dédié | Parcours complet sans aucun envoi. |

Le bouton **Oublier les personnes déjà invitées** efface la mémoire locale.

## Ce que fait vraiment l'extension, et ses limites

**Les personnes qui ont réagi** sont le cas principal, et il est fiable : Facebook
place un bouton « Inviter » directement dans la liste des réactions quand tu es
administrateur de la Page. C'est ce bouton que l'extension clique.

**Les personnes qui ont commenté sans réagir** sont le cas difficile, et il faut
être clair là-dessus : Facebook ne met **aucun** bouton « Inviter » dans le fil des
commentaires. L'option « Traiter aussi les commentateurs » déplie les commentaires
et ouvre la carte de profil de chaque auteur au survol, où le bouton apparaît
*parfois*. C'est du meilleur effort, et c'est pour cela que l'option est désactivée
par défaut. En pratique la grande majorité des personnes qui commentent réagissent
aussi à la publication : elles sont donc déjà couvertes par le passage principal.

**Les personnes déjà invitées, déjà abonnées ou qui aiment déjà la Page** sont
reconnues à leur libellé (« Invité », « Invitation envoyée », « Aime déjà »…) et
laissées telles quelles. L'extension n'annule jamais une invitation existante.

**L'onglet doit rester ouvert.** Le fermer arrête tout, et rien ne peut
l'empêcher.

Par défaut il doit aussi rester **au premier plan** : l'extension se met en
pause dès que tu changes d'onglet. C'est une précaution — agir dans un onglet
masqué est un signal d'automatisation supplémentaire.

Le réglage **« Continuer même si je change d'onglet ou de fenêtre »** lève cette
pause. Il faut alors contourner un second obstacle : Chrome ralentit les
minuteurs des onglets cachés — d'abord un déclenchement par seconde, puis un par
minute au bout de cinq minutes. Une attente de 4 s deviendrait 60 s.

L'extension fait donc tenir ses attentes par son **service worker**, qui n'est pas
soumis à ce ralentissement. (Jusqu'à la 1.8.0 elle utilisait un Web Worker créé
depuis la page : Chrome le refusait, et le mode arrière-plan ne fonctionnait pas.)
Un son strictement inaudible complète le dispositif ; il démarre au premier clic
que tu fais sur Facebook.

Une limite vient de Facebook : il peut ne pas charger la suite du fil, ni la fin
d'une très longue liste, tant que l'onglet n'est pas affiché. L'extension traite
alors tout ce qui est chargé, puis affiche « Reviens un instant sur l'onglet
Facebook » et reprend seule dès ton retour.

Le panneau affiche alors le badge `FOND`. Le journal note si le son a été
autorisé.

## Sécurité du compte

Automatiser des clics n'est pas prévu par les conditions d'utilisation de Facebook,
et un rythme trop soutenu déclenche un blocage temporaire d'action (généralement
quelques heures à quelques jours).

### Ce qui trahit une automatisation, et comment c'est traité

| Signal observable | Traitement |
| --- | --- |
| Clic au pixel central exact du bouton | Point de clic tiré au hasard dans la zone centrale |
| Aucun mouvement de souris entre deux clics | Trajectoire en courbe de Bézier, 5 à 12 `mousemove` échelonnés |
| Appui et relâchement instantanés | Durée d'appui de 45 à 140 ms entre `mousedown` et `mouseup` |
| Intervalles réguliers | Distribution asymétrique, hésitations (15 %), interruptions longues (3 %) |
| Cadence constante sur des heures | Pause de 3 à 7 min tous les 8 envois, plafonds glissants heure et jour |
| Activité pendant que l'onglet est masqué | Suspension totale tant que l'onglet n'est pas au premier plan |
| Défilement instantané | Défilement progressif par à-coups, comme une molette |

Le tout est vérifié par les tests : la médiane des temporisations doit rester
sous la moyenne (distribution asymétrique), et deux intervalles consécutifs ne
sont jamais identiques.

### La limite que je ne peux pas franchir

Les évènements générés par une extension portent `isTrusted = false`, à la
différence de ceux d'une vraie souris. **Aucun code de content script ne peut
changer cela** — c'est une garantie du navigateur lui-même. Si Facebook décide
de tester cet attribut, il verra l'automatisation quels que soient les délais.

Ce que fait ce projet est donc de rendre le *comportement* indiscernable, pas la
nature technique des évènements. C'est efficace contre les détections fondées sur
le rythme et le volume — celles qui déclenchent en pratique les blocages
d'action — et sans effet contre un test direct sur les évènements.

### Recommandation d'usage

Commence bas : 20 à 30 invitations par jour pendant la première semaine, puis
monte progressivement si rien ne se passe. Une Page qui envoie soudain 300
invitations en une journée est anormale, quel que soit le réalisme des clics.
Le plafond n'est pas le seul facteur — la régularité quotidienne compte autant.

Si tu abaisses les délais ou relèves les plafonds, tu augmentes directement le
risque. Les valeurs par défaut sont un compromis prudent, pas une garantie.

## Structure du code

```
manifest.json              Manifest V3
src/background.js          Service worker : relais popup ↔ page, mémorise l'état
src/popup/                 Interface : réglages, compteurs, lancer/pause/arrêt
src/content/
  utils.js                 Temporisation, aléatoire, repérage de texte
  human.js                 Gestes humains : trajectoires, frappe, rythme, présence
  i18n.js                  Libellés Facebook FR/EN (le fichier à ajuster en premier)
  dom.js                   Repérage des posts, modales, boutons « Inviter »
  store.js                 Profils déjà invités, historique glissant sur 24 h
  hud.js / hud.css         Panneau flottant injecté dans la page
  diag.js                  Rapport de diagnostic sur ce que l'extension détecte
  engine.js                Boucle d'automatisation, rythme, quotas, blocages
  main.js                  Point d'entrée, messagerie
tests/dom.test.js          Tests jsdom du repérage DOM
tests/quota.test.js        Tests des plafonds glissants et du rythme
tests/extension.test.js    La vraie extension, de bout en bout, dans Chromium
tests/arriere-plan.test.js La vraie extension, onglet réellement masqué
tests/fixtures/            Répliques du DOM d'une Page Facebook
```

### L'écran de chargement de Facebook

Cliquer le compteur de réactions n'ouvre pas la liste immédiatement : Facebook
affiche d'abord une fenêtre vide, réduite à un indicateur d'attente et à son
bouton de fermeture, puis la remplit. Saisir cette fenêtre dès son apparition
revient à travailler sur une coquille vide — et à conclure « aucune personne à
inviter » devant une liste pourtant pleine.

L'extension attend donc une fenêtre **remplie** : au moins un élément
interactif autre que le bouton de fermeture. Puis elle attend que le contenu se
**stabilise** — deux mesures identiques consécutives — avant de décider qu'il
n'y a personne à inviter.

### Comment une publication est reconnue

Pas par `role="article"` : sur la Page réelle, les publications ne le portent pas,
alors que les **commentaires** le portent.

Le repérage part du bouton « Commenter », unique par publication, accompagné d'un
bouton « J'aime » — en toutes lettres ou réduits à des icônes. Depuis cette rangée,
on remonte jusqu'au plus petit bloc contenant aussi le compteur de réactions, sans
jamais déborder sur la publication voisine. Tout ce qui est dans un commentaire
est ignoré.

### Ce qui ouvre la liste des réactions

L'élément étiqueté « Voir qui a réagi » est une simple barre (`role="toolbar"`) qui
n'ouvre rien. C'est le **nombre** placé à côté qui ouvre la liste complète : il est
essayé en premier.

### Mise en page compacte (relevée sur la Page réelle le 23 décembre 2026)

Le nombre de réactions est affiché **dans** le bouton « J'aime » : cliquer dessus
aimerait la publication. L'extension n'y touche jamais. Pour chaque publication
qui a des réactions, elle clique le compteur de vues, ce qui ouvre ses
statistiques, puis une icône de « Voir qui a réagi » et l'onglet « Toutes ».
Elle ferme ensuite la liste et revient au fil, à la hauteur où elle était.

Avec cette mise en page, l'option « commentateurs » n'est pas prise en charge.

### Où l'extension refuse de travailler

- Sur l'accueil Facebook, les groupes, Watch… : les publications n'y sont pas les
  tiennes.
- Avec un profil personnel : Facebook y affiche « Ajouter » (en ami) au lieu de
  « Inviter ». L'extension s'arrête après deux listes et explique comment basculer
  sur la Page.
- Après trois invitations refusées d'affilée : Facebook ne prévient pas toujours
  quand il limite les envois.

### Si Facebook change son interface

Le code cible les rôles ARIA et les **libellés textuels**, pas les classes CSS —
Facebook régénère ses classes en permanence mais change rarement ses libellés.
Si l'extension cesse de trouver les boutons, commence par `src/content/i18n.js`
(ajouter le libellé de ta langue), puis `src/content/dom.js`.

Un piège à connaître si tu modifies ce code : en français, « invité » sans accent
devient « invite », qui est exactement le libellé anglais du bouton **à cliquer**.
Les comparaisons de libellés se font donc toujours sur le texte accentué. Enlever
les accents ferait recliquer les invitations déjà envoyées.

## Tests

```bash
npm install
npm test        # jsdom : repérage DOM, plafonds, rythme
npm run e2e     # vraie extension dans Chromium, puis onglet masqué
```

### Aucune position codée en dur

Le code ne contient aucune coordonnée ni dimension figée. Les éléments sont
trouvés par leur rôle ARIA, leur libellé et leur texte, puis **mesurés à
l'exécution** avec `getBoundingClientRect` ; le point de clic est tiré au hasard
à l'intérieur du rectangle réellement mesuré. Une largeur de fenêtre, un zoom
ou une police différents ne changent donc rien.

### Pourquoi un test en navigateur réel

jsdom ne calcule ni géométrie ni superposition. Il ne peut donc pas voir qu'un
clic part sur les mauvaises coordonnées, qu'un panneau recouvre sa cible, ou
qu'un défilement animé fausse un rectangle.

`tests/extension.test.js` charge le dossier du projet comme une vraie extension —
manifest, service worker, popup — et remplace www.facebook.com par une réplique
construite à partir des journaux et des captures. `tests/arriere-plan.test.js` fait
de même avec un onglet réellement masqué.

Ces répliques imitent Facebook, elles ne sont pas Facebook : seul un test à blanc
sur la vraie Page confirme que tout y est reconnu.

La réplique couvre aussi la variante où Facebook rend les pictogrammes **en
texte** dans le même nœud que le nombre (« 👍❤️ 88 ») plutôt qu'en images : le
compteur était alors rejeté et la publication déclarée sans réactions.

Ce piège du bouton « J'aime » est celui qui a mis au jour le défaut le plus
grave de la v1.2.0 : dé-accentué, « réagir » donne « reagir », qui contient « reagi » — le
fragment servant à repérer le compteur de réactions. L'extension cliquait donc
« J'aime » et aimait les publications au nom de la Page, sans jamais ouvrir la
moindre fenêtre. Le test l'a détecté immédiatement ; aucun test jsdom ne
l'aurait pu.

Les tests jsdom vérifient sur du vrai DOM que « Inviter » et « Invite » sont cliqués,
que « Invité », « Invited », « Invitation envoyée », « Suivi(e) » et « Aime déjà » ne le sont
jamais, que les commentaires imbriqués ne sont pas pris pour des publications, et
que la détection de blocage ne produit pas de faux positif.
