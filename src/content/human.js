/**
 * Simulation de comportement humain.
 *
 * Ce que Facebook peut observer d'une automatisation : des clics au pixel
 * central exact, sans aucun mouvement de souris entre eux, espacés d'intervalles
 * réguliers, y compris quand l'onglet est en arrière-plan. Ce module casse
 * chacun de ces signaux.
 *
 * Limite à connaître, elle est réelle : les évènements générés par une extension
 * portent `isTrusted = false`, contrairement à ceux d'une vraie souris. Aucun
 * code de content script ne peut changer cela. Ce module rend le *comportement*
 * indiscernable, pas la nature technique des évènements.
 */
window.FBAI = window.FBAI || {};

FBAI.human = (() => {
  const { sleep, randInt } = FBAI.utils;

  const rand = (min, max) => min + Math.random() * (max - min);

  /** Position courante du curseur simulé — on part du milieu de l'écran. */
  let pointer = { x: window.innerWidth / 2, y: window.innerHeight / 3 };

  /* ------------------------------------------------------------------ */
  /* Temporisation                                                       */
  /* ------------------------------------------------------------------ */

  /**
   * Attente à distribution asymétrique.
   *
   * Un tirage uniforme entre 3 et 6 s produit une moyenne parfaitement plate,
   * ce qui est justement anormal : un humain enchaîne surtout des actions
   * rapides, avec de temps en temps une hésitation, et plus rarement une vraie
   * interruption. On reproduit ces trois régimes.
   */
  async function delay(minMs, maxMs) {
    let ms = minMs + (maxMs - minMs) * Math.pow(Math.random(), 1.6);

    const roll = Math.random();
    if (roll < 0.15) {
      ms += randInt(1200, 4000); // hésitation : on relit, on réfléchit
    } else if (roll > 0.97) {
      ms += randInt(15000, 45000); // interruption : téléphone, autre onglet
    }

    await sleep(Math.round(ms));
    return Math.round(ms);
  }

  /** Petite pause de transition, entre deux gestes d'une même action. */
  const micro = () => sleep(randInt(90, 320));

  /* ------------------------------------------------------------------ */
  /* Déplacement du curseur                                              */
  /* ------------------------------------------------------------------ */

  function build(type, x, y, Ctor, extra) {
    const commun = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX: Math.round(x),
      clientY: Math.round(y),
      screenX: Math.round(x),
      screenY: Math.round(y),
    };
    // Un vrai pointeur porte un identifiant, un type et une pression. Des
    // PointerEvent dépourvus de ces champs sont un signal d'automatisation
    // aussi net qu'une cadence régulière.
    const pointeur =
      Ctor === PointerEvent
        ? {
            pointerId: 1,
            pointerType: 'mouse',
            isPrimary: true,
            width: 1,
            height: 1,
            pressure: type === 'pointerdown' ? 0.5 : 0,
          }
        : {};
    return new Ctor(type, { ...commun, ...pointeur, ...extra });
  }

  /**
   * Émet un évènement de déplacement sur l'élément survolé à ces coordonnées.
   * Réservé à la trajectoire : le curseur passe réellement au-dessus de ce
   * qu'il croise.
   */
  function fireAtPoint(type, x, y, Ctor = MouseEvent, extra = {}) {
    const el = document.elementFromPoint(x, y);
    if (el) el.dispatchEvent(build(type, x, y, Ctor, extra));
  }

  /**
   * Émet un évènement SUR une cible précise, avec des coordonnées réalistes.
   *
   * C'est indispensable pour le clic : passer par elementFromPoint ferait
   * atterrir l'évènement sur ce qui se trouve à ces pixels — le panneau de
   * l'extension, un calque de Facebook, ou rien du tout si la page a défilé
   * entre-temps. La cible, elle, ne change pas.
   */
  function fireOn(el, type, x, y, Ctor = MouseEvent, extra = {}) {
    el.dispatchEvent(build(type, x, y, Ctor, extra));
  }

  /**
   * Déplace le curseur simulé le long d'une courbe de Bézier.
   * Une souris humaine ne va jamais en ligne droite ni d'un seul bond : elle
   * décrit un arc, en plusieurs dizaines de millisecondes.
   */
  async function moveTo(x, y) {
    const from = { ...pointer };
    const steps = randInt(5, 12);

    // Point de contrôle décalé au hasard : c'est lui qui courbe la trajectoire.
    const cx = (from.x + x) / 2 + rand(-90, 90);
    const cy = (from.y + y) / 2 + rand(-90, 90);

    for (let i = 1; i <= steps; i += 1) {
      const t = i / steps;
      const u = 1 - t;
      const px = u * u * from.x + 2 * u * t * cx + t * t * x;
      const py = u * u * from.y + 2 * u * t * cy + t * t * y;
      // Le point de contrôle aléatoire peut faire sortir la courbe de l'écran,
      // où elementFromPoint ne renvoie plus rien : on borne au viewport.
      fireAtPoint(
        'mousemove',
        Math.min(window.innerWidth - 1, Math.max(0, px)),
        Math.min(window.innerHeight - 1, Math.max(0, py))
      );
      await sleep(randInt(8, 30));
    }

    pointer = { x, y };
  }

  /** Point de clic tiré au hasard dans la zone centrale d'un élément. */
  function aimAt(el) {
    const r = el.getBoundingClientRect();
    return {
      x: r.left + r.width * rand(0.28, 0.72),
      y: r.top + r.height * rand(0.28, 0.72),
    };
  }

  /**
   * Clic complet : approche du curseur, visée, appui, relâchement.
   * Facebook écoute pointerdown/mouseup autant que click ; on envoie donc la
   * séquence entière, avec une durée d'appui réaliste entre les deux.
   */
  async function click(el) {
    if (!el || !el.isConnected) return false;

    // Le défilement animé ne s'exécute pas dans un onglet masqué : on bascule
    // sur un saut immédiat, sinon l'élément n'arrive jamais à l'écran et le
    // clic part sur des coordonnées hors cadre.
    el.scrollIntoView({ block: 'center', behavior: document.hidden ? 'instant' : 'smooth' });
    await settleScroll();

    // Le curseur s'approche d'abord d'un point calculé sur la position
    // actuelle, puis on recalcule juste avant d'appuyer : entre les deux, la
    // trajectoire a pris jusqu'à 600 ms et la page a pu bouger.
    const approche = aimAt(el);
    await moveTo(approche.x, approche.y);
    await sleep(randInt(70, 260)); // temps de viser

    if (!el.isConnected) return false;
    const { x, y } = aimAt(el);
    pointer = { x, y };

    const enfonce = { button: 0, buttons: 1 };
    const relache = { button: 0, buttons: 0 };

    fireOn(el, 'pointerover', x, y, PointerEvent);
    fireOn(el, 'mouseover', x, y);
    fireOn(el, 'pointerdown', x, y, PointerEvent, enfonce);
    fireOn(el, 'mousedown', x, y, MouseEvent, enfonce);

    await sleep(randInt(45, 140)); // durée d'appui sur le bouton

    fireOn(el, 'pointerup', x, y, PointerEvent, relache);
    fireOn(el, 'mouseup', x, y, MouseEvent, relache);
    fireOn(el, 'click', x, y, MouseEvent, { ...relache, detail: 1 });

    // Le clic a bien été émis sur la cible ; on signale en plus si un autre
    // élément la recouvrait à ces coordonnées, ce qui trahit un calque.
    const dessus = document.elementFromPoint(x, y);
    return { emis: true, recouvert: !!dessus && !el.contains(dessus) && dessus !== el };
  }

  /**
   * Attend la fin d'un défilement animé.
   *
   * scrollIntoView({ behavior: 'smooth' }) rend la main immédiatement mais
   * l'animation se poursuit. Mesurer un rectangle pendant ce temps donne des
   * coordonnées périmées, et le clic part à côté. On attend donc que la
   * position se stabilise, avec une borne pour ne jamais rester coincé.
   */
  async function settleScroll(maxMs = 1500) {
    let dernier = null;
    let stables = 0;
    const limite = Date.now() + maxMs;

    while (Date.now() < limite && stables < 2) {
      const y = window.scrollY;
      stables = y === dernier ? stables + 1 : 0;
      dernier = y;
      await sleep(60);
    }
    await sleep(randInt(120, 400));
  }

  /** Survol seul, sans clic (cartes de profil). */
  async function hover(el) {
    if (!el || !el.isConnected) return;
    const { x, y } = aimAt(el);
    await moveTo(x, y);
    fireOn(el, 'pointerover', x, y, PointerEvent);
    fireOn(el, 'mouseover', x, y);
    fireOn(el, 'mousemove', x + rand(-3, 3), y + rand(-3, 3));
  }

  /** Léger mouvement de curseur sans but : un humain ne fige jamais sa souris. */
  async function idleMove() {
    if (Math.random() > 0.4) return;
    await moveTo(
      Math.min(window.innerWidth - 5, Math.max(5, pointer.x + rand(-180, 180))),
      Math.min(window.innerHeight - 5, Math.max(5, pointer.y + rand(-140, 140)))
    );
  }

  /* ------------------------------------------------------------------ */
  /* Défilement                                                          */
  /* ------------------------------------------------------------------ */

  /** Défilement progressif, par à-coups, comme une molette. */
  async function scrollBy(target, distance) {
    const steps = randInt(5, 12);
    for (let i = 0; i < steps; i += 1) {
      const step = distance / steps + rand(-12, 12);
      if (target === window) window.scrollBy(0, step);
      else target.scrollTop += step;
      await sleep(randInt(35, 110));
    }
    await sleep(randInt(200, 600));
  }

  /* ------------------------------------------------------------------ */
  /* Présence à l'écran                                                  */
  /* ------------------------------------------------------------------ */

  /**
   * Bloque tant que l'onglet est en arrière-plan.
   *
   * Deux raisons : cliquer dans un onglet masqué est un signal d'automatisation
   * très net côté Facebook, et Chrome étrangle de toute façon les minuteurs des
   * onglets cachés, ce qui déréglerait tous les rythmes calculés ici.
   */
  async function waitForeground(onWait, doitAbandonner, continuerEnArrierePlan) {
    // Quand l'utilisateur a choisi de continuer en arrière-plan, on ne bloque
    // pas. C'est son arbitrage : travailler pendant qu'il fait autre chose,
    // au prix d'un signal d'automatisation supplémentaire.
    if (continuerEnArrierePlan) return false;
    if (!document.hidden) return false;
    if (onWait) onWait();
    // L'attente doit rester interruptible : sans ce second test, demander
    // l'arrêt pendant que l'onglet est masqué ne prenait effet qu'au retour.
    while (document.hidden && !(doitAbandonner && doitAbandonner())) {
      await sleep(500);
    }
    if (doitAbandonner && doitAbandonner()) return true;
    await sleep(randInt(900, 2600)); // on ne clique pas dans la seconde du retour
    return true;
  }

  return { delay, micro, moveTo, click, hover, idleMove, scrollBy, waitForeground };
})();
