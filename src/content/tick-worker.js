/**
 * Horloge de secours, exécutée dans un Web Worker.
 *
 * Chrome ralentit fortement setTimeout dans un onglet masqué : d'abord un
 * déclenchement par seconde, puis un par minute au bout de cinq minutes
 * (« intensive throttling »). Une attente de 4 s deviendrait 60 s, et
 * l'extension avancerait au ralenti sans qu'on comprenne pourquoi.
 *
 * Les minuteurs d'un worker échappent à ce ralentissement agressif. Le moteur
 * délègue donc ici toutes ses attentes quand il tourne en arrière-plan.
 */
self.addEventListener('message', (e) => {
  const { id, ms } = e.data || {};
  if (typeof id !== 'number') return;
  setTimeout(() => self.postMessage({ id }), Math.max(0, ms || 0));
});
