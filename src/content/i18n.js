/**
 * Libellés Facebook, en français et en anglais.
 *
 * On cible les textes et les rôles ARIA plutôt que les classes CSS : Facebook
 * régénère ses classes en permanence, mais les libellés bougent très peu.
 *
 * ATTENTION aux accents : « invité » sans accent devient « invite », qui est
 * exactement le libellé anglais du bouton à cliquer. Les comparaisons de cette
 * table se font donc TOUJOURS sur le texte accentué, jamais sur une version
 * dé-accentuée.
 */
window.FBAI = window.FBAI || {};

FBAI.i18n = {
  /** Texte exact d'un bouton « à cliquer » (invitation pas encore envoyée). */
  INVITE_EXACT: [
    'inviter',
    'invite',
    'inviter à aimer la page',
    'invite to like page',
    'invite to like',
  ],

  /** Texte exact d'un bouton déjà consommé — on ne le reclique jamais. */
  ALREADY_INVITED_EXACT: [
    'invité',
    'invitée',
    'invité(e)',
    'invited',
    'invitation envoyée',
    'invitation envoyee',
    'invite sent',
    'envoyé',
    'envoyée',
    'sent',
    'annuler l’invitation',
    "annuler l'invitation",
    'cancel invite',
    'aime déjà',
    'aime déjà la page',
    'likes this page',
    'already likes',
    // Libellé grisé observé dans la liste des réactions : la personne suit déjà
    // la Page, Facebook ne propose donc pas de l'inviter.
    'suivi',
    'suivie',
    'suivi(e)',
    'abonné',
    'abonnée',
    'abonné(e)',
    'following',
    'followed',
  ],

  /** Fragments d'aria-label d'un bouton d'invitation (« Inviter Marie à aimer la Page »). */
  INVITE_ARIA_PREFIX: ['inviter', 'invite'],
  INVITE_ARIA_HINT: ['aimer', 'like', 'suivre', 'follow'],

  /**
   * Boutons d'action sous une publication. Ils ne doivent JAMAIS être cliqués :
   * « J'aime » ferait aimer la publication au nom de la Page.
   */
  POST_ACTIONS: [
    "j'aime",
    'j’aime',
    'like',
    'commenter',
    'comment',
    'partager',
    'share',
    'répondre',
    'reply',
  ],

  /**
   * Préfixes d'aria-label des boutons d'action, dé-accentués.
   * « Réagir à cette publication : J'aime » → « reagir … ».
   */
  ACTION_LABEL_PREFIXES: [
    'reagir',
    'react',
    "j'aime",
    'j’aime',
    'like',
    'commenter',
    'comment',
    'ecrire un commentaire',
    'write a comment',
    'partager',
    'share',
    'envoyer',
    'send',
    'repondre',
    'reply',
  ],

  /**
   * Fragments d'aria-label désignant la CONSULTATION de la liste des réactions.
   * Volontairement exempts du radical « reagi » seul, qui matcherait « réagir ».
   */
  VIEW_REACTIONS_HINTS: [
    'voir qui',
    'qui a reagi',
    'ont reagi',
    'personnes qui',
    'reactions',
    'see who',
    'who reacted',
    'people who reacted',
    'view reactions',
  ],

  /**
   * Boutons d'action d'une publication.
   *
   * Facebook affiche tantôt un mot (« Commenter »), tantôt une simple icône
   * dont seul l'aria-label parle (« Laisser un commentaire »). Les deux formes
   * sont donc décrites. Comparaisons sur un texte dé-accentué, apostrophes
   * droites.
   */
  LIKE_WORDS: [
    "j'aime", "j'adore", 'solidaire', 'solidarite', 'haha', 'wouah', 'triste', 'grrr',
    'like', 'love', 'care', 'wow', 'sad', 'angry',
  ],
  LIKE_ARIA_PREFIXES: ['reagir', 'react', 'supprimer', 'modifier', 'changer', 'remove', 'change'],
  COMMENT_WORDS: ['commenter', 'comment'],
  COMMENT_ARIA_PREFIXES: [
    'commenter', 'laisser un commentaire', 'laissez un commentaire', 'ecrire un commentaire',
    'leave a comment', 'write a comment', 'comment',
  ],

  /** Conservés pour le journal et le diagnostic. */
  LIKE_LABELS: ["j'aime", 'j’aime', 'like'],
  COMMENT_LABELS: ['commenter', 'comment'],
  SHARE_LABELS: ['partager', 'share'],

  /** Compteurs voisins de celui des réactions, à ne pas confondre avec lui. */
  OTHER_COUNTERS: /comment|partage|share|vue|view|lecture|play/,

  /** Demande d'ami : n'apparaît que si l'on navigue avec un profil personnel. */
  FRIEND_BUTTONS: ['ajouter', 'ajouter ami(e)', 'ajouter un ami', 'ajouter en ami(e)', 'add friend', 'add'],

  /** Invitation déjà faite : prouve que c'est bien la Page qui navigue. */
  INVITED_EXACT: ['invité', 'invitée', 'invité(e)', 'invited', 'invitation envoyée', 'invite sent'],

  /** Noms des réactions, dé-accentués : servent à identifier leurs icônes. */
  REACTION_NAMES: [
    "j'aime", 'j’aime', 'jaime', 'like',
    "j'adore", 'j’adore', 'adore', 'love',
    'haha', 'wow', 'triste', 'sad', 'grrr', 'angry',
    'solidarite', 'care', 'super', 'bravo',
  ],

  /** Fermeture d'une boîte de dialogue. */
  CLOSE_ARIA: ['fermer', 'close'],

  /** Menu « … » en tête d'une publication, dé-accentué. */
  POST_MENU_PREFIXES: ['actions pour cette publication', 'actions for this post'],

  /** Onglet qui montre toutes les réactions à la fois. */
  ALL_TAB: ['toutes', 'tous', 'tout', 'all'],

  /** Titre / onglets de la fenêtre des réactions. */
  REACTIONS_DIALOG_HINTS: [
    'réactions',
    'reactions',
    'tout',
    'tous',
    'all',
    "j'aime",
    'j’aime',
    'like',
  ],

  /** Boutons « voir plus de commentaires » / « afficher les réponses ». */
  MORE_COMMENTS: [
    'voir plus de commentaires',
    'afficher plus de commentaires',
    'plus de commentaires',
    'commentaires précédents',
    'afficher les commentaires précédents',
    'view more comments',
    'view previous comments',
    'more comments',
    'previous comments',
  ],

  /** Préfixe d'aria-label d'un commentaire (« Commentaire de Jean Dupont »). */
  COMMENT_ARIA_PREFIX: [
    'commentaire de', 'comment by', 'commentaire par', 'réponse de', 'reply by', 'répondre de',
  ],

  /** Signes d'un blocage temporaire ou d'un captcha : on arrête tout immédiatement. */
  BLOCK_PHRASES: [
    'temporairement bloqué',
    'temporairement bloquée',
    'vous avez été temporairement bloqué',
    'vous allez trop vite',
    'fonctionnalité bloquée',
    'action bloquée',
    'action blocked',
    "you're temporarily blocked",
    'you are temporarily blocked',
    'temporarily blocked',
    'feature blocked',
    'you’re going too fast',
    'slow down',
    'suspicious activity',
    'activité suspecte',
    'confirmez votre identité',
    'confirm your identity',
    'please try again later',
    'réessayez plus tard',
  ],

  /**
   * `true` si le texte correspond exactement à l'une des entrées de la liste.
   * Comparaison stricte : « invite » ne doit jamais matcher « invited ».
   */
  isExactly(value, list) {
    const v = (value || '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (!v) return false;
    return list.includes(v);
  },

  /** `true` si le texte contient l'un des fragments. */
  contains(value, list) {
    const v = (value || '').toLowerCase();
    if (!v) return false;
    return list.some((frag) => v.includes(frag));
  },
};
