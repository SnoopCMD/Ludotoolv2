/**
 * Les objets à empiler dans « Ça penche ! » : du matériel de ludothèque.
 *
 * Unités du monde physique : 1 unité = 10 cm affichés. Chaque objet est décrit
 * par des formes convexes (un objet creux en assemble plusieurs) ; son dessin
 * est dans `dessin.ts`. L'ordre du tableau compte : l'indice circule dans les
 * instantanés envoyés aux autres joueurs, donc on ajoute toujours à la FIN.
 */
export type Forme =
  | { polygone: [number, number][] }
  | { cercle: { x: number; y: number; r: number } };

export type Objet = {
  id: string;
  nom: string;
  formes: Forme[];
  /** Tracé extérieur d'un objet fait de plusieurs formes (sinon, elles sont dessinées une à une). */
  contour?: [number, number][];
  couleurs: string[];
  /** Fréquence de tirage. */
  poids: number;
};

const rect = (l: number, h: number, x = 0, y = 0): Forme => ({
  polygone: [[x - l / 2, y - h / 2], [x + l / 2, y - h / 2], [x + l / 2, y + h / 2], [x - l / 2, y + h / 2]],
});
const hexagone = (r: number): Forme => ({
  polygone: Array.from({ length: 6 }, (_, i): [number, number] => [r * Math.cos(i * Math.PI / 3), r * Math.sin(i * Math.PI / 3)]),
});

export const OBJETS: Objet[] = [
  { id: "grande-boite", nom: "Grande boîte", formes: [rect(1.8, 1.8)], couleurs: ["#f87171", "#60a5fa", "#c084fc"], poids: 2 },
  { id: "boite-plate", nom: "Boîte plate", formes: [rect(2.7, 0.75)], couleurs: ["#a8e063", "#fb923c", "#2dd4bf"], poids: 2 },
  { id: "petite-boite", nom: "Boîte de cartes", formes: [rect(0.9, 1.35)], couleurs: ["#facc15", "#f472b6"], poids: 2 },
  { id: "de", nom: "Dé géant", formes: [rect(1, 1)], couleurs: ["#ffffff"], poids: 1 },
  { id: "livret", nom: "Livret de règles", formes: [rect(2.3, 0.36)], couleurs: ["#fef3c7"], poids: 1 },
  {
    id: "sablier", nom: "Sablier", couleurs: ["#fdba74"], poids: 2,
    formes: [
      { polygone: [[-0.6, -0.85], [0.6, -0.85], [0.6, -0.62], [0.15, 0.02], [-0.15, 0.02], [-0.6, -0.62]] },
      { polygone: [[-0.15, -0.02], [0.15, -0.02], [0.6, 0.62], [0.6, 0.85], [-0.6, 0.85], [-0.6, 0.62]] },
    ],
  },
  { id: "tuile", nom: "Tuile hexagonale", formes: [hexagone(0.8)], couleurs: ["#a8e063", "#fde047", "#93c5fd"], poids: 2 },
  {
    id: "pont", nom: "Pont en bois", couleurs: ["#d6a56a"], poids: 2,
    formes: [rect(2.3, 0.45, 0, 0.32), rect(0.55, 0.65, -0.875, -0.225), rect(0.55, 0.65, 0.875, -0.225)],
  },
  {
    id: "toit", nom: "Toit en bois", couleurs: ["#f87171", "#2dd4bf"], poids: 1,
    formes: [{ polygone: [[-1.05, -0.4], [1.05, -0.4], [0.5, 0.4], [-0.5, 0.4]] }],
  },
  {
    id: "pion", nom: "Pion géant", couleurs: ["#60a5fa", "#f472b6"], poids: 1,
    formes: [
      { polygone: [[-0.55, -0.8], [0.55, -0.8], [0.5, -0.5], [0.2, 0.25], [-0.2, 0.25], [-0.5, -0.5]] },
      { cercle: { x: 0, y: 0.42, r: 0.38 } },
    ],
  },
  // Les pièces à encoches : peu d'appui, il faut les caler ou s'en servir de contrepoids.
  {
    id: "equerre", nom: "Équerre d'étagère", couleurs: ["#c084fc", "#fb923c"], poids: 4,
    formes: [rect(0.55, 2.1, -0.45, 0.25), rect(0.95, 0.55, 0.3, -0.525)],
    contour: [[-0.725, -0.8], [0.775, -0.8], [0.775, -0.25], [-0.175, -0.25], [-0.175, 1.3], [-0.725, 1.3]],
  },
  {
    id: "plus", nom: "Bouton plus", couleurs: ["#f87171", "#60a5fa"], poids: 4,
    formes: [rect(1.9, 0.56), rect(0.56, 1.9)],
    contour: [[-0.28, -0.95], [0.28, -0.95], [0.28, -0.28], [0.95, -0.28], [0.95, 0.28], [0.28, 0.28], [0.28, 0.95], [-0.28, 0.95], [-0.28, 0.28], [-0.95, 0.28], [-0.95, -0.28], [-0.28, -0.28]],
  },
  {
    id: "boomerang", nom: "Boomerang", couleurs: ["#2dd4bf", "#facc15"], poids: 3,
    formes: [
      { polygone: [[0, -0.1], [0, 0.5], [-1.25, -0.2], [-1, -0.68]] },
      { polygone: [[0, -0.1], [1, -0.68], [1.25, -0.2], [0, 0.5]] },
    ],
    contour: [[0, -0.1], [1, -0.68], [1.25, -0.2], [0, 0.5], [-1.25, -0.2], [-1, -0.68]],
  },
  {
    id: "maillet", nom: "Maillet", couleurs: ["#d6a56a"], poids: 3,
    formes: [rect(1.5, 0.75, 0, 0.65), rect(0.38, 1.45, 0, -0.4)],
    contour: [[-0.19, -1.125], [0.19, -1.125], [0.19, 0.275], [0.75, 0.275], [0.75, 1.025], [-0.75, 1.025], [-0.75, 0.275], [-0.19, 0.275]],
  },
];

/** Tirage reproductible : tous les joueurs d'une partie ont la même suite d'objets. */
export function generateur(graine: number): () => number {
  let a = graine >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Tirage = {
  type: number;
  teinte: number;
  /** Quarts de tour à l'arrivée, et décalage de la pince : poser sans viser ne suffit pas. */
  quarts: number;
  depart: number;
};
/** Décalage de la pince au plus, de part et d'autre du centre. */
const DEPART_MAX = 2.4;

/** Suite infinie d'objets : deux faciles pour poser la base, puis au hasard, sans triplé. */
export function suiteObjets(graine: number): () => Tirage {
  const hasard = generateur(graine);
  const total = OBJETS.reduce((s, o) => s + o.poids, 0);
  const debut = [1, 0];
  let n = 0;
  let precedents = [-1, -1];
  const tirer = () => {
    let r = hasard() * total;
    for (let i = 0; i < OBJETS.length; i++) { r -= OBJETS[i].poids; if (r < 0) return i; }
    return 0;
  };
  return () => {
    let type = n < debut.length ? debut[n] : tirer();
    while (n >= debut.length && type === precedents[0] && type === precedents[1]) type = tirer();
    precedents = [precedents[1], type];
    const facile = n < debut.length;
    n++;
    return {
      type,
      teinte: Math.floor(hasard() * OBJETS[type].couleurs.length),
      quarts: facile ? 0 : Math.floor(hasard() * 4),
      depart: (hasard() * 2 - 1) * DEPART_MAX,
    };
  };
}
