// Codes WIKILUDO du champ 941 des notices Syracuse (âge $b, niveau $e),
// partagés par l'export (/export) et le catalogage (/catalogage).

// Couleur + étoiles → code âge WIKILUDO ($b)
// L'âge n'est pas stocké : on le retrouve depuis la couleur et les étoiles
// (règle de lib/etiquetteJeu.ts). Un jeu jaune (exclusivement 2 joueurs) a
// les étoiles de la couleur que son âge lui donnerait : 2 → bleu (8 ans),
// 3 → rouge (12 ans) ; 1 → vert ou rose (2 à 7 ans), l'âge ne peut pas être
// retrouvé et n'est pas envoyé plutôt que d'en envoyer un faux.
const AGE_MAP: Record<string, Record<number, string>> = {
  vert:  { 1: "2A",  2: "3A",  3: "5A"  },
  rose:  { 1: "6A",  2: "7A"              },
  bleu:  { 1: "8A",  2: "10A"             },
  rouge: { 1: "12A", 2: "14A"             },
  jaune: { 2: "8A",  3: "12A"             },
};

export function ageCode(couleur?: string, etoiles?: string): string | null {
  const c = couleur?.toLowerCase().trim();
  const e = parseInt(etoiles || "1") || 1;
  return AGE_MAP[c ?? ""]?.[e] ?? null;
}

// Couleur + étoiles → code niveau WIKILUDO ($e) : « Rose 2 », « Jaune 1 »…
// Syracuse emploie les mêmes couleurs que LudoTool (l'import de l'inventaire
// relit ce champ tel quel) : rose reste Rose, jaune reste Jaune.
const NIVEAU_COULEUR: Record<string, string> = {
  vert:  "Vert",
  rose:  "Rose",
  bleu:  "Bleu",
  rouge: "Rouge",
  jaune: "Jaune",
};

export function niveauCode(couleur?: string, etoiles?: string): string | null {
  const c = couleur?.toLowerCase().trim();
  const wikiludo = NIVEAU_COULEUR[c ?? ""];
  if (!wikiludo) return null;
  const e = parseInt(etoiles || "1") || 1;
  return `${wikiludo} ${e}`;
}
