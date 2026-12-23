"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useCompte } from "../AuthProvider";
import { envoyerDirect, useDirect, useEvenementsChat } from "../../lib/chat-canal";
import { couleurParDefaut } from "../../lib/couleurProfil";
import { jeuArcade, type EtatArcade, type JeuArcade, type JoueurPartie, type LigneClassement, type PartieArcade, type ReponseScores } from "../../lib/arcade";
import { useArcade } from "./ArcadeProvider";
import type { JeuAffichable } from "./types";
import JeuCaPenche from "./ca-penche/Jeu";
import VignetteCaPenche from "./ca-penche/Vignette";

/** Le composant de chaque jeu de `JEUX_ARCADE`. */
const AFFICHAGES: Record<string, JeuAffichable> = {
  "ca-penche": { Jeu: JeuCaPenche, Vignette: VignetteCaPenche },
};

type PartieSolo = { graine: number; client_id: string };
type Fin = { score: number; record: boolean };

const nouvelleSolo = (): PartieSolo => ({ graine: Math.floor(Math.random() * 2 ** 32), client_id: crypto.randomUUID() });

/**
 * La fenêtre d'un jeu, par-dessus la page : menu (règles, classement), partie
 * solo, ou partie à plusieurs (salon, jeu, résultats). Réduite, elle devient
 * une vignette en bas à gauche ; le jeu reste monté, donc rien ne se perd.
 */
