"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { useCompte } from "../AuthProvider";
import { useDirect, useEvenementsChat } from "../../lib/chat-canal";
import type { ActionPartie, PartieArcade } from "../../lib/arcade";

// Le moteur physique ne se charge qu'à l'ouverture d'un jeu.
const FenetreJeu = dynamic(() => import("./FenetreJeu"), { ssr: false });

type Fenetre = { jeu: string; reduit: boolean };

type ArcadeContextValue = {
  fenetre: Fenetre | null;
  ouvrir: (jeu: string) => void;
  fermer: () => void;
  reduire: (oui: boolean) => void;
  /** Salons qui attendent des joueurs, tous jeux confondus. */
  salons: PartieArcade[];
  rafraichirSalons: () => void;
  /** La partie à plusieurs où je suis (salon, en cours ou résultats). */
  partie: PartieArcade | null;
  creerPartie: (jeu: string, revancheDe?: string) => Promise<void>;
  /** Rejoint un salon et ouvre la fenêtre dessus. */
  rejoindre: (id: string) => Promise<void>;
  agir: (id: string, action: ActionPartie, score?: number) => Promise<void>;
  /** Revient au menu du jeu ; quitte le salon s'il n'est pas lancé. */
  quitterPartie: () => void;
};

const ArcadeContext = createContext<ArcadeContextValue | null>(null);

export function useArcade() {
  const ctx = useContext(ArcadeContext);
  if (!ctx) throw new Error("useArcade doit être utilisé dans <ArcadeProvider>");
  return ctx;
}

async function appeler<T>(url: string, corps?: unknown): Promise<T> {
  const r = await fetch(url, corps === undefined ? { cache: "no-store" } : {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(corps),
    keepalive: true,
  });
  const d = await r.json().catch(() => ({})) as T & { error?: string };
  if (!r.ok) throw new Error(d.error || "Une erreur est survenue.");
  return d;
}

const RANG = { attente: 0, en_cours: 1, terminee: 2 } as const;

/**
 * Les jeux de l'équipe, montés une fois dans le layout (autour de la
 * messagerie, qui les propose) : la partie survit aux changements de page.
 */
export default function ArcadeProvider({ children }: { children: React.ReactNode }) {
  const { compte } = useCompte();
  const compteId = compte?.id ?? null;
  const direct = useDirect();
  const [fenetre, setFenetre] = useState<Fenetre | null>(null);
  const [salons, setSalons] = useState<PartieArcade[]>([]);
  const [partie, setPartie] = useState<PartieArcade | null>(null);

  /** Nouvelle version d'une partie (réponse, direct ou sondage), jamais en arrière. */
  const recevoir = useCallback((p: PartieArcade) => {
    setSalons(l => {
      const reste = l.filter(x => x.id !== p.id);
      return p.statut === "attente" ? [p, ...reste] : reste;
    });
    setPartie(a => (a && a.id === p.id && RANG[p.statut] >= RANG[a.statut] ? p : a));
  }, []);

  const rafraichirSalons = useCallback(() => {
    if (!compteId) return;
    appeler<{ parties: PartieArcade[] }>("/api/arcade/parties").then(d => setSalons(d.parties)).catch(() => {});
  }, [compteId]);

  useEvenementsChat(!!compteId, ev => { if (ev.type === "arcade_partie") recevoir(ev.partie); });

  // Suivi de ma partie. Même avec le direct, un sondage lent la clôt quand un
  // joueur est parti sans prévenir.
  const suivie = partie && partie.statut !== "terminee" ? partie.id : null;
  useEffect(() => {
    if (!suivie) return;
    const t = setInterval(() => {
      appeler<{ partie: PartieArcade }>(`/api/arcade/parties/${suivie}`).then(d => recevoir(d.partie)).catch(() => {});
    }, direct ? 8000 : 2000);
    return () => clearInterval(t);
  }, [suivie, direct, recevoir]);

  const agir = useCallback(async (id: string, action: ActionPartie, score?: number) => {
    const d = await appeler<{ partie: PartieArcade }>(`/api/arcade/parties/${id}`, { action, score });
    if (d.partie) recevoir(d.partie);
  }, [recevoir]);

  /** Quitter le salon où j'attends avant d'aller ailleurs. */
  const lacherSalon = useCallback((sauf?: string) => {
    if (partie && partie.statut === "attente" && partie.id !== sauf) agir(partie.id, "quitter").catch(() => {});
  }, [partie, agir]);

  const rejoindre = useCallback(async (id: string) => {
    const d = await appeler<{ partie: PartieArcade }>(`/api/arcade/parties/${id}`, { action: "rejoindre" });
    lacherSalon(id);
    recevoir(d.partie);
    setPartie(d.partie);
    setFenetre({ jeu: d.partie.jeu, reduit: false });
  }, [recevoir, lacherSalon]);

  const creerPartie = useCallback(async (jeu: string, revancheDe?: string) => {
    const d = await appeler<{ partie?: PartieArcade; existante?: string | null }>("/api/arcade/parties", { jeu, revanche_de: revancheDe });
    if (d.partie) { recevoir(d.partie); setPartie(d.partie); }
    else if (d.existante) await rejoindre(d.existante);
  }, [recevoir, rejoindre]);

  const quitterPartie = useCallback(() => { lacherSalon(); setPartie(null); }, [lacherSalon]);

  const value = useMemo<ArcadeContextValue>(() => ({
    fenetre, salons, partie, rafraichirSalons, creerPartie, rejoindre, agir, quitterPartie,
    ouvrir: jeu => setFenetre(f => ({ jeu: f?.jeu ?? jeu, reduit: false })),
    fermer: () => { quitterPartie(); setFenetre(null); },
    reduire: oui => setFenetre(f => f && { ...f, reduit: oui }),
  }), [fenetre, salons, partie, rafraichirSalons, creerPartie, rejoindre, agir, quitterPartie]);

  return (
    <ArcadeContext.Provider value={value}>
      {children}
      {fenetre && compteId && <FenetreJeu key={`${compteId}-${fenetre.jeu}`} />}
    </ArcadeContext.Provider>
  );
}
