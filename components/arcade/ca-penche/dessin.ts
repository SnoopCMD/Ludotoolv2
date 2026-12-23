import { HAUTEUR_PINCE, PLATEAU_LARGEUR, type ObjetPose } from "./moteur";
import { OBJETS, type Tirage } from "./objets";

/** Dessin de « Ça penche ! » sur un canvas : la partie, les tours des autres, l'aperçu du prochain objet. */
const ENCRE = "#0d0d0d";
/** Largeur du monde montrée à l'écran, en unités. */
export const VUE_LARGEUR = 12;
const BAS_VUE = -3.1;

export type Scene = {
  objets: ObjetPose[];
  tenu: ObjetPose | null;
  inclinaison: number;
  /** Repères horizontaux, en unités de hauteur. */
  record?: number;
  cible?: number;
};

/** Bas de la vue (unités) : suit la pile, en gardant la pince visible en haut. */
export function basDeVue(sommet: number, largeur: number, hauteur: number): number {
  const vueH = hauteur / (largeur / VUE_LARGEUR);
  return Math.max(BAS_VUE, sommet + HAUTEUR_PINCE + 1.5 - vueH);
}

/** Dessine une scène dans `largeur` × `hauteur` pixels CSS. */
export function dessinerScene(ctx: CanvasRenderingContext2D, largeur: number, hauteur: number, bas: number, s: Scene, detail = true) {
  const e = largeur / VUE_LARGEUR;
  const vueH = hauteur / e;
  ctx.save();
  ctx.clearRect(0, 0, largeur, hauteur);
  fond(ctx, largeur, hauteur, bas, e, vueH, detail);
  // Repère du monde : x au centre, y vers le haut.
  ctx.translate(largeur / 2, hauteur + bas * e);
  ctx.scale(e, -e);
  const trait = detail ? 0.075 : 0.14;
  ctx.lineJoin = "round";

  if (s.cible) repere(ctx, s.cible, "#f472b6", detail ? "Record" : "", e);
  if (s.record) repere(ctx, s.record, "#16a34a", "", e);
  if (s.tenu && detail) {
    // Colonne d'aide à la visée, à la largeur de l'objet dans sa position.
    const [g, d] = largeurObjet(s.tenu);
    ctx.fillStyle = "rgba(13,13,13,0.055)";
    ctx.fillRect(s.tenu.x + g, bas, d - g, s.tenu.y - bas);
  }
  chariot(ctx, s.inclinaison, trait);
  for (const o of s.objets) if (o.y > bas - 2) dessinerObjet(ctx, o, trait, detail);
  if (s.tenu) { pince(ctx, s.tenu, bas + vueH, trait); dessinerObjet(ctx, s.tenu, trait, detail); }
  ctx.restore();
}

/** Un objet seul, centré (aperçu du prochain). */
export function dessinerApercu(ctx: CanvasRenderingContext2D, cote: number, { type, teinte, quarts }: Tirage) {
  ctx.save();
  ctx.clearRect(0, 0, cote, cote);
  ctx.translate(cote / 2, cote / 2);
  ctx.scale(cote / 2.85, -cote / 2.85);
  ctx.lineJoin = "round";
  dessinerObjet(ctx, { type, teinte, x: 0, y: 0, angle: quarts * Math.PI / 2 }, 0.09, true);
  ctx.restore();
}

function fond(ctx: CanvasRenderingContext2D, l: number, h: number, bas: number, e: number, vueH: number, detail: boolean) {
  // Le mur de la réserve s'assombrit à mesure qu'on monte : du matin au soir.
  const t = Math.min(1, Math.max(0, bas / 30));
  ctx.fillStyle = `rgb(${Math.round(224 - 70 * t)}, ${Math.round(242 - 90 * t)}, ${Math.round(254 - 24 * t)})`;
  ctx.fillRect(0, 0, l, h);
  const y = (u: number) => h - (u - bas) * e;
  // Étagères au fond, une tous les 5 unités (50 cm), avec leur graduation.
  for (let u = Math.ceil(bas / 5) * 5; u < bas + vueH; u += 5) {
    if (u < 0) continue;
    ctx.fillStyle = "rgba(13,13,13,0.10)";
    ctx.fillRect(0, y(u), l, Math.max(1, e * 0.12));
    // Rien sous le score et les cœurs, en haut à gauche.
    if (detail && u > 0 && y(u) > 110) {
      ctx.fillStyle = "rgba(13,13,13,0.45)";
      ctx.font = "800 11px sans-serif";
      ctx.fillText(`${u * 10} cm`, 6, y(u) - 5);
    }
  }
  const sol = y(-2.35);
  ctx.fillStyle = "#e7d3b0";
  ctx.fillRect(0, sol, l, h - sol);
  ctx.fillStyle = ENCRE;
  ctx.fillRect(0, sol, l, Math.max(1.5, e * 0.07));
}