export default function FenetreJeu() {
  const { compte } = useCompte();
  const { fenetre, partie, reduire, fermer, creerPartie, agir, quitterPartie } = useArcade();
  const direct = useDirect();
  const jeu = jeuArcade(fenetre?.jeu)!;
  const { Jeu } = AFFICHAGES[jeu.id];
  const reduit = !!fenetre?.reduit;
  const moi = compte?.id ?? "";

  const [solo, setSolo] = useState<PartieSolo | null>(null);
  const [fin, setFin] = useState<Fin | null>(null);
  const [classement, setClassement] = useState<LigneClassement[] | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [etats, setEtats] = useState<{ partie: string; par: Record<string, EtatArcade> }>({ partie: "", par: {} });
  /** Partie à plusieurs que j'ai terminée (avant la réponse du serveur). */
  const [finie, setFinie] = useState<string | null>(null);

  const meilleur = classement?.find(l => l.id === moi)?.score ?? 0;

  const chargerClassement = useCallback(() => fetch(`/api/arcade/scores?jeu=${jeu.id}`, { cache: "no-store" })
    .then(r => r.ok ? r.json() as Promise<ReponseScores> : Promise.reject(new Error("Classement indisponible.")))
    .then(d => setClassement(d.classement))
    .catch(e => setErreur((e as Error).message)), [jeu.id]);
  useEffect(() => { chargerClassement(); }, [chargerClassement]);

  // ── La partie à plusieurs.
  const monJoueur = partie?.joueurs.find(j => j.id === moi);
  const enJeuMulti = partie?.statut === "en_cours" && monJoueur?.score === null && finie !== partie.id;
  // Le départ est donné pendant que ma fenêtre est réduite : elle revient.
  const statutPartie = partie?.statut;
  useEffect(() => { if (statutPartie === "en_cours") reduire(false); }, [statutPartie, partie?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (statutPartie === "terminee") chargerClassement(); }, [statutPartie, chargerClassement]);

  useEvenementsChat(true, ev => {
    if (ev.type !== "arcade_etat" || ev.partie_id !== partie?.id) return;
    setEtats(e => ({ partie: ev.partie_id, par: { ...(e.partie === ev.partie_id ? e.par : {}), [ev.joueur_id]: ev.etat } }));
  });

  // ── Le score, enregistré à la fin ou si on part avant : ce qui est monté est monté.
  const enCours = useRef<{ type: "solo" | "multi"; id: string; score: number } | null>(null);
  const enregistrer = useCallback(async (abandon = false) => {
    const p = enCours.current;
    enCours.current = null;
    if (!p || (abandon && p.type === "solo" && p.score === 0)) return;
    if (p.type === "multi") return agir(p.id, "finir", p.score);
    const r = await fetch("/api/arcade/scores", {
      method: "POST", headers: { "Content-Type": "application/json" }, keepalive: true,
      body: JSON.stringify({ jeu: jeu.id, score: p.score, client_id: p.id }),
    });
    if (!r.ok) throw new Error("Ton score n'a pas pu être enregistré.");
  }, [agir, jeu.id]);
  useEffect(() => {
    const depart = () => { enregistrer(true).catch(() => {}); };
    window.addEventListener("pagehide", depart);
    return () => { window.removeEventListener("pagehide", depart); depart(); };
  }, [enregistrer]);

  const idMulti = enJeuMulti ? partie.id : null;
  const adversaires = partie?.joueurs.filter(j => j.id !== moi) ?? [];
  const surEtat = (e: EtatArcade) => {
    if (idMulti) {
      enCours.current = { type: "multi", id: idMulti, score: e.score };
      if (adversaires.length) envoyerDirect({ type: "arcade_etat", partie_id: idMulti, pour: adversaires.map(a => a.id), etat: e });
    } else if (solo) enCours.current = { type: "solo", id: solo.client_id, score: e.score };
  };
  const surFin = (score: number) => {
    setFin({ score, record: score > meilleur });
    if (idMulti) setFinie(idMulti); else setSolo(null);
    enregistrer().then(chargerClassement).catch(e => setErreur((e as Error).message));
  };

  const jouerSolo = () => { setErreur(null); setFin(null); quitterPartie(); setSolo(nouvelleSolo()); };
  const avecErreur = (p: Promise<void>) => { setErreur(null); p.catch(e => setErreur((e as Error).message)); };
  const jouerEnsemble = (revancheDe?: string) => { setFin(null); avecErreur(creerPartie(jeu.id, revancheDe)); };
  const auMenu = () => { setFin(null); setErreur(null); quitterPartie(); };

  // Rejoindre une partie depuis le panneau pendant un solo en pause : le solo s'arrête, son score compte.
  const soloActif = solo && !partie;
  useEffect(() => {
    if (!partie || !solo) return;
    enregistrer(true).then(chargerClassement).catch(() => {});
    setSolo(null); // eslint-disable-line react-hooks/set-state-in-effect
  }, [partie, solo, enregistrer, chargerClassement]);

  const enJeu = !!soloActif || !!enJeuMulti;

  // Échap réduit la fenêtre (la partie n'est jamais perdue d'un coup de touche).
  useEffect(() => {
    if (reduit) return;
    const touche = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); reduire(true); } };
    window.addEventListener("keydown", touche);
    return () => window.removeEventListener("keydown", touche);
  }, [reduit, reduire]);

  const etatReduit = partie?.statut === "attente" ? `Salon : ${partie.joueurs.length} joueur${partie.joueurs.length > 1 ? "s" : ""}`
    : enJeuMulti ? "Le chrono tourne !" : soloActif ? "En pause" : partie?.statut === "en_cours" ? "Les autres finissent" : jeu.nom;

  return (
    <div className={reduit ? "arcade-reduite" : "arcade-fond"}>
      <div className={`pop-card arcade-fenetre${enJeu ? " en-jeu" : ""}${enJeuMulti ? " multi" : ""}`} role="dialog" aria-modal={!reduit} aria-label={jeu.nom}>
        <div className="arcade-titre">
          <span aria-hidden>{jeu.icone}</span>
          <span className="bc" style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{reduit ? etatReduit : jeu.nom}</span>
          {!reduit && <button onClick={() => reduire(true)} aria-label="Réduire" title="Réduire (Échap)">–</button>}
          <button onClick={fermer} aria-label={enJeu ? "Arrêter la partie et fermer" : "Fermer"} title={enJeu ? "Arrêter la partie" : "Fermer"}>✕</button>
        </div>
        <div className="arcade-corps">
          {enJeuMulti ? <>
            <Jeu key={partie.id} graine={partie.graine} duree={jeu.dureeMulti} aBattre={0} reduit={reduit} onEtat={surEtat} onFin={surFin} />
            {!reduit && <Adversaires jeu={jeu} joueurs={adversaires} etats={etats.partie === partie.id ? etats.par : {}} direct={direct} />}
          </> : soloActif ? (
            <Jeu key={solo.client_id} graine={solo.graine} duree={null} aBattre={meilleur} reduit={reduit} onEtat={surEtat} onFin={surFin} />
          ) : !reduit && (
            <div className="arcade-menu">
              {erreur && <div className="arcade-erreur" role="alert">{erreur}</div>}
              {partie && partie.statut === "attente" ? (
                <Salon jeu={jeu} partie={partie} moi={moi} onLancer={() => avecErreur(agir(partie.id, "lancer"))} onQuitter={auMenu} />
              ) : partie && (partie.statut === "en_cours" || partie.joueurs.some(j => j.score !== null)) ? <>
                <Resultats jeu={jeu} partie={partie} moi={moi} fin={fin} />
                {partie.statut === "en_cours" ? <Adversaires jeu={jeu} joueurs={adversaires} etats={etats.partie === partie.id ? etats.par : {}} direct={direct} /> : (
                  <div className="arcade-actions">
                    <button className="pop-btn pop-btn-yellow" onClick={() => jouerEnsemble(partie.id)}>↻ Revanche</button>
                    <button className="pop-btn pop-btn-outline" onClick={auMenu}>Menu</button>
                  </div>
                )}
              </> : <>
                {partie && <div className="arcade-info">L&apos;hôte a fermé le salon.</div>}
                {fin ? (
                  <div className="arcade-bilan">
                    <div style={{ fontWeight: 700 }}>{fin.record ? "🏆 Nouveau record personnel !" : "Tout est par terre !"}</div>
                    <div className="bc" style={{ fontSize: 52, lineHeight: 1 }}>{fin.score} <small style={{ fontSize: 22 }}>{jeu.unite}</small></div>
                    {!fin.record && meilleur > 0 && <div style={{ fontSize: 13, color: "rgba(0,0,0,0.55)" }}>Ton record : {meilleur} {jeu.unite}</div>}
                  </div>
                ) : <ul className="arcade-regles">{jeu.regles.map(r => <li key={r}>{r}</li>)}</ul>}
                <div className="arcade-actions">
                  <button className="pop-btn pop-btn-yellow" onClick={jouerSolo}>{fin ? "↻ Rejouer" : "▶ Jouer en solo"}</button>
                  <button className="pop-btn pop-btn-dark" onClick={() => jouerEnsemble()}>👥 Jouer à plusieurs</button>
                </div>
              </>}
              {partie?.statut !== "en_cours" && <Classement jeu={jeu} lignes={classement} moi={moi} />}
            </div>
          )}
          {reduit && <button className="arcade-reprendre" onClick={() => reduire(false)} aria-label={`Rouvrir ${jeu.nom}`}><span>{soloActif ? "▶ Reprendre" : "⤢ Ouvrir"}</span></button>}
        </div>
      </div>
    </div>
  );
}

