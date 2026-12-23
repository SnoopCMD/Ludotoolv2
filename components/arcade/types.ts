import type { ComponentType } from "react";
import type { EtatArcade } from "../../lib/arcade";

/** Ce que la fenêtre donne à un jeu, et ce qu'elle en attend. Commun à tous les jeux. */
export type PropsJeu = {
  graine: number;
  /** Durée limite en secondes (à plusieurs) ; null en solo. */
  duree: number | null;
  /** Meilleur score du joueur, à dépasser (0 : aucun). */
  aBattre: number;
  /** Fenêtre réduite : le solo se met en pause, à plusieurs le chrono continue. */
  reduit: boolean;
  /** État en cours, plusieurs fois par seconde. */
  onEtat: (e: EtatArcade) => void;
  /** Appelé une seule fois. */
  onFin: (score: number) => void;
};

/** La partie d'un adversaire en miniature, à partir de sa `scene`. */
export type PropsVignette = { scene: string | null };

export type JeuAffichable = { Jeu: ComponentType<PropsJeu>; Vignette: ComponentType<PropsVignette> };
