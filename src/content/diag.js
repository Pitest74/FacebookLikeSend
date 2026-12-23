/**
 * Outil de diagnostic.
 *
 * Facebook ne rend pas la même interface à tout le monde : langue, ancienne ou
 * nouvelle version des Pages, tests A/B. Ce rapport décrit exactement ce que
 * l'extension voit sur la Page réelle — structure des éléments, libellés,
 * et lequel serait cliqué — de sorte qu'on puisse calibrer le repérage sans
 * jamais avoir besoin d'accéder au compte.
 *
 * Usage : ouvrir manuellement la liste des réactions d'une publication, puis
 * cliquer « Diagnostic » dans la popup.
 *
 * ANONYMISATION : le rapport est destiné à être copié-collé. Les noms des
 * personnes et leurs liens de profil sont donc remplacés par des étiquettes
 * (« Personne 1 »). La structure, seule utile au diagnostic, est conservée.
 */
window.FBAI = window.FBAI || {};

FBAI.diag = (() => {
  const U = FBAI.utils;
  const D = FBAI.dom;

  const MAX_ELEMENTS = 40;
  const clip = (s, n = 60) => (s || '').replace(/\s+/g, ' ').trim().slice(0, n);

  /* ------------------------------------------------------------------ */
  /* Anonymisation                                                       */
  /* ------------------------------------------------------------------ */

  let pseudonymes = new Map();

  /** Remplace un nom de personne par une étiquette stable. */
  function anonyme(nom) {
    const cle = (nom || '').trim().toLowerCase();
    if (!cle) return '';
    if (!pseudonymes.has(cle)) pseudonymes.set(cle, `Personne ${pseudonymes.size + 1}`);
    return pseudonymes.get(cle);
  }

  /**
   * Retire des libellés tout ce qui identifie quelqu'un.
   * « Inviter Marie Dupont à aimer la Page » devient
   * « Inviter <NOM> à aimer la Page » : la structure reste lisible, le nom part.
   */
  function nettoyer(texte, noms) {
    let out = texte || '';
    for (const nom of noms) {
      if (nom && nom.length > 2) {
        out = out.split(nom).join('<NOM>');
      }
    }
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* Description d'un élément                                            */
  /* ------------------------------------------------------------------ */

  function decrire(el, noms) {
    const r = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    return {
      balise: el.tagName.toLowerCase(),
      role: el.getAttribute('role') || '',
      aria: clip(nettoyer(el.getAttribute('aria-label') || '', noms)),
      tabindex: el.getAttribute('tabindex') || '',
      texte: clip(nettoyer(U.text(el), noms), 40),
      taille: `${Math.round(r.width)}x${Math.round(r.height)}`,
      curseur: style.cursor,
      href: el.closest('a[href]') ? 'oui' : 'non',
      images: el.querySelectorAll('img').length,
    };
  }

  const ligne = (d, marque = '') =>
    `  ${marque.padEnd(10)} <${d.balise}${d.role ? ` role=${d.role}` : ''}` +
    `${d.tabindex ? ` tabindex=${d.tabindex}` : ''}>` +
    ` texte="${d.texte}" aria="${d.aria}"` +
    ` ${d.taille} curseur=${d.curseur} lien=${d.href} imgs=${d.images}`;

  /* ------------------------------------------------------------------ */
  /* Rapport                                                             */
  /* ------------------------------------------------------------------ */

  function build() {
    pseudonymes = new Map();
    const L = [];
    const push = (s = '') => L.push(s);

    push('=== FB Auto Invite — diagnostic ===');
    push(`Extension : ${chrome.runtime.getManifest().version}`);
    push(`Langue    : ${document.documentElement.lang || '(non déclarée)'}`);
    push(`Fenêtre   : ${window.innerWidth}x${window.innerHeight}`);
    push(`URL       : ${location.pathname}`);
    push('');
    push('Noms et liens de profil remplacés par des étiquettes.');
    push('');

    /* --- Publications ---------------------------------------------- */

    const posts = D.findPosts();
    push(`--- PUBLICATIONS DÉTECTÉES : ${posts.length} ---`);
    push('');

    posts.slice(0, 2).forEach((post, i) => {
      const noms = D.findCommenterLinks(post).map((c) => c.name);
      const candidats = D.findReactionsCandidates(post);

      if (D.isCompactPost(post)) {
        const vues = D.findInsightsButton(post);
        push(`Publication ${i + 1} — mise en page compacte, passage par les statistiques`);
        push(vues ? ligne(decrire(vues, noms), '[CLIQUÉ]') : '  Compteur de vues introuvable.');
        push('');
        return;
      }

      push(`Publication ${i + 1} — ${candidats.length} candidat(s) pour ouvrir les réactions`);

      if (!candidats.length) {
        push('  AUCUN CANDIDAT. Éléments cliquables examinés puis écartés :');
        Array.from(post.querySelectorAll('[role="button"], button, [tabindex="0"]'))
          .filter(U.isVisible)
          .slice(0, 12)
          .forEach((el) => {
            const motif = D.isEngagementAction(el)
              ? 'action'
              : el.closest('a[href]')
                ? 'lien'
                : 'pas un compteur';
            push(ligne(decrire(el, noms), `[${motif}]`));
          });
      } else {
        candidats.forEach((el, rang) => {
          push(ligne(decrire(el, noms), rang === 0 ? '[CLIQUÉ]' : `[repli ${rang}]`));
        });
      }

      // Voisinage du candidat retenu : c'est là que se cachent les variantes
      // de balisage d'une Page à l'autre.
      if (candidats[0]) {
        const zone = candidats[0].parentElement?.parentElement;
        if (zone) {
          push('  Voisinage du candidat retenu :');
          Array.from(zone.querySelectorAll('[role="button"], button, a[role="link"], span'))
            .filter(U.isVisible)
            .slice(0, 8)
            .forEach((el) => push(ligne(decrire(el, noms), '   ·')));
        }
      }
      push('');
    });

    /* --- Fenêtres ouvertes ------------------------------------------ */

    const dialogs = D.listDialogs();
    push(`--- FENÊTRES OUVERTES : ${dialogs.length} ---`);
    dialogs.forEach((d, i) => {
      push(`  ${i + 1}. "${clip(U.text(d), 60)}" — liste de personnes : ${D.looksLikePeopleList(d)}`);
    });
    push('');

    const cible = dialogs[dialogs.length - 1];
    if (!cible) {
      push('Aucune fenêtre ouverte.');
      push('→ Ouvre la liste des réactions d’une publication (clic sur le');
      push('  compteur 👍), puis relance le diagnostic : c’est le contenu de');
      push('  cette fenêtre qui détermine si les invitations peuvent partir.');
      return L.join('\n');
    }

    /* --- Contenu de la dernière fenêtre ----------------------------- */

    const noms = Array.from(cible.querySelectorAll('a[href]'))
      .map((a) => U.text(a))
      .filter((n) => n.length > 2);
    noms.forEach(anonyme);

    const invitables = D.findInviteButtons(cible);
    const scroller = D.findScroller(cible);

    push('--- CONTENU DE LA DERNIÈRE FENÊTRE ---');
    push(`Boutons « Inviter » reconnus : ${invitables.length}`);
    push(`Conteneur défilant distinct   : ${scroller !== cible}`);
    push(`Défilable                     : ${scroller.scrollHeight > scroller.clientHeight + 40}`);
    push('');

    const lignes = Array.from(cible.querySelectorAll('[role="listitem"], li'));
    push(`Lignes de la liste : ${lignes.length}`);
    push('');

    const boutons = Array.from(
      cible.querySelectorAll('[role="button"], button, a[role="link"]')
    ).filter(U.isVisible);

    // Un libellé revient autant de fois qu'il y a de personnes : on regroupe.
    const groupes = new Map();
    boutons.forEach((el) => {
      const d = decrire(el, noms);
      const cle = `${d.texte}|${d.aria}|${d.balise}|${d.role}`;
      if (!groupes.has(cle)) {
        groupes.set(cle, { d, n: 0, reconnu: D.isInviteButton(el) });
      }
      groupes.get(cle).n += 1;
    });

    push(`Éléments cliquables : ${boutons.length} (${groupes.size} libellés distincts)`);
    push('');
    Array.from(groupes.values())
      .slice(0, MAX_ELEMENTS)
      .forEach((g) => push(ligne(g.d, g.reconnu ? `[INVITER x${g.n}]` : `[ignoré x${g.n}]`)));

    if (groupes.size > MAX_ELEMENTS) {
      push(`  … et ${groupes.size - MAX_ELEMENTS} autres libellés`);
    }

    push('');
    push('--- VERDICT ---');
    if (invitables.length > 0) {
      push(`${invitables.length} personne(s) seraient invitées depuis cette fenêtre.`);
    } else if (boutons.length === 0) {
      push('Aucun élément cliquable : la fenêtre n’est pas celle des réactions,');
      push('ou son contenu n’est pas encore chargé.');
    } else {
      push('Des boutons existent mais aucun n’est reconnu comme « Inviter ».');
      push('Deux explications : toutes ces personnes suivent déjà la Page (les');
      push('libellés ci-dessus le diront), ou leur libellé diffère de ceux');
      push('connus — auquel cas ces lignes suffisent à les ajouter.');
    }

    return L.join('\n');
  }

  /* ------------------------------------------------------------------ */
  /* Affichage                                                           */
  /* ------------------------------------------------------------------ */

  function display(report) {
    document.getElementById('fbai-diag')?.remove();

    const panel = document.createElement('div');
    panel.id = 'fbai-diag';
    panel.innerHTML = `
      <div class="fbai-diag-head">
        <b>Diagnostic FB Auto Invite</b>
        <button type="button" data-a="copy">Copier</button>
        <button type="button" data-a="close">Fermer</button>
      </div>
      <textarea readonly spellcheck="false"></textarea>`;

    panel.querySelector('textarea').value = report;
    document.documentElement.appendChild(panel);

    panel.querySelector('[data-a="close"]').addEventListener('click', () => panel.remove());
    panel.querySelector('[data-a="copy"]').addEventListener('click', (e) => {
      const area = panel.querySelector('textarea');
      area.select();
      document.execCommand('copy');
      e.target.textContent = 'Copié !';
    });
  }

  function run() {
    const report = build();
    // Également dans la console et dans une variable globale, au cas où le
    // panneau serait masqué par la mise en page de Facebook.
    console.log(report);
    window.__FBAI_DIAG = report;
    display(report);
    return report;
  }

  return { run, build };
})();