function Pastille({ joueur, taille = 28 }: { joueur: { nom: string; couleur: string | null; groupe: string | null }; taille?: number }) {
  return <span className="bc arcade-pastille" style={{ width: taille, height: taille, fontSize: Math.round(taille * 0.46), background: joueur.couleur ?? couleurParDefaut(joueur.groupe) }}>{joueur.nom.trim()[0]?.toUpperCase()}</span>;
}

function Adversaires({ jeu, joueurs, etats, direct }: { jeu: JeuArcade; joueurs: JoueurPartie[]; etats: Record<string, EtatArcade>; direct: boolean }) {
  const { Vignette } = AFFICHAGES[jeu.id];
  return (
    <div className="arcade-adversaires">
      {joueurs.map(j => {
        const etat = etats[j.id];
        return (
          <div key={j.id} className="arcade-adversaire" style={{ opacity: j.score !== null ? 0.65 : 1 }}>
            <div className="arcade-adversaire-nom">
              <Pastille joueur={j} taille={20} /><span>{j.nom}</span>
              <b>{j.score ?? etat?.score ?? 0} {jeu.unite}</b>
            </div>
            <div className="arcade-adversaire-vue">
              <Vignette scene={etat?.scene ?? null} />
              {j.score !== null ? <span>Terminé</span> : !direct && <span>Direct coupé</span>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Salon({ jeu, partie, moi, onLancer, onQuitter }: { jeu: JeuArcade; partie: PartieArcade; moi: string; onLancer: () => void; onQuitter: () => void }) {
  const hote = partie.joueurs.find(j => j.id === partie.hote_id);
  const seul = partie.joueurs.length < 2;
  return (
    <div className="arcade-salon">
      <div className="bc" style={{ fontSize: 22 }}>{partie.hote_id === moi ? "Ta partie" : `La partie de ${hote?.nom ?? "…"}`}</div>
      <div style={{ fontSize: 13, color: "rgba(0,0,0,0.6)" }}>
        {jeu.dureeMulti / 60} minutes, mêmes objets pour tous : la pile la plus haute gagne. {jeu.joueursMax} joueurs au plus.
      </div>
      <div className="arcade-joueurs">
        {partie.joueurs.map(j => <span key={j.id}><Pastille joueur={j} />{j.nom}{j.id === partie.hote_id && " 👑"}</span>)}
        {seul && <i>L&apos;équipe est prévenue, on attend du monde…</i>}
      </div>
      <div className="arcade-actions">
        {partie.hote_id === moi
          ? <button className="pop-btn pop-btn-yellow" disabled={seul} style={{ opacity: seul ? 0.45 : 1 }} onClick={onLancer}>▶ Lancer la partie</button>
          : <span className="arcade-info">En attente du départ, donné par {hote?.nom ?? "l'hôte"}…</span>}
        <button className="pop-btn pop-btn-outline" onClick={onQuitter}>{partie.hote_id === moi ? "Annuler" : "Quitter"}</button>
      </div>
    </div>
  );
}

const MEDAILLES = ["🥇", "🥈", "🥉"];
/** Rang avec ex æquo : deux mêmes scores ont la même place. */
const rang = (scores: number[], s: number) => scores.filter(x => x > s).length;

function Resultats({ jeu, partie, moi, fin }: { jeu: JeuArcade; partie: PartieArcade; moi: string; fin: Fin | null }) {
  const joueurs = partie.joueurs.map(j => (j.id === moi && j.score === null && fin ? { ...j, score: fin.score } : j))
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  const scores = joueurs.flatMap(j => j.score === null ? [] : [j.score]);
  const finie = partie.statut === "terminee";
  const gagnants = joueurs.filter(j => j.score !== null && j.score === scores[0]);
  return (
    <div>
      <div className="bc" style={{ fontSize: 24, textAlign: "center" }}>
        {!finie ? "Tu as fini ! Les autres jouent encore…"
          : gagnants.length > 1 ? "Égalité !" : gagnants[0]?.id === moi ? "🎉 Tu gagnes !" : `${gagnants[0]?.nom} gagne !`}
      </div>
      <ol className="arcade-classement">
        {joueurs.map(j => (
          <li key={j.id} className={j.id === moi ? "moi" : ""}>
            <span className="rang">{finie && j.score !== null ? MEDAILLES[rang(scores, j.score)] ?? rang(scores, j.score) + 1 : "·"}</span>
            <Pastille joueur={j} taille={24} /><span className="nom">{j.nom}</span>
            <b>{j.score !== null ? `${j.score} ${jeu.unite}` : finie ? "Parti" : "En jeu…"}</b>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Classement({ jeu, lignes, moi }: { jeu: JeuArcade; lignes: LigneClassement[] | null; moi: string }) {
  const scores = lignes?.map(l => l.score) ?? [];
  return (
    <div>
      <div className="arcade-section">Meilleurs scores</div>
      {!lignes ? <div className="arcade-info">Chargement…</div> : lignes.length === 0 ? <div className="arcade-info">Aucun score pour l&apos;instant : la première place est à prendre.</div> : (
        <ol className="arcade-classement">
          {lignes.map(l => (
            <li key={l.id} className={l.id === moi ? "moi" : ""} title={`${l.parties} partie${l.parties > 1 ? "s" : ""}`}>
              <span className="rang">{MEDAILLES[rang(scores, l.score)] ?? rang(scores, l.score) + 1}</span>
              <Pastille joueur={l} taille={24} /><span className="nom">{l.nom}</span>
              <span className="date">{new Date(l.cree_le).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}</span>
              <b>{l.score} {jeu.unite}</b>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
