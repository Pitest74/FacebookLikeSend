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

  function fire(type, x, y, Ctor = MouseEvent, extra = {}) {
    const el = document.elementFromPoint(x, y) || document.body;
    el.dispatchEvent(
      new Ctor(type, {
        bubbles: true,
        cancelable: true,
        view: window,
        clientX: Math.round(x),
        clientY: Math.round(y),
        ...extra,
      })
    );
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
      fire('mousemove', px, py);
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

    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    await sleep(randInt(280, 700));

    const { x, y } = aimAt(el);
    await moveTo(x, y);
    await sleep(randInt(70, 260)); // temps de viser avant d'appuyer

    const opts = { button: 0, buttons: 1 };
    fire('pointerover', x, y, PointerEvent);
    fire('mouseover', x, y);
    fire('pointerdown', x, y, PointerEvent, opts);
    fire('mousedown', x, y, MouseEvent, opts);

    await sleep(randInt(45, 140)); // durée d'appui sur le bouton

    fire('pointerup', x, y, PointerEvent, { button: 0, buttons: 0 });
    fire('mouseup', x, y, MouseEvent, { button: 0, buttons: 0 });
    fire('click', x, y, MouseEvent, { button: 0, buttons: 0, detail: 1 });

    return true;
  }

  /** Survol seul, sans clic (cartes de profil). */
  async function hover(el) {
    if (!el || !el.isConnected) return;
    const { x, y } = aimAt(el);
    await moveTo(x, y);
    fire('pointerover', x, y, PointerEvent);
    fire('mouseover', x, y);
    fire('mousemove', x + rand(-3, 3), y + rand(-3, 3));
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
  async function waitForeground(onWait) {
    if (!document.hidden) return false;
    if (onWait) onWait();
    while (document.hidden) await sleep(1000);
    await sleep(randInt(900, 2600)); // on ne clique pas dans la seconde du retour
    return true;
  }

  return { delay, micro, moveTo, click, hover, idleMove, scrollBy, waitForeground };
})();
