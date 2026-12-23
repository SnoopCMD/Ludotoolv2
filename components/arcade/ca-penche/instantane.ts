import { SCENE_MAX } from "../../../lib/arcade";
import type { Moteur, ObjetPose } from "./moteur";
import { OBJETS } from "./objets";
import type { Scene } from "./dessin";

/**
 * La tour en texte compact, pour les écrans des autres :
 * `inclinaison|sommet|tenu|objet;objet;…`, un objet = `type,teinte,x,y,angle`
 * en centièmes. Les plus hauts d'abord : si ça ne tient pas, c'est le pied de
 * la pile (hors de vue) qui saute.
 */
const c = (v: number) => Math.round(v * 100);
const TOUR = Math.PI * 2;
const ecrire = (o: ObjetPose) => [o.type, o.teinte, c(o.x), c(o.y), c(o.angle % TOUR)].join(",");

export function encoder(m: Moteur): string {
  const tete = `${Math.round(m.inclinaison * 1000)}|${c(m.sommet)}|${m.objetTenu ? ecrire(m.objetTenu) : ""}|`;
  let corps = "";
  for (const o of m.objetsPoses.sort((a, b) => b.y - a.y)) {
    const s = (corps ? ";" : "") + ecrire(o);
    if (tete.length + corps.length + s.length > SCENE_MAX) break;
    corps += s;
  }
  return tete + corps;
}

function lire(t: string): ObjetPose | null {
  const n = t.split(",").map(Number);
  if (n.length !== 5 || n.some(v => !Number.isFinite(v)) || !OBJETS[n[0]]) return null;
  return { type: n[0], teinte: Math.abs(n[1]), x: n[2] / 100, y: n[3] / 100, angle: n[4] / 100 };
}

export function decoder(texte: string): { scene: Scene; sommet: number } | null {
  const [inclinaison, sommet, tenu, corps] = texte.split("|");
  if (corps === undefined) return null;
  return {
    sommet: Number(sommet) / 100 || 0,
    scene: {
      inclinaison: Number(inclinaison) / 1000 || 0,
      tenu: lire(tenu),
      objets: corps.split(";").map(lire).filter(o => o !== null),
    },
  };
}
