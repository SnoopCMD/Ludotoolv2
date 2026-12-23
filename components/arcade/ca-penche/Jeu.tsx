"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PropsJeu } from "../types";
import { basDeVue, dessinerApercu, dessinerScene } from "./dessin";
import { encoder } from "./instantane";
import { Moteur, VIES, type Commandes } from "./moteur";
import { OBJETS, type Tirage } from "./objets";

const ENVOI_MS = 250;
const COMPTE_A_REBOURS_MS = 3000;

type Tableau = { score: number; vies: number; reste: number | null; suivant: Tirage };

/** Une partie de « Ça penche ! ». Le moteur vit hors de React ; seul le tableau de score passe par l'état. */
export default function JeuCaPenche({ graine, duree, aBattre, reduit, onEtat, onFin }: PropsJeu) {
  const cadre = useRef<HTMLDivElement>(null);
  const toile = useRef<HTMLCanvasElement>(null);
  const apercu = useRef<HTMLCanvasElement>(null);
  const moteur = useRef<Moteur | null>(null);
  const [tableau, setTableau] = useState<Tableau | null>(null);
  const [rebours, setRebours] = useState(3);
  const [pauseVoulue, setPauseVoulue] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const solo = duree === null;

  // Réduire ou quitter l'onglet met le solo en pause, et il y reste au retour :
  // on reprend quand on est prêt.
  const [etaitReduit, setEtaitReduit] = useState(reduit);
  if (etaitReduit !== reduit) {
    setEtaitReduit(reduit);
    if (reduit && solo) setPauseVoulue(true);
  }
  useEffect(() => {
    const cache = () => { if (document.hidden && solo) setPauseVoulue(true); };
    document.addEventListener("visibilitychange", cache);
    return () => document.removeEventListener("visibilitychange", cache);
  }, [solo]);

  const pause = solo && pauseVoulue;
  // À plusieurs, la fenêtre réduite fige la tour mais pas le chrono.
  const fige = pause || reduit;
  const actuel = useRef({ fige, pause, onEtat, onFin, aBattre });
  useEffect(() => { actuel.current = { fige, pause, onEtat, onFin, aBattre }; });

  // ── La boucle de jeu.
  useEffect(() => {
    let finie = false;
    let effacer: ReturnType<typeof setTimeout> | undefined;
    const annoncer = (t: string) => {
      setMessage(t);
      clearTimeout(effacer);
      effacer = setTimeout(() => setMessage(null), 1100);
    };
    let recordBattu = false;
    const m = new Moteur(graine, e => {
      if (e === "chute" && !m.fini) annoncer(m.vies === 1 ? "Dernière chance !" : "Patatras !");
      if (e === "record" && !recordBattu && actuel.current.aBattre > 0 && m.score > actuel.current.aBattre) {
        recordBattu = true;
        annoncer("Nouveau record !");
      }
    });
    moteur.current = m;

    let attente = COMPTE_A_REBOURS_MS, ecoule = 0, avant = performance.now(), dernierEnvoi = 0;
    let bas: number | null = null, affiche = "", image = 0;

    const terminer = () => {
      if (finie) return;
      finie = true;
      actuel.current.onEtat({ score: m.score, vies: m.vies, scene: encoder(m) });
      actuel.current.onFin(m.score);
    };

    /** Fait passer le temps réel : aussi appelé par une minuterie, car un onglet caché n'a plus d'images. */
    const avancer = () => {
      const t = performance.now();
      const dt = t - avant;
      avant = t;
      if (finie || actuel.current.pause) return;
      if (attente > 0) {
        attente -= dt;
        setRebours(Math.max(0, Math.ceil(attente / 1000)));
        return;
      }
      ecoule += dt;
      if (!actuel.current.fige && !document.hidden) m.avancer(dt / 1000);
      const reste = duree === null ? null : Math.max(0, Math.ceil(duree - ecoule / 1000));
      const cle = `${m.score}/${m.vies}/${reste}/${m.poses}/${m.suivant.type}/${m.suivant.teinte}`;
      if (cle !== affiche) { affiche = cle; setTableau({ score: m.score, vies: m.vies, reste, suivant: m.suivant }); }
      if (t - dernierEnvoi > ENVOI_MS) {
        dernierEnvoi = t;
        actuel.current.onEtat({ score: m.score, vies: m.vies, scene: encoder(m) });
      }
      if (m.fini || reste === 0) terminer();
    };

    const dessiner = () => {
      image = requestAnimationFrame(dessiner);
      avancer();
      const el = toile.current, ctx = el?.getContext("2d");
      if (!el || !ctx) return;
      const l = el.clientWidth, h = el.clientHeight;
      if (!l || !h) return;
      const ppp = Math.min(2, window.devicePixelRatio || 1);
      if (el.width !== Math.round(l * ppp) || el.height !== Math.round(h * ppp)) {
        el.width = Math.round(l * ppp); el.height = Math.round(h * ppp);
        bas = null;
      }
      ctx.setTransform(ppp, 0, 0, ppp, 0, 0);
      const cible = basDeVue(m.sommet, l, h);
      bas = bas === null ? cible : bas + (cible - bas) * 0.06;
      dessinerScene(ctx, l, h, bas, {
        objets: m.objetsPoses, tenu: m.objetTenu, inclinaison: m.inclinaison,
        record: m.record, cible: actuel.current.aBattre / 10,
      }, l > 220);
    };
    image = requestAnimationFrame(dessiner);
    const minuterie = setInterval(() => { if (document.hidden) avancer(); }, 500);
    return () => { cancelAnimationFrame(image); clearInterval(minuterie); clearTimeout(effacer); moteur.current = null; };
  }, [graine, duree]);

  useEffect(() => {
    const el = apercu.current, ctx = el?.getContext("2d");
    if (!el || !ctx || !tableau) return;
    const ppp = window.devicePixelRatio || 1;
    el.width = el.clientWidth * ppp; el.height = el.clientWidth * ppp;
    ctx.setTransform(ppp, 0, 0, ppp, 0, 0);
    dessinerApercu(ctx, el.clientWidth, tableau.suivant.type, tableau.suivant.teinte);
  }, [tableau, reduit]);

  // ── Commandes.
  const appuyer = useCallback((c: keyof Commandes, oui: boolean) => {
    const m = moteur.current;
    if (!m) return;
    if (oui && !m.commandes[c] && c !== "bas") m.decaler(c === "gauche" ? -1 : 1);
    m.commandes[c] = oui;
  }, []);

  useEffect(() => {
    const m = moteur.current;
    if (fige) { if (m) m.commandes.gauche = m.commandes.droite = m.commandes.bas = false; return; }
    cadre.current?.focus({ preventScroll: true });
    const DIRECTIONS: Record<string, keyof Commandes> = { ArrowLeft: "gauche", ArrowRight: "droite", ArrowDown: "bas" };
    const touche = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest("input, textarea, select, [contenteditable]")) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const enfonce = e.type === "keydown";
      const direction = DIRECTIONS[e.key];
      if (direction) { e.preventDefault(); if (!e.repeat) appuyer(direction, enfonce); return; }
      const action = e.key === "ArrowUp" ? () => moteur.current?.tourner()
        : e.key === " " ? () => moteur.current?.lacher()
        : e.key.toLowerCase() === "p" && solo ? () => setPauseVoulue(true) : null;
      if (!action) return;
      e.preventDefault();
      if (enfonce && !e.repeat) action();
    };
    // Une touche relâchée hors de la fenêtre ne doit pas rester enfoncée.
    const relacher = () => (["gauche", "droite", "bas"] as const).forEach(c => appuyer(c, false));
    window.addEventListener("keydown", touche);
    window.addEventListener("keyup", touche);
    window.addEventListener("blur", relacher);
    return () => {
      window.removeEventListener("keydown", touche);
      window.removeEventListener("keyup", touche);
      window.removeEventListener("blur", relacher);
    };
  }, [fige, solo, appuyer]);

  const tenir = (c: keyof Commandes) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => { e.currentTarget.setPointerCapture(e.pointerId); appuyer(c, true); },
    onPointerUp: () => appuyer(c, false),
    onPointerCancel: () => appuyer(c, false),
  });

  const reste = tableau?.reste ?? duree;
  return (
    <div ref={cadre} tabIndex={-1} className="arcade-jeu">
      <div className="arcade-toile">
        <canvas ref={toile} aria-label="Zone de jeu" />
        <div className="arcade-score bc">
          {tableau?.score ?? 0} <small>cm</small>
          {reste !== null && <span className={reste <= 20 ? "urgent" : ""}>{Math.floor(reste / 60)}:{String(reste % 60).padStart(2, "0")}</span>}
        </div>
        {!reduit && <>
          <div className="arcade-vies" aria-label={`${tableau?.vies ?? VIES} chances restantes`}>
            {Array.from({ length: VIES }, (_, i) => <span key={i} style={{ opacity: i < (tableau?.vies ?? VIES) ? 1 : 0.2 }}>❤️</span>)}
          </div>
          {tableau && (
            <div className="arcade-suivant" title={OBJETS[tableau.suivant.type].nom}>
              <span>Ensuite</span>
              <canvas ref={apercu} />
            </div>
          )}
          {solo && !pause && rebours === 0 && (
            <button className="arcade-pause" onClick={() => setPauseVoulue(true)} aria-label="Pause" title="Pause (P)">⏸</button>
          )}
          {message && <div className="arcade-message bc" role="status">{message}</div>}
          {pause ? (
            <div className="arcade-voile">
              <div className="bc" style={{ fontSize: 30 }}>En pause</div>
              <button className="pop-btn pop-btn-yellow" autoFocus onClick={() => setPauseVoulue(false)}>▶ Reprendre</button>
            </div>
          ) : rebours > 0 && <div className="arcade-voile"><div key={rebours} className="arcade-rebours bc">{rebours}</div></div>}
        </>}
      </div>
      {!reduit && <>
        <div className="arcade-touches">
          <button {...tenir("gauche")} aria-label="Gauche">◀</button>
          <button onPointerDown={() => moteur.current?.tourner()} aria-label="Tourner">⟳</button>
          <button onPointerDown={() => moteur.current?.lacher()} aria-label="Lâcher">⤓</button>
          <button {...tenir("droite")} aria-label="Droite">▶</button>
        </div>
        <div className="arcade-aide"><b>← →</b> déplacer · <b>↑</b> tourner · <b>↓</b> accélérer · <b>Espace</b> lâcher</div>
      </>}
    </div>
  );
}
