import { Box, Circle, Polygon, Vec2, World, type Body, type Contact } from "planck";
import { OBJETS, suiteObjets, type Tirage } from "./objets";

/**
 * Le moteur de « Ça penche ! » : physique et règles, sans rien d'affiché (il
 * tourne aussi sous Node, pour les essais).
 *
 * Le principe : une pince descend les objets un par un ; on les pose sur le
 * plateau d'un chariot qui **s'incline du côté le plus chargé**. Plus la pile
 * est haute, plus un déséquilibre s'amplifie. Le score est la plus grande
 * hauteur atteinte par la pile stable ; trois objets par terre et c'est fini.
 */
export const VIES = 3;
export const PLATEAU_LARGEUR = 5.2;
const PLATEAU_EPAISSEUR = 0.35;
const PAS = 1 / 60;
/** Radians par unité de déport du centre de gravité, et butée du plateau. */
const RAIDEUR = 0.055;
const INCLINAISON_MAX = 0.13;
const SOL = -3.4;
const LIMITE_X = 5.4;
/** Hauteur d'apparition d'un objet au-dessus du sommet de la pile. */
export const HAUTEUR_PINCE = 7.5;
/** Durée passée immobile avant de compter dans la hauteur. */
const STABLE_S = 0.5;

export type Commandes = { gauche: boolean; droite: boolean; bas: boolean };
export type ObjetPose = { type: number; teinte: number; x: number; y: number; angle: number };
export type EvenementMoteur = "pose" | "chute" | "record" | "fin";

type Corps = Tirage & { corps: Body; immobile: number };

export class Moteur {
  readonly commandes: Commandes = { gauche: false, droite: false, bas: false };
  vies = VIES;
  poses = 0;
  /** Plus grande hauteur stable, en unités. */
  record = 0;
  /** Sommet actuel de la pile, pour la caméra et la pince. */
  sommet = 0;
  fini = false;
  suivant: Tirage;

  private monde = new World({ gravity: Vec2(0, -12) });
  private plateau: Body;
  private objets: Corps[] = [];
  private tenu: Corps | null = null;
  private cibleX = 0;
  private cibleAngle = 0;
  private maintien = 0;
  private lache = false;
  private toucheAuSuivant = false;
  private attente = 0.4;
  private reste = 0;
  private piocher: () => Tirage;

  constructor(graine: number, private emettre: (e: EvenementMoteur) => void = () => {}) {
    this.piocher = suiteObjets(graine);
    this.suivant = this.piocher();
    this.plateau = this.monde.createBody({ type: "kinematic", position: Vec2(0, -PLATEAU_EPAISSEUR) });
    this.plateau.createFixture({ shape: new Box(PLATEAU_LARGEUR / 2, PLATEAU_EPAISSEUR / 2, Vec2(0, PLATEAU_EPAISSEUR / 2)), friction: 0.9 });
    this.monde.on("begin-contact", (c: Contact) => {
      const tenu = this.tenu?.corps;
      if (tenu && (c.getFixtureA().getBody() === tenu || c.getFixtureB().getBody() === tenu)) this.toucheAuSuivant = true;
    });
  }

  /** Score affiché et enregistré : des centimètres. */
  get score() { return Math.round(this.record * 10); }
  get inclinaison() { return this.plateau.getAngle(); }
  get objetTenu(): ObjetPose | null { return this.tenu ? this.vers(this.tenu) : null; }
  get objetsPoses(): ObjetPose[] { return this.objets.map(o => this.vers(o)); }

  /** Un petit pas de côté, tout de suite (appui bref). */
  decaler(sens: -1 | 1) {
    if (!this.tenu) return;
    this.cibleX = borner(this.cibleX + sens * 0.25);
    this.maintien = 0;
  }

  tourner(sens: -1 | 1 = 1) {
    if (this.tenu && !this.lache) this.cibleAngle -= sens * Math.PI / 2;
  }

  lacher() { if (this.tenu) this.lache = true; }

  /** Avance de `dt` secondes réelles, par pas fixes. */
  avancer(dt: number) {
    this.reste = Math.min(this.reste + dt, 0.1);
    while (this.reste >= PAS && !this.fini) { this.pas(); this.reste -= PAS; }
  }

  private pas() {
    if (!this.tenu) {
      this.attente -= PAS;
      if (this.attente <= 0) this.apparaitre();
    }
    if (this.tenu) this.piloter(this.tenu.corps);
    this.pencher();
    this.monde.step(PAS, 8, 4);
    if (this.toucheAuSuivant) this.deposer();
    this.ramasser();
    this.mesurer();
  }

