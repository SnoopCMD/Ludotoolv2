/**
 * Notes de mise à jour (« Quoi de neuf ») : les nouveautés de l'application,
 * écrites ici en même temps que le code qu'elles présentent, illustrations
 * dans `public/quoi-de-neuf/`.
 *
 * Une note n'est jamais publiée toute seule : elle attend dans la file de
 * `/quoi-de-neuf`, où seul le compte éditeur (Timothé) l'envoie dans la
 * discussion générale, ou l'écarte. L'état de chaque note (publiée, écartée)
 * est en base (`notes_maj`, migration 0037) ; leur contenu reste ici.
 *
 * Fichier partagé client / serveur : pas d'accès à la base.
 *
 * Ajouter une note : un objet en TÊTE de `NOTES_MAJ`, avec un `id` unique et
 * stable (il sert de clé en base et dans le message du chat).
 */

export const IDENTIFIANT_EDITEUR_NOTES = "timothe";

/** Émis sur `window` quand une note change d'état (pastille du menu du compte). */
export const EVENEMENT_NOTES = "notes-maj-changees";

export const estEditeurNotes = (compte: { identifiant: string } | null | undefined) =>
  compte?.identifiant === IDENTIFIANT_EDITEUR_NOTES;

export type GenreNote = "nouveaute" | "amelioration" | "correction";

export const GENRES_NOTE: Record<GenreNote, { label: string; icone: string; couleur: string }> = {
  nouveaute:    { label: "Nouveauté",    icone: "✨", couleur: "#facc15" },
  amelioration: { label: "Amélioration", icone: "🔧", couleur: "#60a5fa" },
  correction:   { label: "Correction",   icone: "🐛", couleur: "#f87171" },
};

/** Les modules, avec la couleur de leur onglet dans la barre de navigation. */
export const MODULES_NOTE = {
  accueil:     { label: "Accueil",     couleur: "#facc15" },
  inventaire:  { label: "Inventaire",  couleur: "#60a5fa" },
  atelier:     { label: "Atelier",     couleur: "#a8e063" },
  agenda:      { label: "Agenda",      couleur: "#c084fc" },
  bureau:      { label: "Bureau",      couleur: "#2dd4bf" },
  store:       { label: "Store",       couleur: "#f472b6" },
  catalogage:  { label: "Catalogage",  couleur: "#fb923c" },
  jv:          { label: "Jeux Vidéo",  couleur: "#f87171" },
  suggestions: { label: "Suggestions", couleur: "#a78bfa" },
  messagerie:  { label: "Messagerie",  couleur: "#2dd4bf" },
  general:     { label: "LudoTool",    couleur: "#e5e7eb" },
} as const;

export type ModuleNote = keyof typeof MODULES_NOTE;

export type NoteMaj = {
  /** Unique et stable : clé en base et dans le message du chat. */
  id: string;
  /** Date de mise en ligne (AAAA-MM-JJ). */
  date: string;
  genre: GenreNote;
  module: ModuleNote;
  titre: string;
  /** Deux à quatre phrases courtes. */
  points: string[];
  /** Illustration dans `public/` (chemin absolu, ex. « /quoi-de-neuf/x.png »). */
  image?: { src: string; largeur: number; hauteur: number; alt: string };
  /** Bouton « Voir » : la page où trouver la nouveauté. */
  lien?: { href: string; label: string };
};

export const NOTES_MAJ: NoteMaj[] = [
  {
    id: "2026-12-23-jeux-equipe",
    date: "2026-12-23",
    genre: "nouveaute",
    module: "messagerie",
    titre: "Les jeux de l'équipe : « Ça penche ! »",
    points: [
      "Dans Discussions, sous les messages privés : empile le matériel de la ludo sur un chariot qui s'incline du côté le plus chargé.",
      "En solo pour battre ton record, ou jusqu'à 6 en même temps : l'équipe est prévenue quand quelqu'un ouvre une partie.",
      "La fenêtre se réduit dans un coin (Échap) pour revenir au travail, et le classement garde le meilleur score de chacun.",
    ],
    image: { src: "/quoi-de-neuf/2026-12-23-jeux-equipe.png", largeur: 1200, hauteur: 675, alt: "Une partie de « Ça penche ! » à trois joueurs" },
  },
  {
    id: "2026-12-15-bilans-pdf",
    date: "2026-12-15",
    genre: "nouveaute",
    module: "bureau",
    titre: "Les bilans d'animation s'exportent en PDF",
    points: [
      "Un bilan seul : bouton « 📄 PDF » dans sa fenêtre.",
      "Tous ceux d'une période : « 📄 Exporter les bilans » dans Événements › Passés (cette année, l'an dernier, 3 derniers mois ou dates au choix).",
      "Le PDF commence par une synthèse : nombre d'animations, participants, ressenti moyen et tableau récapitulatif.",
    ],
    image: { src: "/quoi-de-neuf/2026-12-15-bilans-pdf.png", largeur: 1200, hauteur: 675, alt: "Synthèse PDF des bilans d'animation d'une période" },
    lien: { href: "/reunion", label: "Ouvrir le Bureau" },
  },
  {
    id: "2026-12-15-bilans-animation",
    date: "2026-12-15",
    genre: "amelioration",
    module: "bureau",
    titre: "Des bilans d'animation plus complets",
    points: [
      "Le retour d'événement devient un bilan : participants, animateurs, jeux joués, points positifs et pistes d'amélioration.",
      "Les jeux joués se choisissent dans le catalogue (ou se tapent librement).",
      "Un clic n'importe où sur un événement passé ouvre son bilan.",
    ],
    image: { src: "/quoi-de-neuf/2026-12-15-bilans-animation.png", largeur: 1200, hauteur: 675, alt: "Fenêtre de bilan d'une animation" },
    lien: { href: "/reunion", label: "Ouvrir le Bureau" },
  },
];

export const noteMaj = (id: string) => NOTES_MAJ.find(n => n.id === id);

/** État d'une note en base (`GET /api/notes-maj`). Absente : en attente. */
export type EtatNote = { note_id: string; statut: "publiee" | "ecartee"; le: string; message_id: number | null };
