"use client";

import { useEffect, useState } from "react";
import { useCompte } from "../AuthProvider";
import { useDirect } from "../../lib/chat-canal";
import { JEUX_ARCADE, jeuArcade } from "../../lib/arcade";
import { useArcade } from "./ArcadeProvider";

/** « Jeux de l'équipe », sous les discussions : les jeux, et les salons qui attendent du monde. */
export default function SectionJeux({ onOuvrir }: { onOuvrir: () => void }) {
  const { compte } = useCompte();
  const { ouvrir, rejoindre, salons, rafraichirSalons, partie, fenetre } = useArcade();
  const direct = useDirect();
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    rafraichirSalons();
    if (direct) return;
    const t = setInterval(rafraichirSalons, 5000);
    return () => clearInterval(t);
  }, [direct, rafraichirSalons]);

  const entrer = async (id: string) => {
    setErreur(null);
    try { await rejoindre(id); onOuvrir(); } catch (e) { setErreur((e as Error).message); rafraichirSalons(); }
  };

  return (
    <section aria-label="Jeux de l'équipe">
      <div className="arcade-section" style={{ margin: "18px 6px 6px" }}>Jeux de l&apos;équipe</div>
      {JEUX_ARCADE.map(j => (
        <button key={j.id} className="arcade-ligne" onClick={() => { ouvrir(j.id); onOuvrir(); }}>
          <span className="arcade-ligne-icone" aria-hidden>{j.icone}</span>
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: "block", fontWeight: 700, fontSize: 14 }}>{j.nom}</span>
            <span style={{ display: "block", fontSize: 12, fontWeight: 500, color: "rgba(0,0,0,0.55)", marginTop: 1 }}>{fenetre?.jeu === j.id ? "Fenêtre réduite : reprendre" : j.accroche}</span>
          </span>
          <span className="arcade-ligne-jouer">Jouer</span>
        </button>
      ))}
      {salons.filter(s => s.id !== partie?.id).map(s => {
        const hote = s.joueurs.find(p => p.id === s.hote_id);
        return (
          <div key={s.id} className="arcade-invitation">
            <span style={{ flex: 1, minWidth: 0 }}>
              <b>{s.hote_id === compte?.id ? "Ton salon est ouvert" : `${hote?.nom ?? "Quelqu'un"} attend des joueurs`}</b><br />
              {jeuArcade(s.jeu)?.nom} · {s.joueurs.length}/{jeuArcade(s.jeu)?.joueursMax}
            </span>
            <button className="pop-btn pop-btn-yellow" style={{ fontSize: 12, padding: "6px 12px" }} onClick={() => entrer(s.id)}>Rejoindre</button>
          </div>
        );
      })}
      {erreur && <div className="arcade-erreur" role="alert">{erreur}</div>}
    </section>
  );
}