  private creer(t: Tirage, x: number, y: number): Corps {
    const corps = this.monde.createBody({ type: "dynamic", position: Vec2(x, y), linearDamping: 0.05, angularDamping: 0.4 });
    for (const f of OBJETS[t.type].formes) {
      const shape = "cercle" in f
        ? new Circle(Vec2(f.cercle.x, f.cercle.y), f.cercle.r)
        : new Polygon(f.polygone.map(([px, py]) => Vec2(px, py)));
      corps.createFixture({ shape, density: 1, friction: 0.75, restitution: 0.02 });
    }
    return { ...t, corps, immobile: 0 };
  }

  private apparaitre() {
    this.tenu = this.creer(this.suivant, this.suivant.depart, Math.max(0, this.sommet) + HAUTEUR_PINCE);
    this.tenu.corps.setGravityScale(0);
    this.cibleX = this.suivant.depart;
    this.cibleAngle = this.suivant.quarts * Math.PI / 2;
    this.tenu.corps.setAngle(this.cibleAngle);
    this.suivant = this.piocher();
    this.maintien = 0;
    this.lache = false;
    this.toucheAuSuivant = false;
  }

  /** L'objet tenu suit la pince : vitesses imposées à chaque pas. */
  private piloter(corps: Body) {
    const { gauche, droite, bas } = this.commandes;
    if (gauche !== droite && !this.lache) {
      this.maintien += PAS;
      if (this.maintien > 0.16) this.cibleX = borner(this.cibleX + (droite ? 1 : -1) * 6.5 * PAS);
    } else this.maintien = 0;
    const descente = this.lache ? 16 : bas ? 8 : Math.min(4.6, 2.1 + this.poses * 0.045);
    const p = corps.getPosition();
    corps.setLinearVelocity(Vec2(serrer((this.cibleX - p.x) * 18, 14), -descente));
    corps.setAngularVelocity(serrer((this.cibleAngle - corps.getAngle()) * 18, 14));
    corps.setAwake(true);
  }

  /** Premier contact : la pince lâche, la physique prend le relais. */
  private deposer() {
    this.toucheAuSuivant = false;
    if (!this.tenu) return;
    const { corps } = this.tenu;
    const v = corps.getLinearVelocity();
    corps.setGravityScale(1);
    // Une pose rapide ne doit pas démolir la pile comme un marteau.
    corps.setLinearVelocity(Vec2(serrer(v.x, 1), Math.max(v.y, -2.2)));
    corps.setAngularVelocity(serrer(corps.getAngularVelocity(), 1));
    this.objets.push(this.tenu);
    this.tenu = null;
    this.poses++;
    this.attente = 0.45;
    this.emettre("pose");
  }

  /** Le plateau s'incline doucement vers le côté le plus chargé. */
  private pencher() {
    let masse = 0, moment = 0;
    for (const { corps } of this.objets) {
      const c = corps.getWorldCenter();
      if (c.y < -0.3) continue;
      masse += corps.getMass();
      moment += corps.getMass() * c.x;
    }
    // Une pile encore légère ne fait presque pas bouger le chariot.
    const cible = masse ? serrer(-RAIDEUR * (moment / masse) * Math.min(1, masse / 8), INCLINAISON_MAX) : 0;
    this.plateau.setAngularVelocity(serrer((cible - this.plateau.getAngle()) * 2, 0.12));
  }

  private ramasser() {
    if (this.tenu && this.tenu.corps.getPosition().y < SOL) { this.perdre(this.tenu); this.tenu = null; this.attente = 0.45; }
    const tombes = this.objets.filter(o => o.corps.getPosition().y < SOL);
    if (!tombes.length) return;
    this.objets = this.objets.filter(o => !tombes.includes(o));
    tombes.forEach(o => this.perdre(o));
  }

  private perdre(o: Corps) {
    this.monde.destroyBody(o.corps);
    if (this.fini) return;
    this.vies--;
    this.emettre("chute");
    if (this.vies <= 0) { this.vies = 0; this.fini = true; this.emettre("fin"); }
  }

  private mesurer() {
    let sommet = 0, stable = 0;
    for (const o of this.objets) {
      const v = o.corps.getLinearVelocity();
      const calme = v.x * v.x + v.y * v.y < 0.03 && Math.abs(o.corps.getAngularVelocity()) < 0.25;
      o.immobile = calme ? o.immobile + PAS : 0;
      let haut = -Infinity;
      for (let f = o.corps.getFixtureList(); f; f = f.getNext()) haut = Math.max(haut, f.getAABB(0).upperBound.y);
      sommet = Math.max(sommet, haut);
      if (o.immobile >= STABLE_S) stable = Math.max(stable, haut);
    }
    this.sommet = sommet;
    if (stable > this.record + 0.02) { this.record = stable; this.emettre("record"); }
  }

  private vers(o: Corps): ObjetPose {
    const p = o.corps.getPosition();
    return { type: o.type, teinte: o.teinte, x: p.x, y: p.y, angle: o.corps.getAngle() };
  }
}

const serrer = (v: number, max: number) => Math.max(-max, Math.min(max, v));
const borner = (x: number) => serrer(x, LIMITE_X);
