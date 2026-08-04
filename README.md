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

## Si l'extension n'envoie aucune invitation

Le compteur reste à 0 alors que des publications défilent ? Clique **Diagnostic**
dans la popup : un rapport s'affiche sur la page, listant ce que l'extension voit
réellement — publications détectées, fenêtres ouvertes, et le libellé exact de
chaque bouton de la dernière fenêtre, avec la mention `[INVITER]` sur ceux qu'elle
reconnaît.

Pour le rapport le plus utile, ouvre d'abord **manuellement** la liste des
réactions d'une publication, puis lance le diagnostic. Le bouton « Copier » met
tout le rapport dans le presse-papier.

Les deux causes les plus fréquentes :

- **Un volet latéral était ouvert.** Facebook déclare le panneau des notifications
  et celui de Messenger en `role="dialog"`, exactement comme la liste des
  réactions. Ferme-les avant de lancer.
- **Facebook n'affiche pas de bouton « Inviter »** pour ces personnes : elles
  aiment déjà la Page, ont déjà été invitées, ou leurs paramètres l'interdisent.
  Le diagnostic le montre : la fenêtre est bien trouvée, mais aucun bouton n'est
  reconnu et les libellés listés ne contiennent aucun « Inviter ».

## Réglages

| Réglage | Défaut | Rôle |
| --- | --- | --- |
| Publications à traiter | 20 | Nombre de publications parcourues, des plus récentes aux plus anciennes. |
| Invitations max. par session | 200 | Plafond pour un seul lancement. |
| Plafond par jour | 300 | Cumulé sur tous les lancements de la journée. `0` = sans limite. |
| Délai min. / max. | 2,5 s / 6 s | Attente aléatoire entre deux invitations. |
| Pause tous les… | 20 invitations | Longue pause périodique. |
| Durée de la pause | 45 s | Base de la pause (l'extension y ajoute jusqu'à 80 % d'aléatoire). |
| Ne jamais réinviter | activé | Mémorise les profils déjà invités, y compris entre deux sessions. |
| Arrêter si blocage | activé | Coupe tout dès que Facebook affiche un message de blocage. |
| Traiter aussi les commentateurs | désactivé | Voir la limite ci-dessous. |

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

**L'onglet doit rester ouvert et au premier plan.** Chrome ralentit fortement les
minuteurs des onglets en arrière-plan : l'automatisation continuerait, mais très
lentement.

## Sécurité du compte

Automatiser des clics n'est pas prévu par les conditions d'utilisation de Facebook,
et un envoi trop rapide déclenche un blocage temporaire d'action sur le compte
(généralement quelques heures à quelques jours). Les défauts sont volontairement
prudents. Trois protections sont en place :

- délais aléatoires entre chaque invitation, jamais deux fois le même intervalle ;
- longue pause automatique tous les N envois ;
- détection des messages de blocage (« Vous allez trop vite », « temporairement
  bloqué », demande de vérification d'identité…) avec arrêt immédiat.

Si tu abaisses les délais ou relèves les plafonds, tu augmentes directement le
risque de blocage. Les valeurs par défaut sont un compromis raisonnable, pas une
garantie.

## Structure du code

```
manifest.json              Manifest V3
src/background.js          Service worker : relais popup ↔ page, mémorise l'état
src/popup/                 Interface : réglages, compteurs, lancer/pause/arrêt
src/content/
  utils.js                 Temporisation, aléatoire, clics « réalistes »
  i18n.js                  Libellés Facebook FR/EN (le fichier à ajuster en premier)
  dom.js                   Repérage des posts, modales, boutons « Inviter »
  store.js                 Profils déjà invités, compteur journalier
  hud.js / hud.css         Panneau flottant injecté dans la page
  diag.js                  Rapport de diagnostic sur ce que l'extension détecte
  engine.js                Boucle d'automatisation, rythme, quotas, blocages
  main.js                  Point d'entrée, messagerie
tests/dom.test.js          Tests jsdom du repérage DOM
```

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
npm install   # jsdom uniquement
npm test
```

Les tests vérifient sur du vrai DOM que « Inviter » et « Invite » sont cliqués,
que « Invité », « Invited », « Invitation envoyée » et « Aime déjà » ne le sont
jamais, que les commentaires imbriqués ne sont pas pris pour des publications, et
que la détection de blocage ne produit pas de faux positif.
