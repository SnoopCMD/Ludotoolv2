"use client";
import { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import NavBar from "../components/NavBar";
import { useIsMobile } from "../lib/useIsMobile";
import BoutonScan from "../components/ScanCodeBarre";
import { useCompte } from "../components/AuthProvider";
import { useTempsReel } from "../lib/temps-reel";
import { estMissionAlerte, lienMission, validations, type MissionAlerte } from "../lib/missionsAccueil";
import { ListeModules, ModalPersonnaliser, MODULES_PAR_DEFAUT, modulesValides, type Nouveaute } from "../components/ModulesAccueil";
import {
  format, startOfWeek, endOfWeek, eachDayOfInterval,
  isToday, addWeeks, subWeeks, getISOWeek,
} from "date-fns";
import { fr } from "date-fns/locale";
import { useCouleurProfil } from "../lib/useCouleurProfil";
import { estDepassee } from "../lib/datesSalle";

// ─── Constantes planning ──────────────────────────────────────────────────────

const HEURE_DEBUT = 8;
const HEURE_FIN = 21;
const HEURES_GRILLE = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
const ABSENCE_TYPES = ["Congé", "Demi-Congé", "RTT", "Demi-RTT", "Récupération", "Demi-Récupération", "Formation", "Demi-Formation"];
/** Glissement horaire (voir l'agenda) : ses horaires remplacent ceux de la personne ce jour-là. */
const GLISSEMENT = "Glissement horaire";

// ─── Types ────────────────────────────────────────────────────────────────────

type MembreEquipe = {
  id: string;
  nom: string;
  role: string;
  heures_hebdo_base: number;
  groupe?: string;
  horaires: Record<string, any>;
};

type Evenement = {
  id: string;
  titre: string;
  type: string;
  date_debut: string;
  date_fin: string;
  heure_debut?: string | null;
  heure_fin?: string | null;
  membres: string[];
};

type Alerte = {
  id: string;
  titre: string;
  description: string | null;
  type: "urgent" | "info" | "jeu";
  jeu_nom: string | null;
  statut: "active" | "resolue";
  created_at: string;
};

type JeuNote = { texte: string; rappel: boolean };
type RappelItem = { jeu_id: string | number; nom: string; texte: string; code_syracuse?: string };
type PlanningSlot = { id: string; dateKey: string; debut: string; fin: string; membreIds: string[] };

// ─── Helpers planning ─────────────────────────────────────────────────────────

const timeToMins = (t: string, isEnd = false): number => {
  if (!t) return 0;
  const parts = t.split(":").map(Number);
  let h = parts[0], m = parts[1] ?? 0;
  if (isEnd && h === 0 && m === 0) h = 24;
  return h * 60 + m;
};

const soustraireHeures = (
  debutA: string, finA: string, debutB: string, finB: string
): { debut: string; fin: string }[] => {
  const startA = timeToMins(debutA), endA = timeToMins(finA, true);
  const startB = timeToMins(debutB), endB = timeToMins(finB, true);
  if (startB >= endA || endB <= startA) return [{ debut: debutA, fin: finA }];
  const res: { debut: string; fin: string }[] = [];
  const pad = (mins: number) => {
    const hh = Math.floor(mins / 60).toString().padStart(2, "0");
    const mm = (mins % 60).toString().padStart(2, "0");
    return `${hh}:${mm}`;
  };
  if (startA < startB) res.push({ debut: debutA, fin: pad(startB) });
  if (endA > endB) res.push({ debut: pad(endB), fin: finA });
  return res;
};

const getHoraireForDay = (
  membre: MembreEquipe, dateKey: string, nomJour: string, typeSemaine: string, evs?: Evenement[]
): { debut: string; fin: string; pause: number } | null => {
  const g = evs?.filter(e => e.type === GLISSEMENT && e.heure_debut && e.heure_fin && e.date_debut <= dateKey && e.date_fin >= dateKey && e.membres.includes(membre.id)).at(-1);
  if (g) return { debut: g.heure_debut!, fin: g.heure_fin!, pause: 1 };
  if (membre.horaires?.exceptions?.[dateKey]) {
    const ex = membre.horaires.exceptions[dateKey];
    if (!ex.debut || !ex.fin) return null;
    return { ...ex, pause: ex.pause ?? 1 };
  }
  const h = membre.horaires?.[typeSemaine]?.[nomJour];
  if (h && h.debut && h.fin) return { ...h, pause: h.pause ?? 1 };
  return null;
};

const getMemberDotColor = (m: { groupe?: string; couleur?: string }): string =>
  m.couleur || (m.groupe === 'A' ? '#f87171' : m.groupe === 'B' ? '#60a5fa' : '#a8e063');

const getPlanningHatches = (debut: string, fin: string, dateKey: string, memberIds: string[], slots: PlanningSlot[]) => {
  const bStart = timeToMins(debut);
  const bEnd = timeToMins(fin, true);
  const dur = bEnd - bStart;
  if (dur <= 0) return [];
  return slots
    .filter(s => s.dateKey === dateKey && s.membreIds.some(mid => memberIds.includes(mid)))
    .flatMap(s => {
      const oStart = Math.max(bStart, timeToMins(s.debut));
      const oEnd = Math.min(bEnd, timeToMins(s.fin, true));
      if (oStart >= oEnd) return [];
      return [{ topPct: (oStart - bStart) / dur * 100, heightPct: (oEnd - oStart) / dur * 100 }];
    });
};


const genererBlocsHoraires = (membres: { nom: string; groupe?: string; debut: string; fin: string; id?: string; couleur?: string }[]) => {
  const points = new Set<string>();
  membres.forEach(m => { if (m.debut && m.fin) { points.add(m.debut); points.add(m.fin); } });
  const timepoints = Array.from(points).sort((a, b) => timeToMins(a, true) - timeToMins(b, true));
  const blocs: { debut: string; fin: string; membres: typeof membres }[] = [];
  for (let i = 0; i < timepoints.length - 1; i++) {
    const start = timepoints[i], end = timepoints[i + 1];
    const startMins = timeToMins(start, true), endMins = timeToMins(end, true);
    const presents = membres.filter(
      m => timeToMins(m.debut) <= startMins && timeToMins(m.fin, true) >= endMins
    );
    if (presents.length > 0) blocs.push({ debut: start, fin: end, membres: presents });
  }
  return blocs;
};

const calculerPositionTop = (heureStr: string, isEnd = false): number => {
  if (!heureStr) return 0;
  const parts = heureStr.split(":").map(Number);
  let h = parts[0], m = parts[1] ?? 0;
  if (isEnd && h === 0 && m === 0) h = 24;
  return Math.max(0, Math.min(100, (((h - HEURE_DEBUT) * 60 + m) / ((HEURE_FIN - HEURE_DEBUT) * 60)) * 100));
};

const getBlocColor = (membres: { groupe?: string; isSwap?: boolean }[]): string => {
  const hasSwap = membres.some(m => m.isSwap);
  if (hasSwap) return "#c4b5fd";
  const countA = membres.filter(m => m.groupe === "A").length;
  const countB = membres.filter(m => m.groupe === "B").length;
  if (countA > 0 && countB > 0) return "#a8e063";
  if (countA > 0) return "#f87171";
  if (countB > 0) return "#60a5fa";
  return "#a8e063";
};

// ─── Helpers événements ───────────────────────────────────────────────────────

const getEventStyle = (type: string): React.CSSProperties => {
  if (type.includes("Formation")) return { background: "var(--turquoise)", color: "var(--ink)", border: "1.5px solid var(--ink)" };
  if (type.includes("RTT")) return { background: "var(--vert)", color: "var(--ink)", border: "1.5px solid var(--ink)" };
  if (type.includes("Congé") || type.includes("Récupération")) return { background: "var(--rouge)", color: "var(--white)", border: "1.5px solid var(--ink)" };
  if (type === "Réunion") return { background: "var(--bleu)", color: "var(--ink)", border: "1.5px solid var(--ink)" };
  if (type === "Animation") return { background: "var(--orange)", color: "var(--ink)", border: "1.5px solid var(--ink)" };
  if (type === "Soirée Jeux") return { background: "var(--purple)", color: "var(--ink)", border: "1.5px solid var(--ink)" };
  if (type === "Heures Exceptionnelles") return { background: "var(--yellow)", color: "var(--ink)", border: "1.5px solid var(--ink)" };
  if (type === GLISSEMENT) return { background: "#c4b5fd", color: "var(--ink)", border: "1.5px solid var(--ink)" };
  return { background: "var(--cream2)", color: "var(--ink)", border: "1.5px solid var(--ink)" };
};

const getEventBorderColor = (type: string): string => {
  if (type.includes("Formation")) return "#2dd4bf";
  if (type.includes("RTT")) return "#34d399";
  if (type.includes("Congé") || type.includes("Récupération")) return "#f87171";
  if (type === "Réunion") return "#818cf8";
  if (type === "Animation") return "#fbbf24";
  if (type === "Soirée Jeux") return "#c084fc";
  if (type === "Heures Exceptionnelles") return "#2dd4bf";
  if (type === GLISSEMENT) return "#a78bfa";
  return "#94a3b8";
};

const getEventIcon = (type: string): string => {
  if (type.includes("Formation")) return "🎓";
  if (type.includes("Congé")) return "🏖️";
  if (type.includes("RTT")) return "🌴";
  if (type.includes("Récupération")) return "🛋️";
  if (type === "Réunion") return "💬";
  if (type === "Animation") return "🎪";
  if (type === "Soirée Jeux") return "🌙";
  if (type === "Heures Exceptionnelles") return "⭐";
  if (type === GLISSEMENT) return "↔️";
  return "📌";
};

// ─── Jours fériés français ────────────────────────────────────────────────────

function getEasterDate(year: number): Date {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day);
}

