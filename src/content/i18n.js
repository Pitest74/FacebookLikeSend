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
  INVITE_ARIA_HINT: ['aimer', 'like'],

  /** Fermeture d'une boîte de dialogue. */
  CLOSE_ARIA: ['fermer', 'close'],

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
  COMMENT_ARIA_PREFIX: ['commentaire de', 'comment by', 'commentaire par'],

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
