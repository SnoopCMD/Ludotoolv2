// Dates de la salle des nouveautés (date_entree, date_sortie).
//
// Elles sont stockées en « AAAA-MM-JJ », sans heure. `new Date("2026-12-02")`
// les lit comme minuit UTC, soit 1 h du matin en France : comparées à minuit
// heure locale, elles n'étaient jamais « passées » le jour même du retrait.
// On compare donc des jours, en heure locale, sous forme de texte.

/** Jour local au format AAAA-MM-JJ. */
export const jourLocal = (d: Date = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Vrai si la date de sortie est aujourd'hui ou avant : le jeu est à retirer. */
export const estDepassee = (dateStr?: string | null) =>
  !!dateStr && String(dateStr).slice(0, 10) <= jourLocal();

/** « 02/12 » à partir de « 2026-12-02 », sans passer par un fuseau horaire. */
export const formaterJour = (dateStr?: string | null) => {
  const m = String(dateStr ?? "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}` : "";
};