function repere(ctx: CanvasRenderingContext2D, u: number, couleur: string, texte: string, e: number) {
  ctx.save();
  ctx.strokeStyle = couleur;
  ctx.lineWidth = 0.07;
  ctx.setLineDash([0.3, 0.22]);
  ctx.beginPath(); ctx.moveTo(-VUE_LARGEUR / 2, u); ctx.lineTo(VUE_LARGEUR / 2, u); ctx.stroke();
  if (texte) {
    ctx.translate(VUE_LARGEUR / 2 - 0.2, u + 0.15);
    ctx.scale(1 / e, -1 / e);
    ctx.textAlign = "right";
    ctx.font = "800 11px sans-serif";
    ctx.fillStyle = couleur;
    ctx.fillText(texte, 0, 0);
  }
  ctx.restore();
}

function chariot(ctx: CanvasRenderingContext2D, angle: number, trait: number) {
  ctx.strokeStyle = ENCRE;
  ctx.lineWidth = trait;
  // Socle, ressort et roues : fixes. Seul le plateau bascule.
  boite(ctx, -1.5, -1.95, 3, 0.35, "#60a5fa");
  ctx.beginPath();
  ctx.moveTo(-0.35, -1.6);
  for (let i = 0; i < 5; i++) ctx.lineTo(i % 2 ? -0.35 : 0.35, -1.45 + i * 0.25);
  ctx.lineTo(0, -0.35);
  ctx.stroke();
  for (const x of [-1.15, 1.15]) {
    ctx.beginPath(); ctx.arc(x, -2.08, 0.27, 0, Math.PI * 2); ctx.fillStyle = "#facc15"; ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.arc(x, -2.08, 0.07, 0, Math.PI * 2); ctx.fillStyle = ENCRE; ctx.fill();
  }
  ctx.save();
  ctx.translate(0, -0.35);
  ctx.rotate(angle);
  boite(ctx, -PLATEAU_LARGEUR / 2, 0, PLATEAU_LARGEUR, 0.35, "#f87171");
  ctx.restore();
}

function pince(ctx: CanvasRenderingContext2D, o: ObjetPose, haut: number, trait: number) {
  ctx.strokeStyle = ENCRE;
  ctx.lineWidth = trait;
  ctx.beginPath(); ctx.moveTo(o.x, haut + 1); ctx.lineTo(o.x, o.y); ctx.stroke();
}

function boite(ctx: CanvasRenderingContext2D, x: number, y: number, l: number, h: number, couleur: string) {
  ctx.beginPath();
  ctx.roundRect(x, y, l, h, Math.min(0.12, h / 3));
  ctx.fillStyle = couleur; ctx.fill(); ctx.stroke();
}

function chemin(ctx: CanvasRenderingContext2D, pts: [number, number][]) {
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
}

function point(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, couleur: string) {
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = couleur; ctx.fill();
}

function largeurObjet(o: ObjetPose): [number, number] {
  let g = 0, d = 0;
  const c = Math.cos(o.angle), s = Math.sin(o.angle);
  for (const f of OBJETS[o.type].formes) {
    if ("cercle" in f) {
      const x = f.cercle.x * c - f.cercle.y * s;
      g = Math.min(g, x - f.cercle.r); d = Math.max(d, x + f.cercle.r);
    } else for (const [px, py] of f.polygone) {
      const x = px * c - py * s;
      g = Math.min(g, x); d = Math.max(d, x);
    }
  }
  return [g, d];
}