function getJoursFeries(year: number): Record<string, string> {
  const easter = getEasterDate(year);
  const add = (d: Date, n: number) => { const r = new Date(d); r.setDate(r.getDate() + n); return r; };
  const key = (d: Date) => format(d, 'yyyy-MM-dd');
  return {
    [key(new Date(year, 0, 1))]:   "Jour de l'An",
    [key(add(easter, 1))]:         "Lundi de Pâques",
    [key(new Date(year, 4, 1))]:   "Fête du Travail",
    [key(new Date(year, 4, 8))]:   "Victoire 1945",
    [key(add(easter, 39))]:        "Ascension",
    [key(add(easter, 50))]:        "Lundi de Pentecôte",
    [key(new Date(year, 6, 14))]:  "Fête Nationale",
    [key(new Date(year, 7, 15))]:  "Assomption",
    [key(new Date(year, 10, 1))]:  "Toussaint",
    [key(new Date(year, 10, 11))]: "Armistice",
    [key(new Date(year, 11, 25))]: "Noël",
  };
}

// ─── Alertes ──────────────────────────────────────────────────────────────────

const ALERTE_STYLES: Record<string, { card: React.CSSProperties; badge: React.CSSProperties; label: string; icon: string }> = {
  urgent: { card: { background: "#fecaca", border: "2.5px solid var(--ink)" }, badge: { background: "var(--rouge)", color: "var(--white)" }, label: "Urgent", icon: "🚨" },
  info:   { card: { background: "var(--cream)", border: "2.5px solid var(--ink)" }, badge: { background: "var(--bleu)", color: "var(--ink)" }, label: "Info", icon: "💡" },
  jeu:    { card: { background: "#fef9c3", border: "2.5px solid var(--ink)" }, badge: { background: "var(--orange)", color: "var(--ink)" }, label: "Jeu", icon: "🎲" },
};

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function AccueilPage() {
  const isMobile = useIsMobile();
  const { compte } = useCompte();
  // Sur téléphone la grille de planning n'affiche qu'un jour : à cinq colonnes
  // il resterait ~60px par jour, trop peu pour lire un bloc d'horaire.
  // On mémorise une date et non un index : quand la semaine change, la date
  // n'y est plus et la sélection retombe d'elle-même sur aujourd'hui.
  const [jourChoisi, setJourChoisi] = useState<string | null>(null);
  const [alertes, setAlertes] = useState<Alerte[]>([]);
  const [rappels, setRappels] = useState<RappelItem[]>([]);
  // Missions du Bureau en priorité haute ou urgente, assignées au compte connecté
  const [missions, setMissions] = useState<MissionAlerte[]>([]);
  const [equipe, setEquipe] = useState<MembreEquipe[]>([]);
  // Couleur de profil changée depuis le menu du compte : repeint sans recharger.
  useCouleurProfil(({ equipe_id, couleur }) => setEquipe(prev => prev.map(m => m.id === equipe_id
    ? { ...m, couleur: couleur ?? undefined, horaires: { ...(m.horaires || {}), couleur: couleur ?? undefined } } as typeof m
    : m)));
  const [evenements, setEvenements] = useState<Evenement[]>([]);
  const [nouveautes, setNouveautes] = useState<Nouveaute[]>([]);
  const [semaineRef, setSemaineRef] = useState(new Date());
  const [weekPlanningSlots, setWeekPlanningSlots] = useState<PlanningSlot[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Modules du tableau de bord. Hors connexion, et pour un compte qui n'a rien
  // personnalisé, c'est la présentation par défaut ; l'agenda et les alertes ne
  // sont pas des modules, ils sont toujours là.
  const [modules, setModules] = useState<string[]>(MODULES_PAR_DEFAUT);
  const [modalModules, setModalModules] = useState(false);
  useEffect(() => {
    if (!compte) { setModules(MODULES_PAR_DEFAUT); return; }
    let annule = false;
    fetch('/api/auth/preferences', { cache: 'no-store' })
      .then(r => r.ok ? r.json() as Promise<{ accueil_modules: string[] | null }> : null)
      .then(d => { if (!annule && d?.accueil_modules) setModules(modulesValides(d.accueil_modules)); })
      .catch(() => {});
    return () => { annule = true; };
  }, [compte?.id]);

  const enregistrerModules = async (ids: string[]) => {
    const r = await fetch('/api/auth/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accueil_modules: ids }),
    });
    const d = await r.json().catch(() => ({})) as { accueil_modules?: string[]; error?: string };
    if (!r.ok) throw new Error(d.error || "Impossible d'enregistrer.");
    setModules(modulesValides(d.accueil_modules ?? ids));
  };

  const [agendaCouleurs, setAgendaCouleurs] = useState({
    accent: '#a8e063', equipeA: '#f87171', equipeB: '#60a5fa', swap: '#c4b5fd',
  });
  useEffect(() => {
    const saved = localStorage.getItem('agenda_couleurs');
    if (saved) try { setAgendaCouleurs(prev => ({ ...prev, ...JSON.parse(saved) })); } catch (_) {}
  }, []);

  const getBlocColor = (membres: { groupe?: string; isSwap?: boolean }[]): string => {
    if (membres.some(m => m.isSwap)) return agendaCouleurs.swap;
    const cA = membres.filter(m => m.groupe === 'A').length;
    const cB = membres.filter(m => m.groupe === 'B').length;
    if (cA > 0 && cB > 0) return agendaCouleurs.accent;
    if (cA > 0) return agendaCouleurs.equipeA;
    if (cB > 0) return agendaCouleurs.equipeB;
    return agendaCouleurs.accent;
  };

  const getMemberDotColor = (m: { groupe?: string; couleur?: string }): string =>
    m.couleur || (m.groupe === 'A' ? agendaCouleurs.equipeA : m.groupe === 'B' ? agendaCouleurs.equipeB : agendaCouleurs.accent);

  const [jeuxNotesCache, setJeuxNotesCache] = useState<Record<string, JeuNote[]>>({});

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [form, setForm] = useState({ titre: "", description: "", type: "info", jeu_nom: "", jeu_id: "" });
  const [isSaving, setIsSaving] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [scanCode, setScanCode] = useState("");
  const [scanError, setScanError] = useState<string | null>(null);

  useEffect(() => { chargerAlertes(); chargerEquipe(); chargerNouveautes(); }, []);
  useEffect(() => { chargerEvenements(); }, [semaineRef]);
  useTempsReel("alertes", () => { chargerAlertes(); chargerNouveautes(); });

  const chargerMissions = async () => {
    if (!compte) { setMissions([]); return; }
    const data = await fetch('/api/reunion/fiches', { cache: 'no-store' }).then(r => r.json() as Promise<unknown>).catch(() => []);
    const liste = (Array.isArray(data) ? data : []) as MissionAlerte[];
    setMissions(liste
      .filter(f => estMissionAlerte(f, compte.equipe_id))
      .sort((a, b) => b.priorite - a.priorite || (a.deadline ?? "9999").localeCompare(b.deadline ?? "9999")));
  };
  useEffect(() => { chargerMissions(); }, [compte?.equipe_id]); // eslint-disable-line react-hooks/exhaustive-deps
  useTempsReel("reunion", () => { chargerMissions(); });

  // Valide la part du compte connecté seulement : une mission à plusieurs reste
  // ouverte pour les autres (elle se termine quand tous ont validé, ou depuis le Bureau).
  const terminerMission = async (id: string) => {
    setResolvingId(id);
    await fetch(`/api/reunion/fiches/${id}/valider`, { method: 'POST' }).catch(() => null);
    setTimeout(() => { setMissions(prev => prev.filter(m => m.id !== id)); setResolvingId(null); }, 350);
  };
  useTempsReel("agenda", () => chargerEvenements());
  useEffect(() => {
    const key = format(startOfWeek(semaineRef, { weekStartsOn: 1 }), 'yyyy-MM-dd');
    fetch(`/api/planning-semaine?key=${key}`).then(r => r.json() as Promise<any>)
      .then(data => setWeekPlanningSlots((data?.slots ?? []) as PlanningSlot[]));
  }, [semaineRef]);

  const chargerAlertes = async () => {
    const toArr = (d: any) => Array.isArray(d) ? d : [];
    const [alertesData, rappelsData] = await Promise.all([
      fetch('/api/alertes?statut=active').then(r => r.json() as Promise<any>).then(toArr).catch(() => []),
      fetch('/api/jeux?fields=id,nom,notes,code_syracuse&notes_rappel=true').then(r => r.json() as Promise<any>).then(toArr).catch(() => []),
    ]);
    setAlertes(alertesData as Alerte[]);
    const notesCache: Record<string, JeuNote[]> = {};
    const flat: RappelItem[] = [];
    for (const r of rappelsData as any[]) {
      const notes: JeuNote[] = typeof r.notes === 'string' ? (r.notes ? JSON.parse(r.notes) : []) : (r.notes ?? []);
      notesCache[String(r.id)] = notes;
      for (const note of notes) {
        if (note.rappel) flat.push({ jeu_id: r.id, nom: r.nom, texte: note.texte, code_syracuse: r.code_syracuse || undefined });
      }
    }
    setJeuxNotesCache(notesCache);
    setRappels(flat);
    setIsLoading(false);
  };

  const resolveRappel = async (jeu_id: string | number, texte: string) => {
    const current = jeuxNotesCache[String(jeu_id)] ?? [];
    const idx = current.findIndex(n => n.rappel && n.texte === texte);
    if (idx >= 0) {
      const newNotes = current.filter((_, i) => i !== idx);
      await fetch(`/api/jeux/${jeu_id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes: JSON.stringify(newNotes), notes_rappel: newNotes.some(n => n.rappel) ? 1 : 0 }),
      });
      setJeuxNotesCache(prev => ({ ...prev, [String(jeu_id)]: newNotes }));
    }
    setRappels(prev => {
      const i = prev.findIndex(r => r.jeu_id === jeu_id && r.texte === texte);
      return i >= 0 ? prev.filter((_, j) => j !== i) : prev;
    });
  };

  const chargerEquipe = async () => {
    const data = await fetch('/api/equipe').then(r => r.json() as Promise<any>).then(d => Array.isArray(d) ? d : []).catch(() => []);
    setEquipe(data as MembreEquipe[]);
  };

  const chargerNouveautes = async () => {
    const allJeux = await fetch(`/api/jeux?fields=id,nom,ean,date_sortie,etape_nouveaute&statut=${encodeURIComponent('En stock')}`).then(r => r.json() as Promise<any>).then(d => Array.isArray(d) ? d : []).catch(() => []);
    const jeuxData = (allJeux as any[]).filter(j => j.etape_nouveaute && j.date_sortie);
    if (!jeuxData.length) return;
    const eans = [...new Set(jeuxData.map((j: any) => j.ean))].join(',');
    const catData = await fetch(`/api/catalogue?eans=${encodeURIComponent(eans)}&fields=ean,image_url,couleur`).then(r => r.json() as Promise<any>).then(d => Array.isArray(d) ? d : []).catch(() => []);
    const catMap: Record<string, { image_url?: string; couleur?: string }> = {};
    (catData as any[]).forEach(c => { catMap[c.ean] = c; });
    const seen = new Set<string>();
    const list: Nouveaute[] = [];
    for (const j of jeuxData) {
      if (seen.has(j.ean)) continue;
      seen.add(j.ean);
      list.push({ id: j.id, nom: j.nom, ean: j.ean, couleur: catMap[j.ean]?.couleur, date_sortie: j.date_sortie, image_url: catMap[j.ean]?.image_url });
    }
    setNouveautes(list);
  };

  const chargerEvenements = async () => {
    const debut = startOfWeek(semaineRef, { weekStartsOn: 1 });
    const fin = endOfWeek(semaineRef, { weekStartsOn: 1 });
    const debutStr = format(debut, "yyyy-MM-dd");
    const finStr = format(fin, "yyyy-MM-dd");
    const allEvents = await fetch('/api/evenements').then(r => r.json() as Promise<any>).then(d => Array.isArray(d) ? d : []).catch(() => []);
    const data = (allEvents as any[])
      // Les demandes provisoires de l'agenda ne comptent pas encore.
      .filter(e => e.date_debut <= finStr && e.date_fin >= debutStr && !Number(e.provisoire))
      .sort((a, b) => (a.heure_debut ?? '').localeCompare(b.heure_debut ?? ''));
    setEvenements(data as Evenement[]);
  };

  const ouvrirModal = () => { setScanCode(""); setScanError(null); setIsModalOpen(true); };
  const fermerModal = () => {
    setScanCode(""); setScanError(null);
    setForm({ titre: "", description: "", type: "info", jeu_nom: "", jeu_id: "" });
    setIsModalOpen(false);
  };

  const rechercherJeuParScan = async (raw: string) => {
    const code = raw.trim();
    if (!code) return;
    setScanError(null);
    const codeF = /^\d+$/.test(code) && code.length < 8 ? code.padStart(8, "0") : code;
    const [bySyracuse, byEan] = await Promise.all([
      fetch(`/api/jeux?fields=id,nom,code_syracuse,notes&code_syracuse=${encodeURIComponent(codeF)}&limit=1`).then(r => r.json() as Promise<any>).then(d => Array.isArray(d) ? d : []).catch(() => []),
      fetch(`/api/jeux?fields=id,nom,code_syracuse,notes&ean=${encodeURIComponent(codeF)}&limit=1`).then(r => r.json() as Promise<any>).then(d => Array.isArray(d) ? d : []).catch(() => []),
    ]);
    const data = (bySyracuse as any[])[0] ?? (byEan as any[])[0] ?? null;
    if (data?.nom) {
      const notes: JeuNote[] = typeof data.notes === 'string' ? (data.notes ? JSON.parse(data.notes) : []) : (data.notes ?? []);
      setJeuxNotesCache(prev => ({ ...prev, [String(data.id)]: notes }));
      const suffix = data.code_syracuse ? ` (${String(data.code_syracuse).slice(-4)})` : "";
      setForm(f => ({ ...f, jeu_nom: data.nom + suffix, type: "jeu", jeu_id: String(data.id) }));
      setScanCode("");
    } else {
      setScanError(`Aucun jeu trouvé pour le code « ${codeF} »`);
    }
  };

  const creerAlerte = async () => {
    if (!form.titre.trim()) return;
    setIsSaving(true);
    if (form.type === "jeu" && form.jeu_id) {
      const noteText = [form.titre.trim(), form.description.trim()].filter(Boolean).join("\n");
      const existing: JeuNote[] = jeuxNotesCache[form.jeu_id] ?? [];
      const newNotes: JeuNote[] = [...existing, { texte: noteText, rappel: true }];
      await fetch(`/api/jeux/${form.jeu_id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes: JSON.stringify(newNotes), notes_rappel: 1 }),
      });
      setJeuxNotesCache(prev => ({ ...prev, [form.jeu_id]: newNotes }));
      await chargerAlertes();
    } else {
      const payload: Record<string, string> = { titre: form.titre.trim(), type: form.type, statut: "active" };
      if (form.description.trim()) payload.description = form.description.trim();
      if (form.jeu_nom.trim()) payload.jeu_nom = form.jeu_nom.trim();
      const data = await fetch('/api/alertes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).then(r => r.json() as Promise<any>).catch(() => null);
      if (data && !data.error) setAlertes([data as Alerte, ...alertes]);
    }
    setForm({ titre: "", description: "", type: "info", jeu_nom: "", jeu_id: "" });
    setScanCode(""); setScanError(null); setIsModalOpen(false); setIsSaving(false);
  };

  const resoudreAlerte = async (id: string) => {
    setResolvingId(id);
    await fetch(`/api/alertes/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ statut: "resolue", resolved_at: new Date().toISOString() }),
    });
    setTimeout(() => { setAlertes(prev => prev.filter(a => a.id !== id)); setResolvingId(null); }, 350);
  };

  const eventsAujourdhui = useMemo(() => {
    const today = format(new Date(), "yyyy-MM-dd");
    return evenements.filter(ev => ev.date_debut <= today && ev.date_fin >= today);
  }, [evenements]);

  const dateProchaineRotation = useMemo(() => {
    const dates = nouveautes.filter(j => j.date_sortie).map(j => new Date(j.date_sortie!).getTime());
    if (!dates.length) return null;
    return new Date(Math.min(...dates));
  }, [nouveautes]);

  const tousLesJours = useMemo(() => eachDayOfInterval({
    start: startOfWeek(semaineRef, { weekStartsOn: 1 }),
    end: endOfWeek(semaineRef, { weekStartsOn: 1 }),
  }), [semaineRef]);

  const joursAffiches = tousLesJours.slice(1, 6);
  const labelSemaine = `${format(joursAffiches[0], "d MMM", { locale: fr })} – ${format(joursAffiches[4], "d MMM yyyy", { locale: fr })}`;

  // Jour montré par la grille mobile : celui explicitement choisi s'il
  // appartient à la semaine affichée, sinon aujourd'hui, sinon le lundi.
  const clesJours = joursAffiches.map(j => format(j, "yyyy-MM-dd"));
  const indexChoisi = jourChoisi ? clesJours.indexOf(jourChoisi) : -1;
  const jourMobile = indexChoisi >= 0
    ? indexChoisi
    : Math.max(joursAffiches.findIndex(j => isToday(j)), 0);

  const joursFeries = useMemo(() => {
    const years = [...new Set(joursAffiches.map(j => j.getFullYear()))];
    return Object.assign({}, ...years.map(y => getJoursFeries(y)));
  }, [joursAffiches]);

  const donneesDuJour = useMemo(() => {
    return joursAffiches.map(jour => {
      const dateKey = format(jour, "yyyy-MM-dd");
      const nomJour = format(jour, "EEEE", { locale: fr }).toLowerCase();
      const typeSemaine = getISOWeek(jour) % 2 !== 0 ? "semaineA" : "semaineB";
      const evsDuJour = evenements.filter(ev => ev.date_debut <= dateKey && ev.date_fin >= dateKey);
      const absences = evsDuJour.filter(e => ABSENCE_TYPES.includes(e.type));
      // Un glissement déplace déjà le bloc de présence : pas de carte à part.
      const eventsGrille = evsDuJour.filter(e => !ABSENCE_TYPES.includes(e.type) && e.type !== GLISSEMENT && e.heure_debut && e.heure_fin && e.date_debut === e.date_fin);
      const eventsJournee = evsDuJour.filter(e => !ABSENCE_TYPES.includes(e.type) && e.type !== GLISSEMENT && (!e.heure_debut || !e.heure_fin || e.date_debut !== e.date_fin));
      const presences: { nom: string; groupe?: string; debut: string; fin: string; id?: string; couleur?: string }[] = [];
      equipe.forEach(m => {
        const h = getHoraireForDay(m, dateKey, nomJour, typeSemaine, evsDuJour);
        if (!h) return;
        let segments = [{ debut: h.debut, fin: h.fin }];
        absences.filter(e => !e.membres.length || e.membres.includes(m.id)).forEach(ev => {
          if (!ev.heure_debut || !ev.heure_fin) { segments = []; }
          else {
            const next: typeof segments = [];
            segments.forEach(seg => next.push(...soustraireHeures(seg.debut, seg.fin, ev.heure_debut!, ev.heure_fin!)));
            segments = next;
          }
        });
        segments.forEach(seg => presences.push({ nom: m.nom, groupe: m.groupe, debut: seg.debut, fin: seg.fin, id: m.id, couleur: m.horaires?.couleur }));
      });
      const blocsAll = genererBlocsHoraires(presences);
      const specialEvs = evsDuJour.filter(e => ['Soirée Jeux', 'Heures Exceptionnelles'].includes(e.type));
      const blocs = blocsAll.filter(bloc =>
        !specialEvs.some(ev => {
          const coversMembers = !ev.membres.length || bloc.membres.every(m => ev.membres.includes(m.id!));
          if (!ev.heure_debut || !ev.heure_fin) return coversMembers;
          const evS = timeToMins(ev.heure_debut); const evE = timeToMins(ev.heure_fin, true);
          const bS = timeToMins(bloc.debut);       const bE = timeToMins(bloc.fin, true);
          return coversMembers && evS <= bS && evE >= bE;
        })
      );
      return { jour, dateKey, blocs, absences, eventsGrille, eventsJournee };
    });
  }, [joursAffiches, equipe, evenements]);

  // Ce que la grille dessine réellement : les cinq jours ouvrés sur desktop,
  // le seul jour choisi sur téléphone. Le reste du rendu s'appuie sur
  // `nbColonnes` pour ne pas avoir à dupliquer la grille.
  const donneesVisibles = isMobile ? donneesDuJour.slice(jourMobile, jourMobile + 1) : donneesDuJour;
  const joursVisibles = isMobile ? joursAffiches.slice(jourMobile, jourMobile + 1) : joursAffiches;
  const nbColonnes = joursVisibles.length;

  const rotationAlertes = nouveautes.filter(j => estDepassee(j.date_sortie));
  const totalCount = alertes.length + rappels.length + rotationAlertes.length + missions.length;

  return (
    <div style={{ minHeight: "100dvh", background: "var(--cream)" }}>
      <NavBar current="accueil" />

      <div className="pop-page" style={{ display: "flex", flexDirection: "column", gap: isMobile ? 16 : 20 }}>

        <div>
          <h1 className="bc" style={{ fontSize: isMobile ? 26 : 32, margin: 0 }}>Tableau de bord</h1>
          <p style={{ color: "rgba(0,0,0,0.4)", fontWeight: 500, marginTop: 4, fontSize: isMobile ? 13 : 15 }}>
            {format(new Date(), "EEEE d MMMM yyyy", { locale: fr }).replace(/^\w/, c => c.toUpperCase())}
          </p>
        </div>

        {/* Aujourd'hui */}
        {eventsAujourdhui.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div className="pop-sec-head"><span>Aujourd'hui</span><div /></div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {eventsAujourdhui.filter(e => ABSENCE_TYPES.includes(e.type)).map(ev => {
                const noms = ev.membres.length === 0 ? equipe.map(m => m.nom) : equipe.filter(m => ev.membres.includes(m.id)).map(m => m.nom);
                return (
                  <div key={ev.id} style={{ display: "inline-flex", alignItems: "center", gap: 6, ...getEventStyle(ev.type), padding: "6px 14px", borderRadius: 20, fontSize: 13, fontWeight: 700 }}>
                    {getEventIcon(ev.type)} {ev.type}
                    {noms.length > 0 && <span style={{ opacity: 0.65, fontWeight: 500 }}>· {noms.join(", ")}</span>}
                  </div>
                );
              })}
              {eventsAujourdhui.filter(e => !ABSENCE_TYPES.includes(e.type)).map(ev => {
                const noms = ev.membres.length === 0 ? [] : equipe.filter(m => ev.membres.includes(m.id)).map(m => m.nom);
                return (
                  <div key={ev.id} style={{ display: "inline-flex", alignItems: "center", gap: 6, ...getEventStyle(ev.type), padding: "6px 14px", borderRadius: 20, fontSize: 13, fontWeight: 700 }}>
                    {getEventIcon(ev.type)} {ev.titre}
                    {ev.heure_debut && ev.heure_fin && <span style={{ opacity: 0.65, fontWeight: 500 }}>· {ev.heure_debut}–{ev.heure_fin}</span>}
                    {noms.length > 0 && <span style={{ opacity: 0.65, fontWeight: 500 }}>· {noms.join(", ")}</span>}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Planning + Alertes */}
        <div style={{ display: "flex", flexDirection: isMobile ? "column" : "row", gap: 20, alignItems: isMobile ? "stretch" : "flex-start" }}>

          {/* Planning */}
          <section style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
              <span className="bc" style={{ fontSize: 18 }}>Semaine en cours</span>
              <div style={{ display: "flex", alignItems: "center", gap: 6, flex: isMobile ? "1 1 100%" : undefined }}>
                <button onClick={() => setSemaineRef(subWeeks(semaineRef, 1))} className="pop-btn pop-btn-outline" style={{ width: isMobile ? 38 : 30, height: isMobile ? 38 : 30, minHeight: 0, padding: 0, fontSize: 16, flexShrink: 0, justifyContent: "center" }}>‹</button>
                <span style={{ fontSize: 13, fontWeight: 700, color: "rgba(0,0,0,0.45)", minWidth: isMobile ? 0 : 170, flex: isMobile ? 1 : undefined, textAlign: "center" }}>{labelSemaine}</span>
                <button onClick={() => setSemaineRef(addWeeks(semaineRef, 1))} className="pop-btn pop-btn-outline" style={{ width: isMobile ? 38 : 30, height: isMobile ? 38 : 30, minHeight: 0, padding: 0, fontSize: 16, flexShrink: 0, justifyContent: "center" }}>›</button>
                <button onClick={() => setSemaineRef(new Date())} className="pop-btn pop-btn-outline" style={{ fontSize: 12, padding: "4px 10px", minHeight: 0, flexShrink: 0 }}>Auj.</button>
                <a href="/agenda" className="pop-btn pop-btn-dark" style={{ fontSize: 12, padding: "4px 10px", minHeight: 0, textDecoration: "none", flexShrink: 0 }}>Agenda →</a>
              </div>
            </div>

            {/* Sélecteur de jour — la grille mobile n'affiche qu'une colonne */}
            {isMobile && (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 6 }}>
                {joursAffiches.map((jour, i) => {
                  const actif = i === jourMobile;
                  const cejour = isToday(jour);
                  return (
                    <button key={jour.toISOString()} onClick={() => setJourChoisi(clesJours[i])}
                      style={{
                        display: "flex", flexDirection: "column", alignItems: "center", gap: 1,
                        padding: "6px 0", minHeight: "var(--tap)", cursor: "pointer", fontFamily: "inherit",
                        background: actif ? "var(--ink)" : cejour ? "var(--yellow)" : "var(--white)",
                        color: actif ? "var(--cream)" : "var(--ink)",
                        border: "2px solid var(--ink)", borderRadius: 8,
                        boxShadow: actif ? "2px 2px 0 var(--ink)" : "none",
                      }}>
                      <span style={{ fontSize: 9, fontWeight: 900, textTransform: "uppercase", letterSpacing: "0.06em", opacity: 0.7 }}>
                        {format(jour, "EEE", { locale: fr })}
                      </span>
                      <span className="bc" style={{ fontSize: 17, lineHeight: 1 }}>{format(jour, "d")}</span>
                    </button>
                  );
                })}
              </div>
            )}

            <div className="pop-card" style={{ overflow: "hidden" }}>
              {/* En-têtes jours */}
              <div style={{ display: "grid", gridTemplateColumns: `44px repeat(${nbColonnes}, 1fr)`, background: "var(--ink)" }}>
                <div />
                {joursVisibles.map(jour => {
                  const today = isToday(jour);
                  const dk = format(jour, "yyyy-MM-dd");
                  const ferie = joursFeries[dk];
                  return (
                    <div key={jour.toISOString()} style={{ padding: "8px 4px 6px", display: "flex", flexDirection: "column", alignItems: "center", gap: 1, background: ferie ? "rgba(250,204,21,0.18)" : today ? "var(--yellow)" : "transparent" }}>
                      <span style={{ fontSize: 10, fontWeight: 900, textTransform: "uppercase", letterSpacing: "0.08em", color: today || ferie ? "var(--ink)" : "rgba(255,255,255,0.5)" }}>
                        {format(jour, "EEE", { locale: fr })}
                      </span>
                      <span className="bc" style={{ fontSize: 20, lineHeight: 1, color: today || ferie ? "var(--ink)" : "var(--white)" }}>
                        {format(jour, "d")}
                      </span>
                      {ferie && (
                        <span style={{ fontSize: 9, fontWeight: 700, color: "var(--ink)", opacity: 0.65, textAlign: "center", lineHeight: 1.2, maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", padding: "0 2px" }}>
                          {ferie}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
              {/* Rainbow colour stripe */}
              <div style={{ height: 6, background: "linear-gradient(90deg,#a8e063 0%,#a8e063 16.6%,#f472b6 16.6%,#f472b6 33.2%,#60a5fa 33.2%,#60a5fa 49.8%,#f87171 49.8%,#f87171 66.4%,#fb923c 66.4%,#fb923c 83%,#c084fc 83%,#c084fc 100%)", flexShrink: 0 }} />

              {/* Grille temporelle */}
              <div style={{ display: "flex", position: "relative", minHeight: 480 }}>
                <div style={{ position: "absolute", inset: 0, left: 44, pointerEvents: "none" }}>
                  {HEURES_GRILLE.map(h => (
                    <div key={h} style={{ position: "absolute", width: "100%", borderTop: "1px solid var(--cream2)", top: `${calculerPositionTop(`${h}:00`)}%` }} />
                  ))}
                </div>
                <div style={{ width: 44, flexShrink: 0, position: "relative", borderRight: "2px solid var(--cream2)", background: "var(--white)", zIndex: 10 }}>
                  {HEURES_GRILLE.map(h => (
                    <div key={h} style={{ position: "absolute", width: "100%", textAlign: "right", paddingRight: 6, fontSize: 10, fontWeight: 700, color: "rgba(0,0,0,0.3)", top: `${calculerPositionTop(`${h}:00`)}%`, marginTop: -7 }}>{h}h</div>
                  ))}
                </div>
                <div style={{ flex: 1, display: "grid", gridTemplateColumns: `repeat(${nbColonnes}, 1fr)`, position: "relative" }}>
                  <div style={{ position: "absolute", inset: 0, display: "grid", gridTemplateColumns: `repeat(${nbColonnes}, 1fr)`, pointerEvents: "none" }}>
                    {Array.from({ length: nbColonnes }).map((_, i) => <div key={i} style={{ borderRight: "1px solid var(--cream2)" }} />)}
                  </div>
                  {donneesVisibles.map(({ jour, dateKey, blocs, absences, eventsGrille, eventsJournee }) => {
                    const today = isToday(jour);
                    const ferie = joursFeries[dateKey];
                    return (
                      <div key={dateKey} className={today ? 'today-hatch' : ''} style={{ position: "relative", background: !today && ferie ? "rgba(250,204,21,0.08)" : today ? undefined : "transparent" }}>
                        {eventsJournee.length > 0 && (
                          <div style={{ position: "absolute", top: 2, left: 2, right: 2, display: "flex", flexDirection: "column", gap: 2, zIndex: 30 }}>
                            {eventsJournee.map(ev => (
                              <div key={ev.id} title={ev.titre} style={{ fontSize: 9, fontWeight: 700, padding: "2px 4px", borderRadius: 4, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", ...getEventStyle(ev.type) }}>
                                {getEventIcon(ev.type)} {ev.titre}
                              </div>
                            ))}
                          </div>
                        )}
                        {blocs.length === 0 && absences.filter(a => !a.heure_debut).length > 0 && (
                          <div style={{ position: "absolute", top: 28, left: 2, right: 2, zIndex: 20, display: "flex", flexDirection: "column", gap: 2 }}>
                            {absences.filter(a => !a.heure_debut).map(abs => (
                              <div key={abs.id} style={{ fontSize: 9, fontWeight: 700, padding: "2px 4px", borderRadius: 4, background: "var(--rouge)", color: "var(--white)", overflow: "hidden" }}>{abs.type}</div>
                            ))}
                          </div>
                        )}
                        {!ferie && blocs.map((bloc, idx) => {
                          const top = calculerPositionTop(bloc.debut);
                          const height = Math.max(calculerPositionTop(bloc.fin, true) - top, 2);
                          const bgColor = getBlocColor(bloc.membres);
                          const rot = idx % 2 === 0 ? -0.6 : 0.6;
                          return (
                            <div key={idx} style={{ position: "absolute", left: 3, right: 3, borderRadius: 5, border: "2px solid var(--ink)", boxShadow: "2px 2px 0 var(--ink)", padding: "4px 7px", top: `${top}%`, height: `${height}%`, backgroundColor: bgColor, zIndex: 10 + idx, transform: `rotate(${rot}deg)`, display: "flex", flexDirection: "column", justifyContent: "flex-start", gap: 3 }}>
                              <div style={{ display: "flex", gap: 5, flexWrap: "wrap", alignItems: "flex-end" }}>
                                {bloc.membres.map((m, mi) => {
                                  const tilt = (((m.nom.charCodeAt(0) + mi * 7) % 9) - 4) * 0.8;
                                  return (
                                    <span key={mi} className="bc" style={{ fontSize: 20, lineHeight: 1, display: "inline-block", flexShrink: 0, color: getMemberDotColor(m), WebkitTextStroke: "1.5px var(--ink)", filter: "drop-shadow(1.5px 1.5px 0 #0d0d0d)", transform: `rotate(${tilt}deg)` }}>
                                      {m.nom.trim()[0].toUpperCase()}
                                    </span>
                                  );
                                })}
                              </div>
                              {height > 5 && <span className="bc" style={{ fontSize: 12, lineHeight: 1, color: "var(--ink)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{bloc.debut}–{bloc.fin}</span>}
                            </div>
                          );
                        })}
                        {/* Planning blocks overlay */}
                        {!ferie && (() => {
                          const dayPlanSlots = weekPlanningSlots.filter(s => s.dateKey === dateKey && s.membreIds.length > 0);
                          const byTime = new Map<string, { main: PlanningSlot | null; jv: PlanningSlot | null }>();
                          dayPlanSlots.forEach(s => {
                            const k = `${s.debut}|${s.fin}`;
                            if (!byTime.has(k)) byTime.set(k, { main: null, jv: null });
                            const e = byTime.get(k)!;
                            if ((s as any).room === 'jv') e.jv = s; else e.main = s;
                          });
                          const getMembers = (slot: PlanningSlot | null) => slot ? slot.membreIds.flatMap(mid => {
                            const m = equipe.find(mb => mb.id === mid);
                            if (!m) return [];
                            return [{ nom: m.nom.trim() || '?', col: getMemberDotColor({ groupe: m.groupe, couleur: m.horaires?.couleur }) }];
                          }) : [];
                          return Array.from(byTime.entries()).map(([k, { main, jv }]) => {
                            const ref = main ?? jv!;
                            const top = calculerPositionTop(ref.debut);
                            const height = Math.max(calculerPositionTop(ref.fin, true) - top, 1);
                            const mainMembers = getMembers(main);
                            const jvMembers = getMembers(jv);
                            return (
                              <div key={`pl-${k}`} style={{ position: "absolute", left: 6, right: 6, top: `${top}%`, height: `${height}%`, zIndex: 22, pointerEvents: "none", overflow: "visible", background: "repeating-linear-gradient(45deg, transparent, transparent 4px, rgba(248,113,113,0.13) 4px, rgba(248,113,113,0.13) 7px)", borderTop: "2.5px solid var(--rouge)", borderBottom: "2.5px solid var(--rouge)", display: "flex", alignItems: "center", justifyContent: "center", flexWrap: "wrap", gap: 4, padding: "3px 6px" }}>
                                {mainMembers.map((m, mi) => {
                                  const seed = m.nom.charCodeAt(0) + mi * 37;
                                  const tilt = ((seed % 26) - 13) * 1.4;
                                  const dy = ((seed * 11) % 10) - 5;
                                  return (
                                    <span key={mi} className="bc" style={{ fontSize: 16, lineHeight: 1, color: m.col, WebkitTextStroke: "1px var(--ink)", filter: "drop-shadow(1px 1px 0 #0d0d0d)", transform: `rotate(${tilt}deg) translateY(${dy}px)`, flexShrink: 0, display: "inline-block" }}>
                                      {m.nom[0].toUpperCase()}
                                    </span>
                                  );
                                })}
                                {jvMembers.length > 0 && (
                                  <div style={{ position: "absolute", top: "50%", right: 1, width: 38, height: 38, display: "flex", alignItems: "center", justifyContent: "center", transform: "translateY(-50%) rotate(-9deg)", zIndex: 3 }}>
                                    <svg width={38} height={38} viewBox="0 0 100 100" style={{ position: "absolute", inset: 0 }}>
                                      {(() => {
                                        const n = 20, cx = 50, cy = 50, R = 47, r = 37;
                                        const pts = Array.from({ length: n * 2 }, (_, i) => {
                                          const a = (i * Math.PI / n) - Math.PI / 2;
                                          return [cx + (i % 2 === 0 ? R : r) * Math.cos(a), cy + (i % 2 === 0 ? R : r) * Math.sin(a)];
                                        });
                                        const s = [(pts[0][0] + pts[pts.length - 1][0]) / 2, (pts[0][1] + pts[pts.length - 1][1]) / 2];
                                        let d = `M ${s[0].toFixed(1)} ${s[1].toFixed(1)}`;
                                        for (let i = 0; i < pts.length; i++) {
                                          const p = pts[i], nx = pts[(i + 1) % pts.length];
                                          d += ` Q ${p[0].toFixed(1)} ${p[1].toFixed(1)} ${((p[0] + nx[0]) / 2).toFixed(1)} ${((p[1] + nx[1]) / 2).toFixed(1)}`;
                                        }
                                        return <path d={d + ' Z'} fill="var(--yellow)" stroke="var(--ink)" strokeWidth="2.5" />;
                                      })()}
                                    </svg>
                                    <div style={{ position: "relative", zIndex: 1, display: "flex", alignItems: "center", gap: 1 }}>
                                      <span className="bc" style={{ fontSize: 10, lineHeight: 1 }}>🎮</span>
                                      {jvMembers.map((m, mi) => {
                                        const seed = m.nom.charCodeAt(0) + mi * 19;
                                        const tilt = ((seed % 14) - 7) * 1.2;
                                        return (
                                          <span key={mi} className="bc" style={{ fontSize: 13, lineHeight: 1, color: m.col, WebkitTextStroke: "1px var(--ink)", filter: "drop-shadow(1px 1px 0 #0d0d0d)", transform: `rotate(${tilt}deg)`, flexShrink: 0, display: "inline-block" }}>
                                            {m.nom[0].toUpperCase()}
                                          </span>
                                        );
                                      })}
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          });
                        })()}
                        {eventsGrille.map((ev, idx) => {
                          const top = calculerPositionTop(ev.heure_debut!);
                          const height = Math.max(calculerPositionTop(ev.heure_fin!, true) - top, 2);
                          const rot = idx % 2 === 0 ? 0.8 : -0.5;
                          return (
                            <div key={ev.id} title={`${ev.titre} · ${ev.heure_debut}–${ev.heure_fin}`}
                              style={{ ...getEventStyle(ev.type), position: "absolute", left: 3, right: 3, borderRadius: 5, border: "2px solid var(--ink)", boxShadow: "2px 2px 0 var(--ink)", padding: "3px 5px", top: `${top}%`, height: `${height}%`, zIndex: 20 + idx, transform: `rotate(${rot}deg)`, display: "flex", flexDirection: "column", justifyContent: "center" }}>
                              {ev.membres.length > 0 && (
                                <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginBottom: 2, alignItems: "flex-end" }}>
                                  {ev.membres.map((mid, membIdx) => {
                                    const m = equipe.find(mb => mb.id === mid);
                                    if (!m) return null;
                                    const tilt = (((m.nom.charCodeAt(0) + membIdx * 7) % 9) - 4) * 0.8;
                                    return (
                                      <span key={mid} className="bc" style={{ fontSize: 18, lineHeight: 1, display: "inline-block", flexShrink: 0, color: getMemberDotColor({ groupe: m.groupe, couleur: m.horaires?.couleur }), WebkitTextStroke: "1.5px var(--ink)", filter: "drop-shadow(1.5px 1.5px 0 #0d0d0d)", transform: `rotate(${tilt}deg)` }}>
                                        {m.nom.trim()[0].toUpperCase()}
                                      </span>
                                    );
                                  })}
                                </div>
                              )}
                              <span className="bc" style={{ fontSize: 12, lineHeight: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{getEventIcon(ev.type)} {ev.titre}</span>
                              {height > 5 && <span style={{ fontSize: 10, fontWeight: 700, opacity: 0.7, display: "block" }}>{ev.heure_debut}–{ev.heure_fin}</span>}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </section>

          {/* Alertes */}
          <section style={{ width: isMobile ? "100%" : 300, flexShrink: 0, display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span className="bc" style={{ fontSize: 18, display: "flex", alignItems: "center", gap: 8 }}>
                Alertes
                {totalCount > 0 && (
                  <span style={{ fontSize: 13, fontWeight: 900, background: "var(--rouge)", color: "var(--white)", width: 24, height: 24, borderRadius: "50%", display: "inline-flex", alignItems: "center", justifyContent: "center", border: "2px solid var(--ink)" }}>
                    {totalCount}
                  </span>
                )}
              </span>
              <button onClick={ouvrirModal} className="pop-btn pop-btn-dark" style={{ fontSize: 12, padding: "5px 12px" }}>+ Nouvelle</button>
            </div>

            {/* Empilée sous le planning sur téléphone, la liste n'a plus besoin
                de son propre ascenseur : c'est la page qui défile. */}
            <div style={{ display: "flex", flexDirection: "column", gap: 8, overflow: isMobile ? "visible" : "auto", maxHeight: isMobile ? "none" : "calc(100vh - 300px)" }}>
              {isLoading ? (
                <p style={{ color: "rgba(0,0,0,0.35)", fontWeight: 600, fontSize: 14, textAlign: "center", padding: "30px 0" }}>Chargement…</p>
              ) : totalCount === 0 ? (
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8, padding: "40px 0", textAlign: "center" }}>
                  <span style={{ fontSize: 28 }}>✅</span>
                  <p style={{ fontWeight: 700, color: "rgba(0,0,0,0.35)", fontSize: 14 }}>Aucune alerte active</p>
                </div>
              ) : (
                <>
                  {missions.map(m => {
                    const urgente = m.priorite >= 3;
                    const auj = format(new Date(), "yyyy-MM-dd");
                    const retard = !!m.deadline && m.deadline < auj;
                    return (
                      <div key={`mission-${m.id}`} style={{ background: urgente ? "#fecaca" : "#fed7aa", border: "2.5px solid var(--ink)", borderRadius: 10, padding: "12px 14px", display: "flex", flexDirection: "column", gap: 8, opacity: resolvingId === m.id ? 0 : 1, transition: "opacity 0.3s" }}>
                        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", flex: 1, minWidth: 0 }}>
                            <span className="pop-sticker" style={{ background: urgente ? "var(--rouge)" : "var(--orange)", color: urgente ? "var(--white)" : "var(--ink)", border: "1.5px solid var(--ink)", fontSize: 10 }}>
                              🎯 Mission {urgente ? "urgente" : "haute"}
                            </span>
                            {m.statut === "en_cours" && <span style={{ fontSize: 11, fontWeight: 700, color: "rgba(0,0,0,0.5)" }}>▶ en cours</span>}
                          </div>
                          <button onClick={() => terminerMission(m.id)}
                            title={m.assignes.length > 1 ? "Valider ma part (la mission reste ouverte pour les autres)" : "Marquer la mission comme faite"}
                            style={{ width: 26, height: 26, display: "flex", alignItems: "center", justifyContent: "center", borderRadius: "50%", background: "var(--vert)", border: "2px solid var(--ink)", cursor: "pointer", fontSize: 13, flexShrink: 0, boxShadow: "1px 1px 0 var(--ink)" }}>✓</button>
                        </div>
                        <p style={{ fontWeight: 800, fontSize: 14, color: "var(--ink)", lineHeight: 1.3 }}>{m.titre}</p>
                        {m.description && <p style={{ fontSize: 12, color: "rgba(0,0,0,0.55)", lineHeight: 1.5, overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" }}>{m.description}</p>}
                        {m.assignes.length > 1 && (() => {
                          const ok = validations(m);
                          return (
                            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                              {m.assignes.map(id => {
                                const membre = equipe.find(e => e.id === id);
                                const valide = ok.includes(id);
                                return (
                                  <span key={id} title={`${membre?.nom ?? "?"}${valide ? " · a validé sa part" : " · pas encore validé"}`}
                                    style={{ position: "relative", width: 24, height: 24, borderRadius: "50%", background: membre ? getMemberDotColor(membre) : "var(--cream2)", border: "1.5px solid var(--ink)", display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 10, fontWeight: 900, opacity: valide ? 1 : 0.55 }}>
                                    {(membre?.nom ?? "?").slice(0, 1).toUpperCase()}
                                    {valide && <span style={{ position: "absolute", right: -5, bottom: -4, width: 14, height: 14, borderRadius: "50%", background: "var(--vert)", border: "1.5px solid var(--ink)", fontSize: 8, display: "flex", alignItems: "center", justifyContent: "center" }}>✓</span>}
                                  </span>
                                );
                              })}
                              <span style={{ fontSize: 11, fontWeight: 700, color: "rgba(0,0,0,0.5)" }}>{ok.length}/{m.assignes.length} validé{ok.length > 1 ? "s" : ""}</span>
                            </div>
                          );
                        })()}
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                          <span style={{ fontSize: 11, fontWeight: retard ? 800 : 600, color: retard ? "#b91c1c" : "rgba(0,0,0,0.45)" }}>
                            {m.deadline ? `${retard ? "⚠️ En retard · " : "Pour le "}${format(new Date(m.deadline + "T00:00:00"), "d MMM", { locale: fr })}` : "Sans échéance"}
                          </span>
                          <Link href={lienMission(m.id)} style={{ fontSize: 12, fontWeight: 800, color: "var(--ink)" }}>Ouvrir au Bureau →</Link>
                        </div>
                      </div>
                    );
                  })}
                  {alertes.map((alerte, idx) => {
                    const s = ALERTE_STYLES[alerte.type] ?? ALERTE_STYLES.info;
                    return (
                      <div key={alerte.id ?? `alerte-${idx}`} style={{ ...s.card, borderRadius: 10, padding: "12px 14px", display: "flex", flexDirection: "column", gap: 8, opacity: alerte.id != null && resolvingId === alerte.id ? 0 : 1, transition: "opacity 0.3s" }}>
                        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", flex: 1, minWidth: 0 }}>
                            <span className="pop-sticker" style={{ ...s.badge, border: "1.5px solid var(--ink)", fontSize: 10 }}>{s.icon} {s.label}</span>
                            {alerte.jeu_nom && <span style={{ fontSize: 12, fontWeight: 700, color: "rgba(0,0,0,0.5)" }}>{alerte.jeu_nom}</span>}
                          </div>
                          <button onClick={() => resoudreAlerte(alerte.id)} title="Marquer comme résolu"
                            style={{ width: 26, height: 26, display: "flex", alignItems: "center", justifyContent: "center", borderRadius: "50%", background: "var(--vert)", border: "2px solid var(--ink)", cursor: "pointer", fontSize: 13, flexShrink: 0, boxShadow: "1px 1px 0 var(--ink)" }}>✓</button>
                        </div>
                        <p style={{ fontWeight: 800, fontSize: 14, color: "var(--ink)", lineHeight: 1.3 }}>{alerte.titre}</p>
                        {alerte.description && <p style={{ fontSize: 12, color: "rgba(0,0,0,0.55)", lineHeight: 1.5 }}>{alerte.description}</p>}
                        <p style={{ fontSize: 11, color: "rgba(0,0,0,0.35)", fontWeight: 500 }}>{format(new Date(alerte.created_at), "d MMM yyyy", { locale: fr })}</p>
                      </div>
                    );
                  })}
                  {rotationAlertes.map(jeu => (
                    <div key={`rot-${jeu.id}`} style={{ background: "#fecaca", border: "2.5px solid var(--ink)", borderRadius: 10, padding: "12px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <span className="pop-sticker" style={{ background: "var(--rouge)", color: "var(--white)", border: "1.5px solid var(--ink)", fontSize: 10 }}>Rotation</span>
                        <span style={{ fontSize: 12, fontWeight: 700, color: "rgba(0,0,0,0.5)" }}>{jeu.nom}</span>
                      </div>
                      <p style={{ fontWeight: 800, fontSize: 14 }}>Nouveauté à sortir</p>
                      <p style={{ fontSize: 12, color: "rgba(0,0,0,0.55)" }}>Sortie le {jeu.date_sortie ? format(new Date(jeu.date_sortie), "d MMM yyyy", { locale: fr }) : ""}</p>
                    </div>
                  ))}
                  {rappels.map((r, idx) => {
                    const suffix = r.code_syracuse ? ` (${String(r.code_syracuse).slice(-4)})` : "";
                    return (
                      <div key={`rappel-${r.jeu_id}-${idx}`} style={{ background: "#fef9c3", border: "2.5px solid var(--ink)", borderRadius: 10, padding: "12px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
                        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 6, flex: 1, minWidth: 0, flexWrap: "wrap" }}>
                            <span className="pop-sticker" style={{ background: "var(--orange)", color: "var(--ink)", border: "1.5px solid var(--ink)", fontSize: 10 }}>Jeu</span>
                            <span style={{ fontSize: 12, fontWeight: 700, color: "rgba(0,0,0,0.5)" }}>{r.nom}{suffix}</span>
                          </div>
                          <button onClick={() => resolveRappel(r.jeu_id, r.texte)} title="Marquer comme traité"
                            style={{ width: 26, height: 26, display: "flex", alignItems: "center", justifyContent: "center", borderRadius: "50%", background: "var(--vert)", border: "2px solid var(--ink)", cursor: "pointer", fontSize: 13, flexShrink: 0, boxShadow: "1px 1px 0 var(--ink)" }}>✓</button>
                        </div>
                        <p style={{ fontWeight: 800, fontSize: 14 }}>{r.texte}</p>
                      </div>
                    );
                  })}
                </>
              )}
            </div>
          </section>
        </div>

        {/* Modules personnalisables */}
        {compte && (
          <div className="pop-sec-head" style={{ marginBottom: 0, marginTop: 4 }}>
            <span>Mes modules</span><div />
            <button onClick={() => setModalModules(true)} className="pop-btn pop-btn-outline" style={{ fontSize: 12, padding: "4px 12px", flexShrink: 0 }}>
              ⚙️ Personnaliser
            </button>
          </div>
        )}
        {compte && modules.length === 0 && (
          <p style={{ fontSize: 13, fontWeight: 600, color: "rgba(0,0,0,0.4)", textAlign: "center", padding: "10px 0" }}>
            Aucun module : clique sur « Personnaliser » pour en ajouter.
          </p>
        )}
        <ListeModules ids={modules} ctx={{ isMobile, connecte: !!compte, nouveautes, dateProchaineRotation }} />
      </div>

      {modalModules && (
        <ModalPersonnaliser actifs={modules} onFermer={() => setModalModules(false)} onEnregistrer={enregistrerModules} />
      )}

      {/* Modal alerte */}
      {isModalOpen && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.65)", zIndex: 80, display: "flex", alignItems: "center", justifyContent: "center", padding: "80px 16px 16px" }}
          onClick={e => { if (e.target === e.currentTarget) fermerModal(); }}>
          <div className="pop-card" style={{ width: "100%", maxWidth: 480, maxHeight: "calc(100dvh - 96px)", overflow: "auto" }}>
            <div style={{ background: "var(--ink)", padding: "14px 20px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <h3 className="bc" style={{ fontSize: 22, color: "var(--cream)", margin: 0 }}>Nouvelle alerte</h3>
              <button onClick={fermerModal} style={{ width: 28, height: 28, borderRadius: "50%", background: "rgba(255,255,255,0.12)", border: "none", cursor: "pointer", color: "var(--cream)", fontSize: 16, display: "flex", alignItems: "center", justifyContent: "center" }}>✕</button>
            </div>
            <div style={{ padding: "18px 20px", display: "flex", flexDirection: "column", gap: 16 }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <label style={{ fontSize: 11, fontWeight: 800, color: "rgba(0,0,0,0.4)", textTransform: "uppercase", letterSpacing: "0.07em" }}>Type</label>
                <div style={{ display: "flex", gap: 8 }}>
                  {(["urgent", "info", "jeu"] as const).map(t => {
                    const s = ALERTE_STYLES[t];
                    const isActive = form.type === t;
                    return (
                      <button key={t} onClick={() => setForm({ ...form, type: t })} className="pop-btn"
                        style={{ flex: 1, fontSize: 13, justifyContent: "center", ...(isActive ? { ...s.badge, ...s.card } : { background: "var(--cream2)", color: "rgba(0,0,0,0.4)" }) }}>
                        {s.icon} {s.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <label style={{ fontSize: 11, fontWeight: 800, color: "rgba(0,0,0,0.4)", textTransform: "uppercase", letterSpacing: "0.07em" }}>Titre *</label>
                <input type="text" value={form.titre} onChange={e => setForm({ ...form, titre: e.target.value })}
                  placeholder="Ex : Vérifier le contenu de Catan…" className="pop-input" style={{ width: "100%" }}
                  autoFocus onKeyDown={e => { if (e.key === "Enter" && form.titre.trim()) creerAlerte(); }} />
              </div>
              {form.type === "jeu" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <label style={{ fontSize: 11, fontWeight: 800, color: "rgba(0,0,0,0.4)", textTransform: "uppercase", letterSpacing: "0.07em" }}>Scanner EAN / code Syracuse</label>
                    <div style={{ display: "flex", gap: 8 }}>
                      <input type="text" value={scanCode} onChange={e => { setScanCode(e.target.value); setScanError(null); }}
                        onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); rechercherJeuParScan(scanCode); } }}
                        placeholder="Scannez ou tapez le code…" className="pop-input" style={{ flex: 1, minWidth: 0 }} />
                      <BoutonScan onScan={code => { setScanCode(code); setScanError(null); rechercherJeuParScan(code); }} />
                      <button onClick={() => rechercherJeuParScan(scanCode)} className="pop-btn pop-btn-dark" style={{ padding: "8px 14px" }}>🔍</button>
                    </div>
                    {scanError && <p style={{ fontSize: 13, fontWeight: 700, color: "var(--rouge)" }}>{scanError}</p>}
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <label style={{ fontSize: 11, fontWeight: 800, color: "rgba(0,0,0,0.4)", textTransform: "uppercase", letterSpacing: "0.07em" }}>Jeu concerné</label>
                    <input type="text" value={form.jeu_nom} onChange={e => setForm({ ...form, jeu_nom: e.target.value })}
                      placeholder="Nom du jeu (rempli par le scan)" className="pop-input" style={{ width: "100%" }} />
                  </div>
                </div>
              )}
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <label style={{ fontSize: 11, fontWeight: 800, color: "rgba(0,0,0,0.4)", textTransform: "uppercase", letterSpacing: "0.07em" }}>Description (optionnel)</label>
                <textarea value={form.description} onChange={e => setForm({ ...form, description: e.target.value })}
                  placeholder="Détails supplémentaires…" rows={3}
                  style={{ border: "2.5px solid var(--ink)", borderRadius: 8, padding: "9px 14px", fontFamily: "inherit", fontSize: 14, background: "var(--white)", outline: "none", resize: "vertical", width: "100%", boxSizing: "border-box" }} />
              </div>
              <div style={{ display: "flex", gap: 10 }}>
                <button onClick={fermerModal} className="pop-btn pop-btn-outline" style={{ flex: 1, minWidth: 0 }}>Annuler</button>
                <button onClick={creerAlerte} disabled={!form.titre.trim() || isSaving} className="pop-btn pop-btn-dark"
                  style={{ flex: 1, opacity: (!form.titre.trim() || isSaving) ? 0.4 : 1, cursor: (!form.titre.trim() || isSaving) ? "not-allowed" : "pointer" }}>
                  {isSaving ? "Création…" : "Créer l'alerte"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
