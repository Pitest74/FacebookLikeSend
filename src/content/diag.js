/**
 * Outil de diagnostic.
 *
 * Facebook ne rend pas la même interface à tout le monde : langue, ancienne ou
 * nouvelle version des Pages, tests A/B. Quand l'extension ne trouve rien à
 * cliquer, ce rapport dit exactement ce qu'elle voit — libellés réels des
 * boutons compris — au lieu de laisser deviner.
 *
 * Usage : ouvrir manuellement la liste des réactions d'une publication, puis
 * cliquer « Diagnostic » dans la popup.
 */
window.FBAI = window.FBAI || {};

FBAI.diag = (() => {
  const U = FBAI.utils;
  const D = FBAI.dom;

  const MAX_BUTTONS = 60;
  const clip = (s, n = 70) => (s || '').replace(/\s+/g, ' ').trim().slice(0, n);

  /** Description courte d'un élément interactif. */
  function describe(el) {
    return {
      texte: clip(U.text(el), 40),
      aria: clip(el.getAttribute('aria-label') || '', 60),
      balise: el.tagName.toLowerCase(),
      role: el.getAttribute('role') || '',
      reconnuInviter: D.isInviteButton(el),
    };
  }

  function build() {
    const lines = [];
    const push = (s = '') => lines.push(s);

    push('=== FB Auto Invite — diagnostic ===');
    push(`URL      : ${location.href}`);
    push(`Langue   : ${document.documentElement.lang || '(non déclarée)'}`);
    push(`Extension: ${chrome.runtime.getManifest().version}`);
    push('');

    /* --- Publications --------------------------------------------- */
    const posts = D.findPosts();
    push(`Publications détectées : ${posts.length}`);
    posts.slice(0, 3).forEach((post, i) => {
      const btn = D.findReactionsButton(post);
      push(
        `  post ${i + 1} : bouton réactions = ${
          btn ? `"${clip(U.text(btn), 30)}" (aria="${clip(btn.getAttribute('aria-label') || '', 40)}")` : 'INTROUVABLE'
        }`
      );
    });
    push('');

    /* --- Modales ouvertes ------------------------------------------ */
    const dialogs = D.listDialogs();
    push(`Boîtes de dialogue ouvertes : ${dialogs.length}`);
    dialogs.forEach((d, i) => {
      push(`  dialog ${i + 1} : "${clip(U.text(d), 80)}"`);
      push(`             liste de personnes = ${D.looksLikePeopleList(d)}`);
    });
    push('');

    /* --- Contenu de la dernière modale ----------------------------- */
    const target = dialogs[dialogs.length - 1];
    if (!target) {
      push('Aucune modale ouverte.');
      push('→ Ouvre la liste des réactions d’une publication, puis relance le diagnostic.');
      return lines.join('\n');
    }

    const invites = D.findInviteButtons(target);
    push(`Boutons « Inviter » reconnus dans la dernière modale : ${invites.length}`);
    push(`Conteneur défilant trouvé : ${D.findScroller(target) !== target}`);
    push('');

    const all = Array.from(target.querySelectorAll('[role="button"], button, a[role="link"]'))
      .filter(U.isVisible)
      .map(describe);

    // On ne garde que les libellés distincts : une liste de 60 personnes
    // produit 60 fois le même bouton.
    const seen = new Set();
    const uniques = all.filter((b) => {
      const key = `${b.texte}|${b.aria}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    push(`Éléments cliquables : ${all.length} (${uniques.length} libellés distincts)`);
    push('--- libellés distincts ---');
    uniques.slice(0, MAX_BUTTONS).forEach((b) => {
      push(
        `  [${b.reconnuInviter ? 'INVITER' : '       '}] texte="${b.texte}" aria="${b.aria}" <${b.balise} role=${b.role}>`
      );
    });
    if (uniques.length > MAX_BUTTONS) push(`  … et ${uniques.length - MAX_BUTTONS} autres`);

    return lines.join('\n');
  }

  /** Panneau superposé, sélectionnable, pour copier le rapport facilement. */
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
