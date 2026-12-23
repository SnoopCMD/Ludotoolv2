/**
 * Les jeux de l'équipe : types et constantes partagés entre les routes
 * `/api/arcade/*`, le Durable Object et le client. Pas d'accès à la base ici.
 *
 * « Arcade » dans le code, « Jeux de l'équipe » à l'écran : la table `jeux`,
 * ce sont les jeux de la ludothèque.
 *
 * Ajouter un jeu : une entrée dans `JEUX_ARCADE`, et son composant dans
 * `components/arcade/FenetreJeu.tsx`. Salons, scores et invitations suivent.
 */
import type { CompteChat } from "./chat";

export type JeuArcade = {
  id: string;
  nom: string;
  icone: string;
  accroche: string;
  unite: string;
  /** Durée d'une partie à plusieurs, en secondes. */
  dureeMulti: number;
  joueursMax: number;
  /** Au-delà, un score est refusé (erreur ou plaisanterie). */
  scoreMax: number;
  regles: string[];
};

export const JEUX_ARCADE: JeuArcade[] = [
  {
    id: "ca-penche",
    nom: "Ça penche !",
    icone: "🛒",
    accroche: "Empile tout le matériel sur le chariot",
    unite: "cm",
    dureeMulti: 180,
    joueursMax: 6,
    scoreMax: 5000,
    regles: [
      "Empile le matériel de la ludo le plus haut possible.",
      "Le plateau du chariot s'incline du côté le plus chargé : pense à équilibrer.",
      "Au troisième objet par terre, c'est fini.",
    ],
  },
];

export const jeuArcade = (id: unknown) => JEUX_ARCADE.find(j => j.id === id);

export type JoueurPartie = CompteChat & {
  /** Score final ; null tant qu'il joue (ou attend). */
  score: number | null;
};

export type PartieArcade = {
  id: string;
  jeu: string;
  hote_id: string;
  statut: "attente" | "en_cours" | "terminee";
  /** Même graine pour tous : mêmes objets, dans le même ordre. */
  graine: number;
  joueurs: JoueurPartie[];
};

export type LigneClassement = CompteChat & { score: number; cree_le: string; parties: number };
export type ReponseScores = { classement: LigneClassement[] };
export type ActionPartie = "rejoindre" | "quitter" | "lancer" | "finir";

/** Un salon où rien ne s'est lancé au bout de ce délai n'est plus proposé. */
export const ATTENTE_MAX_MIN = 20;
/** Marge après la durée d'une partie avant de la clore sans les absents. */
export const MARGE_FIN_S = 45;

/** Une partie créée, rejointe, lancée, finie : envoyé à toute l'équipe. */
export type EvenementPartie = { type: "arcade_partie"; partie: PartieArcade };
/** Quelqu'un ouvre un salon : notification. */
export type EvenementInvitation = { type: "arcade_invitation"; partie_id: string; jeu: string; par: CompteChat };

/**
 * La tour d'un joueur en cours de partie, relayée aux autres par le Durable
 * Object plusieurs fois par seconde. Éphémère, jamais en base. `scene` est
 * propre au jeu (texte compact) ; les écrans l'ignorent s'ils ne savent pas la lire.
 */
export type EtatArcade = { score: number; vies: number; scene: string };
export type EnvoiEtatArcade = { type: "arcade_etat"; partie_id: string; pour: string[]; etat: EtatArcade };
export type EvenementEtatArcade = { type: "arcade_etat"; partie_id: string; joueur_id: string; etat: EtatArcade };

export const SCENE_MAX = 1400;
/** Instantanés acceptés par compte et par seconde (le client en envoie 4). */
export const ETATS_PAR_SECONDE = 8;

/** Relit un état reçu d'un poste : seulement les champs connus, bornés. */
export function etatArcadeValide(e: unknown): EtatArcade | null {
  const x = e as Partial<EtatArcade> | null;
  if (!x || typeof x !== "object") return null;
  if (!Number.isInteger(x.score) || x.score! < 0 || x.score! > 1_000_000) return null;
  if (!Number.isInteger(x.vies) || x.vies! < 0 || x.vies! > 99) return null;
  if (typeof x.scene !== "string" || x.scene.length > SCENE_MAX || !/^[\d,;.|-]*$/.test(x.scene)) return null;
  return { score: x.score!, vies: x.vies!, scene: x.scene };
}