export function dessinerObjet(ctx: CanvasRenderingContext2D, o: ObjetPose, trait: number, detail: boolean) {
  const objet = OBJETS[o.type];
  if (!objet) return;
  const couleur = objet.couleurs[o.teinte % objet.couleurs.length];
  ctx.save();
  ctx.translate(o.x, o.y);
  ctx.rotate(o.angle);
  ctx.strokeStyle = ENCRE;
  ctx.lineWidth = trait;
  const blanc = "rgba(255,255,255,0.85)";
  // Le trait est dessiné à cheval sur le bord : on rentre d'un demi-trait.
  const m = trait / 2;
  const cadre = (l: number, h: number) => boite(ctx, -l / 2 + m, -h / 2 + m, l - trait, h - trait, couleur);

  switch (objet.id) {
    case "grande-boite":
      cadre(1.8, 1.8);
      if (detail) {
        ctx.fillStyle = blanc; ctx.fillRect(-0.62, 0.22, 1.24, 0.34);
        ctx.lineWidth = trait * 0.7;
        chemin(ctx, [[0, 0], [0.36, -0.55], [-0.36, -0.55]]); ctx.fillStyle = "#facc15"; ctx.fill(); ctx.stroke();
      }
      break;
    case "boite-plate":
      cadre(2.7, 0.75);
      if (detail) { ctx.fillStyle = blanc; ctx.fillRect(-0.75, -0.13, 1.5, 0.26); point(ctx, -1.05, 0, 0.11, ENCRE); point(ctx, 1.05, 0, 0.11, ENCRE); }
      break;
    case "petite-boite":
      cadre(0.9, 1.35);
      if (detail) {
        ctx.lineWidth = trait * 0.7;
        ctx.beginPath(); ctx.moveTo(-0.42, 0.3); ctx.lineTo(0.42, 0.3); ctx.stroke();
        chemin(ctx, [[0, 0.14], [0.22, -0.18], [0, -0.5], [-0.22, -0.18]]); ctx.fillStyle = blanc; ctx.fill(); ctx.stroke();
      }
      break;
    case "de":
      cadre(1, 1);
      if (detail) for (const [x, y] of [[-0.25, -0.25], [0.25, 0.25], [0, 0], [-0.25, 0.25], [0.25, -0.25]]) point(ctx, x, y, 0.09, ENCRE);
      break;
    case "livret":
      cadre(2.3, 0.36);
      if (detail) { ctx.lineWidth = trait * 0.5; ctx.beginPath(); ctx.moveTo(-0.95, 0); ctx.lineTo(1.1, 0); ctx.stroke(); }
      break;
    case "sablier":
      chemin(ctx, [[-0.5, -0.62], [-0.12, 0], [-0.5, 0.62], [0.5, 0.62], [0.12, 0], [0.5, -0.62]]);
      ctx.fillStyle = "#e0f2fe"; ctx.fill(); ctx.stroke();
      if (detail) { chemin(ctx, [[-0.4, -0.6], [0.4, -0.6], [0, -0.25]]); ctx.fillStyle = "#facc15"; ctx.fill(); }
      boite(ctx, -0.6 + m, 0.62, 1.2 - trait, 0.23 - m, couleur);
      boite(ctx, -0.6 + m, -0.85 + m, 1.2 - trait, 0.23 - m, couleur);
      break;
    case "pont":
      chemin(ctx, [[-1.15 + m, -0.55 + m], [-0.6 - m, -0.55 + m], [-0.6 - m, 0.1], [0.6 + m, 0.1], [0.6 + m, -0.55 + m], [1.15 - m, -0.55 + m], [1.15 - m, 0.545 - m], [-1.15 + m, 0.545 - m]]);
      ctx.fillStyle = couleur; ctx.fill(); ctx.stroke();
      break;
    default:
      if (objet.contour) {
        chemin(ctx, objet.contour.map(([x, y]): [number, number] => [x * (1 - m), y * (1 - m)]));
        ctx.fillStyle = couleur; ctx.fill(); ctx.stroke();
        if (detail && objet.id === "plus") point(ctx, 0, 0, 0.14, blanc);
        if (detail && objet.id === "equerre") for (const [x, y] of [[-0.45, 0.9], [-0.45, 0.1], [0.4, -0.525]]) point(ctx, x, y, 0.09, ENCRE);
        break;
      }
      for (const f of objet.formes) {
        if ("cercle" in f) { ctx.beginPath(); ctx.arc(f.cercle.x, f.cercle.y, f.cercle.r - m, 0, Math.PI * 2); }
        else chemin(ctx, f.polygone.map(([x, y]): [number, number] => [x * (1 - m), y * (1 - m)]));
        ctx.fillStyle = couleur; ctx.fill(); ctx.stroke();
      }
      if (detail && objet.id === "tuile") {
        ctx.lineWidth = trait * 0.7;
        chemin(ctx, objet.formes.flatMap(f => "polygone" in f ? f.polygone : []).map(([x, y]): [number, number] => [x * 0.58, y * 0.58]));
        ctx.fillStyle = blanc; ctx.fill(); ctx.stroke();
      }
  }
  ctx.restore();
}
