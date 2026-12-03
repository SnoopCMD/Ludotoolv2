"use client";
import { useState, useEffect, useMemo, useRef } from "react";
import Link from "next/link";
import NavBar from "../../components/NavBar";
import { useTempsReel } from "../../lib/temps-reel";
import { useIsMobile } from "../../lib/useIsMobile";
import { format, addMonths, subMonths, addWeeks, subWeeks, startOfWeek, endOfWeek, eachDayOfInterval, startOfMonth, endOfMonth, isSameMonth, isToday, subDays, setMonth, setYear, getISOWeek, getYear, addDays } from "date-fns";
import { fr } from "date-fns/locale";
import { useCouleurProfil } from "../../lib/useCouleurProfil";
import { construireCalendrierHTML, heureCourte, type JourCalendrier } from "../../lib/calendrierMensuel";

type AbsenceHS = { debut: string; fin: string; type: 'conge' | 'rtt' | 'recup' };

type MembreEquipe = {
  id: string;
  nom: string;
  role: string;
  heures_hebdo_base: number;
  groupe?: string;
  solde_conges?: number;
  solde_rtt?: number;
  solde_recup?: number;
  conges_pris_extra?: number;
  rtt_pris_extra?: number;
  recup_pris_extra?: number;
  absences_hs?: AbsenceHS[];
  horaires: any;
};
type Evenement = { id?: string; parent_id?: string; titre: string; type: string; date_debut: string; date_fin: string; heure_debut?: string; heure_fin?: string; membres: string[]; non_travaille?: number | boolean; provisoire?: number | boolean; };
/**
 * `room` : 'principale', ou l'id d'un bloc spécial (`planning_blocs`, 'jv' pour
 * les jeux vidéo). `bloc` garde le nom, l'icône, la couleur et l'effectif du
 * bloc au moment où le créneau a été posé : une semaine passée reste lisible
 * même si le modèle a changé ou disparu. `masque` : bloc retiré de cette
 * semaine-là (on le garde pour ne pas le recréer). `horsModele` : horaires
 * retouchés à la main, que le modèle ne doit plus écraser.
 */
type PlanningSlot = {
  id: string; dateKey: string; debut: string; fin: string; membreIds: string[]; room?: string;
  bloc?: { nom: string; icone: string | null; couleur: string | null; nb: number };
  masque?: boolean; horsModele?: boolean;
};
type CreneauBloc = { jour: number; debut: string; fin: string };
type BlocSpecial = {
  id: string; nom: string; icone: string | null; couleur: string | null; nb_personnes: number;
  repetition: 'hebdo' | 'semaineA' | 'semaineB' | 'ponctuel';
  date_debut: string | null; date_fin: string | null; creneaux: CreneauBloc[]; ordre: number;
  // Événement de l'agenda suivi (id, ou parent_id d'une série) : ses dates et horaires priment.
  evenement_id: string | null;
};
type Vacataire = { id: string; nom: string; couleur: string };
const VAC_COLORS = ['#fb923c', '#c084fc', '#f472b6', '#34d399', '#facc15'];

type SwapSession = {
  active: boolean;
  step: 1 | 2;
  selectedDates: string[];
  m1Id: string;
  m2Id: string;
};

const JOURS_SEMAINE = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const HEURES_GRILLE = [8, 10, 12, 14, 16, 18, 20, 22]; 
const HEURE_DEBUT = 7;
const HEURE_FIN = 24; 

/**
 * Fermeture exceptionnelle : la ludothèque est fermée au public (journée
 * entière, ou seulement sur ses horaires). Ce n'est pas une absence : les
 * horaires de l'équipe ne bougent pas. Ce n'est pas non plus du temps de
 * travail en plus, contrairement aux autres événements à horaires. Sur une
 * journée entière, le planning bloque le jour comme un férié.
 */
const FERMETURE = 'Fermeture exceptionnelle';
const estFermetureJournee = (e: { type: string; heure_debut?: string; heure_fin?: string }) =>
  e.type === FERMETURE && !(e.heure_debut && e.heure_fin);
/** Fermeture d'une journée entière cochée « non travaillée » : elle compte comme un jour férié. */
const estFermetureNonTravaillee = (e: Evenement) => estFermetureJournee(e) && !!Number(e.non_travaille);

/**
 * Glissement horaire : une personne travaille sur d'autres horaires ce jour-là
 * (« 10:15–19:15 au lieu de 09:00–18:00 »). Les horaires de l'événement
 * remplacent ses horaires du jour partout (présences, planning, calendrier
 * imprimable). Les heures attendues restent celles de sa semaine type : un
 * glissement plus long ou plus court apparaît en heures supp. ou en heures
 * en moins dans le décompte. Ce n'est ni une absence, ni du temps en plus.
 */
const GLISSEMENT = 'Glissement horaire';
/** Glissement qui concerne ce membre ce jour-là (le dernier posé l'emporte). */
const glissementDuJour = (evs: Evenement[] | undefined, membreId: string, dateKey: string) =>
  evs?.filter(e => e.type === GLISSEMENT && e.heure_debut && e.heure_fin && e.date_debut <= dateKey && e.date_fin >= dateKey
    && e.membres?.includes(membreId)).at(-1);
/** Événements qui ajoutent du temps de travail quand ils ont des horaires (ni absence, ni fermeture, ni glissement). */
const estTempsEnPlus = (type: string) => !ABSENCE_TYPES.includes(type) && type !== FERMETURE && type !== GLISSEMENT;

/**
 * Événement provisoire : une demande encore à valider. Il s'affiche hachuré
 * sur le calendrier mais ne compte nulle part : ni dans les horaires et les
 * présences, ni dans les heures et les soldes, ni dans le planning ou le
 * calendrier imprimable. Décoché, il devient un événement normal.
 */
const estProvisoire = (e: { provisoire?: number | boolean }) => !!Number(e.provisoire);

/**
 * Soirée jeux et demi-journées confirmées écrivent des horaires d'exception
 * sur les membres, jour par jour (soirée : toute l'équipe ; demi-journée : les
 * personnes concernées). Ces exceptions doivent suivre l'événement : quand il
 * est supprimé ou que ses dates changent, celles des jours qu'il ne couvre
 * plus sont retirées — sinon l'agenda montre des journées « fantômes »
 * (13:00–00:00 sur toute une semaine…).
 */
const posesDesExceptions = (e: Evenement) => !estProvisoire(e) && (e.type === 'Soirée Jeux' || e.type.startsWith('Demi-'));
const exceptionConcerne = (e: Evenement, membreId: string) => e.type === 'Soirée Jeux' || e.membres.includes(membreId);

function retirerExceptionsEvenements(
  equipe: MembreEquipe[], retires: Evenement[], restants: Evenement[],
): { equipe: MembreEquipe[]; modifies: string[] } {
  const aRetirer = retires.filter(posesDesExceptions);
  if (!aRetirer.length) return { equipe, modifies: [] };
  const idsRetires = new Set(aRetirer.map(e => e.id).filter(Boolean));
  const autres = restants.filter(e => posesDesExceptions(e) && !(e.id && idsRetires.has(e.id)));
  const modifies: string[] = [];
  const suivant = equipe.map(m => {
    const exceptions = m.horaires?.exceptions;
    if (!exceptions) return m;
    let copie: typeof exceptions | null = null;
    for (const ev of aRetirer) {
      if (!exceptionConcerne(ev, m.id) || !ev.date_debut || !ev.date_fin) continue;
      for (const d of eachDayOfInterval({ start: new Date(ev.date_debut + 'T12:00:00'), end: new Date(ev.date_fin + 'T12:00:00') })) {
        const dk = format(d, 'yyyy-MM-dd');
        const ex = (copie ?? exceptions)[dk];
        // Un échange d'horaires a sa propre logique : on n'y touche pas.
        if (!ex || ex.isSwap) continue;
        // Un autre événement qui pose encore une exception ce jour-là la garde.
        if (autres.some(o => o.date_debut <= dk && o.date_fin >= dk && exceptionConcerne(o, m.id))) continue;
        const c: typeof exceptions = copie ?? (copie = { ...exceptions });
        delete c[dk];
      }
    }
    if (!copie) return m;
    modifies.push(m.id);
    return { ...m, horaires: { ...m.horaires, exceptions: copie } };
  });
  return { equipe: suivant, modifies };
}
/** Hachures posées sur la couleur d'un événement provisoire. */
const styleProvisoire = (e: { provisoire?: number | boolean }): React.CSSProperties => estProvisoire(e)
  ? { backgroundImage: "repeating-linear-gradient(-45deg, rgba(255,255,255,0.75) 0 4px, transparent 4px 9px)", borderStyle: "dashed" }
  : {};
const BadgeProvisoire = () => (
  <span style={{ alignSelf: "flex-start", fontSize: 9, fontWeight: 900, textTransform: "uppercase", letterSpacing: "0.06em", background: "var(--white)", border: "1.5px dashed var(--ink)", borderRadius: 4, padding: "0 4px", lineHeight: 1.4 }}>⏳ Provisoire</span>
);

const ABSENCE_TYPES = ['Congé', 'Demi-Congé', 'RTT', 'Demi-RTT', 'Récupération', 'Demi-Récupération', 'Formation', 'Demi-Formation'];

const timeToMins = (t: string, isEnd: boolean = false) => {
  if (!t) return 0;
  let [h, m] = t.split(':').map(Number);
  if (isEnd && h === 0 && m === 0) h = 24;
  return h * 60 + m;
};

const minsToTimeStr = (mins: number) => {
  if (mins === 1440) return "00:00"; 
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
};

const PLANNING_START = 9;
const PLANNING_END = 20;
const PLANNING_HEURES = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
const planningTopPct = (t: string) =>
  Math.max(0, Math.min(100, (timeToMins(t) - PLANNING_START * 60) / ((PLANNING_END - PLANNING_START) * 60) * 100));
const planningHPct = (d: string, f: string) => planningTopPct(f) - planningTopPct(d);
const PLANNING_SLOTS_MAP: Record<number, string[]> = {
  2: ['09:30|11:30', '13:00|16:00', '16:00|18:00', '18:00|19:00'],
  3: ['10:00|13:00', '13:00|15:00', '15:00|17:00', '17:00|18:00'],
  4: ['13:00|15:00', '15:00|17:00', '17:00|19:00'],
  5: ['09:30|11:30', '13:00|16:00', '16:00|18:00', '18:00|20:00'],
  6: ['10:00|12:00', '12:00|13:00', '13:00|14:00', '14:00|18:00'],
};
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
function getJoursFeriesLocaux(year: number): Record<string, string> {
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

const getDefaultPlanningSlots = (days: Date[]): PlanningSlot[] => {
  const slots: PlanningSlot[] = [];
  days.forEach(jour => {
    const dow = jour.getDay();
    const dk = format(jour, 'yyyy-MM-dd');
    const ranges = PLANNING_SLOTS_MAP[dow];
    if (ranges) ranges.forEach(r => {
      const [d, f] = r.split('|');
      slots.push({ id: `${dk}-${d}`, dateKey: dk, debut: d, fin: f, membreIds: [], room: 'principale' });
    });
  });
  return slots;
};

// ─── Blocs spéciaux ────────────────────────────────────────────────────────────

/** Heures pleines : avant midi et après 15 h, une seule personne en salle ne suffit pas. */
const HEURES_PLEINES = { finMatin: 12 * 60, debutApresMidi: 15 * 60 };

/** Couleur de bloc en fond translucide (#rrggbb attendu, sinon le vert des jeux vidéo). */
const teinte = (couleur: string | null | undefined, alpha: number) => {
  const hex = /^#[0-9a-f]{6}$/i.test(couleur ?? '') ? couleur! : '#a8e063';
  return `${hex}${Math.round(alpha * 255).toString(16).padStart(2, '0')}`;
};

const estBloc = (s: PlanningSlot) => !!s.room && s.room !== 'principale';
const slotsVisibles = (slots: PlanningSlot[]) => slots.filter(s => !s.masque);

/** Les occurrences de l'événement (ou de la série) auquel un bloc est lié. */
const evenementsDuBloc = (b: BlocSpecial, evs: Evenement[]) =>
  b.evenement_id ? evs.filter(e => e.id === b.evenement_id || e.parent_id === b.evenement_id) : [];

/**
 * Le créneau d'un bloc ce jour-là, s'il y en a un. Lié à un événement : les
 * jours de l'événement, à ses horaires (ou à ceux du bloc s'il n'en a pas).
 * Sinon : sa répétition et sa période.
 */
function creneauDuBloc(b: BlocSpecial, dk: string, evs: Evenement[]): CreneauBloc | null {
  if (b.evenement_id) {
    const ev = evenementsDuBloc(b, evs).find(e => e.date_debut <= dk && e.date_fin >= dk);
    if (!ev) return null;
    const h = ev.heure_debut && ev.heure_fin ? { debut: ev.heure_debut, fin: ev.heure_fin } : b.creneaux[0];
    return h ? { jour: new Date(dk + 'T12:00:00').getDay(), debut: h.debut, fin: h.fin } : null;
  }
  if (b.date_debut && dk < b.date_debut) return null;
  if (b.repetition === 'ponctuel') { if (dk !== b.date_debut) return null; }
  else if (b.date_fin && dk > b.date_fin) return null;
  const d = new Date(dk + 'T12:00:00');
  const semaineA = getISOWeek(d) % 2 !== 0;
  if (b.repetition === 'semaineA' && !semaineA) return null;
  if (b.repetition === 'semaineB' && semaineA) return null;
  return b.creneaux.find(c => c.jour === d.getDay()) ?? null;
}

const instantaneBloc = (b: BlocSpecial) => ({ nom: b.nom, icone: b.icone, couleur: b.couleur, nb: b.nb_personnes });

/** Ce qu'on affiche d'un créneau de bloc : le modèle s'il existe encore, sinon ce que le créneau en a gardé. */
function infoBloc(s: PlanningSlot, blocs: BlocSpecial[]) {
  const b = blocs.find(x => x.id === s.room);
  if (b) return instantaneBloc(b);
  return s.bloc ?? { nom: s.room === 'jv' ? 'Jeux vidéo' : 'Bloc', icone: s.room === 'jv' ? '🎮' : '⭐', couleur: '#a8e063', nb: 1 };
}

/**
 * Aligne les créneaux de blocs d'une semaine sur les modèles : ajoute ceux qui
 * manquent, recale les horaires de ceux qu'on n'a pas retouchés, retire ceux
 * qui n'ont plus lieu d'être s'ils sont vides. Les créneaux remplis ne sont
 * jamais supprimés. `blocs` à null (pas encore chargés) : rien ne bouge.
 */
function fusionnerBlocs(slots: PlanningSlot[], days: Date[], blocs: BlocSpecial[] | null, evs: Evenement[]): PlanningSlot[] {
  if (!blocs) return slots;
  const jours = new Set(days.map(d => format(d, 'yyyy-MM-dd')));
  let change = false;
  const out: PlanningSlot[] = [];
  for (const s of slots) {
    if (!estBloc(s) || !jours.has(s.dateKey)) { out.push(s); continue; }
    const b = blocs.find(x => x.id === s.room);
    const c = b ? creneauDuBloc(b, s.dateKey, evs) : null;
    if (!c) {
      if (s.membreIds.length === 0) { change = true; continue; }
      out.push(s); continue;
    }
    const maj = { ...s, bloc: instantaneBloc(b!), ...(s.horsModele ? {} : { debut: c.debut, fin: c.fin }) };
    if (JSON.stringify(maj) !== JSON.stringify(s)) change = true;
    out.push(maj);
  }
  for (const dk of jours) {
    for (const b of blocs) {
      const c = creneauDuBloc(b, dk, evs);
      if (!c || out.some(s => s.dateKey === dk && s.room === b.id)) continue;
      out.push({ id: `${dk}-bloc-${b.id}`, dateKey: dk, debut: c.debut, fin: c.fin, membreIds: [], room: b.id, bloc: instantaneBloc(b) });
      change = true;
    }
  }
  return change ? out : slots;
}

/**
 * Colonnes de chaque créneau dans la journée : la salle principale à gauche,
 * puis un couloir par bloc qui le chevauche, dans l'ordre des modèles.
 */
function couloirs(daySlots: PlanningSlot[], blocs: BlocSpecial[]) {
  const ordre = (room: string) => room === 'principale' ? -1 : (blocs.find(b => b.id === room)?.ordre ?? 999);
  const res = new Map<string, { index: number; total: number }>();
  for (const s of daySlots) {
    const d = timeToMins(s.debut), f = timeToMins(s.fin, true);
    const rooms = [...new Set(daySlots
      .filter(o => timeToMins(o.debut) < f && timeToMins(o.fin, true) > d)
      .map(o => o.room ?? 'principale'))]
      .sort((a, b) => ordre(a) - ordre(b) || a.localeCompare(b));
    res.set(s.id, { index: rooms.indexOf(s.room ?? 'principale'), total: rooms.length });
  }
  return res;
}

/** Sous-effectif : seul en salle en heures pleines, ou moins que l'effectif d'un bloc. */
function sousEffectif(s: PlanningSlot, blocs: BlocSpecial[]): { requis: number; message: string } | null {
  const n = s.membreIds.length;
  if (estBloc(s)) {
    const requis = infoBloc(s, blocs).nb;
    return n < requis ? { requis, message: `${n}/${requis} pers.` } : null;
  }
  const pleines = timeToMins(s.debut) < HEURES_PLEINES.finMatin || timeToMins(s.fin, true) > HEURES_PLEINES.debutApresMidi;
  return pleines && n === 1 ? { requis: 2, message: 'Seul·e en heures pleines' } : null;
}

const soustraireHeures = (debutA: string, finA: string, debutB: string, finB: string) => {
  const startA = timeToMins(debutA);
  const endA = timeToMins(finA, true);
  const startB = timeToMins(debutB);
  const endB = timeToMins(finB, true);

  if (startB >= endA || endB <= startA) return [{ debut: debutA, fin: finA }];
  
  const res = [];
  if (startA < startB) res.push({ debut: debutA, fin: minsToTimeStr(startB) });
  if (endA > endB) res.push({ debut: minsToTimeStr(endB), fin: finA });
  return res;
};

const mergeIntervals = (intervals: {start: number, end: number}[]) => {
  const valid = intervals.filter(i => i.start < i.end);
  if (!valid.length) return [];
  valid.sort((a, b) => a.start - b.start);
  const merged = [valid[0]];
  for (let i = 1; i < valid.length; i++) {
    const current = valid[i];
    const last = merged[merged.length - 1];
    if (current.start <= last.end) {
      last.end = Math.max(last.end, current.end);
    } else {
      merged.push(current);
    }
  }
  return merged;
};

const getEventColor = (type: string): string => {
  if (type.includes('Formation')) return 'var(--turquoise)';
  if (type.includes('RTT')) return 'var(--vert)';
  if (type.includes('Congé') || type.includes('Récupération')) return 'var(--rose)';
  if (type === 'Réunion') return 'var(--bleu)';
  if (type === 'Animation') return 'var(--orange)';
  if (type === 'Soirée Jeux') return 'var(--purple)';
  if (type === 'Heures Exceptionnelles') return 'var(--yellow)';
  if (type === FERMETURE) return '#a3a3a3';
  if (type === GLISSEMENT) return '#c4b5fd';
  return 'var(--cream2)';
};

/** Pastille posée sur un bloc de présence : type d'absence, ou glissement. */
const etiquetteBadge = (type: string) => type === GLISSEMENT ? '↔ Décalé' : type.replace('Demi-', '½ ');

/** « même durée », « +1h15 », « −30 min » : écart de durée d'un glissement. */
const libelleEcart = (mins: number) => {
  if (!mins) return 'même durée';
  const a = Math.abs(mins), h = Math.floor(a / 60), m = a % 60;
  return `${mins > 0 ? '+' : '−'}${h ? `${h}h${m ? String(m).padStart(2, '0') : ''}` : `${m} min`}`;
};

const getEventStyle = (type: string, _isOverlay = false) => getEventColor(type);
const getEventDotColor = (type: string) => getEventColor(type);

const getEventIcon = (type: string) => {
  if (type.includes('Formation')) return '🎓';
  if (type.includes('Congé')) return '🏖️';
  if (type.includes('RTT')) return '🌴';
  if (type.includes('Récupération')) return '🛋️';
  if (type === 'Réunion') return '💬';
  if (type === 'Animation') return '🎪';
  if (type === 'Soirée Jeux') return '🌙';
  if (type === 'Heures Exceptionnelles') return '⭐';
  if (type === FERMETURE) return '🔒';
  if (type === GLISSEMENT) return '↔️';
  return '📌';
};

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

function isJourTravaille(membre: MembreEquipe, dateStr: string, feries: Record<string, string>): boolean {
  if (feries[dateStr]) return false;
  const d = new Date(dateStr + 'T12:00:00');
  const nomJour = format(d, 'EEEE', { locale: fr }).toLowerCase();
  const typeSemaine = getISOWeek(d) % 2 !== 0 ? 'semaineA' : 'semaineB';
  const h = membre.horaires?.[typeSemaine]?.[nomJour];
  return !!(h && h.debut && h.fin);
}

function compterJoursTravailles(debut: string, fin: string, membre: MembreEquipe, feries: Record<string, string>): number {
  try {
    const days = eachDayOfInterval({ start: new Date(debut + 'T12:00:00'), end: new Date(fin + 'T12:00:00') });
    return days.filter(d => isJourTravaille(membre, format(d, 'yyyy-MM-dd'), feries)).length;
  } catch { return 0; }
}

/**
 * Horaires du membre ce jour-là : exception (échange, soirée…) sinon semaine
 * type. Avec `evs`, un glissement horaire du jour remplace l'un comme l'autre
 * (la pause du jour est gardée) ; `glissement` garde alors les horaires
 * d'origine (null si le membre ne travaillait pas ce jour-là).
 */
const getHoraireForDay = (membre: MembreEquipe, dateKey: string, nomJour: string, typeSemaine: string, evs?: Evenement[]) => {
  const base = horaireDeBase(membre, dateKey, nomJour, typeSemaine);
  const g = glissementDuJour(evs, membre.id, dateKey);
  if (!g) return base;
  const duree = timeToMins(g.heure_fin!, true) - timeToMins(g.heure_debut!);
  return {
    ...(base ?? {}), debut: g.heure_debut!, fin: g.heure_fin!,
    pause: base ? base.pause : (duree > 6 * 60 ? 1 : 0), isSwap: base?.isSwap ?? false,
    glissement: { debut: base?.debut ?? null, fin: base?.fin ?? null, evId: g.id },
  };
};

const horaireDeBase = (membre: MembreEquipe, dateKey: string, nomJour: string, typeSemaine: string) => {
  if (membre.horaires?.exceptions?.[dateKey]) {
    const ex = membre.horaires.exceptions[dateKey];
    if (!ex.debut || !ex.fin) return null; 
    return { ...ex, pause: ex.pause !== undefined ? ex.pause : 1, isSwap: ex.isSwap };
  }
  const h = membre.horaires?.[typeSemaine]?.[nomJour];
  if (h && h.debut && h.fin) {
    return { ...h, pause: h.pause !== undefined ? h.pause : 1, isSwap: false };
  }
  return null;
};

const getDailyMinutes = (membre: MembreEquipe, dateKey: string, nomJour: string, typeSemaine: string, evsDuJour: Evenement[], isFerie: boolean) => {
  let expected = 0;
  let actual = 0;
  let amplitude = 0;
  let hasSwap = false;

  if (!isFerie) {
    const hBase = membre.horaires?.[typeSemaine]?.[nomJour];
    if (hBase && hBase.debut && hBase.fin) {
      expected = (timeToMins(hBase.fin, true) - timeToMins(hBase.debut)) - (Number(hBase.pause ?? 1) * 60);
    }
  }

  let pauseDuJour = 0;
  const intervals: {start: number, end: number}[] = [];
  
  const evsAbsence = evsDuJour.filter(e => ABSENCE_TYPES.includes(e.type) && (!e.membres.length || e.membres.includes(membre.id)));
  const evsExtra = evsDuJour.filter(e => estTempsEnPlus(e.type) && (!e.membres.length || e.membres.includes(membre.id)) && e.heure_debut && e.heure_fin);

  if (!isFerie) {
    const hDraft = getHoraireForDay(membre, dateKey, nomJour, typeSemaine, evsDuJour);
    if (hDraft && hDraft.debut && hDraft.fin) {
       if (hDraft.isSwap) hasSwap = true;
       pauseDuJour = Number(hDraft.pause ?? 1) * 60;
       
       const isFullyAbsent = evsAbsence.some(a => !a.type.startsWith('Demi-') && (!a.heure_debut || !a.heure_fin));
       
       if (!isFullyAbsent) {
           let segments = [{ debut: hDraft.debut, fin: hDraft.fin }];
           evsAbsence.forEach(ev => {
             if (ev.heure_debut && ev.heure_fin) {
               const newSegments: any[] = [];
               segments.forEach(seg => newSegments.push(...soustraireHeures(seg.debut, seg.fin, ev.heure_debut!, ev.heure_fin!)));
               segments = newSegments;
             }
           });
           
           segments.forEach(seg => {
             intervals.push({ start: timeToMins(seg.debut), end: timeToMins(seg.fin, true) });
           });
       }
    }
  }

  evsExtra.forEach(ext => {
     intervals.push({ start: timeToMins(ext.heure_debut!), end: timeToMins(ext.heure_fin!, true) });
  });

  const merged = mergeIntervals(intervals);

  merged.forEach(inter => {
      actual += (inter.end - inter.start);
  });

  if (merged.length > 0) {
      const minStart = merged[0].start;
      const maxEnd = merged[merged.length - 1].end;
      actual = Math.max(0, actual - pauseDuJour);
      amplitude = Math.max(0, (maxEnd - minStart) - pauseDuJour);
  }

  if (evsAbsence.length > 0 && actual < expected) {
      actual = expected;
  }

  return { expected: Math.max(0, expected), actual: Math.max(0, actual), amplitude: Math.max(0, amplitude), hasSwap };
};

// ─── Gestion des blocs spéciaux ───────────────────────────────────────────────

const JOURS_BLOCS = [
  { jour: 2, label: 'Mar' }, { jour: 3, label: 'Mer' }, { jour: 4, label: 'Jeu' }, { jour: 5, label: 'Ven' }, { jour: 6, label: 'Sam' },
];
const REPETITIONS_BLOC: { v: BlocSpecial['repetition']; label: string }[] = [
  { v: 'hebdo', label: 'Chaque semaine' },
  { v: 'semaineA', label: 'Semaines A' },
  { v: 'semaineB', label: 'Semaines B' },
  { v: 'ponctuel', label: 'Une seule date' },
];

const dateCourteBloc = (d: string) => format(new Date(d + 'T12:00:00'), 'EEE d MMM', { locale: fr });
const datesEvenement = (e: Evenement) =>
  `${dateCourteBloc(e.date_debut)}${e.date_fin !== e.date_debut ? ` → ${dateCourteBloc(e.date_fin)}` : ''}${e.heure_debut && e.heure_fin ? ` · ${e.heure_debut}–${e.heure_fin}` : ''}`;

/**
 * Événements de l'agenda auxquels lier un bloc : ni absences ni heures
 * exceptionnelles, en cours ou à venir. Une série n'apparaît qu'une fois
 * (clé = son parent_id), avec sa prochaine date.
 */
function evenementsLiables(evs: Evenement[], dejaLie: string | null | undefined) {
  const auj = format(new Date(), 'yyyy-MM-dd');
  const parCle = new Map<string, { cle: string; ev: Evenement; nb: number }>();
  for (const e of [...evs].sort((a, b) => a.date_debut.localeCompare(b.date_debut))) {
    if (ABSENCE_TYPES.includes(e.type) || e.type === 'Heures Exceptionnelles' || e.type === FERMETURE || e.type === GLISSEMENT) continue;
    const cle = e.parent_id || e.id;
    if (!cle || (e.date_fin < auj && cle !== dejaLie)) continue;
    const deja = parCle.get(cle);
    if (deja) deja.nb++; else parCle.set(cle, { cle, ev: e, nb: 1 });
  }
  return [...parCle.values()];
}

function describeRepetition(b: BlocSpecial, evs: Evenement[]) {
  if (b.evenement_id) {
    const lies = evenementsDuBloc(b, evs).sort((x, y) => x.date_debut.localeCompare(y.date_debut));
    if (!lies.length) return '⚠ événement lié introuvable (supprimé de l’agenda ?)';
    const auj = format(new Date(), 'yyyy-MM-dd');
    const prochain = lies.find(e => e.date_fin >= auj) ?? lies[lies.length - 1];
    return `🔗 ${prochain.titre || prochain.type} · ${datesEvenement(prochain)}${lies.length > 1 ? ` (série, ${lies.length} dates)` : ''}`;
  }
  if (b.repetition === 'ponctuel') return b.date_debut ? `le ${format(new Date(b.date_debut + 'T12:00:00'), 'EEEE d MMMM', { locale: fr })}` : 'date à fixer';
  const jours = JOURS_BLOCS.filter(j => b.creneaux.some(c => c.jour === j.jour)).map(j => j.label.toLowerCase()).join(', ');
  const rythme = REPETITIONS_BLOC.find(r => r.v === b.repetition)?.label.toLowerCase();
  const periode = b.date_debut || b.date_fin
    ? ` · ${b.date_debut ? `du ${format(new Date(b.date_debut + 'T12:00:00'), 'd MMM', { locale: fr })}` : ''}${b.date_fin ? ` au ${format(new Date(b.date_fin + 'T12:00:00'), 'd MMM yyyy', { locale: fr })}` : ''}`
    : '';
  return `${rythme} · ${jours || 'aucun jour'}${periode}`;
}

function GestionBlocs({ blocs, evenements, onFermer, onMaj }: { blocs: BlocSpecial[]; evenements: Evenement[]; onFermer: () => void; onMaj: () => void }) {
  const [edite, setEdite] = useState<Partial<BlocSpecial> | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const maj = (c: Partial<BlocSpecial>) => setEdite(p => ({ ...p, ...c }));
  const semaineCourante = getISOWeek(new Date()) % 2 !== 0 ? 'A' : 'B';

  const creneaux = edite?.creneaux ?? [];
  const jourDate = edite?.date_debut ? new Date(edite.date_debut + 'T12:00:00').getDay() : null;
  const basculerJour = (jour: number) => {
    const existe = creneaux.find(c => c.jour === jour);
    const modele = creneaux[0] ?? { debut: '14:00', fin: '17:00' };
    maj({ creneaux: existe ? creneaux.filter(c => c.jour !== jour) : [...creneaux, { jour, debut: modele.debut, fin: modele.fin }].sort((a, b) => a.jour - b.jour) });
  };
  const majCreneau = (jour: number, c: Partial<CreneauBloc>) => maj({ creneaux: creneaux.map(x => x.jour === jour ? { ...x, ...c } : x) });

  // Date unique : un seul créneau, celui du jour de la date choisie.
  const ponctuel = edite?.repetition === 'ponctuel';
  const horairePonctuel = creneaux[0] ?? { debut: '14:00', fin: '17:00' };
  // Lié à un événement : ses dates font foi ; ses horaires aussi, s'il en a.
  const lies = edite?.evenement_id ? evenementsDuBloc(edite as BlocSpecial, evenements).sort((a, b) => a.date_debut.localeCompare(b.date_debut)) : [];
  const lieAvecHoraires = lies.length > 0 && lies.every(e => e.heure_debut && e.heure_fin);
  const valide = !!edite?.nom?.trim() && (
    edite.evenement_id ? (lieAvecHoraires || horairePonctuel.debut < horairePonctuel.fin)
    : ponctuel ? !!edite.date_debut && horairePonctuel.debut < horairePonctuel.fin
    : creneaux.length > 0 && creneaux.every(c => c.debut < c.fin));
  const liables = evenementsLiables(evenements, edite?.evenement_id);

  const lier = (cle: string) => {
    if (!cle) { maj({ evenement_id: null, creneaux: [] }); return; }
    const ev = liables.find(l => l.cle === cle)?.ev;
    if (!ev) return;
    const icones: Record<string, string> = { 'Animation': '🎪', 'Soirée Jeux': '🌙', 'Réunion': '💬' };
    maj({
      evenement_id: cle,
      nom: edite?.nom?.trim() ? edite.nom : (ev.titre || ev.type),
      icone: icones[ev.type] ?? edite?.icone ?? '⭐',
      // Horaires de repli, utilisés seulement si l'événement n'en a pas.
      creneaux: [{ jour: -1, debut: ev.heure_debut || '14:00', fin: ev.heure_fin || '17:00' }],
    });
  };

  const enregistrer = async () => {
    if (!edite || !valide || envoi) return;
    setEnvoi(true);
    const commun = {
      nom: edite.nom!.trim(), icone: edite.icone || null, couleur: edite.couleur || '#a8e063',
      nb_personnes: edite.nb_personnes ?? 1,
      ordre: edite.ordre ?? (blocs.length ? Math.max(...blocs.map(b => b.ordre)) + 1 : 0),
    };
    const corps = edite.evenement_id
      ? { ...commun, evenement_id: edite.evenement_id, repetition: 'hebdo', date_debut: null, date_fin: null,
          creneaux: [{ jour: -1, debut: horairePonctuel.debut, fin: horairePonctuel.fin }] }
      : { ...commun, evenement_id: null, repetition: edite.repetition ?? 'hebdo',
          date_debut: edite.date_debut || null, date_fin: ponctuel ? edite.date_debut : (edite.date_fin || null),
          creneaux: ponctuel ? [{ jour: jourDate!, debut: horairePonctuel.debut, fin: horairePonctuel.fin }] : creneaux };
    const r = await fetch(edite.id ? `/api/planning-blocs/${edite.id}` : '/api/planning-blocs', {
      method: edite.id ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps),
    }).catch(() => null);
    setEnvoi(false);
    if (!r?.ok) { alert("Impossible d'enregistrer le bloc."); return; }
    setEdite(null);
    onMaj();
  };

  const supprimer = async (b: BlocSpecial) => {
    if (!confirm(`Supprimer le bloc « ${b.nom} » ?\n\nIl disparaît des semaines en cours et à venir là où personne n'y est placé ; les créneaux déjà remplis restent.`)) return;
    await fetch(`/api/planning-blocs/${b.id}`, { method: 'DELETE' }).catch(() => null);
    setEdite(null);
    onMaj();
  };

  const etiquette: React.CSSProperties = { fontSize: 10, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.06em", color: "rgba(0,0,0,0.45)", display: "block", marginBottom: 4 };
  const choix = (actif: boolean): React.CSSProperties => ({
    fontFamily: "inherit", cursor: "pointer", fontSize: 12, fontWeight: actif ? 900 : 600, padding: "5px 10px", borderRadius: 6,
    background: actif ? "var(--yellow)" : "var(--white)", border: actif ? "2px solid var(--ink)" : "2px solid rgba(0,0,0,0.15)",
  });

  return (
    <div onMouseDown={e => { if (e.target === e.currentTarget) onFermer(); }}
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 10000, display: "flex", justifyContent: "center", alignItems: "flex-start", padding: "max(4vh, 12px) 12px", overflowY: "auto" }}>
      <div className="pop-card" style={{ width: "100%", maxWidth: 620, background: "var(--cream)", padding: 0, overflow: "hidden" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 18px", background: "var(--ink)", color: "var(--white)" }}>
          <h2 className="bc" style={{ margin: 0, fontSize: 22, flex: 1 }}>Blocs spéciaux</h2>
          <button onClick={onFermer} aria-label="Fermer" style={{ width: 30, height: 30, borderRadius: "50%", background: "rgba(255,255,255,0.12)", border: "none", cursor: "pointer", color: "var(--white)", fontSize: 15 }}>✕</button>
        </div>
        <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 12 }}>
          {!edite && (
            <>
              <div style={{ fontSize: 13, color: "rgba(0,0,0,0.6)" }}>
                Ils se placent à côté de la salle principale dans le planning des semaines concernées, avec l’effectif attendu. Modifier un bloc met à jour les semaines en cours et à venir, pas les semaines passées.
              </div>
              {blocs.map(b => (
                <div key={b.id} className="pop-card" style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", background: "var(--white)" }}>
                  <span style={{ width: 34, height: 34, borderRadius: 8, background: teinte(b.couleur, 0.6), border: "2px solid var(--ink)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 18, flexShrink: 0 }}>{b.icone ?? '⭐'}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 800, fontSize: 15 }}>{b.nom} <span style={{ fontWeight: 600, fontSize: 12, color: "rgba(0,0,0,0.5)" }}>· 👥 {b.nb_personnes}</span></div>
                    <div style={{ fontSize: 12, color: "rgba(0,0,0,0.55)" }}>{describeRepetition(b, evenements)}</div>
                  </div>
                  <button className="pop-btn pop-btn-outline" style={{ fontSize: 12, padding: "5px 10px" }} onClick={() => setEdite(b)}>Modifier</button>
                </div>
              ))}
              {blocs.length === 0 && <div style={{ fontSize: 13, opacity: 0.6, textAlign: "center", padding: 12 }}>Aucun bloc spécial.</div>}
              <button className="pop-btn pop-btn-dark" style={{ alignSelf: "flex-start" }}
                onClick={() => setEdite({ nom: '', icone: '🎪', couleur: '#fb923c', nb_personnes: 2, repetition: 'hebdo', creneaux: [], date_debut: null, date_fin: null, evenement_id: null })}>
                + Nouveau bloc
              </button>
            </>
          )}

          {edite && (
            <>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 70px 70px", gap: 10 }}>
                <div>
                  <label style={etiquette}>Nom</label>
                  <input autoFocus value={edite.nom ?? ''} onChange={e => maj({ nom: e.target.value })} placeholder="Ex. : Animation jeux géants" className="pop-input" style={{ width: "100%" }} />
                </div>
                <div>
                  <label style={etiquette}>Icône</label>
                  <input value={edite.icone ?? ''} onChange={e => maj({ icone: e.target.value })} maxLength={4} className="pop-input" style={{ width: "100%", textAlign: "center", fontSize: 18 }} />
                </div>
                <div>
                  <label style={etiquette}>Couleur</label>
                  <input type="color" value={edite.couleur ?? '#a8e063'} onChange={e => maj({ couleur: e.target.value })} style={{ width: "100%", height: 38, border: "2px solid var(--ink)", borderRadius: 6, padding: 2, background: "var(--white)", cursor: "pointer" }} />
                </div>
              </div>
              <div>
                <label style={etiquette}>Événement de l’agenda (facultatif)</label>
                <select value={edite.evenement_id ?? ''} onChange={e => lier(e.target.value)} className="pop-input" style={{ width: "100%" }}>
                  <option value="">— Aucun : le bloc suit sa propre répétition —</option>
                  {liables.map(({ cle, ev, nb }) => (
                    <option key={cle} value={cle}>
                      {getEventIcon(ev.type)} {ev.titre || ev.type} — {datesEvenement(ev)}{nb > 1 ? ` (série, ${nb} dates)` : ''}
                    </option>
                  ))}
                  {edite.evenement_id && !liables.some(l => l.cle === edite.evenement_id) && <option value={edite.evenement_id}>⚠ Événement introuvable</option>}
                </select>
              </div>
              <div>
                <label style={etiquette}>Personnes nécessaires</label>
                <div style={{ display: "flex", gap: 6 }}>
                  {[1, 2, 3, 4, 5].map(n => <button key={n} type="button" style={choix(edite.nb_personnes === n)} onClick={() => maj({ nb_personnes: n })}>{n}</button>)}
                </div>
              </div>
              {edite.evenement_id ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 10, padding: "10px 12px", borderRadius: 8, border: "2px dashed var(--ink)", background: "var(--white)" }}>
                  <div style={{ fontSize: 13 }}>
                    <b>🔗 Suit l’événement de l’agenda.</b> Le bloc apparaît dans le planning aux dates de l’événement, et le suit s’il est déplacé.
                  </div>
                  {lies.length > 0 ? (
                    <div style={{ fontSize: 13, display: "flex", flexDirection: "column", gap: 2 }}>
                      {lies.slice(0, 6).map(e => <span key={e.id}>• {datesEvenement(e)}</span>)}
                      {lies.length > 6 && <span style={{ opacity: 0.6 }}>… et {lies.length - 6} autres dates</span>}
                    </div>
                  ) : <div style={{ fontSize: 12, color: "#b91c1c", fontWeight: 700 }}>Cet événement n’est plus dans l’agenda : le bloc n’apparaîtra nulle part.</div>}
                  {!lieAvecHoraires && (
                    <div>
                      <label style={etiquette}>Horaires du bloc (l’événement n’en a pas)</label>
                      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                        <input type="time" step={1800} value={horairePonctuel.debut} onChange={e => maj({ creneaux: [{ jour: -1, debut: e.target.value, fin: horairePonctuel.fin }] })} className="pop-input" style={{ width: 120 }} />
                        <span style={{ fontWeight: 700 }}>→</span>
                        <input type="time" step={1800} value={horairePonctuel.fin} onChange={e => maj({ creneaux: [{ jour: -1, debut: horairePonctuel.debut, fin: e.target.value }] })} className="pop-input" style={{ width: 120 }} />
                      </div>
                    </div>
                  )}
                </div>
              ) : <>
              <div>
                <label style={etiquette}>Répétition <span style={{ textTransform: "none", fontWeight: 600 }}>(cette semaine : {semaineCourante})</span></label>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {REPETITIONS_BLOC.map(r => <button key={r.v} type="button" style={choix(edite.repetition === r.v)} onClick={() => maj({ repetition: r.v })}>{r.label}</button>)}
                </div>
              </div>

              {ponctuel ? (
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
                  <div>
                    <label style={etiquette}>Date</label>
                    <input type="date" value={edite.date_debut ?? ''} onChange={e => maj({ date_debut: e.target.value || null })} className="pop-input" style={{ width: "100%" }} />
                  </div>
                  <div>
                    <label style={etiquette}>De</label>
                    <input type="time" step={1800} value={horairePonctuel.debut} onChange={e => maj({ creneaux: [{ jour: jourDate ?? 0, debut: e.target.value, fin: horairePonctuel.fin }] })} className="pop-input" style={{ width: "100%" }} />
                  </div>
                  <div>
                    <label style={etiquette}>À</label>
                    <input type="time" step={1800} value={horairePonctuel.fin} onChange={e => maj({ creneaux: [{ jour: jourDate ?? 0, debut: horairePonctuel.debut, fin: e.target.value }] })} className="pop-input" style={{ width: "100%" }} />
                  </div>
                  {jourDate !== null && !JOURS_BLOCS.some(j => j.jour === jourDate) && (
                    <div style={{ gridColumn: "1 / -1", fontSize: 12, color: "#b91c1c", fontWeight: 700 }}>Le planning n’affiche que du mardi au samedi : ce bloc n’y apparaîtra pas.</div>
                  )}
                </div>
              ) : (
                <>
                  <div>
                    <label style={etiquette}>Jours et horaires</label>
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      {JOURS_BLOCS.map(j => {
                        const c = creneaux.find(x => x.jour === j.jour);
                        return (
                          <div key={j.jour} style={{ display: "flex", gap: 8, alignItems: "center" }}>
                            <button type="button" style={{ ...choix(!!c), width: 56 }} onClick={() => basculerJour(j.jour)}>{j.label}</button>
                            {c ? <>
                              <input type="time" step={1800} value={c.debut} onChange={e => majCreneau(j.jour, { debut: e.target.value })} className="pop-input" style={{ width: 110 }} />
                              <span style={{ fontWeight: 700 }}>→</span>
                              <input type="time" step={1800} value={c.fin} onChange={e => majCreneau(j.jour, { fin: e.target.value })} className="pop-input" style={{ width: 110 }} />
                              {c.debut >= c.fin && <span style={{ fontSize: 11, color: "#b91c1c", fontWeight: 700 }}>horaires inversés</span>}
                            </> : <span style={{ fontSize: 12, color: "rgba(0,0,0,0.35)" }}>—</span>}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                    <div>
                      <label style={etiquette}>À partir du (facultatif)</label>
                      <input type="date" value={edite.date_debut ?? ''} onChange={e => maj({ date_debut: e.target.value || null })} className="pop-input" style={{ width: "100%" }} />
                    </div>
                    <div>
                      <label style={etiquette}>Jusqu’au (facultatif)</label>
                      <input type="date" min={edite.date_debut ?? undefined} value={edite.date_fin ?? ''} onChange={e => maj({ date_fin: e.target.value || null })} className="pop-input" style={{ width: "100%" }} />
                    </div>
                  </div>
                </>
              )}
              </>}

              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 4 }}>
                {edite.id && <button className="pop-btn pop-btn-outline" style={{ color: "#b91c1c", marginRight: "auto" }} onClick={() => supprimer(edite as BlocSpecial)}>Supprimer</button>}
                <span style={{ flex: edite.id ? 0 : 1 }} />
                <button className="pop-btn pop-btn-outline" onClick={() => setEdite(null)}>Annuler</button>
                <button className="pop-btn pop-btn-dark" disabled={!valide || envoi} onClick={enregistrer}>{envoi ? '…' : 'Enregistrer'}</button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Planning : horaires de travail et heures supplémentaires ─────────────────

type Plage = { debut: number; fin: number };

/**
 * Les heures supp. posées depuis le planning sont des « Heures Exceptionnelles »
 * de l'agenda dont l'identifiant dérive du créneau : on les retrouve pour les
 * mettre à jour quand le créneau change, sans table de liaison.
 */
const prefixeHS = (slotId: string) => `hs-${slotId}-`;

/**
 * Plages où le membre travaille ce jour-là, en minutes : son horaire (échanges
 * compris), moins ses absences à l'heure, plus les événements à horaires où il
 * figure (heures exceptionnelles, soirées…), comme dans le décompte des heures.
 * Les heures supp. du créneau `slotIgnore` sont exclues : c'est ce créneau
 * qu'on évalue.
 */
function plagesTravail(m: MembreEquipe, dk: string, evs: Evenement[], slotIgnore?: string): Plage[] {
  const d = new Date(dk + 'T12:00:00');
  const nomJour = format(d, 'EEEE', { locale: fr }).toLowerCase();
  const typeSemaine = getISOWeek(d) % 2 !== 0 ? 'semaineA' : 'semaineB';
  const concerne = (e: Evenement) => e.date_debut <= dk && e.date_fin >= dk && (!e.membres?.length || e.membres.includes(m.id));
  const intervals: { start: number; end: number }[] = [];
  const h = getHoraireForDay(m, dk, nomJour, typeSemaine, evs);
  if (h) {
    let segments = [{ debut: h.debut as string, fin: h.fin as string }];
    evs.filter(e => ABSENCE_TYPES.includes(e.type) && concerne(e) && e.heure_debut && e.heure_fin).forEach(a => {
      segments = segments.flatMap(s => soustraireHeures(s.debut, s.fin, a.heure_debut!, a.heure_fin!));
    });
    segments.forEach(s => intervals.push({ start: timeToMins(s.debut), end: timeToMins(s.fin, true) }));
  }
  evs.filter(e => estTempsEnPlus(e.type) && concerne(e) && e.heure_debut && e.heure_fin
    && !(slotIgnore && e.id?.startsWith(prefixeHS(slotIgnore))))
    .forEach(e => intervals.push({ start: timeToMins(e.heure_debut!), end: timeToMins(e.heure_fin!, true) }));
  return mergeIntervals(intervals).map(i => ({ debut: i.start, fin: i.end }));
}

/**
 * Absence qui empêche de placer le membre sur [debut, fin] ce jour-là. Une
 * absence à l'heure (demi-journée, récup…) ne bloque que ses horaires ; sans
 * horaires, elle bloque la journée entière.
 */
function absenceBloquante(evs: Evenement[], membreId: string, dk: string, debut?: string, fin?: string): boolean {
  return evs.some(ev => {
    if (!ABSENCE_TYPES.includes(ev.type)) return false;
    if (!(ev.date_debut <= dk && ev.date_fin >= dk)) return false;
    if (ev.membres?.length && !ev.membres.includes(membreId)) return false;
    if (!ev.heure_debut || !ev.heure_fin) return true;
    if (!debut || !fin) return false;
    return timeToMins(ev.heure_debut) < timeToMins(fin, true) && timeToMins(ev.heure_fin, true) > timeToMins(debut);
  });
}

/** Ce qui, dans [debut, fin], tombe hors des plages données. */
function horsPlages(plages: Plage[], debut: number, fin: number): Plage[] {
  const out: Plage[] = [];
  let curseur = debut;
  for (const p of plages) {
    if (p.fin <= curseur) continue;
    if (p.debut >= fin) break;
    if (p.debut > curseur) out.push({ debut: curseur, fin: p.debut });
    curseur = Math.max(curseur, p.fin);
  }
  if (curseur < fin) out.push({ debut: curseur, fin });
  return out;
}

/** Heures supp. qu'un créneau impose à chacun de ses membres de l'équipe. */
function heuresSuppDuCreneau(slot: PlanningSlot, equipe: MembreEquipe[], evs: Evenement[]) {
  return slot.membreIds.flatMap(mid => {
    const m = equipe.find(e => e.id === mid);
    if (!m) return []; // vacataire : pas d'horaires
    const hors = horsPlages(plagesTravail(m, slot.dateKey, evs, slot.id), timeToMins(slot.debut), timeToMins(slot.fin, true));
    return hors.length ? [{ membre: m, plages: hors }] : [];
  });
}

const dureePlages = (plages: Plage[]) => plages.reduce((t, p) => t + p.fin - p.debut, 0);
const formatDuree = (mins: number) => `${Math.floor(mins / 60)} h${mins % 60 ? String(mins % 60).padStart(2, '0') : ''}`;

export default function AgendaPage() {
  const isMobile = useIsMobile();
  const [vue, setVue] = useState<"Mois" | "Semaine">("Mois");
  const [dateActuelle, setDateActuelle] = useState(new Date());
  // Fériés officiels (API), puis `joursFeries` = ces fériés + les fermetures non travaillées, plus bas.
  const [joursFeriesOfficiels, setJoursFeries] = useState<Record<string, string>>({});
  const [vacances, setVacances] = useState<Record<string, string[]>>({});
  
  const [showSettings, setShowSettings] = useState(false);
  const [couleurs, setCouleurs] = useState({
    accent: '#baff29', equipeA: '#FD495B', equipeB: '#5BE0FB', swap: '#a855f7', zoneA: '#FF7A00', zoneB: '#1D6BFF', zoneC: '#8A2BE2'
  });

useEffect(() => {
    console.log("URL SUPABASE UTILISÉE :", process.env.NEXT_PUBLIC_SUPABASE_URL);
  }, []);

  useEffect(() => {
    const saved = localStorage.getItem('agenda_couleurs');
    if (saved) try {
      const parsed = JSON.parse(saved);
      // Les anciennes couleurs de vacances étaient trop pastel : on les réinitialise une fois.
      if (!localStorage.getItem('agenda_zones_vives')) {
        delete parsed.zoneA; delete parsed.zoneB; delete parsed.zoneC;
        localStorage.setItem('agenda_zones_vives', '1');
      }
      setCouleurs(c => ({...c, ...parsed}));
    } catch(e) {}
  }, []);
  useEffect(() => { localStorage.setItem('agenda_couleurs', JSON.stringify(couleurs)); }, [couleurs]);

  const ZONES_DEF = [
    { zone: 'Zone A', lettre: 'A', key: 'zoneA' as const },
    { zone: 'Zone B', lettre: 'B', key: 'zoneB' as const },
    { zone: 'Zone C', lettre: 'C', key: 'zoneC' as const },
  ];

  const texteSurCouleur = (hex: string) => {
    const h = (hex || '').replace('#', '');
    if (h.length !== 6) return '#0d0d0d';
    const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return lum > 0.55 ? '#0d0d0d' : '#ffffff';
  };

  const VacancePastilles = ({ zones, size = 17, style }: { zones: string[]; size?: number; style?: React.CSSProperties }) => {
    const actives = ZONES_DEF.filter(z => zones.includes(z.zone));
    if (actives.length === 0) return null;
    return (
      <div style={{ display: "flex", gap: 3, alignItems: "center", pointerEvents: "none", ...style }}>
        {actives.map(z => (
          <span key={z.zone} title={`Vacances ${z.zone}`} className="bc" style={{
            width: size, height: size, borderRadius: "50%",
            background: couleurs[z.key], color: texteSurCouleur(couleurs[z.key]),
            border: "2px solid var(--ink)", boxShadow: "1.5px 1.5px 0 var(--ink)",
            display: "flex", alignItems: "center", justifyContent: "center",
            fontSize: Math.round(size * 0.62), fontWeight: 900, lineHeight: 1, flexShrink: 0,
          }}>{z.lettre}</span>
        ))}
      </div>
    );
  };

  const getMemberColor = (m: { groupe?: string; couleur?: string }) =>
    m.couleur || (m.groupe === 'A' ? couleurs.equipeA : m.groupe === 'B' ? couleurs.equipeB : couleurs.accent);

  const getBlocColor = (membresBloc: any[], currentEquipe: MembreEquipe[]) => {
    if (currentEquipe.length === 0) return couleurs.accent;
    const countA = membresBloc.filter(m => m.groupe === 'A').length;
    const countB = membresBloc.filter(m => m.groupe === 'B').length;

    if (countA > 0 && countB > 0) {
      const totalA = currentEquipe.filter(m => m.groupe === 'A').length;
      const totalB = currentEquipe.filter(m => m.groupe === 'B').length;
      const seuilMax = Math.max(totalA, totalB);
      if (membresBloc.length > seuilMax) return couleurs.accent; 
      return couleurs.swap; 
    }
    if (countA > 0) return couleurs.equipeA;
    if (countB > 0) return couleurs.equipeB;
    return couleurs.accent;
  };

  const [equipe, setEquipe] = useState<MembreEquipe[]>([]);
  // Couleur de profil changée depuis le menu du compte : repeint sans recharger.
  useCouleurProfil(({ equipe_id, couleur }) => setEquipe(prev => prev.map(m => m.id === equipe_id
    ? { ...m, couleur: couleur ?? undefined, horaires: { ...(m.horaires || {}), couleur: couleur ?? undefined } } as typeof m
    : m)));
  // Tous les événements, provisoires compris : pour l'affichage et les modifications.
  const [evenementsTous, setEvenements] = useState<Evenement[]>([]);
  // Les événements confirmés seuls : tout ce qui se calcule (horaires, heures, soldes, planning).
  const evenements = useMemo(() => evenementsTous.filter(e => !estProvisoire(e)), [evenementsTous]);

  const [isDraftMode, setIsDraftMode] = useState(false);
  const [draftEquipe, setDraftEquipe] = useState<MembreEquipe[]>([]);
  const [draftEvenements, setDraftEvenements] = useState<Evenement[]>([]);
  const [draftDeletedEvents, setDraftDeletedEvents] = useState<string[]>([]);
  
  const activeEquipe = isDraftMode ? draftEquipe : equipe;
  const activeEvenementsTous = isDraftMode ? draftEvenements : evenementsTous;
  const activeEvenements = useMemo(() => activeEvenementsTous.filter(e => !estProvisoire(e)), [activeEvenementsTous]);

  // Fermetures non travaillées : traitées partout comme des fériés (présences,
  // heures attendues, décompte des congés). Le nom officiel l'emporte s'il y a les deux.
  const fermeturesNonTravaillees = useMemo(() => {
    const out: Record<string, string> = {};
    activeEvenements.filter(estFermetureNonTravaillee).forEach(e => {
      try {
        eachDayOfInterval({ start: new Date(e.date_debut + 'T12:00:00'), end: new Date(e.date_fin + 'T12:00:00') })
          .forEach(d => { out[format(d, 'yyyy-MM-dd')] = e.titre && e.titre !== FERMETURE ? e.titre : 'Fermeture exceptionnelle'; });
      } catch { /* dates invalides : ignorées */ }
    });
    return out;
  }, [activeEvenements]);
  const joursFeries = useMemo(() => ({ ...fermeturesNonTravaillees, ...joursFeriesOfficiels }), [fermeturesNonTravaillees, joursFeriesOfficiels]);

  const [showEquipePanel, setShowEquipePanel] = useState(false);
  const [membreActif, setMembreActif] = useState<MembreEquipe | null>(null);
  const [ongletMembre, setOngletMembre] = useState<"profil" | "suivi">("profil");
  const [semaineActive, setSemaineActive] = useState<"semaineA" | "semaineB">("semaineA");
  
  const [swapSession, setSwapSession] = useState<SwapSession>({ active: false, step: 1, selectedDates: [], m1Id: '', m2Id: '' });

  const [showEventModal, setShowEventModal] = useState(false);
  const [showEventsListPanel, setShowEventsListPanel] = useState(false);
  const [listTab, setListTab] = useState<'ponctuels' | 'series'>('ponctuels');
  const [groupesEtendus, setGroupesEtendus] = useState<Record<string, boolean>>({});

  const eventParDefaut: Evenement = { titre: '', type: 'Congé', date_debut: format(new Date(), 'yyyy-MM-dd'), date_fin: format(new Date(), 'yyyy-MM-dd'), heure_debut: '', heure_fin: '', membres: [] };
  const [nouvelEvent, setNouvelEvent] = useState<Evenement>(eventParDefaut);
  const [editMode, setEditMode] = useState<'single' | 'series'>('single');
  
  const [horairesException, setHorairesException] = useState<Record<string, {debut: string, fin: string, pause: number}>>({
    A: {debut: '', fin: '', pause: 1}, B: {debut: '', fin: '', pause: 1}, Aucun: {debut: '', fin: '', pause: 1}
  });

  // NOUVEAU: Modification de rep.interval et rep.period
  const [rep, setRep] = useState({ active: false, interval: 1, period: 'weeks', date_limite: format(addMonths(new Date(), 1), 'yyyy-MM-dd'), rotation: false });
  const [quickEditEv, setQuickEditEv] = useState<Evenement | null>(null);
  const [newAbsHS, setNewAbsHS] = useState<AbsenceHS | null>(null);

  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [hoveredDay, setHoveredDay] = useState<string | null>(null);
  const [hoverPos, setHoverPos] = useState<{ x: number; y: number } | null>(null);
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [viewPlanningSlots, setViewPlanningSlots] = useState<PlanningSlot[]>([]);
  const [showPlanningModal, setShowPlanningModal] = useState(false);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedSlotIds, setSelectedSlotIds] = useState<Set<string>>(new Set());
  const [rubberBand, setRubberBand] = useState<{x1:number;y1:number;x2:number;y2:number}|null>(null);
  const [showPasteCalendar, setShowPasteCalendar] = useState(false);
  const [pasteCalMonth, setPasteCalMonth] = useState(new Date());
  const [hoveredPasteWeek, setHoveredPasteWeek] = useState<string|null>(null);
  const [showPdfSelector, setShowPdfSelector] = useState(false);
  // Calendrier mensuel imprimable : mois cochés ('yyyy-MM'), année affichée dans le choix, options.
  const [calendrierPdf, setCalendrierPdf] = useState<{ mois: string[]; annee: number; horaires: boolean; sansLundiDimanche: boolean } | null>(null);
  const [pdfSemaines, setPdfSemaines] = useState<Date[]>([]);
  const [pdfNavDate, setPdfNavDate] = useState(new Date());
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [planningDate, setPlanningDate] = useState(new Date());
  const [planningSlots, setPlanningSlots] = useState<PlanningSlot[]>([]);
  // Blocs spéciaux : null tant qu'ils ne sont pas chargés (rien n'est alors retiré des semaines).
  const [blocs, setBlocs] = useState<BlocSpecial[] | null>(null);
  const blocsRef = useRef<BlocSpecial[] | null>(null);
  // Les modèles ne retouchent que les semaines en cours et à venir, ou jamais enregistrées.
  const fusionPermiseRef = useRef(false);
  const [showBlocs, setShowBlocs] = useState(false);
  const chargerBlocs = () => fetch('/api/planning-blocs', { cache: 'no-store' })
    .then(r => r.ok ? r.json() as Promise<BlocSpecial[]> : Promise.reject())
    .then(d => setBlocs(prev => JSON.stringify(prev) === JSON.stringify(d) ? prev : d))
    .catch(() => { /* table absente : on garde les créneaux tels quels */ });
  const [dragSelectionIds, setDragSelectionIds] = useState<string[]>([]);
  const [hoveringSlotId, setHoveringSlotId] = useState<string | null>(null);
  const [dragAbsentDays, setDragAbsentDays] = useState<Set<string>>(new Set());
  const [vacataires, setVacataires] = useState<Vacataire[]>([]);
  const [editingVacId, setEditingVacId] = useState<string | null>(null);
  const addVacataire = () => {
    const id = `vac-${Date.now()}`;
    const couleur = VAC_COLORS[vacataires.length % VAC_COLORS.length];
    setVacataires(prev => [...prev, { id, nom: 'Vacataire', couleur }]);
    setEditingVacId(id);
  };
  const removeVacataire = (id: string) => {
    setVacataires(prev => prev.filter(v => v.id !== id));
    setPlanningSlots(prev => prev.map(s => ({ ...s, membreIds: s.membreIds.filter(m => m !== id) })));
  };
  const planningGridRef = useRef<HTMLDivElement>(null);
  const resizingRef = useRef<{ slotId: string; edge: 'top' | 'bottom'; startY: number; origDebut: string; origFin: string } | null>(null);
  const lastLoadedPlanningRef = useRef<{ slots: PlanningSlot[]; vacataires: Vacataire[] } | null>(null);
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const multiDragRef = useRef<{ ids: string[] } | null>(null);
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const memberDataRef = useRef<Record<string, { initial: string; color: string }>>({});
  const selectionModeRef = useRef(false);
  const rbStartRef = useRef<{ x: number; y: number } | null>(null);
  const evenementsRef = useRef<Evenement[]>([]);
  const planningFeriesRef = useRef<Record<string, string>>({});
  // Rechargé à chaque ouverture : l'agenda a pu retirer des membres (heures supp. supprimées).
  const [planningRecharge, setPlanningRecharge] = useState(0);
  const openPlanningModal = () => { setPlanningDate(dateActuelle); setPlanningRecharge(n => n + 1); setShowPlanningModal(true); };

  // ── Heures supp. depuis le planning
  // Les écouteurs souris sont posés une fois pour toutes : ils lisent l'état par ces refs.
  const equipeRef = useRef<MembreEquipe[]>([]);
  const planningSlotsRef = useRef<PlanningSlot[]>([]);
  const [confirmHS, setConfirmHS] = useState<{ slot: PlanningSlot; details: { membre: MembreEquipe; plages: Plage[] }[]; annuler?: () => void } | null>(null);

  const remplacerSlot = (slot: PlanningSlot) => setPlanningSlots(prev => prev.map(s => s.id === slot.id ? slot : s));

  /** Heures supp. que le créneau imposerait en plus de celles déjà posées pour lui. */
  const nouvellesHS = (slot: PlanningSlot) => {
    const evs = evenementsRef.current;
    return heuresSuppDuCreneau(slot, equipeRef.current, evs).flatMap(({ membre, plages }) => {
      const dejaPosees = evs
        .filter(e => e.id?.startsWith(prefixeHS(slot.id)) && e.membres?.includes(membre.id) && e.heure_debut && e.heure_fin)
        .map(e => ({ debut: timeToMins(e.heure_debut!), fin: timeToMins(e.heure_fin!, true) }))
        .sort((a, b) => a.debut - b.debut);
      const reste = plages.flatMap(p => horsPlages(dejaPosees, p.debut, p.fin));
      return reste.length ? [{ membre, plages: reste }] : [];
    });
  };

  /**
   * Aligne les heures exceptionnelles de l'agenda sur le créneau : supprimées
   * si le membre en est retiré ou si le créneau rentre dans ses horaires,
   * ajustées s'il est redimensionné. Elles ne sont créées que pour `autorises`
   * (confirmés à l'instant) ou pour qui en avait déjà sur ce créneau.
   */
  const appliquerHS = async (slotId: string, slot: PlanningSlot | null, autorises: string[]) => {
    const evs = evenementsRef.current;
    const existants = evs.filter(e => e.id?.startsWith(prefixeHS(slotId)));
    const avaient = new Set(existants.flatMap(e => e.membres ?? []));
    const voulus: Evenement[] = slot
      ? heuresSuppDuCreneau(slot, equipeRef.current, evs)
          .filter(({ membre }) => autorises.includes(membre.id) || avaient.has(membre.id))
          .flatMap(({ membre, plages }) => plages.map((p, i) => ({
            id: `${prefixeHS(slotId)}${membre.id}-${i}`,
            titre: `Heures supp. (planning ${slot.debut}–${slot.fin})`,
            type: 'Heures Exceptionnelles', date_debut: slot.dateKey, date_fin: slot.dateKey,
            heure_debut: minsToTimeStr(p.debut), heure_fin: minsToTimeStr(p.fin), membres: [membre.id],
          })))
      : [];
    const url = (id: string) => `/api/evenements/${encodeURIComponent(id)}`;
    const json = { 'Content-Type': 'application/json' };
    const ecritures: Promise<unknown>[] = [];
    // `depuis=planning` : l'API ne doit pas retirer le membre du créneau en retour.
    existants.filter(e => !voulus.some(v => v.id === e.id)).forEach(e => ecritures.push(fetch(`${url(e.id!)}?depuis=planning`, { method: 'DELETE' })));
    voulus.forEach(v => {
      const e = existants.find(x => x.id === v.id);
      if (!e) ecritures.push(fetch('/api/evenements', { method: 'POST', headers: json, body: JSON.stringify(v) }));
      else if (e.heure_debut !== v.heure_debut || e.heure_fin !== v.heure_fin || e.titre !== v.titre) {
        const { id: _id, ...champs } = v;
        ecritures.push(fetch(url(v.id!), { method: 'PUT', headers: json, body: JSON.stringify(champs) }));
      }
    });
    if (!ecritures.length) return;
    await Promise.all(ecritures.map(p => p.catch(() => null)));
    chargerEvenements();
  };

  /** Dépose des membres sur un créneau ; ceux qui sortiraient de leurs horaires attendent confirmation. */
  const placerMembres = (slot: PlanningSlot, ids: string[]) => {
    const ajoutes = ids.filter(id => !slot.membreIds.includes(id));
    if (!ajoutes.length) return;
    const apres = { ...slot, membreIds: [...slot.membreIds, ...ajoutes] };
    const aConfirmer = nouvellesHS(apres).filter(d => ajoutes.includes(d.membre.id));
    if (!aConfirmer.length) { remplacerSlot(apres); return; }
    const directs = ajoutes.filter(id => !aConfirmer.some(d => d.membre.id === id));
    if (directs.length) remplacerSlot({ ...slot, membreIds: [...slot.membreIds, ...directs] });
    setConfirmHS({ slot: apres, details: aConfirmer });
  };

  /** Fin d'un redimensionnement : un créneau qui déborde des horaires de ses membres demande confirmation. */
  const finRedimension = (slotId: string, origDebut: string, origFin: string) => {
    const slot = planningSlotsRef.current.find(s => s.id === slotId);
    if (!slot || (slot.debut === origDebut && slot.fin === origFin)) return;
    const aConfirmer = nouvellesHS(slot);
    if (!aConfirmer.length) { appliquerHS(slot.id, slot, []); return; }
    setConfirmHS({ slot, details: aConfirmer, annuler: () => remplacerSlot({ ...slot, debut: origDebut, fin: origFin }) });
  };

  const annulerHS = () => { confirmHS?.annuler?.(); setConfirmHS(null); };
  const validerHS = () => {
    if (!confirmHS) return;
    remplacerSlot(confirmHS.slot);
    appliquerHS(confirmHS.slot.id, confirmHS.slot, confirmHS.details.map(d => d.membre.id));
    setConfirmHS(null);
  };

  const placerMembresRef = useRef(placerMembres);
  const finRedimensionRef = useRef(finRedimension);
  useEffect(() => {
    placerMembresRef.current = placerMembres;
    finRedimensionRef.current = finRedimension;
    equipeRef.current = activeEquipe;
    planningSlotsRef.current = planningSlots;
  });

  const isAbsenceType = ABSENCE_TYPES.includes(nouvelEvent.type);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (confirmHS) { annulerHS(); return; }
      if (showBlocs) { setShowBlocs(false); return; }
      if (selectedDay) { setSelectedDay(null); return; }
      if (quickEditEv) { setQuickEditEv(null); return; }
      if (showEventModal) { setShowEventModal(false); return; }
      if (swapSession.active && swapSession.step === 2) { setSwapSession({ active: false, step: 1, selectedDates: [], m1Id: '', m2Id: '' }); return; }
      if (showEquipePanel) { setShowEquipePanel(false); return; }
      if (showEventsListPanel) { setShowEventsListPanel(false); return; }
      if (showPlanningModal) { setShowPlanningModal(false); return; }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [quickEditEv, showEventModal, swapSession, showEquipePanel, showEventsListPanel, showPlanningModal, confirmHS, showBlocs]);

  // Keep memberDataRef in sync so ghost element can read colors without stale closures
  useEffect(() => {
    const map: Record<string, { initial: string; color: string }> = {};
    activeEquipe.forEach(m => {
      const nom = m.nom.trim() || '?';
      map[m.id] = { initial: nom[0].toUpperCase(), color: getMemberColor({ groupe: m.groupe, couleur: m.horaires?.couleur }) };
    });
    vacataires.forEach(v => {
      const nom = v.nom.trim() || '?';
      map[v.id] = { initial: nom[0].toUpperCase(), color: v.couleur };
    });
    memberDataRef.current = map;
  }, [activeEquipe, vacataires]);

  useEffect(() => { selectionModeRef.current = selectionMode; }, [selectionMode]);
  useEffect(() => { evenementsRef.current = evenements; }, [evenements]);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (selectionModeRef.current && rbStartRef.current) {
        setRubberBand({ x1: rbStartRef.current.x, y1: rbStartRef.current.y, x2: e.clientX, y2: e.clientY });
        return;
      }
      if (resizingRef.current && planningGridRef.current) {
        // Resize logic
        const { slotId, edge, startY, origDebut, origFin } = resizingRef.current;
        const rect = planningGridRef.current.getBoundingClientRect();
        const pxPerMin = rect.height / ((PLANNING_END - PLANNING_START) * 60);
        const deltaMins = Math.round((e.clientY - startY) / pxPerMin / 30) * 30;
        setPlanningSlots(prev => prev.map(s => {
          if (s.id !== slotId) return s;
          if (edge === 'top') {
            const nd = timeToMins(origDebut) + deltaMins;
            if (nd < PLANNING_START * 60 || nd >= timeToMins(origFin) - 30) return s;
            return { ...s, debut: minsToTimeStr(nd), ...(estBloc(s) ? { horsModele: true } : {}) };
          } else {
            const nf = timeToMins(origFin) + deltaMins;
            if (nf <= timeToMins(origDebut) + 30 || nf > PLANNING_END * 60) return s;
            return { ...s, fin: minsToTimeStr(nf), ...(estBloc(s) ? { horsModele: true } : {}) };
          }
        }));
        return;
      }

      if (!multiDragRef.current) return;

      // Move ghost
      if (ghostRef.current) {
        ghostRef.current.style.left = `${e.clientX + 14}px`;
        ghostRef.current.style.top = `${e.clientY + 14}px`;
      }

      // Detect hover over another member
      const elAt = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      const memberEl = elAt?.closest('[data-member-id]') as HTMLElement | null;
      if (memberEl) {
        const mid = memberEl.dataset.memberId!;
        if (!multiDragRef.current.ids.includes(mid)) {
          multiDragRef.current.ids.push(mid);
          setDragSelectionIds([...multiDragRef.current.ids]);
          // Append new avatar to ghost
          const d = memberDataRef.current[mid];
          if (d && ghostRef.current) {
            const span = document.createElement('span');
            span.style.cssText = `font-family:'Barlow Condensed',sans-serif;font-weight:900;font-size:28px;line-height:1;color:${d.color};-webkit-text-stroke:1.5px #0d0d0d;filter:drop-shadow(1.5px 1.5px 0 #0d0d0d);display:inline-block`;
            span.textContent = d.initial;
            ghostRef.current.appendChild(span);
          }
        }
      }

      // Highlight hovered slot
      const slotEl = elAt?.closest('[data-slot-id]') as HTMLElement | null;
      setHoveringSlotId(slotEl?.dataset.slotId ?? null);
    };

    const onUp = (e: MouseEvent) => {
      if (selectionModeRef.current && rbStartRef.current) {
        const x1 = Math.min(rbStartRef.current.x, e.clientX);
        const x2 = Math.max(rbStartRef.current.x, e.clientX);
        const y1 = Math.min(rbStartRef.current.y, e.clientY);
        const y2 = Math.max(rbStartRef.current.y, e.clientY);
        const ids = new Set<string>();
        document.querySelectorAll('[data-slot-id]').forEach(el => {
          const r = el.getBoundingClientRect();
          if (r.right > x1 && r.left < x2 && r.bottom > y1 && r.top < y2) {
            const id = (el as HTMLElement).dataset.slotId;
            if (id) ids.add(id);
          }
        });
        setSelectedSlotIds(ids);
        rbStartRef.current = null;
        setRubberBand(null);
        return;
      }
      if (multiDragRef.current) {
        const elAt = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
        const slotEl = elAt?.closest('[data-slot-id]') as HTMLElement | null;
        let blocked = false;
        if (slotEl) {
          const slotId = slotEl.dataset.slotId!;
          const slotDateKey = (slotEl as HTMLElement).dataset.dateKey ?? '';
          if (planningFeriesRef.current[slotDateKey]) {
            blocked = true;
          } else {
            const allIds = multiDragRef.current.ids;
            const slot = planningSlotsRef.current.find(s => s.id === slotId);
            const ids = slot ? allIds.filter(mid => !absenceBloquante(evenementsRef.current, mid, slotDateKey, slot.debut, slot.fin)) : [];
            if (ids.length > 0 && slot) {
              placerMembresRef.current(slot, ids);
            } else {
              blocked = true;
            }
          }
        }
        multiDragRef.current = null;
        setDragSelectionIds([]);
        setHoveringSlotId(null);
        setDragAbsentDays(new Set());
        if (blocked && ghostRef.current) {
          const g = ghostRef.current;
          ghostRef.current = null;
          g.style.animation = 'shake 0.35s ease';
          setTimeout(() => { try { document.body.removeChild(g); } catch (_) {} }, 380);
        } else if (ghostRef.current) {
          document.body.removeChild(ghostRef.current);
          ghostRef.current = null;
        }
      }
      if (resizingRef.current) {
        const { slotId, origDebut, origFin } = resizingRef.current;
        finRedimensionRef.current(slotId, origDebut, origFin);
      }
      resizingRef.current = null;
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
  }, []);


  useEffect(() => {
    const key = format(startOfWeek(dateActuelle, { weekStartsOn: 1 }), 'yyyy-MM-dd');
    fetch(`/api/planning-semaine?key=${key}`).then(r => r.json() as Promise<{ slots?: PlanningSlot[] }>)
      .then(data => setViewPlanningSlots((data?.slots ?? []) as PlanningSlot[]));
    // Suit aussi les événements : supprimer des heures supp. retire le membre du planning.
  }, [dateActuelle, evenements]);

  const planningWeekKey = (d: Date) => format(startOfWeek(d, { weekStartsOn: 1 }), 'yyyy-MM-dd');

  useEffect(() => {
    const days = eachDayOfInterval({ start: startOfWeek(planningDate, { weekStartsOn: 1 }), end: endOfWeek(planningDate, { weekStartsOn: 1 }) });
    const key = planningWeekKey(planningDate);
    (async () => {
      const data = await fetch(`/api/planning-semaine?key=${key}`).then(r => r.json() as Promise<any>).catch(() => null);
      let slots: PlanningSlot[];
      let vacs: Vacataire[];
      if (data?.slots?.length) {
        slots = data.slots as PlanningSlot[];
        vacs = (data.vacataires ?? []) as Vacataire[];
      } else {
        slots = getDefaultPlanningSlots(days);
        vacs = [];
      }
      fusionPermiseRef.current = !data?.slots?.length || key >= planningWeekKey(new Date());
      lastLoadedPlanningRef.current = { slots, vacataires: vacs };
      setPlanningSlots(fusionPermiseRef.current ? fusionnerBlocs(slots, days, blocsRef.current, evenementsRef.current) : slots);
      setVacataires(vacs);
    })();
  }, [planningDate, planningRecharge]);

  // Ce qui, dans l'agenda, compte pour les blocs liés : déplacer l'événement déplace le bloc.
  const cleEvenementsLies = useMemo(() => JSON.stringify((blocs ?? []).flatMap(b => evenementsDuBloc(b, evenements)
    .map(e => [e.id, e.date_debut, e.date_fin, e.heure_debut, e.heure_fin]))), [blocs, evenements]);

  // Un modèle créé ou modifié, ou un événement lié déplacé, s'applique aussitôt à la semaine ouverte.
  useEffect(() => {
    blocsRef.current = blocs;
    if (!fusionPermiseRef.current) return;
    const days = eachDayOfInterval({ start: startOfWeek(planningDate, { weekStartsOn: 1 }), end: endOfWeek(planningDate, { weekStartsOn: 1 }) });
    setPlanningSlots(prev => fusionnerBlocs(prev, days, blocs, evenements));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocs, cleEvenementsLies]);

  useEffect(() => {
    const last = lastLoadedPlanningRef.current;
    // Ne pas sauvegarder avant que le chargement initial soit terminé
    if (!last) return;
    if (last.slots === planningSlots && last.vacataires === vacataires) return;
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = setTimeout(() => {
      const key = planningWeekKey(planningDate);
      fetch('/api/planning-semaine', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ semaine_key: key, slots: planningSlots, vacataires, updated_at: new Date().toISOString() }) });
      lastLoadedPlanningRef.current = { slots: planningSlots, vacataires };
    }, 800);
    return () => { if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current); };
  }, [planningSlots, vacataires]);

  const [savingPlanning, setSavingPlanning] = useState(false);
  const savePlanningWeek = async () => {
    setSavingPlanning(true);
    const key = planningWeekKey(planningDate);
    await fetch('/api/planning-semaine', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ semaine_key: key, slots: planningSlots, vacataires, updated_at: new Date().toISOString() }) });
    lastLoadedPlanningRef.current = { slots: planningSlots, vacataires };
    setSavingPlanning(false);
  };

  const buildPlanningHTML = (semainesData: Array<{ semaine: Date; slots: PlanningSlot[]; vacataires: Vacataire[] }>): string => {
    const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
    const getMemName = (mid: string, vacs: Vacataire[]) => {
      const m = activeEquipe.find(e => e.id === mid);
      if (m) return m.nom.split(' ')[0];
      const v = vacs.find(v => v.id === mid);
      if (v) return v.nom;
      return '?';
    };

    const sectionsHTML = semainesData.map(({ semaine, slots, vacataires: vacs }) => {
      const wStart = startOfWeek(semaine, { weekStartsOn: 1 });
      const wEnd   = endOfWeek(semaine, { weekStartsOn: 1 });
      const days   = eachDayOfInterval({ start: wStart, end: wEnd }).filter(d => d.getDay() !== 0);
      const weekLabel = `Semaine S${getISOWeek(semaine)} · ${format(wStart, 'd', { locale: fr })} au ${format(wEnd, 'd MMMM yyyy', { locale: fr })}`;
      // Une colonne par bloc, seulement s'il a quelqu'un cette semaine-là.
      const remplis = slotsVisibles(slots).filter(s => s.membreIds.length > 0);
      const colonnesBlocs = [...new Map(remplis.filter(estBloc).map(s => [s.room!, infoBloc(s, blocs ?? [])])).entries()]
        .sort(([a], [b]) => ((blocs ?? []).find(x => x.id === a)?.ordre ?? 999) - ((blocs ?? []).find(x => x.id === b)?.ordre ?? 999));

      const daysHTML = days.map(day => {
        const dk = format(day, 'yyyy-MM-dd');
        const daySlots = remplis.filter(s => s.dateKey === dk);
        if (daySlots.length === 0) return '';

        const timeMap = new Map<string, Record<string, string[]>>();
        daySlots.forEach(s => {
          const k = `${s.debut}|${s.fin}`;
          if (!timeMap.has(k)) timeMap.set(k, {});
          const entry = timeMap.get(k)!;
          const room = s.room ?? 'principale';
          (entry[room] ??= []).push(...s.membreIds.map(mid => getMemName(mid, vacs)));
        });

        const sortedTimes = Array.from(timeMap.entries()).sort((a, b) => a[0].localeCompare(b[0]));
        const dayLabel = capitalize(format(day, 'EEEE d MMMM', { locale: fr }));

        const rowsHTML = sortedTimes.map(([timeKey, rooms]) => {
          const [debut, fin] = timeKey.split('|');
          const total = Object.values(rooms).reduce((n, l) => n + l.length, 0);
          return `<tr>
            <td class="col-n">${total}</td>
            <td class="col-h">${debut} – ${fin}</td>
            <td class="col-salle">${(rooms.principale ?? []).join(', ') || '–'}</td>
            ${colonnesBlocs.map(([room]) => `<td class="col-bloc">${(rooms[room] ?? []).join(', ')}</td>`).join('')}
          </tr>`;
        }).join('');

        return `<div class="day-block">
          <div class="day-header">${dayLabel}</div>
          <table class="day-table">
            <thead><tr>
              <th class="col-n">N</th>
              <th class="col-h">Horaires</th>
              <th class="col-salle">Salle principale</th>
              ${colonnesBlocs.map(([, b]) => `<th class="col-bloc">${b.nom.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))}</th>`).join('')}
            </tr></thead>
            <tbody>${rowsHTML}</tbody>
          </table>
        </div>`;
      }).join('');

      return `<div class="week-section">
        <h1 class="week-title">${weekLabel}</h1>
        ${daysHTML}
      </div>`;
    }).join('');

    return `<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8">
<title>Planning Ludothèque</title>
<style>
@page{size:A4 portrait;margin:12mm 10mm}
*{box-sizing:border-box}
body{font-family:Arial,Helvetica,sans-serif;font-size:9pt;color:#111;margin:0;padding:0}
.week-section{margin-bottom:8mm}
.week-title{font-size:14pt;font-weight:900;text-transform:uppercase;letter-spacing:.04em;margin-bottom:4mm;padding-bottom:2mm;border-bottom:2.5px solid #111}
.day-block{margin-bottom:4mm;border:1.5px solid #111;border-radius:2px;overflow:hidden}
.day-header{background:#222;color:#fff;padding:5px 10px;font-weight:700;font-size:10pt;text-transform:uppercase;letter-spacing:.04em}
.day-table{width:100%;border-collapse:collapse}
.day-table thead tr{background:#f0f0f0}
.day-table th{padding:3px 8px;font-size:7.5pt;font-weight:700;border-bottom:1.5px solid #bbb;text-align:left;color:#444}
.day-table tbody tr:nth-child(even) td{background:#f8f8f8}
.day-table td{border-bottom:1px solid #e4e4e4;padding:4px 8px;vertical-align:middle;line-height:1.4}
.col-n{width:24px;text-align:center;font-weight:700;color:#777;font-size:8pt}
.col-h{width:110px;font-size:8.5pt;font-weight:600;color:#444;white-space:nowrap}
.col-salle{font-weight:700;font-size:9pt}
.col-bloc{font-weight:600;font-size:9pt;color:#555;border-left:1.5px solid #ddd;width:110px}
@media print{
  .week-section{page-break-after:always}
  .week-section:last-child{page-break-after:auto}
  .day-header,.day-table thead tr{-webkit-print-color-adjust:exact;print-color-adjust:exact}
}
</style></head><body>${sectionsHTML}</body></html>`;
  };

  const genererPDF = async () => {
    if (pdfSemaines.length === 0) return;
    setIsGeneratingPdf(true);
    const currentKey = planningWeekKey(planningDate);
    if (pdfSemaines.some(s => planningWeekKey(s) === currentKey)) {
      await fetch('/api/planning-semaine', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ semaine_key: currentKey, slots: planningSlots, vacataires, updated_at: new Date().toISOString() }) });
    }
    const semainesData: Array<{ semaine: Date; slots: PlanningSlot[]; vacataires: Vacataire[] }> = [];
    for (const sem of pdfSemaines) {
      const key = planningWeekKey(sem);
      const data = await fetch(`/api/planning-semaine?key=${key}`).then(r => r.json() as Promise<any>).catch(() => null);
      semainesData.push({ semaine: sem, slots: (data?.slots ?? []) as PlanningSlot[], vacataires: (data?.vacataires ?? []) as Vacataire[] });
    }
    const html = buildPlanningHTML(semainesData);
    const w = window.open('', '_blank', 'width=1100,height=750');
    if (w) { w.document.write(html); w.document.close(); w.focus(); setTimeout(() => w.print(), 700); }
    setIsGeneratingPdf(false);
  };
  const mainTypeUI = isAbsenceType ? 'Absence' : (['Réunion', 'Animation', 'Soirée Jeux', 'Heures Exceptionnelles', FERMETURE, GLISSEMENT].includes(nouvelEvent.type) ? nouvelEvent.type : 'Autre');
  const absTypeUI = nouvelEvent.type.includes('RTT') ? 'RTT' : nouvelEvent.type.includes('Récupération') ? 'Récupération' : nouvelEvent.type.includes('Formation') ? 'Formation' : 'Congé';
  const isDemiUI = nouvelEvent.type.startsWith('Demi-');

  const isTimeDisabled = mainTypeUI === 'Absence' && !isDemiUI && ['Congé', 'RTT', 'Formation'].includes(absTypeUI);

  const membresEnConge = useMemo(() => {
    if (!nouvelEvent.date_debut || !nouvelEvent.date_fin) return [];
    const start = nouvelEvent.date_debut;
    const end = nouvelEvent.date_fin;
    const absents = new Set<string>();
    
    activeEvenements.forEach(ev => {
      if (ev.id === nouvelEvent.id) return; 
      if (ABSENCE_TYPES.includes(ev.type)) {
        if (ev.date_debut <= end && ev.date_fin >= start) {
          // Absence à l'heure et événement d'un seul jour à horaires : seul le chevauchement compte.
          if (ev.heure_debut && ev.heure_fin && start === end && nouvelEvent.heure_debut && nouvelEvent.heure_fin
            && !(timeToMins(ev.heure_debut) < timeToMins(nouvelEvent.heure_fin, true) && timeToMins(ev.heure_fin, true) > timeToMins(nouvelEvent.heure_debut))) return;
          if (!ev.membres || ev.membres.length === 0) {
            activeEquipe.forEach(m => absents.add(m.id)); 
          } else {
            ev.membres.forEach(mId => absents.add(mId));
          }
        }
      }
    });
    return Array.from(absents);
  }, [nouvelEvent.date_debut, nouvelEvent.date_fin, nouvelEvent.heure_debut, nouvelEvent.heure_fin, nouvelEvent.id, activeEvenements, activeEquipe]);

  const fillHorairesException = (dateStr: string) => {
    const dateObj = new Date(dateStr);
    const nomJour = format(dateObj, 'EEEE', { locale: fr }).toLowerCase();
    const typeSemaine = getISOWeek(dateObj) % 2 !== 0 ? 'semaineA' : 'semaineB';
    
    const newHoraires: Record<string, any> = {
      A: {debut: '', fin: '', pause: 1}, B: {debut: '', fin: '', pause: 1}, Aucun: {debut: '', fin: '', pause: 1}
    };
    
    ['A', 'B', 'Aucun'].forEach(grp => {
       const m = activeEquipe.find(e => (e.groupe || 'Aucun') === grp);
       if (m) {
         const hBase = getHoraireForDay(m, dateStr, nomJour, typeSemaine); 
         if (hBase && hBase.debut && hBase.fin) newHoraires[grp] = { debut: hBase.debut, fin: hBase.fin, pause: hBase.pause ?? 1 };
       }
    });
    setHorairesException(newHoraires);
  };

  const setMainType = (val: string) => {
    if (val === 'Absence') { setNouvelEvent({...nouvelEvent, type: 'Congé', heure_debut: '', heure_fin: ''}); }
    else {
      setNouvelEvent({...nouvelEvent, type: val});
      if (val === 'Soirée Jeux') fillHorairesException(nouvelEvent.date_debut);
    }
  };
  const setAbsType = (val: string) => setNouvelEvent({...nouvelEvent, type: `${isDemiUI ? 'Demi-' : ''}${val}`});
  const setIsDemi = (demi: boolean) => {
    if (!demi) setNouvelEvent({...nouvelEvent, type: absTypeUI, heure_debut: '', heure_fin: ''});
    else {
      setNouvelEvent({...nouvelEvent, type: `Demi-${absTypeUI}`});
      fillHorairesException(nouvelEvent.date_debut);
    }
  };

  const handleDateDebutChange = (newDebut: string) => {
    let newFin = nouvelEvent.date_fin;
    if (newDebut > newFin) newFin = newDebut;
    if (mainTypeUI === 'Soirée Jeux' || isDemiUI) fillHorairesException(newDebut);
    setNouvelEvent({...nouvelEvent, date_debut: newDebut, date_fin: newFin});
  };

  const chargerEquipe = async () => {
    const data = await fetch('/api/equipe').then(r => r.json() as Promise<any>).then(d => Array.isArray(d) ? d : []).catch(() => []);
    setEquipe(data);
  };

  const chargerEvenements = async () => {
    const data = await fetch('/api/evenements').then(r => r.json() as Promise<any>).then(d => Array.isArray(d) ? d : []).catch(() => []);
    setEvenements(data);
  };

  // Pendant un brouillon, les modifications locales ne doivent pas être écrasées.
  useTempsReel("agenda", () => { chargerBlocs(); if (!isDraftMode) chargerEvenements(); });

  useEffect(() => {
    chargerEquipe(); 
    chargerBlocs();
    chargerEvenements();
    
    fetch(`https://calendrier.api.gouv.fr/jours-feries/metropole/${dateActuelle.getFullYear()}.json`)
      .then(res => res.json())
      .then(data => setJoursFeries(data as Record<string, string>))
      .catch(console.error);
  }, [dateActuelle.getFullYear()]);

  useEffect(() => {
    fetch('https://data.education.gouv.fr/api/explore/v2.1/catalog/datasets/fr-en-calendrier-scolaire/exports/json').then(res => res.json()).then(data => {
      if (!Array.isArray(data)) return;
      const mapVacances: Record<string, string[]> = {};
      data.forEach((r: any) => {
        if (r.population === "Enseignants" || !r.zones || !["Zone A", "Zone B", "Zone C"].includes(r.zones) || !r.start_date) return;
        eachDayOfInterval({ start: new Date(r.start_date), end: subDays(new Date(r.end_date), 1) }).forEach(d => {
          const dStr = format(d, 'yyyy-MM-dd');
          if (!mapVacances[dStr]) mapVacances[dStr] = [];
          if (!mapVacances[dStr].includes(r.zones)) mapVacances[dStr].push(r.zones);
        });
      });
      setVacances(mapVacances);
    }).catch(console.error);
  }, []);

  const toggleDraftMode = () => {
    if (!isDraftMode) {
      setDraftEquipe(JSON.parse(JSON.stringify(equipe)));
      setDraftEvenements(JSON.parse(JSON.stringify(evenementsTous)));
      setDraftDeletedEvents([]); setIsDraftMode(true);
    } else {
      if(confirm("Annuler toutes les modifications non enregistrées ?")) setIsDraftMode(false);
    }
  };

  const appliquerDraft = async () => {
    try {
      for (const m of draftEquipe) {
        if (m.id.startsWith('draft-')) {
          const { id, ...rest } = m;
          await fetch('/api/equipe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(rest) });
        } else {
          await fetch(`/api/equipe/${m.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nom: m.nom, role: m.role, groupe: m.groupe, heures_hebdo_base: m.heures_hebdo_base, solde_conges: m.solde_conges, solde_rtt: m.solde_rtt, solde_recup: m.solde_recup, horaires: m.horaires }) });
        }
      }
      for (const ev of draftEvenements) {
        if (ev.id && ev.id.startsWith('draft-')) {
          const { id, ...rest } = ev;
          await fetch('/api/evenements', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(rest) });
        } else if (ev.id) {
          await fetch(`/api/evenements/${ev.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ titre: ev.titre, type: ev.type, date_debut: ev.date_debut, date_fin: ev.date_fin, heure_debut: ev.heure_debut, heure_fin: ev.heure_fin, membres: ev.membres, parent_id: ev.parent_id, non_travaille: ev.non_travaille ? 1 : 0, provisoire: estProvisoire(ev) ? 1 : 0 }) });
        }
      }
      for (const delId of draftDeletedEvents) await fetch(`/api/evenements/${delId}`, { method: 'DELETE' });
      setIsDraftMode(false); await chargerEquipe(); await chargerEvenements(); alert("✅ Le planning a été mis à jour avec succès !");
    } catch (e: any) { alert("Erreur lors de la sauvegarde : " + e.message); }
  };

  const sauvegarderMembre = async () => {
    if (!membreActif || !membreActif.nom) return;
    const payload = { nom: membreActif.nom, role: membreActif.role, groupe: membreActif.groupe, heures_hebdo_base: membreActif.heures_hebdo_base, solde_conges: membreActif.solde_conges, solde_rtt: membreActif.solde_rtt, solde_recup: membreActif.solde_recup, absences_hs: membreActif.absences_hs ?? [], horaires: membreActif.horaires };
    if (isDraftMode) {
      const idx = draftEquipe.findIndex(e => e.id === membreActif.id);
      if (idx >= 0) draftEquipe[idx] = membreActif;
      else setDraftEquipe([...draftEquipe, { ...membreActif, id: `draft-${Date.now()}` }]);
      setMembreActif(null);
    } else {
      if (membreActif.id === 'nouveau') {
        await fetch('/api/equipe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      } else {
        await fetch(`/api/equipe/${membreActif.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      }
      setMembreActif(null);
      chargerEquipe();
    }
  };

  const sauvegarderSoldes = async () => {
    if (!membreActif) return;
    const patch = {
      solde_conges: membreActif.solde_conges ?? 25,
      solde_rtt: membreActif.solde_rtt ?? 0,
      solde_recup: membreActif.solde_recup ?? 0,
      absences_hs: membreActif.absences_hs ?? [],
    };
    if (isDraftMode) {
      setDraftEquipe(prev => prev.map(m => m.id === membreActif.id ? { ...m, ...patch } : m));
      return;
    }
    const res = await fetch(`/api/equipe/${membreActif.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) }).then(r => r.json() as Promise<any>).catch(() => ({ error: 'réseau' }));
    if (res.error) { alert('Erreur sauvegarde soldes : ' + res.error); return; }
    chargerEquipe();
  };

  const sauvegarderQuickEdit = async () => {
    if (!quickEditEv?.id) return;
    // Nouvelles dates : les exceptions des jours qui ne sont plus couverts
    // partent ; celles des jours ajoutés reprennent l'horaire du premier jour.
    const ancien = evenementsTous.find(e => e.id === quickEditEv.id);
    if (ancien && posesDesExceptions(ancien)) {
      const nouveau = { ...ancien, type: quickEditEv.type, date_debut: quickEditEv.date_debut, date_fin: quickEditEv.date_fin };
      const restants = evenementsTous.map(e => e.id === ancien.id ? nouveau : e);
      const nettoye = retirerExceptionsEvenements(equipe, [ancien], restants);
      if (posesDesExceptions(nouveau)) {
        nettoye.equipe = nettoye.equipe.map(m => {
          // Le modèle vient de l'équipe d'avant nettoyage : tous les jours de
          // l'ancien événement viennent d'être retirés, on les repose ici.
          const modele = equipe.find(e => e.id === m.id)?.horaires?.exceptions?.[ancien.date_debut];
          if (!modele || modele.isSwap || !exceptionConcerne(nouveau, m.id)) return m;
          const exceptions = { ...(m.horaires?.exceptions ?? {}) };
          for (const d of eachDayOfInterval({ start: new Date(nouveau.date_debut + 'T12:00:00'), end: new Date(nouveau.date_fin + 'T12:00:00') })) {
            const dk = format(d, 'yyyy-MM-dd');
            if (!exceptions[dk]) exceptions[dk] = { ...modele };
          }
          if (!nettoye.modifies.includes(m.id)) nettoye.modifies.push(m.id);
          return { ...m, horaires: { ...m.horaires, exceptions } };
        });
      }
      await enregistrerHoraires(nettoye);
    }
    await fetch(`/api/evenements/${quickEditEv.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: quickEditEv.type, titre: quickEditEv.titre, date_debut: quickEditEv.date_debut, date_fin: quickEditEv.date_fin }),
    });
    setQuickEditEv(null);
    chargerEvenements();
  };

  const sauvegarderEvenement = async () => {
    if (nouvelEvent.type === GLISSEMENT) {
      if (!nouvelEvent.heure_debut || !nouvelEvent.heure_fin) return alert("Un glissement horaire a besoin des nouveaux horaires (de… à…).");
      if (timeToMins(nouvelEvent.heure_fin, true) <= timeToMins(nouvelEvent.heure_debut)) return alert("L'heure de fin doit être après l'heure de début.");
      if (!nouvelEvent.membres.length) return alert("Choisissez la ou les personnes dont les horaires glissent.");
    }
    // Sans titre, un glissement s'intitule « Glissement Pierre ».
    const titre = nouvelEvent.titre || (nouvelEvent.type === GLISSEMENT
      ? `Glissement ${activeEquipe.filter(m => nouvelEvent.membres.includes(m.id)).map(m => m.nom.trim().split(/\s+/)[0]).join(', ')}` : '');
    if (!titre || !nouvelEvent.date_debut) return alert("Veuillez remplir au moins le titre et la date de début.");
    
    const occurrences: any[] = [];
    // « Non travaillé » n'a de sens que pour une fermeture d'une journée entière.
    const nonTravaille = nouvelEvent.type === FERMETURE && !(nouvelEvent.heure_debut && nouvelEvent.heure_fin) && !!Number(nouvelEvent.non_travaille) ? 1 : 0;
    const provisoire = estProvisoire(nouvelEvent) ? 1 : 0;
    const isActiveSeries = editMode === 'series' || (rep.active && !nouvelEvent.id);
    const parentId = isActiveSeries ? (nouvelEvent.parent_id || `grp-${Date.now()}`) : (editMode === 'single' ? nouvelEvent.parent_id : undefined);

    if (rep.active && (!nouvelEvent.id || editMode === 'series')) {
      let currentDeb = new Date(nouvelEvent.date_debut);
      let currentFin = new Date(nouvelEvent.date_fin);
      
      let strDeb = nouvelEvent.date_debut;
      let strFin = nouvelEvent.date_fin;
      let i = 0;

      while (strDeb <= rep.date_limite && i < 156) {
         let occMembres = nouvelEvent.membres;
         if (rep.rotation && nouvelEvent.membres.length > 0) {
            occMembres = [nouvelEvent.membres[i % nouvelEvent.membres.length]];
         }
         
         occurrences.push({
           id: (i === 0 && nouvelEvent.id) ? nouvelEvent.id : undefined,
           parent_id: parentId,
           titre,
           type: nouvelEvent.type,
           date_debut: strDeb,
           date_fin: strFin,
           heure_debut: nouvelEvent.heure_debut || null,
           heure_fin: nouvelEvent.heure_fin || null,
           membres: nouvelEvent.type === FERMETURE ? [] : occMembres,
           non_travaille: nonTravaille,
           provisoire,
         });
         
         if (rep.period === 'weeks') {
            currentDeb = addWeeks(currentDeb, rep.interval);
            currentFin = addWeeks(currentFin, rep.interval);
         } else if (rep.period === 'months') {
            currentDeb = addMonths(currentDeb, rep.interval);
            currentFin = addMonths(currentFin, rep.interval);
         }
         strDeb = format(currentDeb, 'yyyy-MM-dd');
         strFin = format(currentFin, 'yyyy-MM-dd');
         i++;
      }
    } else {
       occurrences.push({
           id: nouvelEvent.id, 
           parent_id: parentId,
           titre,
           type: nouvelEvent.type,
           date_debut: nouvelEvent.date_debut,
           date_fin: nouvelEvent.date_fin,
           heure_debut: nouvelEvent.heure_debut || null,
           heure_fin: nouvelEvent.heure_fin || null,
           // Une fermeture concerne la ludothèque, pas des personnes.
           membres: nouvelEvent.type === FERMETURE ? [] : nouvelEvent.membres,
           non_travaille: nonTravaille,
           provisoire,
       });
    }

    let newEquipeState = isDraftMode ? [...draftEquipe] : [...equipe];
    let hasEquipeChanges = false;
    const membresToUpdate: string[] = [];

    // Modification : les exceptions posées par l'ancienne version de
    // l'événement (anciennes dates, ancien type) partent d'abord ; celles de
    // la nouvelle version sont réécrites juste après.
    const anciens = nouvelEvent.id
      ? (editMode === 'series' && nouvelEvent.parent_id
          ? activeEvenementsTous.filter(e => e.parent_id === nouvelEvent.parent_id)
          : activeEvenementsTous.filter(e => e.id === nouvelEvent.id))
      : [];
    if (anciens.length) {
      const nettoye = retirerExceptionsEvenements(newEquipeState, anciens, activeEvenementsTous);
      if (nettoye.modifies.length) {
        newEquipeState = nettoye.equipe;
        hasEquipeChanges = true;
        membresToUpdate.push(...nettoye.modifies);
      }
    }

    // Un événement provisoire ne touche pas encore aux horaires de l'équipe :
    // ils seront posés quand on le confirmera (décocher « provisoire » puis enregistrer).
    if ((mainTypeUI === 'Soirée Jeux' || isDemiUI) && !provisoire) {
      const allDays: Date[] = [];
      occurrences.forEach(occ => {
         allDays.push(...eachDayOfInterval({start: new Date(occ.date_debut), end: new Date(occ.date_fin)}));
      });
      
      newEquipeState = newEquipeState.map(m => {
        const grp = m.groupe || 'Aucun';
        const h = horairesException[grp];
        const isAffected = mainTypeUI === 'Soirée Jeux' ? true : occurrences.some(occ => occ.membres.includes(m.id));

        if (h && h.debut && h.fin && isAffected) {
          hasEquipeChanges = true;
          if (!membresToUpdate.includes(m.id)) membresToUpdate.push(m.id);
          const newHoraires = JSON.parse(JSON.stringify(m.horaires || {}));
          if (!newHoraires.exceptions) newHoraires.exceptions = {};
          
          allDays.forEach(d => {
             const dStr = format(d, 'yyyy-MM-dd');
             const isMemberInOcc = mainTypeUI === 'Soirée Jeux' || occurrences.some(occ => occ.membres.includes(m.id) && occ.date_debut <= dStr && occ.date_fin >= dStr);
             if (isMemberInOcc) {
               newHoraires.exceptions[dStr] = { debut: h.debut, fin: h.fin, pause: h.pause !== undefined ? h.pause : 1, isSwap: false };
             }
          });
          return { ...m, horaires: newHoraires };
        }
        return m;
      });
    }

    if (isDraftMode) {
      const newDraftEvs = [...draftEvenements];
      
      if (editMode === 'series' && nouvelEvent.parent_id) {
         const idsToDelete = newDraftEvs.filter(e => e.parent_id === nouvelEvent.parent_id && e.id !== nouvelEvent.id).map(e => e.id!);
         setDraftDeletedEvents([...draftDeletedEvents, ...idsToDelete]);
         for (const dId of idsToDelete) {
           const idx = newDraftEvs.findIndex(e => e.id === dId);
           if(idx >= 0) newDraftEvs.splice(idx, 1);
         }
      }

      occurrences.forEach(occ => {
         if (occ.id) {
           const idx = newDraftEvs.findIndex(e => e.id === occ.id);
           if (idx >= 0) newDraftEvs[idx] = occ;
         } else {
           newDraftEvs.push({ ...occ, id: `draft-${Date.now()}-${Math.random()}` });
         }
      });
      setDraftEvenements(newDraftEvs);
      if (hasEquipeChanges) setDraftEquipe(newEquipeState);
      setShowEventModal(false); setNouvelEvent(eventParDefaut); setRep({...rep, active: false});
    } else {
      
      if (editMode === 'series' && nouvelEvent.parent_id) {
        const idsToDelete = evenementsTous.filter(e => e.parent_id === nouvelEvent.parent_id && e.id !== (nouvelEvent.id || '')).map(e => e.id!);
        await Promise.all(idsToDelete.map(id => fetch(`/api/evenements/${id}`, { method: 'DELETE' })));
      }

      const toUpdate = occurrences.filter(o => o.id);
      const toInsert = occurrences.filter(o => !o.id);

      for (const upd of toUpdate) {
        const res = await fetch(`/api/evenements/${upd.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(upd),
        }).then(r => r.json() as Promise<any>).catch(() => ({ error: 'réseau' }));
        if (res.error) { console.error("Erreur mise à jour événement:", res.error); alert("Erreur lors de la mise à jour : " + res.error); return; }
      }
      for (const occ of toInsert) {
        const { id, ...rest } = occ as Record<string, unknown>;
        const payload = (rest.parent_id === undefined || rest.parent_id === null) ? (() => { const { parent_id, ...r } = rest; return r; })() : rest;
        const res = await fetch('/api/evenements', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }).then(r => r.json() as Promise<any>).catch(() => ({ error: 'réseau' }));
        if (res.error) { console.error("Erreur insertion événement:", res.error); alert("Erreur lors de la création : " + res.error); return; }
      }

      if (hasEquipeChanges) {
        await Promise.all(
          newEquipeState.filter(m => membresToUpdate.includes(m.id)).map(m =>
            fetch(`/api/equipe/${m.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ horaires: m.horaires }) })
          )
        );
        chargerEquipe();
      }
      setShowEventModal(false); setNouvelEvent(eventParDefaut); setRep({...rep, active: false}); chargerEvenements();
    }
  };

  const supprimerEvenement = async (id: string, deleteSeries: boolean = false, parentId?: string) => {
    const msg = deleteSeries ? "Voulez-vous vraiment supprimer TOUTE LA SÉRIE d'événements ?" : "Voulez-vous vraiment supprimer cet événement ?";
    if (!confirm(msg)) return;

    // Les horaires d'exception posés par l'événement partent avec lui.
    const supprimes = activeEvenementsTous.filter(e => deleteSeries && parentId ? e.parent_id === parentId : e.id === id);
    const nettoye = retirerExceptionsEvenements(activeEquipe, supprimes, activeEvenementsTous);

    if (isDraftMode) {
      if (nettoye.modifies.length) setDraftEquipe(nettoye.equipe);
      if (deleteSeries && parentId) {
         const idsToDelete = draftEvenements.filter(e => e.parent_id === parentId).map(e => e.id!);
         setDraftEvenements(draftEvenements.filter(e => e.parent_id !== parentId));
         setDraftDeletedEvents([...draftDeletedEvents, ...idsToDelete.filter(i => !i.startsWith('draft-'))]);
      } else {
         setDraftEvenements(draftEvenements.filter(e => e.id !== id));
         if (!id.startsWith('draft-')) setDraftDeletedEvents([...draftDeletedEvents, id]);
      }
    } else {
      if (deleteSeries && parentId) {
        const idsToDelete = evenementsTous.filter(e => e.parent_id === parentId).map(e => e.id!);
        await Promise.all(idsToDelete.map(id => fetch(`/api/evenements/${id}`, { method: 'DELETE' })));
      } else {
        await fetch(`/api/evenements/${id}`, { method: 'DELETE' });
      }
      await enregistrerHoraires(nettoye);
      chargerEvenements();
    }
  };

  /** Enregistre les horaires des membres modifiés par un nettoyage d'exceptions. */
  const enregistrerHoraires = async (nettoye: { equipe: MembreEquipe[]; modifies: string[] }) => {
    if (!nettoye.modifies.length) return;
    await Promise.all(nettoye.equipe.filter(m => nettoye.modifies.includes(m.id)).map(m =>
      fetch(`/api/equipe/${m.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ horaires: m.horaires }) })
    ));
    chargerEquipe();
  };

  const ouvrirEditionEvenement = (ev: Evenement, mode: 'single' | 'series' = 'single') => { 
    setNouvelEvent(ev); 
    setEditMode(mode);
    if (mode === 'series' || (ev.parent_id && mode === 'single')) {
        const seriesEvs = activeEvenementsTous.filter(e => e.parent_id === ev.parent_id);
        seriesEvs.sort((a,b) => a.date_debut.localeCompare(b.date_debut));
        const lastEv = seriesEvs[seriesEvs.length - 1];

        // Tentative de deviner l'intervalle si la série a au moins 2 dates
        let calcInterval = 1;
        let calcPeriod = 'weeks';
        if (seriesEvs.length > 1) {
            const d1 = new Date(seriesEvs[0].date_debut);
            const d2 = new Date(seriesEvs[1].date_debut);
            const diffDays = Math.round((d2.getTime() - d1.getTime()) / 86400000);
            if (diffDays % 7 === 0 && diffDays < 28) {
                calcInterval = diffDays / 7;
                calcPeriod = 'weeks';
            } else {
                calcPeriod = 'months';
                calcInterval = Math.round(diffDays / 30) || 1;
            }
        }

        setRep({ active: true, interval: calcInterval, period: calcPeriod, date_limite: lastEv.date_debut, rotation: false });
    } else {
        setRep({ active: false, interval: 1, period: 'weeks', date_limite: format(addMonths(new Date(ev.date_debut), 1), 'yyyy-MM-dd'), rotation: false });
    }
    if (ev.type === 'Soirée Jeux' || ev.type.startsWith('Demi-')) fillHorairesException(ev.date_debut);
    setShowEventsListPanel(false); 
    setShowEventModal(true); 
  };
  
  const dupliquerEvenement = () => {
    const duplicated = { ...nouvelEvent, id: undefined, parent_id: undefined, titre: nouvelEvent.titre + ' (Copie)' };
    setNouvelEvent(duplicated);
    setEditMode('single');
  };

  const toggleMembreEvent = (id: string) => setNouvelEvent(prev => ({ ...prev, membres: prev.membres.includes(id) ? prev.membres.filter(m => m !== id) : [...prev.membres, id] }));
  const updateHoraire = (jour: string, type: 'debut' | 'fin' | 'pause', valeur: string | number) => {
    if (!membreActif) return;
    const newHoraires = { ...membreActif.horaires };
    if (!newHoraires[semaineActive]) newHoraires[semaineActive] = {};
    if (!newHoraires[semaineActive][jour]) newHoraires[semaineActive][jour] = { debut: '', fin: '', pause: 1 };
    newHoraires[semaineActive][jour][type] = valeur;
    setMembreActif({ ...membreActif, horaires: newHoraires });
  };
  const inverserSemaines = () => setMembreActif(membreActif ? { ...membreActif, horaires: { semaineA: JSON.parse(JSON.stringify(membreActif.horaires?.semaineB || {})), semaineB: JSON.parse(JSON.stringify(membreActif.horaires?.semaineA || {})) } } : null);

  const toggleSwapDate = (dateKey: string) => setSwapSession(prev => ({...prev, selectedDates: prev.selectedDates.includes(dateKey) ? prev.selectedDates.filter(d => d !== dateKey) : [...prev.selectedDates, dateKey]}));

  const validerSelectionSwap = () => {
    let newDates = [...swapSession.selectedDates];
    const samedis = newDates.filter(d => format(new Date(d), 'EEEE', { locale: fr }).toLowerCase() === 'samedi');
    if (samedis.length > 0) {
      if (confirm("Vous avez sélectionné un ou plusieurs samedi(s). Souhaitez-vous également échanger le(s) vendredi(s) précédent(s) ?")) {
        samedis.forEach(samedi => {
          const vendredi = format(subDays(new Date(samedi), 1), 'yyyy-MM-dd');
          if (!newDates.includes(vendredi)) newDates.push(vendredi);
        });
      }
    }
    setSwapSession(prev => ({...prev, step: 2, selectedDates: newDates}));
  };

  const executerEchange = async () => {
    if (!swapSession.m1Id || !swapSession.m2Id) return alert("Sélectionnez deux membres.");
    if (!isDraftMode && !confirm("Cet échange va être appliqué définitivement. Confirmer ?")) return;
    
    let newEquipe = isDraftMode ? [...draftEquipe] : [...equipe];
    let newEvenements = isDraftMode ? [...draftEvenements] : [...evenementsTous];

    const idx1 = newEquipe.findIndex(e => e.id === swapSession.m1Id);
    const idx2 = newEquipe.findIndex(e => e.id === swapSession.m2Id);
    if (idx1 < 0 || idx2 < 0) return;
    
    const eq1 = JSON.parse(JSON.stringify(newEquipe[idx1]));
    const eq2 = JSON.parse(JSON.stringify(newEquipe[idx2]));
    
    if (!eq1.horaires) eq1.horaires = {}; if (!eq1.horaires.exceptions) eq1.horaires.exceptions = {};
    if (!eq2.horaires) eq2.horaires = {}; if (!eq2.horaires.exceptions) eq2.horaires.exceptions = {};

    swapSession.selectedDates.forEach(dateKey => {
      const nomJour = format(new Date(dateKey), 'EEEE', { locale: fr }).toLowerCase();
      const typeSemaine = getISOWeek(new Date(dateKey)) % 2 !== 0 ? 'semaineA' : 'semaineB';
      
      const h1 = getHoraireForDay(eq1, dateKey, nomJour, typeSemaine);
      const h2 = getHoraireForDay(eq2, dateKey, nomJour, typeSemaine);

      eq1.horaires.exceptions[dateKey] = h2 ? { ...h2, isSwap: true } : { debut: '', fin: '', pause: 1, isSwap: true };
      eq2.horaires.exceptions[dateKey] = h1 ? { ...h1, isSwap: true } : { debut: '', fin: '', pause: 1, isSwap: true };

      newEvenements = newEvenements.map(ev => {
        if (ev.date_debut <= dateKey && ev.date_fin >= dateKey) {
          // Les absences (Congé, RTT…) restent attachées à la personne d'origine.
          // On ne les redistribue pas lors d'un échange de jours.
          if (ABSENCE_TYPES.includes(ev.type) || ev.type === GLISSEMENT) return ev;
          const hasM1 = ev.membres.includes(swapSession.m1Id);
          const hasM2 = ev.membres.includes(swapSession.m2Id);
          if (hasM1 !== hasM2) {
             let newMembres = [...ev.membres];
             if (hasM1) {
               newMembres = newMembres.filter(id => id !== swapSession.m1Id);
               newMembres.push(swapSession.m2Id);
             } else {
               newMembres = newMembres.filter(id => id !== swapSession.m2Id);
               newMembres.push(swapSession.m1Id);
             }
             return { ...ev, membres: newMembres };
          }
        }
        return ev;
      });
    });

    newEquipe[idx1] = eq1; newEquipe[idx2] = eq2;

    if (isDraftMode) {
      setDraftEquipe(newEquipe);
      setDraftEvenements(newEvenements);
      setSwapSession({ active: false, step: 1, selectedDates: [], m1Id: '', m2Id: '' });
    } else {
      await Promise.all([
        fetch(`/api/equipe/${eq1.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ horaires: eq1.horaires }) }),
        fetch(`/api/equipe/${eq2.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ horaires: eq2.horaires }) }),
      ]);

      const evsToUpdate = newEvenements.filter(ev => ev.id && JSON.stringify(ev.membres) !== JSON.stringify(evenementsTous.find(e => e.id === ev.id)?.membres));
      await Promise.all(evsToUpdate.map(ev => fetch(`/api/evenements/${ev.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ membres: ev.membres }) })));

      chargerEquipe(); chargerEvenements();
      setSwapSession({ active: false, step: 1, selectedDates: [], m1Id: '', m2Id: '' });
    }
  };

  const genererBlocsHoraires = (membresDuJour: any[]) => {
    const points = new Set<string>();
    membresDuJour.forEach(m => { if(m.debut && m.fin) { points.add(m.debut); points.add(m.fin); } });
    const timepoints = Array.from(points).sort((a, b) => timeToMins(a, true) - timeToMins(b, true)); 
    
    const blocs = [];
    for (let i = 0; i < timepoints.length - 1; i++) {
      const start = timepoints[i];
      const end = timepoints[i+1];
      const startMins = timeToMins(start, true);
      const endMins = timeToMins(end, true);
      
      const presents = membresDuJour.filter(m => timeToMins(m.debut) <= startMins && timeToMins(m.fin, true) >= endMins);
      if (presents.length > 0) blocs.push({ debut: start, fin: end, membresInfos: presents, noms: presents.map(p => p.nom).sort() });
    }
    return blocs;
  };

  /**
   * Contenu de chaque jour pour le calendrier imprimable : mêmes règles que la
   * vue mois (horaires moins absences, fériés), mais en texte, sans couleur.
   */
  const preparerCalendrier = (moisCoches: string[], horaires: boolean, sansLundiDimanche: boolean) => {
    const prenom = (id: string) => activeEquipe.find(m => m.id === id)?.nom.trim().split(/\s+/)[0];
    const quiEvenement = (ids: string[]) => {
      if (!ids?.length) return null;
      if (activeEquipe.length > 1 && activeEquipe.every(m => ids.includes(m.id))) return 'toute l’équipe';
      return ids.map(prenom).filter(Boolean).join(', ') || null;
    };
    const plage = (d?: string, f?: string) => d && f ? `${heureCourte(d)}–${heureCourte(f)}` : null;

    // Fermés le lundi et le dimanche : ces colonnes peuvent être retirées pour élargir les autres.
    const joursVisibles = (sansLundiDimanche ? [2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6, 0]);
    const NOMS_JOURS = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];
    return [...moisCoches].sort().map(cle => {
      const mois = new Date(`${cle}-01T12:00:00`);
      const feries: Record<string, string> = { ...getJoursFeriesLocaux(mois.getFullYear()), ...joursFeriesOfficiels };
      const jours = eachDayOfInterval({ start: startOfWeek(mois, { weekStartsOn: 1 }), end: endOfWeek(endOfMonth(mois), { weekStartsOn: 1 }) });
      const contenu: JourCalendrier[] = jours.map(jour => {
        const dateKey = format(jour, 'yyyy-MM-dd');
        const ferie = feries[dateKey] ?? null;
        const evs = activeEvenements.filter(e => e.date_debut <= dateKey && e.date_fin >= dateKey);
        const absEvs = evs.filter(e => ABSENCE_TYPES.includes(e.type));

        const parHoraire = new Map<string, { debut: string; noms: string[] }>();
        if (horaires && !ferie && !fermeturesNonTravaillees[dateKey]) {
          const typeSemaine = getISOWeek(jour) % 2 !== 0 ? 'semaineA' : 'semaineB';
          const nomJour = format(jour, 'EEEE', { locale: fr }).toLowerCase();
          activeEquipe.forEach(m => {
            const h = getHoraireForDay(m, dateKey, nomJour, typeSemaine, evs);
            if (!h) return;
            let segments = [{ debut: h.debut as string, fin: h.fin as string }];
            absEvs.filter(a => !a.membres?.length || a.membres.includes(m.id)).forEach(a => {
              segments = a.heure_debut && a.heure_fin ? segments.flatMap(sg => soustraireHeures(sg.debut, sg.fin, a.heure_debut!, a.heure_fin!)) : [];
            });
            segments.forEach(sg => {
              const cle = plage(sg.debut, sg.fin)!;
              if (!parHoraire.has(cle)) parHoraire.set(cle, { debut: sg.debut, noms: [] });
              parHoraire.get(cle)!.noms.push(m.nom.trim().split(/\s+/)[0]);
            });
          });
        }

        const absences = new Map<string, { type: string; horaire: string | null; noms: string[] }>();
        absEvs.forEach(a => {
          const type = a.type.replace('Demi-', '½ ');
          const horaire = plage(a.heure_debut, a.heure_fin);
          const cle = `${type}|${horaire}`;
          if (!absences.has(cle)) absences.set(cle, { type, horaire, noms: [] });
          const noms = a.membres?.length ? a.membres.map(prenom).filter((n): n is string => !!n) : ['toute l’équipe'];
          absences.get(cle)!.noms.push(...noms);
        });

        return {
          dateKey, dansLeMois: isSameMonth(jour, mois), ferie,
          vacances: vacances[dateKey] ?? [],
          presences: [...parHoraire.entries()].sort((a, b) => a[1].debut.localeCompare(b[1].debut)).map(([horaire, v]) => ({ horaire, noms: v.noms })),
          fermetures: evs.filter(e => e.type === FERMETURE).map(e =>
            [plage(e.heure_debut, e.heure_fin), e.titre && e.titre !== FERMETURE ? e.titre : null].filter(Boolean).join(' · ')),
          evenements: evs.filter(e => !ABSENCE_TYPES.includes(e.type) && e.type !== FERMETURE && e.type !== GLISSEMENT)
            .sort((a, b) => (a.heure_debut || '').localeCompare(b.heure_debut || ''))
            .map(e => ({ horaire: plage(e.heure_debut, e.heure_fin), type: e.type, titre: e.titre, qui: quiEvenement(e.membres) })),
          // Toute l'équipe absente (fermeture) : une mention plutôt que six prénoms.
          absences: [...absences.values()].map(a => activeEquipe.length > 1 && new Set(a.noms).size >= activeEquipe.length ? { ...a, noms: ['toute l’équipe'] } : a),
        };
      });
      const semaines: JourCalendrier[][] = [];
      for (let k = 0; k < contenu.length; k += 7) {
        const semaine = contenu.slice(k, k + 7).filter(j => joursVisibles.includes(new Date(j.dateKey + 'T12:00:00').getDay()));
        // Sans lundi ni dimanche, une semaine peut n'avoir que des jours du mois voisin : on la saute.
        if (semaine.some(j => j.dansLeMois)) semaines.push(semaine);
      }
      const titre = format(mois, 'MMMM yyyy', { locale: fr });
      return { titre: titre.charAt(0).toUpperCase() + titre.slice(1), jours: joursVisibles.map(d => NOMS_JOURS[d]), semaines };
    });
  };

  const imprimerCalendrier = (moisCoches: string[], horaires: boolean, sansLundiDimanche: boolean) => {
    const html = construireCalendrierHTML(preparerCalendrier(moisCoches, horaires, sansLundiDimanche));
    const w = window.open('', '_blank', 'width=1200,height=850');
    if (!w) { alert("La fenêtre d'impression a été bloquée par le navigateur."); return; }
    w.document.write(html); w.document.close(); w.focus();
    setTimeout(() => w.print(), 600);
  };

  const genererBlocsMensuels = (membresDuJour: any[]) => {
    const groupes: Record<string, any> = {};
    membresDuJour.forEach(m => {
      const key = `${m.debut}-${m.fin}`;
      if (!groupes[key]) groupes[key] = { debut: m.debut, fin: m.fin, membresInfos: [], noms: [] };
      groupes[key].membresInfos.push(m);
      groupes[key].noms.push(m.nom);
    });
    return Object.values(groupes).sort((a: any, b: any) => timeToMins(a.debut) - timeToMins(b.debut));
  };

  const calculerHeuresSemaine = (horairesSemaine: any) => {
    let totalMinutes = 0;
    Object.values(horairesSemaine || {}).forEach((h: any) => {
      if (h.debut && h.fin) {
        const diff = (timeToMins(h.fin, true) - timeToMins(h.debut)) - ((h.pause !== undefined ? h.pause : 1) * 60);
        if (diff > 0) totalMinutes += diff;
      }
    });
    return totalMinutes / 60;
  };

  const calculerPositionTop = (heureString: string, isEnd = false) => {
    if (!heureString) return 0;
    let [h, m] = heureString.split(':').map(Number);
    if (isEnd && h === 0 && m === 0) h = 24;
    return Math.max(0, Math.min(100, (((h - HEURE_DEBUT) * 60 + m) / ((HEURE_FIN - HEURE_DEBUT) * 60)) * 100));
  };

  const getNomsMembresEvent = (membresIds: string[]) => (!membresIds || membresIds.length === 0 || membresIds.length === activeEquipe.length) ? "Toute l'équipe" : membresIds.map(id => activeEquipe.find(e => e.id === id)?.nom).filter(Boolean).join(', ');

  const joursAffiches = useMemo(() => {
    const debutMois = startOfMonth(dateActuelle);
    const finMois = endOfMonth(debutMois);
    return vue === "Mois" ? eachDayOfInterval({ start: startOfWeek(debutMois, { weekStartsOn: 1 }), end: endOfWeek(finMois, { weekStartsOn: 1 }) }) : eachDayOfInterval({ start: startOfWeek(dateActuelle, { weekStartsOn: 1 }), end: endOfWeek(dateActuelle, { weekStartsOn: 1 }) });
  }, [dateActuelle, vue]);

  // Vue Semaine sur téléphone : une seule colonne de jour. À sept colonnes
  // plus la gouttière d'heures, il resterait une quarantaine de pixels par
  // jour. Comme sur le planning de l'accueil, on mémorise une date et non un
  // index, pour que la sélection retombe seule sur aujourd'hui quand on
  // change de semaine.
  const [jourSemaineChoisi, setJourSemaineChoisi] = useState<string | null>(null);
  const clesJoursSemaine = joursAffiches.map(j => format(j, 'yyyy-MM-dd'));
  const indexJourSemaine = (() => {
    const choisi = jourSemaineChoisi ? clesJoursSemaine.indexOf(jourSemaineChoisi) : -1;
    return choisi >= 0 ? choisi : Math.max(joursAffiches.findIndex(j => isToday(j)), 0);
  })();
  const joursSemaineVisibles = (isMobile && vue === "Semaine")
    ? joursAffiches.slice(indexJourSemaine, indexJourSemaine + 1)
    : joursAffiches;
  const nbColonnesSemaine = joursSemaineVisibles.length;

  const planningDays = useMemo(() =>
    eachDayOfInterval({ start: startOfWeek(planningDate, { weekStartsOn: 1 }), end: endOfWeek(planningDate, { weekStartsOn: 1 }) }).slice(1, 6),
  [planningDate]);

  // Fermetures d'une journée entière : bloquées dans le planning comme un férié.
  const planningFermetures = useMemo(() => {
    const out: Record<string, string> = {};
    planningDays.forEach(d => {
      const dk = format(d, 'yyyy-MM-dd');
      const f = evenements.find(e => estFermetureJournee(e) && e.date_debut <= dk && e.date_fin >= dk);
      if (f) out[dk] = f.titre && f.titre !== FERMETURE ? f.titre : 'Fermeture exceptionnelle';
    });
    return out;
  }, [planningDays, evenements]);

  const planningJoursFeries = useMemo(() => {
    const years = [...new Set(planningDays.map(d => d.getFullYear()))];
    const merged: Record<string, string> = { ...planningFermetures, ...Object.assign({}, ...years.map(y => getJoursFeriesLocaux(y))) };
    planningFeriesRef.current = merged;
    return merged;
  }, [planningDays, planningFermetures]);
  
  const [alertes, setAlertes] = useState<{amplitude: string[], heuresSupp: string[]}>({amplitude: [], heuresSupp: []});
  const [currentTimePct, setCurrentTimePct] = useState(() => {
    const now = new Date();
    return Math.max(0, Math.min(100, (((now.getHours() - HEURE_DEBUT) * 60 + now.getMinutes()) / ((HEURE_FIN - HEURE_DEBUT) * 60)) * 100));
  });
  useEffect(() => {
    const tick = () => {
      const now = new Date();
      setCurrentTimePct(Math.max(0, Math.min(100, (((now.getHours() - HEURE_DEBUT) * 60 + now.getMinutes()) / ((HEURE_FIN - HEURE_DEBUT) * 60)) * 100)));
    };
    const id = setInterval(tick, 60000);
    return () => clearInterval(id);
  }, []);
  
  useEffect(() => {
    if (!isDraftMode) return;
    const amps: string[] = [];
    const supps: string[] = [];

    if (vue === "Semaine") {
      activeEquipe.forEach(m => {
        let draftWeekMins = 0;
        let baseWeekMins = 0;
        let hasSwapThisWeek = false;

        joursAffiches.forEach(jour => {
          const dateKey = format(jour, 'yyyy-MM-dd');
          const nomJour = format(jour, 'EEEE', { locale: fr }).toLowerCase();
          const typeSemaine = getISOWeek(jour) % 2 !== 0 ? 'semaineA' : 'semaineB';
          const evsDuJour = activeEvenements.filter(e => e.date_debut <= dateKey && e.date_fin >= dateKey);

          const { expected, actual, amplitude, hasSwap } = getDailyMinutes(m, dateKey, nomJour, typeSemaine, evsDuJour, !!joursFeries[dateKey]);
          baseWeekMins += expected;
          draftWeekMins += actual;
          
          if (hasSwap) hasSwapThisWeek = true;
          if (amplitude > 10 * 60) amps.push(`⚠️ ${m.nom} dépasse 10h d'amplitude le ${format(jour, 'dd/MM')}`);
        });

        const diffMins = draftWeekMins - baseWeekMins;
        if (diffMins > 10) {
           if (hasSwapThisWeek) supps.push(`🔄 ${m.nom} : +${(diffMins / 60).toFixed(1)}h (Échange de jours)`);
           else supps.push(`📈 ${m.nom} : +${(diffMins / 60).toFixed(1)}h / prévu`);
        }
      });
    }

    setAlertes(prev => {
      const sameAmps = prev.amplitude.length === amps.length && prev.amplitude.every((a, i) => a === amps[i]);
      const sameSupps = prev.heuresSupp.length === supps.length && prev.heuresSupp.every((s, i) => s === supps[i]);
      if (sameAmps && sameSupps) return prev;
      return { amplitude: amps, heuresSupp: supps };
    });
  }, [activeEquipe, activeEvenements, joursAffiches, isDraftMode, vue, joursFeries]);

  const statsPerso = useMemo(() => {
    if (!membreActif || ongletMembre !== "suivi") return null;

    const currentYear = dateActuelle.getFullYear();
    let congesPrisJours = 0;
    let rttPrisJours = 0;
    let recupPriseHeures = 0;

    activeEvenements.forEach(ev => {
      if (getYear(new Date(ev.date_debut)) === currentYear && (!ev.membres.length || ev.membres.includes(membreActif.id))) {
        if (ev.type.includes('Congé')) {
          const factor = ev.type.startsWith('Demi-') ? 0.5 : 1;
          congesPrisJours += compterJoursTravailles(ev.date_debut, ev.date_fin, membreActif, joursFeries) * factor;
        }
        if (ev.type.includes('RTT')) {
          const factor = ev.type.startsWith('Demi-') ? 0.5 : 1;
          rttPrisJours += compterJoursTravailles(ev.date_debut, ev.date_fin, membreActif, joursFeries) * factor;
        }
        if (ev.type.includes('Récupération')) {
          if (ev.heure_debut && ev.heure_fin) recupPriseHeures += (timeToMins(ev.heure_fin, true) - timeToMins(ev.heure_debut)) / 60;
          else recupPriseHeures += (membreActif.heures_hebdo_base / 5);
        }
      }
    });

    // Absences hors système (périodes datées)
    for (const ab of (membreActif.absences_hs ?? [])) {
      const jours = compterJoursTravailles(ab.debut, ab.fin, membreActif, joursFeries);
      if (ab.type === 'conge') congesPrisJours += jours;
      else if (ab.type === 'rtt') rttPrisJours += jours;
      else recupPriseHeures += jours * (membreActif.heures_hebdo_base / 5);
    }

    const joursMois = eachDayOfInterval({ start: startOfMonth(dateActuelle), end: endOfMonth(dateActuelle) });
    let totalExpectedMois = 0;
    let totalActualMois = 0;

    joursMois.forEach(jour => {
      const dateKey = format(jour, 'yyyy-MM-dd');
      const nomJour = format(jour, 'EEEE', { locale: fr }).toLowerCase();
      const typeSemaine = getISOWeek(jour) % 2 !== 0 ? 'semaineA' : 'semaineB';
      const evsDuJour = activeEvenements.filter(e => e.date_debut <= dateKey && e.date_fin >= dateKey);
      
      const { expected, actual } = getDailyMinutes(membreActif, dateKey, nomJour, typeSemaine, evsDuJour, !!joursFeries[dateKey]);
      totalExpectedMois += expected;
      totalActualMois += actual;
    });

    const diffMoisHeures = (totalActualMois - totalExpectedMois) / 60;
    const eventsDuMois = activeEvenements.filter(e => 
      (!e.membres.length || e.membres.includes(membreActif.id)) &&
      (isSameMonth(new Date(e.date_debut), dateActuelle) || isSameMonth(new Date(e.date_fin), dateActuelle))
    ).sort((a,b) => a.date_debut.localeCompare(b.date_debut));

    return { congesPrisJours, rttPrisJours, recupPriseHeures, diffMoisHeures, eventsDuMois };
  }, [membreActif, dateActuelle, activeEvenements, joursFeries, ongletMembre]);

  const todayStr = format(new Date(), 'yyyy-MM-dd');
  const eventsEnCours = activeEvenementsTous.filter(e => !e.parent_id && e.date_debut <= todayStr && e.date_fin >= todayStr).sort((a,b) => a.date_debut.localeCompare(b.date_debut));
  const eventsAVenir = activeEvenementsTous.filter(e => !e.parent_id && e.date_debut > todayStr).sort((a,b) => a.date_debut.localeCompare(b.date_debut));
  const eventsPasses = activeEvenementsTous.filter(e => !e.parent_id && e.date_fin < todayStr).sort((a,b) => b.date_debut.localeCompare(a.date_debut));

  const groupesSeries = useMemo(() => {
     const groupes: Record<string, Evenement[]> = {};
     activeEvenementsTous.forEach(ev => {
        if (ev.parent_id) {
           if (!groupes[ev.parent_id]) groupes[ev.parent_id] = [];
           groupes[ev.parent_id].push(ev);
        }
     });
     Object.values(groupes).forEach(arr => arr.sort((a,b) => a.date_debut.localeCompare(b.date_debut)));
     return groupes;
  }, [activeEvenementsTous]);

  const heuresA = membreActif ? calculerHeuresSemaine(membreActif.horaires?.semaineA) : 0;
  const heuresB = membreActif ? calculerHeuresSemaine(membreActif.horaires?.semaineB) : 0;
  const ouvrirAjout = () => {
    const dStr = format(dateActuelle, 'yyyy-MM-dd');
    setNouvelEvent({...eventParDefaut, date_debut: dStr, date_fin: dStr});
    setEditMode('single');
    setRep({ active: false, interval: 1, period: 'weeks', date_limite: format(addMonths(new Date(), 1), 'yyyy-MM-dd'), rotation: false });
    setShowEventModal(true);
  };

  const moyenneHeures = (heuresA + heuresB) / 2;
  const diffHeures = membreActif ? moyenneHeures - membreActif.heures_hebdo_base : 0;

  return (
    <div style={{ minHeight: "100dvh", background: "var(--cream)" }}>
      <NavBar current="agenda" />

      {isDraftMode && (
        <div style={{ position: "fixed", top: "var(--nav-h)", left: 0, right: 0, background: "#f97316", color: "#fff", zIndex: 46 /* sous les fenêtres (≥ 50), qui gardent ainsi leur en-tête et leur croix visibles */, padding: isMobile ? "10px var(--page-pad-x)" : "12px 24px", display: "flex", flexDirection: "column", boxShadow: "0 4px 0 var(--ink)", borderBottom: "2.5px solid var(--ink)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", maxWidth: "96%", margin: "0 auto", width: "100%", flexWrap: "wrap", gap: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <span className="bc" style={{ fontSize: 15 }}>🛠️ Mode Prévision</span>
              {(alertes.amplitude.length > 0 || alertes.heuresSupp.length > 0) && (
                <span style={{ background: "rgba(255,255,255,0.2)", padding: "2px 10px", borderRadius: 20, fontSize: 11, fontWeight: 700 }}>
                  ⚠️ {alertes.amplitude.length + alertes.heuresSupp.length} alerte(s)
                </span>
              )}
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button onClick={toggleDraftMode} className="pop-btn pop-btn-outline" style={{ fontSize: 13, padding: "6px 14px", background: "rgba(255,255,255,0.15)", borderColor: "rgba(255,255,255,0.6)", color: "#fff" }}>Annuler</button>
              <button onClick={appliquerDraft} className="pop-btn" style={{ fontSize: 13, padding: "6px 14px", background: "#fff", color: "#f97316", borderColor: "rgba(255,255,255,0.8)" }}>Publier</button>
            </div>
          </div>
          {(alertes.amplitude.length > 0 || alertes.heuresSupp.length > 0) && (
            <div style={{ marginTop: 10, display: "flex", flexWrap: "wrap", gap: 6, maxHeight: 120, overflowY: "auto" }} className="hide-scrollbar">
              {alertes.amplitude.map((a, i) => <div key={`a-${i}`} style={{ background: "#fff1f2", color: "#e11d48", padding: "3px 10px", borderRadius: 6, fontSize: 11, fontWeight: 700, border: "1.5px solid #fda4af" }}>{a}</div>)}
              {alertes.heuresSupp.map((s, i) => <div key={`s-${i}`} style={{ background: s.includes('🔄') ? "#f3e8ff" : "#eff6ff", color: s.includes('🔄') ? "#9333ea" : "#2563eb", padding: "3px 10px", borderRadius: 6, fontSize: 11, fontWeight: 700, border: `1.5px solid ${s.includes('🔄') ? '#d8b4fe' : '#93c5fd'}` }}>{s}</div>)}
            </div>
          )}
        </div>
      )}

      {swapSession.active && swapSession.step === 1 && (
        <div style={{ position: "fixed", bottom: isMobile ? "calc(16px + var(--tabbar-h))" : 40, left: "50%", transform: "translateX(-50%)", maxWidth: "calc(100vw - 20px)", background: "var(--bleu)", color: "var(--ink)", zIndex: 100, padding: isMobile ? "10px 14px" : "14px 28px", borderRadius: isMobile ? 16 : 50, display: "flex", alignItems: "center", gap: isMobile ? 10 : 24, flexWrap: "wrap", justifyContent: "center", border: "2.5px solid var(--ink)", boxShadow: "4px 4px 0 var(--ink)" }}>
          <span className="bc" style={{ fontSize: 15 }}>🔄 Sélectionnez le(s) jour(s) à échanger</span>
          <div style={{ display: "flex", gap: 8 }}>
            <button onClick={() => setSwapSession({ active: false, step: 1, selectedDates: [], m1Id: '', m2Id: '' })} className="pop-btn pop-btn-outline" style={{ fontSize: 13, padding: "6px 14px" }}>Annuler</button>
            {swapSession.selectedDates.length > 0 && (
              <button onClick={validerSelectionSwap} className="pop-btn pop-btn-dark" style={{ fontSize: 13, padding: "6px 16px" }}>Valider ({swapSession.selectedDates.length})</button>
            )}
          </div>
        </div>
      )}

      {showSettings && (
        <div className="pop-card" style={{ position: "fixed", bottom: isMobile ? "calc(12px + var(--tabbar-h))" : 24, right: isMobile ? 12 : 24, left: isMobile ? 12 : undefined, width: isMobile ? "auto" : 260, padding: isMobile ? 16 : 20, zIndex: 50 }}>
          <p className="bc" style={{ fontSize: 13, marginBottom: 14, textTransform: "uppercase", letterSpacing: "0.06em" }}>Couleurs du Planning</p>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {[
              { label: 'Principale (Équipe)', key: 'accent' },
              { label: 'Sous-Équipe A', key: 'equipeA' },
              { label: 'Sous-Équipe B', key: 'equipeB' },
              { label: 'Équipe Mixte (Échange)', key: 'swap' },
              { label: 'Vacances Zone A', key: 'zoneA' },
              { label: 'Vacances Zone B', key: 'zoneB' },
              { label: 'Vacances Zone C', key: 'zoneC' }
            ].map(c => (
              <div key={c.key} style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <label style={{ fontSize: 12, fontWeight: 700, color: "var(--ink)" }}>{c.label}</label>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ fontSize: 10, fontFamily: "monospace", color: "rgba(0,0,0,0.4)", textTransform: "uppercase" }}>{couleurs[c.key as keyof typeof couleurs]}</span>
                  <input type="color" value={couleurs[c.key as keyof typeof couleurs]} onChange={e => setCouleurs({...couleurs, [c.key]: e.target.value})} style={{ width: 24, height: 24, borderRadius: 4, cursor: "pointer", border: "none", padding: 0 }} />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="pop-page" style={{ display: "flex", flexDirection: "column", gap: 20, paddingTop: isDraftMode ? (isMobile ? 210 : 160) : undefined }}>

      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>

        {isMobile ? (
          /* Téléphone : une barre de période, un sélecteur de vue et une
             rangée d'actions qui défile — plus d'amas de boutons sur 4 lignes.
             « Ajouter » devient le bouton rond flottant en bas à droite. */
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div className="pop-card" style={{ display: "flex", alignItems: "center", padding: 4, gap: 4 }}>
              <button onClick={() => setDateActuelle(vue === "Mois" ? subMonths(dateActuelle, 1) : subWeeks(dateActuelle, 1))} aria-label={vue === "Mois" ? "Mois précédent" : "Semaine précédente"} className="app-fleche">◀</button>
              <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", alignItems: "center", position: "relative" }}>
                <span className="bc" style={{ fontSize: 22, lineHeight: 1.05, textTransform: "capitalize", whiteSpace: "nowrap" }}>
                  {format(dateActuelle, 'MMMM yyyy', { locale: fr })}
                </span>
                {vue === "Semaine" && (
                  <span style={{ fontSize: 11, fontWeight: 800, color: "rgba(0,0,0,0.45)", textTransform: "uppercase", letterSpacing: "0.05em" }}>
                    S{getISOWeek(dateActuelle)} · {format(startOfWeek(dateActuelle, { weekStartsOn: 1 }), 'd', { locale: fr })}–{format(endOfWeek(dateActuelle, { weekStartsOn: 1 }), 'd MMM', { locale: fr })}
                  </span>
                )}
                {/* Sélecteurs natifs invisibles posés sur le titre : un tap ouvre la roue du téléphone. */}
                <div style={{ position: "absolute", inset: 0, display: "flex", opacity: 0 }}>
                  <select aria-label="Mois" value={dateActuelle.getMonth()} onChange={e => setDateActuelle(setMonth(dateActuelle, parseInt(e.target.value)))} style={{ flex: 1, minWidth: 0 }}>
                    {Array.from({ length: 12 }).map((_, i) => <option key={i} value={i}>{format(new Date(2000, i, 1), 'MMMM', { locale: fr })}</option>)}
                  </select>
                  <select aria-label="Année" value={dateActuelle.getFullYear()} onChange={e => setDateActuelle(setYear(dateActuelle, parseInt(e.target.value)))} style={{ width: "38%" }}>
                    {Array.from({ length: 10 }).map((_, i) => <option key={i} value={new Date().getFullYear() - 2 + i}>{new Date().getFullYear() - 2 + i}</option>)}
                  </select>
                </div>
              </div>
              <button onClick={() => setDateActuelle(vue === "Mois" ? addMonths(dateActuelle, 1) : addWeeks(dateActuelle, 1))} aria-label={vue === "Mois" ? "Mois suivant" : "Semaine suivante"} className="app-fleche">▶</button>
            </div>

            <div style={{ display: "flex", gap: 8 }}>
              <div className="app-segment" role="tablist" aria-label="Vue">
                {(["Mois", "Semaine"] as const).map(v => (
                  <button key={v} role="tab" aria-selected={vue === v} onClick={() => setVue(v)} data-actif={vue === v || undefined}>{v}</button>
                ))}
              </div>
              <button onClick={() => setDateActuelle(new Date())} className="app-puce" style={{ flexShrink: 0 }}>Aujourd&apos;hui</button>
            </div>

            <div className="app-puces" role="toolbar" aria-label="Actions de l'agenda">
              {!isDraftMode && (
                <button onClick={toggleDraftMode} className="app-puce" style={{ background: "#fff7ed", borderColor: "#fb923c", color: "#ea580c" }}>🛠️ Prévision</button>
              )}
              <button onClick={() => setShowEventsListPanel(true)} className="app-puce">📋 Événements</button>
              <button onClick={() => { setOngletMembre("profil"); setShowEquipePanel(true); }} className="app-puce">👥 Équipe</button>
              <button onClick={() => setCalendrierPdf({ mois: [format(dateActuelle, 'yyyy-MM')], annee: dateActuelle.getFullYear(), horaires: true, sansLundiDimanche: true })} className="app-puce">🖨️ Calendrier PDF</button>
              <button onClick={() => setShowSettings(!showSettings)} className="app-puce" data-actif={showSettings || undefined}>🎨 Couleurs</button>
            </div>

            <button onClick={ouvrirAjout} className="app-fab" aria-label="Ajouter un événement">+</button>
          </div>
        ) : (
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "flex-start", gap: 16 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div>
              <div className="bc" style={{ fontSize: isMobile ? 44 : 80, lineHeight: 0.9, textTransform: "uppercase", letterSpacing: "-1px", background: "linear-gradient(135deg, #0d0d0d 40%, var(--purple))", WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent" }}>Agenda</div>
              <div className="bc" style={{ fontSize: isMobile ? 13 : 16, color: "rgba(0,0,0,0.35)", marginTop: 4, textTransform: "uppercase", letterSpacing: "0.06em" }}>
                {vue === "Mois"
                  ? `${format(dateActuelle, 'MMMM yyyy', { locale: fr })} · Vue Stickers`
                  : `Semaine ${getISOWeek(dateActuelle)} · ${format(startOfWeek(dateActuelle, { weekStartsOn: 1 }), 'd', { locale: fr })}–${format(endOfWeek(dateActuelle, { weekStartsOn: 1 }), 'd MMM yyyy', { locale: fr })}`
                }
              </div>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
              <button onClick={() => setDateActuelle(vue === "Mois" ? subMonths(dateActuelle, 1) : subWeeks(dateActuelle, 1))} className="pop-btn pop-btn-outline" style={{ padding: isMobile ? "4px 10px" : "8px 12px", minHeight: isMobile ? 34 : undefined, fontSize: 14 }}>◀</button>
              <div className="pop-card" style={{ display: "flex", padding: "4px 6px", gap: 0 }}>
                <select value={dateActuelle.getMonth()} onChange={e => setDateActuelle(setMonth(dateActuelle, parseInt(e.target.value)))} style={{ background: "transparent", border: "none", padding: "6px 8px", fontWeight: 700, fontSize: 13, color: "var(--ink)", cursor: "pointer", outline: "none", fontFamily: "inherit" }} className="capitalize">
                  {Array.from({ length: 12 }).map((_, i) => <option key={i} value={i}>{format(new Date(2000, i, 1), 'MMMM', { locale: fr })}</option>)}
                </select>
                <select value={dateActuelle.getFullYear()} onChange={e => setDateActuelle(setYear(dateActuelle, parseInt(e.target.value)))} style={{ background: "transparent", border: "none", padding: "6px 8px", fontWeight: 700, fontSize: 13, color: "var(--ink)", cursor: "pointer", outline: "none", fontFamily: "inherit" }}>
                  {Array.from({ length: 10 }).map((_, i) => <option key={i} value={new Date().getFullYear() - 2 + i}>{new Date().getFullYear() - 2 + i}</option>)}
                </select>
              </div>
              <button onClick={() => setDateActuelle(new Date())} className="pop-btn pop-btn-outline" style={{ fontSize: isMobile ? 12 : 13, padding: isMobile ? "4px 10px" : "8px 14px", minHeight: isMobile ? 34 : undefined }}>Aujourd'hui</button>
              <button onClick={() => setDateActuelle(vue === "Mois" ? addMonths(dateActuelle, 1) : addWeeks(dateActuelle, 1))} className="pop-btn pop-btn-outline" style={{ padding: isMobile ? "4px 10px" : "8px 12px", minHeight: isMobile ? 34 : undefined, fontSize: 14 }}>▶</button>
              <div className="pop-card" style={{ display: "flex", padding: 4, gap: 0 }}>
                <button onClick={() => setVue("Mois")} className="pop-btn" style={{ fontSize: isMobile ? 12 : 13, padding: isMobile ? "4px 12px" : "6px 16px", minHeight: isMobile ? 34 : undefined, background: vue === "Mois" ? "var(--yellow)" : "transparent", boxShadow: vue === "Mois" ? "2px 2px 0 var(--ink)" : "none", border: vue === "Mois" ? "2px solid var(--ink)" : "2px solid transparent" }}>Mois</button>
                <button onClick={() => setVue("Semaine")} className="pop-btn" style={{ fontSize: isMobile ? 12 : 13, padding: isMobile ? "4px 12px" : "6px 16px", minHeight: isMobile ? 34 : undefined, background: vue === "Semaine" ? "var(--yellow)" : "transparent", boxShadow: vue === "Semaine" ? "2px 2px 0 var(--ink)" : "none", border: vue === "Semaine" ? "2px solid var(--ink)" : "2px solid transparent" }}>Semaine</button>
              </div>
            </div>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            {!isDraftMode && (
              <button onClick={toggleDraftMode} className="pop-btn pop-btn-outline" style={{ fontSize: isMobile ? 12 : 13, padding: isMobile ? "4px 10px" : undefined, minHeight: isMobile ? 34 : undefined, background: "#fff7ed", borderColor: "#fb923c", color: "#ea580c" }}>
                🛠️ Prévision
              </button>
            )}
            <button onClick={() => setShowEventsListPanel(true)} className="pop-btn pop-btn-outline" style={{ fontSize: isMobile ? 12 : 13, padding: isMobile ? "4px 10px" : undefined, minHeight: isMobile ? 34 : undefined }}>Événements</button>
            <button onClick={() => setCalendrierPdf({ mois: [format(dateActuelle, 'yyyy-MM')], annee: dateActuelle.getFullYear(), horaires: true, sansLundiDimanche: true })} className="pop-btn pop-btn-outline" title="Calendrier du mois à imprimer (A4 paysage, noir et blanc)" style={{ fontSize: isMobile ? 12 : 13, padding: isMobile ? "4px 10px" : undefined, minHeight: isMobile ? 34 : undefined }}>Calendrier PDF</button>
            <button onClick={() => { setOngletMembre("profil"); setShowEquipePanel(true); }} className="pop-btn pop-btn-outline" style={{ fontSize: isMobile ? 12 : 13, padding: isMobile ? "4px 10px" : undefined, minHeight: isMobile ? 34 : undefined }}>Équipe</button>
            <button onClick={() => setShowSettings(!showSettings)} className="pop-btn pop-btn-outline" style={{ fontSize: isMobile ? 12 : 13, padding: isMobile ? "4px 10px" : "6px 10px", minHeight: isMobile ? 34 : undefined }}>Réglages</button>
            <button onClick={ouvrirAjout} className="pop-btn pop-btn-dark" style={{ fontSize: isMobile ? 12 : 13, padding: isMobile ? "4px 12px" : undefined, minHeight: isMobile ? 34 : undefined }}>+ Ajouter</button>
          </div>
        </div>
        )}

        {/* Sélecteur de jour — la grille Semaine mobile n'affiche qu'une colonne */}
        {isMobile && vue === "Semaine" && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 4 }}>
            {joursAffiches.map((jour, i) => {
              const actif = i === indexJourSemaine;
              const cejour = isToday(jour);
              return (
                <button key={format(jour, 'yyyy-MM-dd')} onClick={() => setJourSemaineChoisi(clesJoursSemaine[i])}
                  style={{
                    display: "flex", flexDirection: "column", alignItems: "center", gap: 1,
                    padding: "6px 0", minHeight: "var(--tap)", cursor: "pointer", fontFamily: "inherit",
                    background: actif ? "var(--ink)" : cejour ? couleurs.accent : "var(--white)",
                    color: actif ? "var(--cream)" : "var(--ink)",
                    border: "2px solid var(--ink)", borderRadius: 8,
                    boxShadow: actif ? "2px 2px 0 var(--ink)" : "none",
                  }}>
                  <span style={{ fontSize: 9, fontWeight: 900, textTransform: "uppercase", letterSpacing: "0.04em", opacity: 0.7 }}>
                    {format(jour, 'EEEEE', { locale: fr })}
                  </span>
                  <span className="bc" style={{ fontSize: 16, lineHeight: 1 }}>{format(jour, 'd')}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* `flex: 1` vaut `flex: 1 1 0%` : la hauteur de la carte vient de
            l'espace libre du conteneur, pas de son contenu. Sur desktop il en
            reste assez pour les six rangees du mois ; sur telephone l'entete
            en mange la majeure partie et `overflow: hidden` coupait le
            calendrier au bout de deux rangees. La carte prend donc sa hauteur
            naturelle sur telephone, et c'est la page qui defile. */}
        <div className="pop-card" style={{ display: "flex", flexDirection: "column", overflow: "hidden", flex: isMobile ? "none" : 1 }}>
          <div style={{ display: "grid", borderBottom: "2px solid var(--ink)", background: "var(--ink)", borderRadius: "10px 10px 0 0", gridTemplateColumns: vue === "Semaine" ? `60px repeat(${nbColonnesSemaine}, minmax(0, 1fr))` : "repeat(7, minmax(0, 1fr))" }}>
            {vue === "Semaine" && <div style={{ padding: "10px 0" }}></div>}
            {vue === "Semaine"
              ? joursSemaineVisibles.map((jour) => {
                  const today = isToday(jour);
                  return (
                    <div key={format(jour, 'yyyy-MM-dd')} style={{ padding: "8px 0", textAlign: "center", background: today ? couleurs.accent : "transparent", borderBottom: today ? "2px solid var(--ink)" : "none", marginBottom: today ? -2 : 0, borderRadius: today ? "0" : "0" }}>
                      <div className="bc" style={{ fontSize: 10, letterSpacing: "0.08em", color: today ? "var(--ink)" : "rgba(255,255,255,0.6)", textTransform: "uppercase" }}>{format(jour, 'EEE', { locale: fr })}</div>
                      <div className="bc" style={{ fontSize: 22, lineHeight: 1, fontWeight: 900, color: today ? "var(--ink)" : "var(--white)", marginTop: 1 }}>{format(jour, 'd')}</div>
                    </div>
                  );
                })
              : ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'].map(jour => (
                  <div key={jour} className="bc" style={{ padding: "10px 0", textAlign: "center", color: "rgba(255,255,255,0.6)", fontSize: 11, letterSpacing: "0.08em" }}>{jour}</div>
                ))
            }
          </div>

          {/* Rainbow colour stripe — echo of the navbar arc-en-ciel */}
          <div style={{ height: 6, background: "linear-gradient(90deg,#a8e063 0%,#a8e063 16.6%,#f472b6 16.6%,#f472b6 33.2%,#60a5fa 33.2%,#60a5fa 49.8%,#f87171 49.8%,#f87171 66.4%,#fb923c 66.4%,#fb923c 83%,#c084fc 83%,#c084fc 100%)", flexShrink: 0 }}></div>

          {vue === "Mois" ? (
            /* `1fr` vaut `minmax(auto, 1fr)` : toutes les rangées s'alignent
               sur la plus chargée, ce qui gonfle la grille dès qu'une cellule
               déborde. Sur téléphone chaque rangée prend sa propre hauteur. */
            <div style={{ flex: 1, display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gridAutoRows: isMobile ? "minmax(66px, auto)" : "1fr" }}>
              {joursAffiches.map((jour, i) => {
                const dateKey = format(jour, 'yyyy-MM-dd');
                const nomFerie = joursFeries[dateKey];
                const zonesVacances = vacances[dateKey] || [];
                const typeSemaine = getISOWeek(jour) % 2 !== 0 ? 'semaineA' : 'semaineB';
                const nomJour = format(jour, 'EEEE', { locale: fr }).toLowerCase();
                const isSelectedForSwap = swapSession.selectedDates.includes(dateKey);
                
                const evenementsDuJour = activeEvenements.filter(e => e.date_debut <= dateKey && e.date_fin >= dateKey);
                // Pour l'affichage : les provisoires aussi, hachurés.
                const evsAffichesDuJour = activeEvenementsTous.filter(e => e.date_debut <= dateKey && e.date_fin >= dateKey);
                const provisoiresDuJour = evsAffichesDuJour.filter(e => estProvisoire(e) && !['Soirée Jeux', 'Heures Exceptionnelles', FERMETURE].includes(e.type));
                let presencesDuJour: any[] = [];

                if (!nomFerie) {
                  activeEquipe.forEach(m => {
                    const h = getHoraireForDay(m, dateKey, nomJour, typeSemaine, evenementsDuJour);
                    if (h && h.debut && h.fin) {
                      let segments = [{ debut: h.debut, fin: h.fin }];
                      const eventsMembre = evenementsDuJour.filter(e => ABSENCE_TYPES.includes(e.type) && (!e.membres || e.membres.length === 0 || e.membres.includes(m.id)));
                      
                      eventsMembre.forEach(ev => {
                        if (!ev.heure_debut || !ev.heure_fin) {
                          segments = [];
                        } else {
                          const newSegments: any[] = [];
                          segments.forEach(seg => {
                            newSegments.push(...soustraireHeures(seg.debut, seg.fin, ev.heure_debut!, ev.heure_fin!));
                          });
                          segments = newSegments;
                        }
                      });

                      segments.forEach(seg => presencesDuJour.push({ nom: m.nom, groupe: m.groupe, debut: seg.debut, fin: seg.fin, id: m.id, couleur: m.horaires?.couleur }));
                    }
                  });
                }

                const blocsHoraires = genererBlocsMensuels(presencesDuJour);
                const specialEvsDuJour = evenementsDuJour.filter(e => ['Soirée Jeux', 'Heures Exceptionnelles'].includes(e.type));
                const blocsToShowMois = blocsHoraires.filter((bloc: any) =>
                  !specialEvsDuJour.some(ev => {
                    const coversMembers = !ev.membres.length || bloc.membresInfos.every((m: any) => ev.membres.includes(m.id));
                    if (!ev.heure_debut || !ev.heure_fin) return coversMembers;
                    const evS = timeToMins(ev.heure_debut); const evE = timeToMins(ev.heure_fin, true);
                    const bS = timeToMins(bloc.debut);      const bE = timeToMins(bloc.fin, true);
                    return coversMembers && evS <= bS && evE >= bE;
                  })
                );

                return (
                  <div key={i}
                    className={!isSelectedForSwap && isToday(jour) ? 'today-hatch' : ''}
                    onClick={() => {
                      if (swapSession.active && swapSession.step === 1) toggleSwapDate(dateKey);
                      else setSelectedDay(dateKey);
                    }}
                    onMouseEnter={e => {
                      if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
                      const rect = e.currentTarget.getBoundingClientRect();
                      hoverTimerRef.current = setTimeout(() => {
                        setHoveredDay(dateKey);
                        setHoverPos({ x: rect.right, y: rect.top });
                      }, 350);
                    }}
                    onMouseLeave={() => {
                      if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
                      setHoveredDay(null);
                    }}
                    style={{
                      borderRight: "1.5px solid rgba(0,0,0,0.09)",
                      borderBottom: "1.5px solid rgba(0,0,0,0.09)",
                      background: isSelectedForSwap ? "rgba(96,165,250,0.12)" : isToday(jour) ? undefined : isSameMonth(jour, dateActuelle) ? "var(--white)" : "rgba(0,0,0,0.025)",
                      outline: isSelectedForSwap ? "3px solid var(--bleu)" : "none",
                      outlineOffset: -3,
                      position: "relative",
                      display: "flex",
                      flexDirection: "column",
                      minHeight: isMobile ? 66 : 120,
                      cursor: "pointer",
                    }}>

                    {/* Header row: event dots + vacation pastilles + day number */}
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", padding: isMobile ? "4px 4px 2px" : "7px 7px 4px", zIndex: 20, pointerEvents: "none" }}>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 3, flex: 1, marginRight: 4, marginTop: 2 }}>
                        {!nomFerie && evsAffichesDuJour.filter(e => !['Soirée Jeux', 'Heures Exceptionnelles', FERMETURE].includes(e.type)).map((ev, idx) => (
                          <div key={`dot-${idx}`} title={estProvisoire(ev) ? `${ev.type} (provisoire)` : undefined} style={{ width: 9, height: 9, borderRadius: "50%", backgroundColor: getEventColor(ev.type), border: "1.5px solid var(--ink)", flexShrink: 0, ...styleProvisoire(ev) }}></div>
                        ))}
                      </div>
                      <VacancePastilles zones={zonesVacances} size={isMobile ? 11 : 17} style={{ flexShrink: 0, marginRight: isMobile ? 2 : 4, marginTop: 1 }} />
                      {isToday(jour) ? (
                        <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
                          <span className="bc" style={{ fontSize: isMobile ? 15 : 20, lineHeight: 1, letterSpacing: "-0.5px" }}>
                            {format(jour, 'd')}
                          </span>
                          <span style={{ background: "var(--ink)", color: "var(--yellow)", borderRadius: 4, padding: "1px 5px", fontSize: 9, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".06em" }}>
                            AUJ.
                          </span>
                        </div>
                      ) : (
                        <span style={{
                          fontWeight: 900, fontSize: isMobile ? 12 : 13, display: "flex", alignItems: "center", justifyContent: "center",
                          width: isMobile ? 18 : 26, height: isMobile ? 18 : 26, borderRadius: "50%", flexShrink: 0,
                          background: "transparent",
                          color: nomFerie ? "var(--rouge)" : "var(--ink)",
                        }}>
                          {format(jour, 'd')}
                        </span>
                      )}
                    </div>

                    {/* Event blocks — overflow:visible so rotated stickers aren't clipped by the header */}
                    <div style={{ flex: 1, display: "flex", flexDirection: "column", padding: isMobile ? "0 3px 3px" : "0 5px 5px", gap: isMobile ? 2 : 4, zIndex: 10 }}>
                      {evsAffichesDuJour.filter(e => e.type === FERMETURE).map((ev, idx) => (
                        <div key={`ferm-${idx}`} className="bc" onClick={e => { e.stopPropagation(); ouvrirEditionEvenement(ev, 'single'); }}
                          title={(ev.titre || FERMETURE) + (estProvisoire(ev) ? ' (provisoire)' : '')}
                          style={{ background: "repeating-linear-gradient(-45deg, #d4d4d4 0 5px, #bdbdbd 5px 10px)", border: estProvisoire(ev) ? "2px dashed var(--ink)" : "2px solid var(--ink)", borderRadius: 6, padding: "4px 7px", fontWeight: 900, fontSize: 10, textTransform: "uppercase", letterSpacing: "0.06em", boxShadow: "2px 2px 0 var(--ink)", lineHeight: 1.2, cursor: "pointer", pointerEvents: "auto", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          🔒 Fermé{ev.heure_debut && ev.heure_fin ? ` ${ev.heure_debut}–${ev.heure_fin}` : ''}{ev.titre && ev.titre !== FERMETURE ? ` · ${ev.titre}` : ''}
                        </div>
                      ))}
                      {/* Demandes provisoires (congés, absences…) : hachurées, elles ne retirent encore personne des horaires */}
                      {!nomFerie && !isMobile && provisoiresDuJour.map((ev, idx) => (
                        <div key={`prov-${idx}`} onClick={e => { e.stopPropagation(); ouvrirEditionEvenement(ev, 'single'); }}
                          title="Provisoire : pas encore compté"
                          style={{ background: getEventColor(ev.type), border: "1.5px dashed var(--ink)", borderRadius: 5, padding: "2px 6px", fontSize: 9, fontWeight: 800, lineHeight: 1.3, cursor: "pointer", pointerEvents: "auto", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", ...styleProvisoire(ev) }}>
                          ⏳ {getEventIcon(ev.type)} {ev.membres.length ? `${getNomsMembresEvent(ev.membres)} · ` : ''}{ev.type.replace('Demi-', '1/2 ')}
                        </div>
                      ))}
                      {nomFerie && joursFeriesOfficiels[dateKey] && (
                        <div className="bc" style={{ background: "var(--yellow)", border: "2px solid var(--ink)", borderRadius: 6, padding: "4px 7px", fontWeight: 900, fontSize: 10, textTransform: "uppercase", letterSpacing: "0.06em", boxShadow: "2px 2px 0 var(--ink)", transform: "rotate(-2deg)", transformOrigin: "center", alignSelf: "stretch", lineHeight: 1.2 }}>
                          {nomFerie}
                        </div>
                      )}
                      {blocsToShowMois.map((bloc: any, idx: number) => {
                        const bgColor = getBlocColor(bloc.membresInfos, activeEquipe);
                        const absInBloc = evenementsDuJour.filter(e => (ABSENCE_TYPES.includes(e.type) || e.type === GLISSEMENT) && e.membres.some(mId => bloc.membresInfos.find((m:any) => m.id === mId)));
                        const isSingleBloc = blocsToShowMois.length === 1;
                        return (
                          <div key={idx} style={{ background: bgColor, border: "2px solid var(--ink)", borderRadius: 6, padding: isSingleBloc ? "5px 8px" : "3px 6px", display: "flex", flexDirection: "column", gap: isSingleBloc ? 2 : 1, boxShadow: "2px 2px 0 var(--ink)", transform: idx % 2 === 0 ? "rotate(-1.5deg)" : "rotate(1deg)", transformOrigin: "center" }}>
                            <div style={{ display: "flex", gap: 3, flexWrap: "wrap", alignItems: "flex-end" }}>
                              {bloc.membresInfos.map((m: any, mIdx: number) => {
                                const tilt = (((m.nom.charCodeAt(0) + mIdx * 7) % 9) - 4) * 0.8;
                                return (
                                  <span key={mIdx} className="bc" style={{ fontSize: isSingleBloc ? 14 : 12, lineHeight: 1, display: "inline-block", flexShrink: 0, color: getMemberColor(m), WebkitTextStroke: "1px var(--ink)", filter: "drop-shadow(1px 1px 0 #0d0d0d)", transform: `rotate(${tilt}deg)` }}>
                                    {m.nom.trim()[0].toUpperCase()}
                                  </span>
                                );
                              })}
                            </div>
                            {/* Sur téléphone la cellule fait une cinquantaine de
                                pixels de large : on garde les initiales, qui
                                portent la couleur, et on laisse le type
                                d'absence et l'horaire à la fiche du jour, qui
                                s'ouvre d'une tape. */}
                            {!isMobile && absInBloc.map((abs, aIdx) => (
                              <span key={aIdx} style={{ fontSize: 8, fontWeight: 800, background: abs.type === GLISSEMENT ? getEventColor(GLISSEMENT) : "var(--rose)", color: "var(--ink)", border: "1px solid var(--ink)", borderRadius: 3, padding: "0 3px" }}>{etiquetteBadge(abs.type)}</span>
                            ))}
                            {!isMobile && <span style={{ fontSize: isSingleBloc ? 10 : 9, fontWeight: 600, opacity: 0.65 }}>{bloc.debut}–{bloc.fin}</span>}
                          </div>
                        );
                      })}
                      {evsAffichesDuJour.filter(e => ['Soirée Jeux', 'Heures Exceptionnelles'].includes(e.type)).map((ev, idx) => {
                        const membresEv = ev.membres.length > 0 ? activeEquipe.filter(m => ev.membres.includes(m.id)) : [];
                        return (
                          <div key={`ev-m-${idx}`}
                            onClick={(e) => { e.stopPropagation(); ouvrirEditionEvenement(ev, 'single'); }}
                            title={estProvisoire(ev) ? 'Provisoire : pas encore compté' : undefined}
                            style={{ background: getEventColor(ev.type), border: "2px solid var(--ink)", borderRadius: 6, padding: "3px 6px", display: "flex", flexDirection: "column", gap: 1, cursor: "pointer", pointerEvents: "auto", boxShadow: "2px 2px 0 var(--ink)", transform: idx % 2 === 0 ? "rotate(1.5deg)" : "rotate(-1deg)", transformOrigin: "center", ...styleProvisoire(ev) }}>
                            {membresEv.length > 0 && (
                              <div style={{ display: "flex", gap: 3, flexWrap: "wrap", alignItems: "flex-end", marginBottom: 1 }}>
                                {membresEv.map((m, mIdx) => {
                                  const tilt = (((m.nom.charCodeAt(0) + mIdx * 7) % 9) - 4) * 0.8;
                                  return (
                                    <span key={m.id} className="bc" style={{ fontSize: 12, lineHeight: 1, display: "inline-block", flexShrink: 0, color: getMemberColor({ groupe: m.groupe, couleur: m.horaires?.couleur }), WebkitTextStroke: "1px var(--ink)", filter: "drop-shadow(1px 1px 0 #0d0d0d)", transform: `rotate(${tilt}deg)` }}>
                                      {m.nom.trim()[0].toUpperCase()}
                                    </span>
                                  );
                                })}
                              </div>
                            )}
                            <span style={{ fontWeight: 800, fontSize: 10, lineHeight: 1.2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{getEventIcon(ev.type)} {ev.titre}</span>
                            {ev.heure_debut && <span style={{ fontSize: 9, fontWeight: 600, opacity: 0.65 }}>{ev.heure_debut}–{ev.heure_fin}</span>}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div style={{ flex: 1, display: "flex", position: "relative", minHeight: 900, overflow: "hidden", background: "rgba(0,0,0,0.01)" }}>
              <div style={{ position: "absolute", inset: 0, zIndex: 0, pointerEvents: "none", marginLeft: 60 }}>
                {HEURES_GRILLE.map((heure, i) => (
                  <div key={i} style={{ position: "absolute", width: "100%", borderTop: "1px solid rgba(0,0,0,0.07)", top: `${calculerPositionTop(heure + ':00')}%` }}></div>
                ))}
              </div>
              {joursAffiches.some(j => isToday(j)) && (
                <div style={{ position: "absolute", left: 60, right: 0, top: `${currentTimePct}%`, zIndex: 90, pointerEvents: "none", display: "flex", alignItems: "center" }}>
                  <div style={{ width: 10, height: 10, borderRadius: "50%", background: "var(--rouge)", border: "2px solid white", flexShrink: 0, marginLeft: -5 }}></div>
                  <div style={{ flex: 1, height: 2, background: "var(--rouge)", opacity: 0.75 }}></div>
                </div>
              )}
              <div style={{ width: 60, borderRight: "1.5px solid rgba(0,0,0,0.1)", display: "flex", flexDirection: "column", background: "var(--white)", zIndex: 10, position: "relative" }}>
                {HEURES_GRILLE.map((heure, i) => (
                  <div key={i} style={{ position: "absolute", width: "100%", fontSize: 11, fontWeight: 700, color: "rgba(0,0,0,0.35)", textAlign: "center", top: `${calculerPositionTop(heure + ':00')}%`, marginTop: -7 }}>
                    {heure}:00
                  </div>
                ))}
              </div>
              <div style={{ flex: 1, display: "grid", gridTemplateColumns: `repeat(${nbColonnesSemaine}, minmax(0, 1fr))`, position: "relative" }}>
                <div style={{ position: "absolute", inset: 0, display: "grid", gridTemplateColumns: `repeat(${nbColonnesSemaine}, minmax(0, 1fr))`, pointerEvents: "none" }}>
                  {Array.from({ length: nbColonnesSemaine }).map((_, i) => (
                    <div key={i} style={{ borderRight: "1px solid rgba(0,0,0,0.07)" }}></div>
                  ))}
                </div>

                {joursSemaineVisibles.map((jour, i) => {
                  const dateKey = format(jour, 'yyyy-MM-dd');
                  const nomFerie = joursFeries[dateKey];
                  const zonesVacances = vacances[dateKey] || [];
                  const typeSemaine = getISOWeek(jour) % 2 !== 0 ? 'semaineA' : 'semaineB';
                  const nomJour = format(jour, 'EEEE', { locale: fr }).toLowerCase();
                  const isSelectedForSwap = swapSession.selectedDates.includes(dateKey);
                  
                  const evenementsDuJour = activeEvenements.filter(e => e.date_debut <= dateKey && e.date_fin >= dateKey);
                  // Pour l'affichage : les provisoires aussi, hachurés.
                  const evsAffichesDuJour = activeEvenementsTous.filter(e => e.date_debut <= dateKey && e.date_fin >= dateKey);
                  
                  const absencesDay = evenementsDuJour.filter(e => ABSENCE_TYPES.includes(e.type));
                  // Un glissement ne s'affiche pas à part : il déplace déjà le bloc de présence.
                  const eventsGrille = evsAffichesDuJour.filter(e => !ABSENCE_TYPES.includes(e.type) && e.type !== GLISSEMENT && e.date_debut === e.date_fin && e.heure_debut && e.heure_fin);
                  const eventsBottom = evsAffichesDuJour.filter(e => !ABSENCE_TYPES.includes(e.type) && e.type !== GLISSEMENT && (e.date_debut !== e.date_fin || (!e.heure_debut && !e.heure_fin)));
                  // Absences et glissements provisoires : en haut de la colonne. Confirmés, ils
                  // s'affichent dans les blocs de présence ; provisoires, ils n'en retirent encore personne.
                  const provisoiresHaut = evsAffichesDuJour.filter(e => estProvisoire(e) && (ABSENCE_TYPES.includes(e.type) || e.type === GLISSEMENT));

                  let presencesDuJour: any[] = [];
                  let attendusDuJour = 0;

                  if (!nomFerie) {
                    activeEquipe.forEach(m => {
                      const h = getHoraireForDay(m, dateKey, nomJour, typeSemaine, evenementsDuJour);
                      if (h && h.debut && h.fin) {
                        attendusDuJour++;
                        let segments = [{ debut: h.debut, fin: h.fin }];
                        const eventsMembre = absencesDay.filter(e => (!e.membres || e.membres.length === 0 || e.membres.includes(m.id)));
                        eventsMembre.forEach(ev => {
                          if (!ev.heure_debut || !ev.heure_fin) segments = []; 
                          else {
                            const newSegments: any[] = [];
                            segments.forEach(seg => newSegments.push(...soustraireHeures(seg.debut, seg.fin, ev.heure_debut!, ev.heure_fin!)));
                            segments = newSegments;
                          }
                        });
                        segments.forEach(seg => presencesDuJour.push({ nom: m.nom, groupe: m.groupe, debut: seg.debut, fin: seg.fin, id: m.id, couleur: m.horaires?.couleur }));
                      }
                    });
                  }

                  const blocsHoraires = genererBlocsHoraires(presencesDuJour);
                  const blocsToShow = blocsHoraires.filter((bloc: any) =>
                    !eventsGrille.some(ev => !estProvisoire(ev) && (() => {
                      const coversMembers = !ev.membres.length || bloc.membresInfos.every((m: any) => ev.membres.includes(m.id));
                      const evS = timeToMins(ev.heure_debut!); const evE = timeToMins(ev.heure_fin!, true);
                      const bS = timeToMins(bloc.debut);       const bE = timeToMins(bloc.fin, true);
                      return coversMembers && evS <= bS && evE >= bE;
                    })())
                  );

                  return (
                    <div key={i}
                         className={!isSelectedForSwap && isToday(jour) ? 'today-hatch' : ''}
                         onClick={() => { if (swapSession.active && swapSession.step === 1) toggleSwapDate(dateKey); }}
                         style={{ position: "relative", background: isSelectedForSwap ? "rgba(96,165,250,0.06)" : isToday(jour) ? undefined : "transparent", zIndex: 10, cursor: swapSession.active ? "pointer" : "default", outline: isSelectedForSwap ? "3px solid var(--bleu)" : "none", outlineOffset: -3 }}>

                      {/* Vacation pastilles */}
                      <VacancePastilles zones={zonesVacances} size={16} style={{ position: "absolute", top: 6, right: 6, zIndex: 30 }} />

                      {/* Ferie block — full column */}
                      {nomFerie && joursFeriesOfficiels[dateKey] && (
                        <div style={{ position: "absolute", top: 6, left: 4, right: 4, bottom: 6, zIndex: 25, pointerEvents: "none", display: "flex", alignItems: "center", justifyContent: "center" }}>
                          <div className="bc" style={{ width: "100%", height: "100%", background: "var(--yellow)", border: "2px solid var(--ink)", borderRadius: 8, boxShadow: "2px 2px 0 var(--ink)", display: "flex", alignItems: "center", justifyContent: "center", transform: "rotate(-2deg)", padding: 8 }}>
                            <span style={{ fontWeight: 900, fontSize: 12, textTransform: "uppercase", letterSpacing: "0.07em", textAlign: "center", lineHeight: 1.3 }}>{nomFerie}</span>
                          </div>
                        </div>
                      )}

                      {blocsToShow.map((bloc: any, idx: number) => {
                        const top = calculerPositionTop(bloc.debut);
                        const bottom = calculerPositionTop(bloc.fin, true);
                        const height = bottom - top;
                        const isDayFullTeam = bloc.noms.length === attendusDuJour && attendusDuJour > 0;
                        const bgColor = getBlocColor(bloc.membresInfos, activeEquipe);
                        const absencesDuBloc = absencesDay.filter(abs => {
                          if (!abs.heure_debut || !abs.heure_fin) return true;
                          return timeToMins(abs.heure_debut) < timeToMins(bloc.fin, true) && timeToMins(abs.heure_fin, true) > timeToMins(bloc.debut);
                        });
                        return (
                          <div key={idx} style={{ position: "absolute", left: 6, right: 6, top: `${top}%`, height: `${height}%`, zIndex: 10 + idx }}>
                            <div style={{
                              position: "absolute", inset: 0,
                              backgroundColor: bgColor,
                              border: "2px solid var(--ink)",
                              borderRadius: 8,
                              boxShadow: "2px 2px 0 var(--ink)",
                              padding: "6px 8px",
                              display: "flex", flexDirection: "column",
                              overflow: "hidden",
                              opacity: isDayFullTeam ? 1 : 0.82,
                              transform: idx % 2 === 0 ? "rotate(-0.8deg)" : "rotate(0.6deg)",
                              transformOrigin: "center",
                            }}>
                              {/* Member letters */}
                              <div style={{ display: "flex", gap: 5, flexWrap: "wrap", marginBottom: 4, alignItems: "flex-end" }}>
                                {bloc.membresInfos.map((m: any, mIdx: number) => {
                                  const tilt = (((m.nom.charCodeAt(0) + mIdx * 7) % 9) - 4) * 0.8;
                                  return (
                                    <span key={mIdx} className="bc" style={{ fontSize: 20, lineHeight: 1, display: "inline-block", flexShrink: 0, color: getMemberColor(m), WebkitTextStroke: "1.5px var(--ink)", filter: "drop-shadow(1.5px 1.5px 0 #0d0d0d)", transform: `rotate(${tilt}deg)` }}>
                                      {m.nom.trim()[0].toUpperCase()}
                                    </span>
                                  );
                                })}
                              </div>
                              {absencesDuBloc.map((abs, aIdx) => (
                                <span key={aIdx} style={{ marginTop: 2, fontSize: 9, fontWeight: 800, background: "var(--rose)", border: "1px solid var(--ink)", borderRadius: 3, padding: "1px 4px", width: "fit-content" }}>{abs.type.replace('Demi-', '½ ')} : {getNomsMembresEvent(abs.membres)}</span>
                              ))}
                              <span style={{ fontSize: 10, fontWeight: 700, opacity: 0.6, marginTop: "auto", paddingTop: 2 }}>{bloc.debut}–{bloc.fin}</span>
                            </div>
                          </div>
                        );
                      })}

                      {/* Planning blocks overlay */}
                      {(() => {
                        const dayPlanSlots = slotsVisibles(viewPlanningSlots).filter(s => s.dateKey === dateKey && s.membreIds.length > 0);
                        const byTime = new Map<string, { main: PlanningSlot | null; speciaux: PlanningSlot[] }>();
                        dayPlanSlots.forEach(s => {
                          const k = `${s.debut}|${s.fin}`;
                          if (!byTime.has(k)) byTime.set(k, { main: null, speciaux: [] });
                          const e = byTime.get(k)!;
                          if (estBloc(s)) e.speciaux.push(s); else e.main = s;
                        });
                        const getMembers = (slot: PlanningSlot | null) => slot ? slot.membreIds.flatMap(mid => {
                          const eq = activeEquipe.find(m => m.id === mid);
                          const vac = vacataires.find(v => v.id === mid);
                          if (!eq && !vac) return [];
                          const nom = (eq?.nom ?? vac?.nom ?? '?').trim() || '?';
                          const col = vac ? vac.couleur : getMemberColor({ groupe: eq?.groupe, couleur: eq?.horaires?.couleur });
                          return [{ nom, col }];
                        }) : [];
                        return Array.from(byTime.entries()).map(([k, { main, speciaux }]) => {
                          const ref = main ?? speciaux[0];
                          const top = calculerPositionTop(ref.debut);
                          const height = Math.max(calculerPositionTop(ref.fin, true) - top, 1);
                          const mainMembers = getMembers(main);
                          return (
                            <div key={`pl-${k}`} style={{ position: "absolute", left: 9, right: 9, top: `${top}%`, height: `${height}%`, zIndex: 30, pointerEvents: "none", overflow: "visible", background: "repeating-linear-gradient(45deg, transparent, transparent 5px, rgba(248,113,113,0.13) 5px, rgba(248,113,113,0.13) 8px)", borderTop: "3px solid var(--rouge)", borderBottom: "3px solid var(--rouge)", display: "flex", alignItems: "center", justifyContent: "center", flexWrap: "wrap", gap: 6, padding: "4px 8px" }}>
                              {mainMembers.map((m, mi) => {
                                const seed = m.nom.charCodeAt(0) + mi * 37;
                                const tilt = ((seed % 26) - 13) * 1.4;
                                const dy = ((seed * 11) % 12) - 6;
                                return (
                                  <span key={mi} className="bc" style={{ fontSize: 22, lineHeight: 1, color: m.col, WebkitTextStroke: "1.5px var(--ink)", filter: "drop-shadow(1.5px 1.5px 0 #0d0d0d)", transform: `rotate(${tilt}deg) translateY(${dy}px)`, flexShrink: 0, display: "inline-block" }}>
                                    {m.nom[0].toUpperCase()}
                                  </span>
                                );
                              })}
                              {/* Un macaron par bloc spécial (jeux vidéo, animation…), empilés à droite. */}
                              {speciaux.map((sp, si) => {
                                const jvMembers = getMembers(sp);
                                const info = infoBloc(sp, blocs ?? []);
                                return (
                                <div key={sp.id} title={info.nom} style={{ position: "absolute", top: `calc(50% + ${(si - (speciaux.length - 1) / 2) * 54}px)`, right: 2, width: 52, height: 52, display: "flex", alignItems: "center", justifyContent: "center", transform: "translateY(-50%) rotate(-9deg)", zIndex: 3 }}>
                                  <svg width={52} height={52} viewBox="0 0 100 100" style={{ position: "absolute", inset: 0 }}>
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
                                  <div style={{ position: "relative", zIndex: 1, display: "flex", alignItems: "center", gap: 2 }}>
                                    <span className="bc" style={{ fontSize: 14, lineHeight: 1 }}>{info.icone ?? '⭐'}</span>
                                    {jvMembers.map((m, mi) => {
                                      const seed = m.nom.charCodeAt(0) + mi * 19;
                                      const tilt = ((seed % 14) - 7) * 1.2;
                                      return (
                                        <span key={mi} className="bc" style={{ fontSize: 19, lineHeight: 1, color: m.col, WebkitTextStroke: "1.5px var(--ink)", filter: "drop-shadow(1.5px 1.5px 0 #0d0d0d)", transform: `rotate(${tilt}deg)`, flexShrink: 0, display: "inline-block" }}>
                                          {m.nom[0].toUpperCase()}
                                        </span>
                                      );
                                    })}
                                  </div>
                                </div>
                                );
                              })}
                            </div>
                          );
                        });
                      })()}

                      {blocsHoraires.length === 0 && absencesDay.length > 0 && !nomFerie && (
                        <div style={{ position: "absolute", top: 44, left: 6, right: 6, display: "flex", flexDirection: "column", gap: 4, zIndex: 20, pointerEvents: "none" }}>
                          {absencesDay.map((abs, aIdx) => (
                            <span key={`abs-f-${aIdx}`} style={{ fontSize: 9, fontWeight: 800, background: "var(--rose)", color: "var(--ink)", border: "1.5px solid var(--ink)", borderRadius: 4, padding: "2px 6px", boxShadow: "1px 1px 0 var(--ink)" }}>
                              {abs.type} : {getNomsMembresEvent(abs.membres)}
                            </span>
                          ))}
                        </div>
                      )}

                      {eventsGrille.map((ev: any, idx: number) => {
                        const top = calculerPositionTop(ev.heure_debut);
                        const bottom = calculerPositionTop(ev.heure_fin, true);
                        const height = bottom - top;
                        return (
                          <div key={`ev-h-${idx}`} onClick={(e) => { e.stopPropagation(); ouvrirEditionEvenement(ev, 'single'); }}
                            style={{ position: "absolute", left: 6, right: 6, top: `${top}%`, height: `${height}%`, zIndex: 40 + idx, cursor: "pointer", pointerEvents: "auto" }}>
                            <div style={{ position: "absolute", inset: 0, backgroundColor: getEventColor(ev.type), border: "2px solid var(--ink)", borderRadius: 8, boxShadow: "2px 2px 0 var(--ink)", padding: "6px 8px", display: "flex", flexDirection: "column", overflow: "hidden", ...styleProvisoire(ev), transform: idx % 2 === 0 ? "rotate(0.8deg)" : "rotate(-0.6deg)", transformOrigin: "center" }}>
                              {ev.membres.length > 0 && (
                                <div style={{ display: "flex", gap: 5, flexWrap: "wrap", alignItems: "flex-end", marginBottom: 4 }}>
                                  {activeEquipe.filter(m => ev.membres.includes(m.id)).map((m, mIdx) => {
                                    const tilt = (((m.nom.charCodeAt(0) + mIdx * 7) % 9) - 4) * 0.8;
                                    return (
                                      <span key={m.id} className="bc" style={{ fontSize: 20, lineHeight: 1, display: "inline-block", flexShrink: 0, color: getMemberColor({ groupe: m.groupe, couleur: m.horaires?.couleur }), WebkitTextStroke: "1.5px var(--ink)", filter: "drop-shadow(1.5px 1.5px 0 #0d0d0d)", transform: `rotate(${tilt}deg)` }}>
                                        {m.nom.trim()[0].toUpperCase()}
                                      </span>
                                    );
                                  })}
                                </div>
                              )}
                              {estProvisoire(ev) && <BadgeProvisoire />}
                              <span style={{ fontWeight: 800, fontSize: 11, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{getEventIcon(ev.type)} {ev.titre}</span>
                              <span style={{ fontSize: 10, fontWeight: 700, opacity: 0.6, marginTop: "auto" }}>{ev.heure_debut}–{ev.heure_fin}</span>
                            </div>
                          </div>
                        );
                      })}

                      {provisoiresHaut.length > 0 && (
                        <div style={{ position: "absolute", top: 4, left: 4, right: 4, display: "flex", flexDirection: "column", gap: 3, zIndex: 60, pointerEvents: "auto" }}>
                          {provisoiresHaut.map((ev, idx) => (
                            <div key={`ev-p-${idx}`} onClick={(e) => { e.stopPropagation(); ouvrirEditionEvenement(ev, 'single'); }}
                              title="Provisoire : pas encore compté"
                              style={{ fontSize: 9, fontWeight: 800, background: getEventColor(ev.type), border: "1.5px solid var(--ink)", borderRadius: 5, padding: "3px 6px", display: "flex", flexDirection: "column", cursor: "pointer", boxShadow: "1px 1px 0 var(--ink)", ...styleProvisoire(ev) }}>
                              <span style={{ fontWeight: 800, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>⏳ {getNomsMembresEvent(ev.membres)}</span>
                              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{getEventIcon(ev.type)} {ev.type.replace('Demi-', '1/2 ')}{ev.heure_debut ? ` ${ev.heure_debut}–${ev.heure_fin}` : ''}</span>
                            </div>
                          ))}
                        </div>
                      )}

                      <div style={{ position: "absolute", bottom: 6, left: 4, right: 4, display: "flex", flexDirection: "column", gap: 3, zIndex: 50, pointerEvents: "auto" }}>
                        {eventsBottom.map((ev, idx) => (
                           <div key={`ev-b-${idx}`} onClick={(e) => { e.stopPropagation(); ouvrirEditionEvenement(ev, 'single'); }}
                             style={{ fontSize: 9, fontWeight: 800, background: getEventColor(ev.type), border: "1.5px solid var(--ink)", borderRadius: 5, padding: "3px 6px", display: "flex", flexDirection: "column", cursor: "pointer", boxShadow: "1px 1px 0 var(--ink)", ...styleProvisoire(ev) }}>
                             <span style={{ fontWeight: 800, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{estProvisoire(ev) ? '⏳ ' : ''}{getNomsMembresEvent(ev.membres)}</span>
                             <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{getEventIcon(ev.type)} {ev.titre || ev.type}</span>
                           </div>
                        ))}
                      </div>

                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
      </div>

      {swapSession.active && swapSession.step === 2 && (
        <div style={{ position: "fixed", top: "var(--nav-h)", bottom: 0, left: 0, right: 0, background: "rgba(0,0,0,0.5)", zIndex: 9999, display: "flex", justifyContent: "center", alignItems: "center", backdropFilter: "blur(4px)", padding: 16 }}
          onClick={e => { if (e.target === e.currentTarget) setSwapSession({ active: false, step: 1, selectedDates: [], m1Id: '', m2Id: '' }); }}>
          <div className="pop-card animate-fade-in" style={{ width: "100%", maxWidth: 440, padding: "28px 32px", maxHeight: "90vh", overflowY: "auto", display: "flex", flexDirection: "column", gap: 20 }} >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h2 className="bc" style={{ fontSize: 24, margin: 0 }}>🔄 Échange d'horaires</h2>
              <button onClick={() => setSwapSession({ active: false, step: 1, selectedDates: [], m1Id: '', m2Id: '' })} className="pop-btn pop-btn-outline" style={{ width: 36, height: 36, padding: 0, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center" }}>✕</button>
            </div>

            <p style={{ fontSize: 13, color: "rgba(0,0,0,0.5)", fontWeight: 500 }}>Vous allez échanger les horaires des personnes suivantes pour {swapSession.selectedDates.length} jour(s).</p>

            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ padding: "12px 14px", background: "var(--cream)", borderRadius: 8, border: "1.5px solid rgba(0,0,0,0.12)" }}>
                <label className="bc" style={{ fontSize: 11, display: "block", marginBottom: 6 }}>Membre 1</label>
                <select value={swapSession.m1Id || ''} onChange={e => setSwapSession({...swapSession, m1Id: e.target.value})} className="pop-input" style={{ width: "100%" }}>
                   <option value="">Sélectionner un collaborateur...</option>
                   {activeEquipe.map(m => <option key={m.id} value={m.id}>{m.nom}</option>)}
                </select>
              </div>

              <div style={{ textAlign: "center", fontSize: 22, opacity: 0.4 }}>⇅</div>

              <div style={{ padding: "12px 14px", background: "var(--cream)", borderRadius: 8, border: "1.5px solid rgba(0,0,0,0.12)" }}>
                <label className="bc" style={{ fontSize: 11, display: "block", marginBottom: 6 }}>Membre 2</label>
                <select value={swapSession.m2Id || ''} onChange={e => setSwapSession({...swapSession, m2Id: e.target.value})} className="pop-input" style={{ width: "100%" }}>
                   <option value="">Sélectionner un collaborateur...</option>
                   {activeEquipe.filter(m => m.id !== swapSession.m1Id).map(m => <option key={m.id} value={m.id}>{m.nom}</option>)}
                </select>
              </div>
            </div>

            <button onClick={executerEchange} disabled={!swapSession.m1Id || !swapSession.m2Id} className="pop-btn pop-btn-dark" style={{ width: "100%", justifyContent: "center", fontSize: 15, padding: "14px 0", opacity: (!swapSession.m1Id || !swapSession.m2Id) ? 0.4 : 1, cursor: (!swapSession.m1Id || !swapSession.m2Id) ? "not-allowed" : "pointer" }}>
               Confirmer l'échange
            </button>
          </div>
        </div>
      )}

      {showEquipePanel && (
        <div style={{ position: "fixed", top: "var(--nav-h)", bottom: 0, left: 0, right: 0, background: "rgba(0,0,0,0.5)", zIndex: 50, display: "flex", justifyContent: "flex-end", backdropFilter: "blur(4px)" }}
          onClick={e => { if (e.target === e.currentTarget) { setShowEquipePanel(false); setMembreActif(null); } }}>
          <div style={{ background: "var(--white)", width: "100%", maxWidth: 520, height: "100%", display: "flex", flexDirection: "column", border: "2.5px solid var(--ink)", borderRight: "none", boxShadow: "-6px 0 0 var(--ink)" }} className="animate-slide-in-right">
            <div style={{ padding: isMobile ? "14px 16px" : "20px 24px", borderBottom: "2px solid rgba(0,0,0,0.08)", display: "flex", justifyContent: "space-between", alignItems: "center", background: "var(--white)" }}>
              <div>
                <h2 className="bc" style={{ fontSize: 26, margin: 0 }}>Équipe</h2>
                <p style={{ fontSize: 12, color: "rgba(0,0,0,0.4)", fontWeight: 500, marginTop: 2 }}>Profils, horaires et suivi RH</p>
              </div>
              <button onClick={() => { setShowEquipePanel(false); setMembreActif(null); }} className="pop-btn pop-btn-outline" style={{ width: 36, height: 36, padding: 0, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center" }}>✕</button>
            </div>
            
            <div style={{ flex: 1, overflowY: "auto", padding: 24 }} className="hide-scrollbar">
              {!membreActif ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                  <button onClick={() => { openPlanningModal(); setShowEquipePanel(false); }} className="pop-btn pop-btn-dark" style={{ width: "100%", justifyContent: "center", fontSize: 14, padding: "12px 0" }}>
                    Planning
                  </button>
                  <button onClick={() => { setShowEquipePanel(false); setSwapSession({active: true, step: 1, selectedDates: [], m1Id: '', m2Id: ''}); }} className="pop-btn pop-btn-outline" style={{ width: "100%", justifyContent: "center", fontSize: 14, padding: "12px 0" }}>
                    🔄 Échanger des horaires
                  </button>

                  <div style={{ display: "flex", flexDirection: "column", gap: 8, paddingTop: 12, borderTop: "2px solid rgba(0,0,0,0.08)" }}>
                    {activeEquipe.map(membre => (
                      <div key={membre.id} onClick={() => { setMembreActif(membre); setOngletMembre("profil"); }} className="pop-card pop-card-hover" style={{ padding: "12px 16px", cursor: "pointer", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <div>
                          <p style={{ fontWeight: 800, fontSize: 15, display: "flex", alignItems: "center", gap: 8 }}>
                            {membre.nom}
                            {membre.groupe && membre.groupe !== 'Aucun' && (
                              <span className="pop-sticker" style={{ backgroundColor: membre.groupe === 'A' ? couleurs.equipeA : couleurs.equipeB, fontSize: 10, padding: "2px 7px" }}>Grp {membre.groupe}</span>
                            )}
                          </p>
                          <p style={{ fontSize: 13, color: "rgba(0,0,0,0.4)", fontWeight: 500 }}>{membre.role} · {membre.heures_hebdo_base}h/sem</p>
                        </div>
                        <span style={{ color: "rgba(0,0,0,0.3)", fontWeight: 900, fontSize: 18 }}>›</span>
                      </div>
                    ))}
                    {activeEquipe.length === 0 && <p style={{ textAlign: "center", color: "rgba(0,0,0,0.3)", padding: "40px 0", fontWeight: 500 }}>L'équipe est vide.</p>}
                  </div>
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <button onClick={() => setMembreActif(null)} style={{ fontSize: 13, fontWeight: 700, color: "rgba(0,0,0,0.4)", background: "none", border: "none", cursor: "pointer", fontFamily: "inherit" }}>◀ Retour à la liste</button>
                    <h3 className="bc" style={{ fontSize: 18, margin: 0 }}>{membreActif.nom}</h3>
                  </div>

                  <div className="pop-card" style={{ display: "flex", padding: 4, gap: 0 }}>
                    <button onClick={() => setOngletMembre("profil")} className="pop-btn" style={{ flex: 1, justifyContent: "center", fontSize: 13, padding: "7px 0", background: ongletMembre === "profil" ? "var(--yellow)" : "transparent", boxShadow: ongletMembre === "profil" ? "2px 2px 0 var(--ink)" : "none", border: ongletMembre === "profil" ? "2px solid var(--ink)" : "2px solid transparent" }}>Profil & Horaires</button>
                    <button onClick={() => setOngletMembre("suivi")} className="pop-btn" style={{ flex: 1, justifyContent: "center", fontSize: 13, padding: "7px 0", background: ongletMembre === "suivi" ? "var(--yellow)" : "transparent", boxShadow: ongletMembre === "suivi" ? "2px 2px 0 var(--ink)" : "none", border: ongletMembre === "suivi" ? "2px solid var(--ink)" : "2px solid transparent" }}>Fiche Perso (RH)</button>
                  </div>
                  
                  {ongletMembre === "profil" ? (
                    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                      {/* Bilan hebdo */}
                      <div className="pop-card" style={{ padding: "10px 14px", display: "flex", justifyContent: "space-between", alignItems: "center", borderTop: `4px solid ${Math.abs(diffHeures) > 0.1 ? "var(--rouge)" : "var(--vert)"}` }}>
                        <span style={{ fontSize: 13, fontWeight: 700 }}>Moyenne Base : <strong>{moyenneHeures.toFixed(1)}h</strong></span>
                        <span style={{ fontSize: 13, fontWeight: 800, color: Math.abs(diffHeures) > 0.1 ? "var(--rouge)" : "var(--vert)" }}>
                          {Math.abs(diffHeures) > 0.1 ? `⚠️ Écart : ${diffHeures > 0 ? '+' : ''}${diffHeures.toFixed(1)}h` : "✅ Objectif atteint"}
                        </span>
                      </div>

                      {/* Identité */}
                      <div className="pop-card" style={{ padding: "16px 18px", borderTop: "4px solid var(--bleu)", display: "flex", flexDirection: "column", gap: 12 }}>
                        <p className="bc" style={{ fontSize: 14, letterSpacing: "0.04em", marginBottom: 2 }}>Identité</p>
                        <div>
                          <span style={{ fontSize: 10, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.07em", color: "rgba(0,0,0,0.4)", display: "block", marginBottom: 5 }}>Nom complet</span>
                          <input type="text" value={membreActif.nom} onChange={e => setMembreActif({...membreActif, nom: e.target.value})} className="pop-input" style={{ width: "100%" }} />
                        </div>
                        <div style={{ display: "flex", gap: 10 }}>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <span style={{ fontSize: 10, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.07em", color: "rgba(0,0,0,0.4)", display: "block", marginBottom: 5 }}>Rôle</span>
                            <input type="text" value={membreActif.role} onChange={e => setMembreActif({...membreActif, role: e.target.value})} className="pop-input" style={{ width: "100%" }} />
                          </div>
                          <div style={{ width: "30%" }}>
                            <span style={{ fontSize: 10, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.07em", color: "rgba(0,0,0,0.4)", display: "block", marginBottom: 5 }}>Équipe</span>
                            <select value={membreActif.groupe || 'Aucun'} onChange={e => setMembreActif({...membreActif, groupe: e.target.value})} className="pop-input" style={{ width: "100%", cursor: "pointer" }}>
                              <option value="Aucun">Aucune</option>
                              <option value="A">Équipe A</option>
                              <option value="B">Équipe B</option>
                            </select>
                          </div>
                        </div>
                        <div>
                          <span style={{ fontSize: 10, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.07em", color: "rgba(0,0,0,0.4)", display: "block", marginBottom: 5 }}>Couleur de la pastille</span>
                          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                            <input type="color" value={membreActif.horaires?.couleur || '#baff29'} onChange={e => setMembreActif({...membreActif, horaires: {...(membreActif.horaires || {}), couleur: e.target.value}})} style={{ width: 36, height: 36, borderRadius: 6, cursor: "pointer", border: "2px solid var(--ink)", padding: 2, background: "var(--white)" }} />
                            <div style={{ width: 22, height: 22, borderRadius: "50%", background: membreActif.horaires?.couleur || '#baff29', border: "2px solid var(--ink)", boxShadow: "2px 2px 0 var(--ink)", flexShrink: 0 }}></div>
                            <span style={{ fontSize: 11, fontFamily: "monospace", color: "rgba(0,0,0,0.4)", textTransform: "uppercase" }}>{membreActif.horaires?.couleur || '#baff29'}</span>
                            {membreActif.horaires?.couleur && (
                              <button onClick={() => setMembreActif({...membreActif, horaires: {...(membreActif.horaires || {}), couleur: undefined}})} style={{ fontSize: 10, fontWeight: 700, color: "rgba(0,0,0,0.35)", background: "none", border: "none", cursor: "pointer", fontFamily: "inherit" }}>Réinitialiser</button>
                            )}
                          </div>
                        </div>
                        <div style={{ display: "grid", gridTemplateColumns: isMobile ? "minmax(0, 1fr)" : "1fr 1fr", gap: 10 }}>
                          {[
                            { label: "Base (h/sem)", value: membreActif.heures_hebdo_base, onChange: (v: string) => setMembreActif({...membreActif, heures_hebdo_base: parseFloat(v) || 0}) },
                            { label: "Solde Récup (h)", value: membreActif.solde_recup ?? 0, onChange: (v: string) => setMembreActif({...membreActif, solde_recup: parseFloat(v)}) },
                            { label: "Solde Congés (jrs)", value: membreActif.solde_conges ?? 25, onChange: (v: string) => setMembreActif({...membreActif, solde_conges: parseFloat(v)}) },
                            { label: "Solde RTT (jrs)", value: membreActif.solde_rtt ?? 0, onChange: (v: string) => setMembreActif({...membreActif, solde_rtt: parseFloat(v)}) },
                          ].map(f => (
                            <div key={f.label}>
                              <span style={{ fontSize: 10, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.07em", color: "rgba(0,0,0,0.4)", display: "block", marginBottom: 5 }}>{f.label}</span>
                              <input type="number" step="0.5" min="0" value={f.value} onChange={e => f.onChange(e.target.value)} className="pop-input" style={{ width: "100%" }} />
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* Horaires */}
                      <div className="pop-card" style={{ padding: "16px 18px", borderTop: "4px solid var(--yellow)", display: "flex", flexDirection: "column", gap: 12 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                          <p className="bc" style={{ fontSize: 14, letterSpacing: "0.04em", margin: 0 }}>Horaires de la semaine</p>
                          <button onClick={inverserSemaines} className="pop-btn pop-btn-outline" style={{ fontSize: 11, padding: "4px 10px" }}>⇅ Inverser A/B</button>
                        </div>
                        <div className="pop-card" style={{ display: "flex", padding: 4, gap: 0 }}>
                          <button onClick={() => setSemaineActive("semaineA")} className="pop-btn" style={{ flex: 1, justifyContent: "center", fontSize: 13, padding: "6px 0", background: semaineActive === "semaineA" ? "var(--yellow)" : "transparent", boxShadow: semaineActive === "semaineA" ? "2px 2px 0 var(--ink)" : "none", border: semaineActive === "semaineA" ? "2px solid var(--ink)" : "2px solid transparent" }}>Semaine A</button>
                          <button onClick={() => setSemaineActive("semaineB")} className="pop-btn" style={{ flex: 1, justifyContent: "center", fontSize: 13, padding: "6px 0", background: semaineActive === "semaineB" ? "var(--yellow)" : "transparent", boxShadow: semaineActive === "semaineB" ? "2px 2px 0 var(--ink)" : "none", border: semaineActive === "semaineB" ? "2px solid var(--ink)" : "2px solid transparent" }}>Semaine B</button>
                        </div>
                        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                          {JOURS_SEMAINE.map(jour => {
                            const h = membreActif.horaires?.[semaineActive]?.[jour] || { debut: '', fin: '', pause: 1 };
                            const actif = !!(h.debut && h.fin);
                            return (
                              <div key={jour} className="pop-card" style={{ padding: "8px 12px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, background: actif ? "var(--white)" : "var(--cream2)", opacity: actif ? 1 : 0.6 }}>
                                <span style={{ width: 70, fontWeight: 800, fontSize: 13, textTransform: "capitalize", flexShrink: 0 }}>{jour}</span>
                                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                                  <input type="time" value={h.debut} onChange={e => updateHoraire(jour, 'debut', e.target.value)} className="pop-input" style={{ padding: "5px 8px", fontSize: 12, width: 90 }} />
                                  <span style={{ fontWeight: 700, color: "rgba(0,0,0,0.35)", fontSize: 12 }}>→</span>
                                  <input type="time" value={h.fin} onChange={e => updateHoraire(jour, 'fin', e.target.value)} className="pop-input" style={{ padding: "5px 8px", fontSize: 12, width: 90 }} />
                                  <div style={{ display: "flex", alignItems: "center", background: "var(--cream2)", border: "1.5px solid rgba(0,0,0,0.12)", borderRadius: 6, padding: "4px 8px", gap: 4 }}>
                                    <span style={{ fontSize: 10, fontWeight: 700, color: "rgba(0,0,0,0.4)" }}>🍽</span>
                                    <input type="number" step="0.5" min="0" value={h.pause !== undefined ? h.pause : 1} onChange={e => updateHoraire(jour, 'pause', parseFloat(e.target.value) || 0)} style={{ width: 36, padding: 0, background: "transparent", border: "none", fontSize: 12, fontWeight: 700, outline: "none", textAlign: "center", fontFamily: "inherit" }} />
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                      {statsPerso && (
                        <>
                          {/* Bilan annuel KPIs */}
                          <div className="pop-card" style={{ padding: "16px 18px", borderTop: "4px solid var(--bleu)" }}>
                            <p className="bc" style={{ fontSize: 14, letterSpacing: "0.04em", marginBottom: 12 }}>Bilan Annuel ({dateActuelle.getFullYear()})</p>
                            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, marginBottom: 14 }}>
                              {[
                                { label: "Congés restants", value: (membreActif.solde_conges ?? 25) - statsPerso.congesPrisJours, unit: "jrs", sub: `${statsPerso.congesPrisJours} pris`, color: "var(--rose)" },
                                { label: "RTT restants", value: (membreActif.solde_rtt ?? 0) - statsPerso.rttPrisJours, unit: "jrs", sub: `${statsPerso.rttPrisJours} pris`, color: "var(--vert)" },
                                { label: "Heures Récup.", value: (membreActif.solde_recup ?? 0) - statsPerso.recupPriseHeures, unit: "h", sub: `${statsPerso.recupPriseHeures}h prises`, color: "var(--bleu)" },
                              ].map(k => (
                                <div key={k.label} className="pop-card" style={{ padding: "10px 12px", borderTop: `3px solid ${k.color}` }}>
                                  <span style={{ fontSize: 9, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.07em", color: "rgba(0,0,0,0.4)", display: "block" }}>{k.label}</span>
                                  <span style={{ fontSize: 22, fontWeight: 900, display: "block", marginTop: 4 }}>{k.value} <span style={{ fontSize: 11, fontWeight: 600, color: "rgba(0,0,0,0.45)" }}>{k.unit}</span></span>
                                  <span style={{ fontSize: 9, fontWeight: 700, color: "rgba(0,0,0,0.35)", marginTop: 2, display: "block" }}>({k.sub})</span>
                                </div>
                              ))}
                            </div>

                            {/* Soldes initiaux */}
                            <div style={{ borderTop: "1.5px solid rgba(0,0,0,0.08)", paddingTop: 12 }}>
                              <p className="bc" style={{ fontSize: 11, letterSpacing: "0.06em", color: "rgba(0,0,0,0.4)", marginBottom: 8 }}>Soldes initiaux</p>
                              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
                                {[
                                  { label: "Congés (jrs)", value: membreActif.solde_conges ?? 25, onChange: (v: string) => setMembreActif({...membreActif, solde_conges: parseFloat(v) || 0}) },
                                  { label: "RTT (jrs)", value: membreActif.solde_rtt ?? 0, onChange: (v: string) => setMembreActif({...membreActif, solde_rtt: parseFloat(v) || 0}) },
                                  { label: "Récup (h)", value: membreActif.solde_recup ?? 0, onChange: (v: string) => setMembreActif({...membreActif, solde_recup: parseFloat(v) || 0}) },
                                ].map(f => (
                                  <div key={f.label}>
                                    <span style={{ fontSize: 9, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.07em", color: "rgba(0,0,0,0.4)", display: "block", marginBottom: 4 }}>{f.label}</span>
                                    <input type="number" step="0.5" value={f.value} onChange={e => f.onChange(e.target.value)} className="pop-input" style={{ width: "100%", textAlign: "center", fontSize: 13 }} />
                                  </div>
                                ))}
                              </div>
                            </div>

                            {/* Périodes hors système */}
                            <div style={{ borderTop: "1.5px solid rgba(0,0,0,0.08)", paddingTop: 12, marginTop: 12 }}>
                              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                                <p className="bc" style={{ fontSize: 11, letterSpacing: "0.06em", color: "rgba(0,0,0,0.4)", margin: 0 }}>Périodes hors système</p>
                                {!newAbsHS && (
                                  <button onClick={() => setNewAbsHS({ debut: format(new Date(), 'yyyy-MM-dd'), fin: format(new Date(), 'yyyy-MM-dd'), type: 'conge' })}
                                    className="pop-btn pop-btn-dark" style={{ fontSize: 10, padding: "4px 10px" }}>
                                    + Ajouter
                                  </button>
                                )}
                              </div>
                              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                {(membreActif.absences_hs ?? []).length === 0 && !newAbsHS && (
                                  <p style={{ fontSize: 11, color: "rgba(0,0,0,0.35)", fontStyle: "italic" }}>Aucune période saisie</p>
                                )}
                                {(membreActif.absences_hs ?? []).map((ab, idx) => {
                                  const jours = compterJoursTravailles(ab.debut, ab.fin, membreActif, joursFeries);
                                  const label = ab.type === 'conge' ? '🏖️ Congé' : ab.type === 'rtt' ? '🌴 RTT' : '🛋️ Récup';
                                  const bg = ab.type === 'rtt' ? "var(--vert)" : ab.type === 'recup' ? "var(--bleu)" : "var(--rose)";
                                  return (
                                    <div key={idx} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "6px 10px", borderRadius: 6, border: "1.5px solid var(--ink)", background: "var(--white)" }}>
                                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                        <span className="pop-sticker" style={{ background: bg, fontSize: 9, padding: "2px 7px" }}>{label}</span>
                                        <span style={{ fontSize: 11, fontWeight: 700 }}>{format(new Date(ab.debut + 'T12:00:00'), 'dd/MM')} – {format(new Date(ab.fin + 'T12:00:00'), 'dd/MM/yy')}</span>
                                      </div>
                                      <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                        <span style={{ fontSize: 10, fontWeight: 600, color: "rgba(0,0,0,0.4)" }}>{jours}j{ab.type === 'recup' ? ` × ${(membreActif.heures_hebdo_base/5).toFixed(1)}h` : ''}</span>
                                        <button onClick={() => setMembreActif({...membreActif, absences_hs: (membreActif.absences_hs ?? []).filter((_, i) => i !== idx)})}
                                          className="pop-btn pop-btn-outline" style={{ width: 22, height: 22, padding: 0, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 10 }}>✕</button>
                                      </span>
                                    </div>
                                  );
                                })}
                              </div>
                              {newAbsHS && (
                                <div className="pop-card" style={{ padding: "12px 14px", marginTop: 8, display: "flex", flexDirection: "column", gap: 8, background: "var(--cream2)" }}>
                                  <div style={{ display: "flex", gap: 6 }}>
                                    {(['conge', 'rtt', 'recup'] as const).map(t => (
                                      <button key={t}
                                        onClick={() => setNewAbsHS({...newAbsHS, type: t})}
                                        className={`pop-btn ${newAbsHS.type === t ? 'pop-btn-dark' : 'pop-btn-outline'}`}
                                        style={{ flex: 1, justifyContent: "center", fontSize: 11, padding: "5px 0" }}>
                                        {t === 'conge' ? '🏖️ Congé' : t === 'rtt' ? '🌴 RTT' : '🛋️ Récup'}
                                      </button>
                                    ))}
                                  </div>
                                  <div style={{ display: "flex", gap: 8 }}>
                                    <div style={{ flex: 1, minWidth: 0 }}>
                                      <span style={{ fontSize: 9, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.07em", color: "rgba(0,0,0,0.4)", display: "block", marginBottom: 4 }}>Début</span>
                                      <input type="date" value={newAbsHS.debut}
                                        onChange={e => setNewAbsHS({...newAbsHS, debut: e.target.value, fin: e.target.value > newAbsHS.fin ? e.target.value : newAbsHS.fin})}
                                        className="pop-input" style={{ width: "100%", fontSize: 12 }} />
                                    </div>
                                    <div style={{ flex: 1, minWidth: 0 }}>
                                      <span style={{ fontSize: 9, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.07em", color: "rgba(0,0,0,0.4)", display: "block", marginBottom: 4 }}>Fin</span>
                                      <input type="date" value={newAbsHS.fin} min={newAbsHS.debut}
                                        onChange={e => setNewAbsHS({...newAbsHS, fin: e.target.value})}
                                        className="pop-input" style={{ width: "100%", fontSize: 12 }} />
                                    </div>
                                  </div>
                                  <p style={{ fontSize: 11, fontWeight: 700, color: "rgba(0,0,0,0.5)", textAlign: "center" }}>
                                    {compterJoursTravailles(newAbsHS.debut, newAbsHS.fin, membreActif, joursFeries)} jour(s) travaillé(s) dans la période
                                  </p>
                                  <div style={{ display: "flex", gap: 8 }}>
                                    <button onClick={() => setNewAbsHS(null)}
                                      className="pop-btn pop-btn-outline" style={{ flex: 1, justifyContent: "center", fontSize: 13 }}>
                                      Annuler
                                    </button>
                                    <button onClick={() => {
                                      setMembreActif({...membreActif, absences_hs: [...(membreActif.absences_hs ?? []), newAbsHS]});
                                      setNewAbsHS(null);
                                    }}
                                      className="pop-btn pop-btn-dark" style={{ flex: 1, justifyContent: "center", fontSize: 13 }}>
                                      Ajouter
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Bilan mensuel */}
                          <div className="pop-card" style={{ padding: "16px 18px", borderTop: "4px solid var(--orange)" }}>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                              <p className="bc" style={{ fontSize: 14, letterSpacing: "0.04em", margin: 0 }}>Bilan Mensuel</p>
                              <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                                <button onClick={() => setDateActuelle(subMonths(dateActuelle, 1))} className="pop-btn pop-btn-outline" style={{ padding: "4px 8px", fontSize: 11 }}>◀</button>
                                <span className="bc" style={{ fontSize: 11, color: "var(--ink)", padding: "0 6px", minWidth: 90, textAlign: "center", textTransform: "capitalize" }}>
                                  {format(dateActuelle, 'MMMM yyyy', {locale: fr})}
                                </span>
                                <button onClick={() => setDateActuelle(addMonths(dateActuelle, 1))} className="pop-btn pop-btn-outline" style={{ padding: "4px 8px", fontSize: 11 }}>▶</button>
                              </div>
                            </div>

                            <div className="pop-card" style={{ padding: "10px 14px", display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, borderTop: `3px solid ${statsPerso.diffMoisHeures > 0 ? "var(--bleu)" : statsPerso.diffMoisHeures < 0 ? "var(--rouge)" : "var(--cream2)"}` }}>
                              <span style={{ fontSize: 13, fontWeight: 700 }}>Heures Supplémentaires</span>
                              <span style={{ fontSize: 20, fontWeight: 900, color: statsPerso.diffMoisHeures > 0 ? "var(--bleu)" : statsPerso.diffMoisHeures < 0 ? "var(--rouge)" : "var(--ink)" }}>
                                {statsPerso.diffMoisHeures > 0 ? '+' : ''}{statsPerso.diffMoisHeures.toFixed(1)} h
                              </span>
                            </div>

                            <div className="pop-card" style={{ overflow: "hidden" }}>
                              <div style={{ padding: "10px 14px", background: "var(--cream2)", borderBottom: "1.5px solid rgba(0,0,0,0.08)" }}>
                                <span style={{ fontSize: 13, fontWeight: 800 }}>Événements du mois ({statsPerso.eventsDuMois.length})</span>
                              </div>
                              <div style={{ maxHeight: 280, overflowY: "auto" }} className="hide-scrollbar">
                                {statsPerso.eventsDuMois.length === 0 && <p style={{ padding: 14, fontSize: 13, color: "rgba(0,0,0,0.35)", fontStyle: "italic" }}>Aucun événement ce mois-ci.</p>}
                                {statsPerso.eventsDuMois.map(ev => (
                                  <div key={ev.id} style={{ padding: "10px 14px", display: "flex", alignItems: "center", gap: 10, borderBottom: "1px solid rgba(0,0,0,0.06)" }}>
                                    <div style={{ flex: 1, minWidth: 0 }}>
                                      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                                        <span style={{ fontWeight: 700, fontSize: 13, display: "flex", alignItems: "center", gap: 5 }}>{getEventIcon(ev.type)} {ev.titre}</span>
                                        <span className="pop-sticker" style={{ fontSize: 9, padding: "2px 7px" }}>{ev.type.replace('Demi-', '1/2 ')}</span>
                                      </div>
                                      <span style={{ fontSize: 11, fontWeight: 500, color: "rgba(0,0,0,0.45)", marginTop: 2, display: "block" }}>
                                        {format(new Date(ev.date_debut), 'dd MMM', {locale: fr})}
                                        {ev.date_debut !== ev.date_fin && ` - ${format(new Date(ev.date_fin), 'dd MMM', {locale: fr})}`}
                                        {ev.heure_debut && ` • ${ev.heure_debut}-${ev.heure_fin}`}
                                      </span>
                                    </div>
                                    {ABSENCE_TYPES.includes(ev.type) && (
                                      <button onClick={() => setQuickEditEv(ev)} className="pop-btn pop-btn-outline" style={{ width: 30, height: 30, padding: 0, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, flexShrink: 0 }}>✏️</button>
                                    )}
                                  </div>
                                ))}
                              </div>
                            </div>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
            {membreActif && (
              <div style={{ padding: "16px 24px", borderTop: "2px solid rgba(0,0,0,0.08)", background: "var(--white)", flexShrink: 0 }}>
                {ongletMembre === "profil"
                  ? <button onClick={sauvegarderMembre} disabled={!membreActif.nom} className="pop-btn pop-btn-dark" style={{ width: "100%", justifyContent: "center", fontSize: 15, padding: "14px 0", opacity: !membreActif.nom ? 0.4 : 1, cursor: !membreActif.nom ? "not-allowed" : "pointer" }}>Enregistrer le profil</button>
                  : <button onClick={sauvegarderSoldes} className="pop-btn pop-btn-dark" style={{ width: "100%", justifyContent: "center", fontSize: 15, padding: "14px 0" }}>Enregistrer les soldes</button>
                }
              </div>
            )}
          </div>
        </div>
      )}

      {showEventsListPanel && (
        <div style={{ position: "fixed", top: "var(--nav-h)", bottom: 0, left: 0, right: 0, background: "rgba(0,0,0,0.5)", zIndex: 50, display: "flex", justifyContent: "flex-end", backdropFilter: "blur(4px)" }}
          onClick={e => { if (e.target === e.currentTarget) setShowEventsListPanel(false); }}>
          <div style={{ background: "var(--white)", width: "100%", maxWidth: 520, height: "100%", display: "flex", flexDirection: "column", border: "2.5px solid var(--ink)", borderRight: "none", boxShadow: "-6px 0 0 var(--ink)" }} className="animate-slide-in-right">
            <div style={{ padding: isMobile ? "14px 16px" : "20px 24px", borderBottom: "2px solid rgba(0,0,0,0.08)", display: "flex", justifyContent: "space-between", alignItems: "center", background: "var(--white)" }}>
              <div>
                <h2 className="bc" style={{ fontSize: 26, margin: 0 }}>Événements</h2>
                <p style={{ fontSize: 12, color: "rgba(0,0,0,0.4)", fontWeight: 500, marginTop: 2 }}>Ponctuels et séries récurrentes</p>
              </div>
              <button onClick={() => setShowEventsListPanel(false)} className="pop-btn pop-btn-outline" style={{ width: 36, height: 36, padding: 0, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center" }}>✕</button>
            </div>
            <div style={{ flex: 1, overflowY: "auto", padding: 24 }} className="hide-scrollbar">

              <button onClick={() => {
                const dStr = format(dateActuelle, 'yyyy-MM-dd');
                setNouvelEvent({...eventParDefaut, date_debut: dStr, date_fin: dStr});
                setEditMode('single');
                setRep({ active: false, interval: 1, period: 'weeks', date_limite: format(addMonths(new Date(), 1), 'yyyy-MM-dd'), rotation: false });
                setShowEventsListPanel(false);
                setShowEventModal(true);
              }} className="pop-btn pop-btn-dark" style={{ width: "100%", justifyContent: "center", fontSize: 15, padding: "13px 0", marginBottom: 20 }}>
                + Nouvel événement
              </button>

              <div className="pop-card" style={{ display: "flex", padding: 4, gap: 0, marginBottom: 20 }}>
                <button onClick={() => setListTab('ponctuels')} className="pop-btn" style={{ flex: 1, justifyContent: "center", fontSize: 13, padding: "7px 0", background: listTab === 'ponctuels' ? "var(--yellow)" : "transparent", boxShadow: listTab === 'ponctuels' ? "2px 2px 0 var(--ink)" : "none", border: listTab === 'ponctuels' ? "2px solid var(--ink)" : "2px solid transparent" }}>Ponctuels</button>
                <button onClick={() => setListTab('series')} className="pop-btn" style={{ flex: 1, justifyContent: "center", fontSize: 13, padding: "7px 0", background: listTab === 'series' ? "var(--yellow)" : "transparent", boxShadow: listTab === 'series' ? "2px 2px 0 var(--ink)" : "none", border: listTab === 'series' ? "2px solid var(--ink)" : "2px solid transparent" }}>Séries Récurrentes</button>
              </div>

              {listTab === 'ponctuels' && (
                <>
                  <p className="bc" style={{ fontSize: 16, marginBottom: 10 }}>En cours</p>
                  <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 24 }}>
                    {eventsEnCours.length === 0 && <p style={{ fontSize: 13, color: "rgba(0,0,0,0.4)", fontStyle: "italic" }}>Rien de prévu en ce moment.</p>}
                    {eventsEnCours.map(ev => (
                      <div key={ev.id} className="pop-card pop-card-hover" style={{ padding: "12px 14px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, background: getEventStyle(ev.type), ...styleProvisoire(ev) }}>
                        <div style={{ flex: 1, cursor: "pointer" }} onClick={() => ouvrirEditionEvenement(ev, 'single')}>
                          <p style={{ fontWeight: 800, fontSize: 14, display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>{getEventIcon(ev.type)} {ev.titre}{estProvisoire(ev) && <BadgeProvisoire />}</p>
                          <p style={{ fontSize: 12, fontWeight: 500, marginTop: 3, opacity: 0.8 }}>
                            {format(new Date(ev.date_debut), 'dd MMM yyyy', {locale: fr})}
                            {ev.date_debut !== ev.date_fin && ` ➔ ${format(new Date(ev.date_fin), 'dd MMM yyyy', {locale: fr})}`}
                            {ev.heure_debut ? ` • ${ev.heure_debut}-${ev.heure_fin}` : ' • Journée entière'}
                          </p>
                          <p style={{ fontSize: 10, fontWeight: 800, marginTop: 3, textTransform: "uppercase", letterSpacing: "0.04em", opacity: 0.9 }}>{getNomsMembresEvent(ev.membres)}</p>
                        </div>
                        <button onClick={() => supprimerEvenement(ev.id!)} className="pop-btn pop-btn-outline" style={{ width: 32, height: 32, padding: 0, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, borderColor: "rgba(220,38,38,0.4)", color: "#dc2626" }}>✕</button>
                      </div>
                    ))}
                  </div>

                  <p className="bc" style={{ fontSize: 16, marginBottom: 10 }}>À venir</p>
                  <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 24 }}>
                    {eventsAVenir.length === 0 && <p style={{ fontSize: 13, color: "rgba(0,0,0,0.4)", fontStyle: "italic" }}>Aucun événement à venir.</p>}
                    {eventsAVenir.map(ev => (
                      <div key={ev.id} className="pop-card pop-card-hover" style={{ padding: "12px 14px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, ...styleProvisoire(ev) }}>
                        <div style={{ flex: 1, cursor: "pointer" }} onClick={() => ouvrirEditionEvenement(ev, 'single')}>
                          <p style={{ fontWeight: 800, fontSize: 14, display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>{getEventIcon(ev.type)} {ev.titre}{estProvisoire(ev) && <BadgeProvisoire />}</p>
                          <p style={{ fontSize: 12, color: "rgba(0,0,0,0.4)", fontWeight: 500, marginTop: 3 }}>
                            {format(new Date(ev.date_debut), 'dd MMM yyyy', {locale: fr})}
                            {ev.date_debut !== ev.date_fin && ` ➔ ${format(new Date(ev.date_fin), 'dd MMM yyyy', {locale: fr})}`}
                            {ev.heure_debut ? ` • ${ev.heure_debut}-${ev.heure_fin}` : ' • Journée entière'}
                          </p>
                          <p style={{ fontSize: 10, color: "rgba(0,0,0,0.35)", fontWeight: 700, marginTop: 3, textTransform: "uppercase", letterSpacing: "0.04em" }}>{getNomsMembresEvent(ev.membres)}</p>
                        </div>
                        <button onClick={() => supprimerEvenement(ev.id!)} className="pop-btn pop-btn-outline" style={{ width: 32, height: 32, padding: 0, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, borderColor: "rgba(220,38,38,0.4)", color: "#dc2626" }}>✕</button>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {listTab === 'series' && (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {Object.keys(groupesSeries).length === 0 && <p style={{ fontSize: 13, color: "rgba(0,0,0,0.4)", fontStyle: "italic" }}>Aucune série répétée.</p>}
                  {Object.entries(groupesSeries).map(([pid, evs]) => {
                    const firstEv = evs[0];
                    const isExpanded = groupesEtendus[pid];
                    return (
                      <div key={pid} className="pop-card" style={{ overflow: "hidden" }}>
                        <div style={{ padding: "12px 14px", background: "var(--cream2)", display: "flex", justifyContent: "space-between", alignItems: "center", cursor: "pointer" }} onClick={() => setGroupesEtendus(p => ({...p, [pid]: !p[pid]}))}>
                          <div>
                            <p style={{ fontWeight: 800, fontSize: 14, display: "flex", alignItems: "center", gap: 6 }}>{getEventIcon(firstEv.type)} {firstEv.titre}</p>
                            <p style={{ fontSize: 12, color: "rgba(0,0,0,0.4)", fontWeight: 500, marginTop: 3 }}>Série de {evs.length} événement(s)</p>
                          </div>
                          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            <button onClick={(e) => { e.stopPropagation(); ouvrirEditionEvenement(firstEv, 'series'); }} className="pop-btn pop-btn-outline" style={{ fontSize: 11, padding: "5px 10px" }}>
                              ✏️ Série
                            </button>
                            <button onClick={(e) => { e.stopPropagation(); supprimerEvenement(firstEv.id!, true, pid); }} className="pop-btn pop-btn-outline" style={{ width: 32, height: 32, padding: 0, display: "flex", alignItems: "center", justifyContent: "center", borderColor: "rgba(220,38,38,0.4)", color: "#dc2626" }}>
                              ✕
                            </button>
                          </div>
                        </div>
                        {isExpanded && (
                          <div style={{ padding: 10, background: "var(--white)", borderTop: "1.5px solid rgba(0,0,0,0.08)", maxHeight: 280, overflowY: "auto", display: "flex", flexDirection: "column", gap: 6 }} className="hide-scrollbar">
                            {evs.map(occ => (
                              <div key={occ.id} style={{ padding: "10px 12px", borderRadius: 8, border: "1.5px solid rgba(0,0,0,0.12)", display: "flex", justifyContent: "space-between", alignItems: "center", cursor: "pointer", opacity: occ.date_debut < todayStr ? 0.5 : 1, background: getEventStyle(occ.type) }} onClick={() => ouvrirEditionEvenement(occ, 'single')}>
                                <div>
                                  <p style={{ fontWeight: 700, fontSize: 13 }}>{format(new Date(occ.date_debut), 'dd MMM yyyy', {locale: fr})}</p>
                                  <p style={{ fontSize: 10, fontWeight: 500, opacity: 0.8, marginTop: 2 }}>{occ.heure_debut ? `${occ.heure_debut}-${occ.heure_fin}` : 'Journée entière'} • {getNomsMembresEvent(occ.membres)}</p>
                                </div>
                                <button onClick={(e) => { e.stopPropagation(); supprimerEvenement(occ.id!); }} className="pop-btn pop-btn-outline" style={{ width: 24, height: 24, padding: 0, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 10, borderColor: "rgba(220,38,38,0.4)", color: "#dc2626" }}>✕</button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {showEventModal && (
        <div style={{ position: "fixed", top: "var(--nav-h)", bottom: 0, left: 0, right: 0, background: "rgba(0,0,0,0.5)", zIndex: 9999, display: "flex", justifyContent: "center", alignItems: "center", backdropFilter: "blur(4px)", padding: 16 }}
          onClick={e => { if (e.target === e.currentTarget) setShowEventModal(false); }}>
          <div className="pop-card animate-fade-in" style={{ width: "100%", maxWidth: 460, maxHeight: "100%", display: "flex", flexDirection: "column", overflow: "hidden" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "18px 22px", borderBottom: "1.5px solid rgba(0,0,0,0.08)", flexShrink: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <h2 className="bc" style={{ fontSize: 22, margin: 0 }}>{nouvelEvent.id ? 'Modifier' : 'Nouvel Événement'}</h2>
                {nouvelEvent.id && (
                  <button onClick={dupliquerEvenement} className="pop-btn pop-btn-outline" style={{ fontSize: 12, padding: "4px 10px" }}>
                    Dupliquer
                  </button>
                )}
              </div>
              <button onClick={() => setShowEventModal(false)} className="pop-btn pop-btn-outline" style={{ width: 34, height: 34, padding: 0, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 13 }}>✕</button>
            </div>
            <div className="hide-scrollbar" style={{ flex: 1, padding: "18px 22px", overflowY: "auto" }}>

            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>

              {/* Scope série */}
              {nouvelEvent.parent_id && (
                <div className="pop-card" style={{ display: "flex", padding: 4, gap: 0 }}>
                  <button onClick={() => setEditMode('single')} className="pop-btn" style={{ flex: 1, justifyContent: "center", fontSize: 12, padding: "6px 0", background: editMode === 'single' ? "var(--yellow)" : "transparent", boxShadow: editMode === 'single' ? "2px 2px 0 var(--ink)" : "none", border: editMode === 'single' ? "2px solid var(--ink)" : "2px solid transparent" }}>Cet événement uniquement</button>
                  <button onClick={() => setEditMode('series')} className="pop-btn" style={{ flex: 1, justifyContent: "center", fontSize: 12, padding: "6px 0", background: editMode === 'series' ? "var(--yellow)" : "transparent", boxShadow: editMode === 'series' ? "2px 2px 0 var(--ink)" : "none", border: editMode === 'series' ? "2px solid var(--ink)" : "2px solid transparent" }}>Toute la série</button>
                </div>
              )}

              {/* Titre */}
              <div>
                <span style={{ fontSize: 10, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.07em", color: "rgba(0,0,0,0.4)", display: "block", marginBottom: 6 }}>Titre</span>
                <input type="text" value={nouvelEvent.titre} onChange={e => setNouvelEvent({...nouvelEvent, titre: e.target.value})} className="pop-input" style={{ width: "100%" }} placeholder="Ex: Congés Bernard, Animation Cité..." />
              </div>

              {/* Type */}
              <div className="pop-card" style={{ padding: "10px 12px", background: "var(--cream2)", display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 5, background: "var(--white)", padding: 6, borderRadius: 8, border: "1.5px solid rgba(0,0,0,0.1)" }}>
                  {([
                    { key: 'Absence', color: "var(--rose)" },
                    { key: 'Réunion', color: "var(--bleu)" },
                    { key: 'Animation', color: "var(--orange)" },
                    { key: 'Soirée Jeux', color: "var(--purple)" },
                    { key: 'Heures Exceptionnelles', label: 'H. Excep.', color: "var(--vert)" },
                    { key: GLISSEMENT, label: '↔️ Glissement', color: getEventColor(GLISSEMENT) },
                    { key: FERMETURE, label: '🔒 Fermeture', color: "#a3a3a3" },
                  ] as const).map(t => (
                    <button key={t.key} type="button" onClick={() => setMainType(t.key as any)}
                      className="pop-btn"
                      style={{ flex: 1, justifyContent: "center", fontSize: 11, padding: "5px 4px", background: mainTypeUI === t.key ? t.color : "transparent", boxShadow: mainTypeUI === t.key ? "2px 2px 0 var(--ink)" : "none", border: mainTypeUI === t.key ? "2px solid var(--ink)" : "2px solid transparent", color: "var(--ink)" }}>
                      {'label' in t ? t.label : t.key}
                    </button>
                  ))}
                </div>

                {mainTypeUI === 'Absence' && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6, padding: "0 2px" }}>
                    <div style={{ display: "flex", gap: 6 }}>
                      {(['Congé', 'RTT', 'Récupération', 'Formation'] as const).map(a => (
                        <button key={a} type="button" onClick={() => setAbsType(a)}
                          className={`pop-btn ${absTypeUI === a ? 'pop-btn-dark' : 'pop-btn-outline'}`}
                          style={{ flex: 1, justifyContent: "center", fontSize: 11, padding: "6px 0" }}>
                          {a}
                        </button>
                      ))}
                    </div>
                    <div style={{ display: "flex", gap: 6 }}>
                      <button type="button" onClick={() => setIsDemi(false)} className="pop-btn" style={{ flex: 1, justifyContent: "center", fontSize: 12, padding: "7px 0", background: !isDemiUI ? "var(--white)" : "transparent", boxShadow: !isDemiUI ? "2px 2px 0 var(--ink)" : "none", border: !isDemiUI ? "2.5px solid var(--ink)" : "2px solid rgba(0,0,0,0.15)" }}>Journée entière</button>
                      <button type="button" onClick={() => setIsDemi(true)} className="pop-btn" style={{ flex: 1, justifyContent: "center", fontSize: 12, padding: "7px 0", background: isDemiUI ? "var(--yellow)" : "transparent", boxShadow: isDemiUI ? "2px 2px 0 var(--ink)" : "none", border: isDemiUI ? "2.5px solid var(--ink)" : "2px solid rgba(0,0,0,0.15)" }}>Demi-journée</button>
                    </div>
                  </div>
                )}
              </div>

              {/* Dates */}
              <div style={{ display: "flex", gap: 10 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ fontSize: 10, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.07em", color: "rgba(0,0,0,0.4)", display: "block", marginBottom: 6 }}>Le (Début)</span>
                  <input type="date" value={nouvelEvent.date_debut} onChange={e => handleDateDebutChange(e.target.value)} className="pop-input" style={{ width: "100%", fontSize: 13 }} />
                </div>
                {(!rep.active && editMode === 'single') && (
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ fontSize: 10, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.07em", color: "rgba(0,0,0,0.4)", display: "block", marginBottom: 6 }}>Au (Fin)</span>
                    <input type="date" value={nouvelEvent.date_fin} min={nouvelEvent.date_debut} onChange={e => setNouvelEvent({...nouvelEvent, date_fin: e.target.value})} className="pop-input" style={{ width: "100%", fontSize: 13 }} />
                  </div>
                )}
              </div>

              {/* Heures */}
              <div style={{ display: "flex", gap: 10, opacity: isTimeDisabled ? 0.3 : 1, pointerEvents: isTimeDisabled ? "none" : "auto" }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ fontSize: 10, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.07em", color: "rgba(0,0,0,0.4)", display: "block", marginBottom: 6 }}>{mainTypeUI === GLISSEMENT ? 'Nouveaux horaires : de' : 'De (optionnel)'}</span>
                  <input type="time" value={nouvelEvent.heure_debut || ''} onChange={e => setNouvelEvent({...nouvelEvent, heure_debut: e.target.value})} className="pop-input" style={{ width: "100%", fontSize: 13 }} />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ fontSize: 10, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.07em", color: "rgba(0,0,0,0.4)", display: "block", marginBottom: 6 }}>{mainTypeUI === GLISSEMENT ? 'à' : 'À (optionnel)'}</span>
                  <input type="time" value={nouvelEvent.heure_fin || ''} onChange={e => setNouvelEvent({...nouvelEvent, heure_fin: e.target.value})} className="pop-input" style={{ width: "100%", fontSize: 13 }} />
                </div>
              </div>

              {/* Fermeture : pas de personnes, mais « jour non travaillé » (journée entière seulement) */}
              {mainTypeUI === FERMETURE && (
                nouvelEvent.heure_debut && nouvelEvent.heure_fin ? (
                  <p style={{ fontSize: 12, color: "rgba(0,0,0,0.5)", margin: 0 }}>
                    Fermeture sur ces horaires seulement : l’équipe garde ses horaires habituels.
                  </p>
                ) : (
                  <label className="pop-card" style={{ display: "flex", gap: 10, alignItems: "flex-start", padding: "10px 12px", cursor: "pointer", background: Number(nouvelEvent.non_travaille) ? "var(--yellow)" : "var(--white)" }}>
                    <input type="checkbox" checked={!!Number(nouvelEvent.non_travaille)} onChange={e => setNouvelEvent({ ...nouvelEvent, non_travaille: e.target.checked ? 1 : 0 })} style={{ width: 16, height: 16, marginTop: 2, accentColor: "var(--ink)", flexShrink: 0 }} />
                    <span>
                      <span style={{ fontWeight: 800, fontSize: 13 }}>Jour non travaillé</span>
                      <span style={{ display: "block", fontSize: 11, color: "rgba(0,0,0,0.55)", marginTop: 2 }}>
                        Compte comme un jour férié : pas d’horaires d’équipe, pas d’heures attendues, pas décompté des congés. Décoché, l’équipe travaille en interne.
                      </span>
                    </span>
                  </label>
                )
              )}

              {/* Personnes */}
              {mainTypeUI !== FERMETURE && <div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                  <span style={{ fontSize: 10, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.07em", color: "rgba(0,0,0,0.4)" }}>Personnes concernées</span>
                  <div style={{ display: "flex", gap: 5 }}>
                    <button type="button" onClick={() => setNouvelEvent({...nouvelEvent, membres: activeEquipe.map(m => m.id)})} className="pop-sticker" style={{ cursor: "pointer", background: "var(--cream2)", fontSize: 9 }}>Tous</button>
                    <button type="button" onClick={() => setNouvelEvent({...nouvelEvent, membres: activeEquipe.filter(m => m.groupe === 'A').map(m => m.id)})} className="pop-sticker" style={{ cursor: "pointer", background: couleurs.equipeA, fontSize: 9 }}>Éq. A</button>
                    <button type="button" onClick={() => setNouvelEvent({...nouvelEvent, membres: activeEquipe.filter(m => m.groupe === 'B').map(m => m.id)})} className="pop-sticker" style={{ cursor: "pointer", background: couleurs.equipeB, fontSize: 9 }}>Éq. B</button>
                    <button type="button" onClick={() => setNouvelEvent({...nouvelEvent, membres: []})} className="pop-sticker" style={{ cursor: "pointer", background: "var(--white)", fontSize: 9 }}>Vider</button>
                  </div>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: isMobile ? "minmax(0, 1fr)" : "1fr 1fr", gap: 6 }}>
                  {activeEquipe.map(m => {
                    const isAbsent = membresEnConge.includes(m.id);
                    const isSelected = nouvelEvent.membres.includes(m.id);
                    return (
                      <label key={m.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 10px", borderRadius: 8, cursor: "pointer", border: isSelected ? "2.5px solid var(--ink)" : "1.5px solid rgba(0,0,0,0.12)", background: isSelected ? "var(--yellow)" : "var(--white)", boxShadow: isSelected ? "2px 2px 0 var(--ink)" : "none", opacity: isAbsent ? 0.5 : 1 }}>
                        <input type="checkbox" checked={isSelected} onChange={() => toggleMembreEvent(m.id)} style={{ width: 14, height: 14, accentColor: "var(--ink)", flexShrink: 0 }} />
                        <div style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}>
                          <span style={{ fontWeight: 800, fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{m.nom}</span>
                          {isAbsent && <span style={{ fontSize: 9, color: "var(--rouge)", fontWeight: 700 }}>🏖️ En congé</span>}
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>}

              {/* Glissement : horaires habituels → nouveaux, et l'écart qui ira au décompte */}
              {mainTypeUI === GLISSEMENT && (
                <div className="pop-card" style={{ padding: "10px 12px", background: "var(--cream2)", display: "flex", flexDirection: "column", gap: 6 }}>
                  <span style={{ fontSize: 11, color: "rgba(0,0,0,0.6)" }}>
                    Les horaires ci-dessus remplacent ceux de la personne {nouvelEvent.date_fin && nouvelEvent.date_fin !== nouvelEvent.date_debut ? 'chaque jour de la période' : 'ce jour-là'} (pause habituelle gardée). Un écart de durée compte en heures supp. ou en heures en moins.
                  </span>
                  {nouvelEvent.date_debut && activeEquipe.filter(m => nouvelEvent.membres.includes(m.id)).map(m => {
                    const d = new Date(nouvelEvent.date_debut + 'T12:00:00');
                    const avant = getHoraireForDay(m, nouvelEvent.date_debut, format(d, 'EEEE', { locale: fr }).toLowerCase(), getISOWeek(d) % 2 !== 0 ? 'semaineA' : 'semaineB');
                    const ok = nouvelEvent.heure_debut && nouvelEvent.heure_fin;
                    const ecart = ok && avant ? (timeToMins(nouvelEvent.heure_fin!, true) - timeToMins(nouvelEvent.heure_debut!)) - (timeToMins(avant.fin, true) - timeToMins(avant.debut)) : null;
                    return (
                      <div key={m.id} style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 12, fontWeight: 700 }}>
                        <span style={{ minWidth: 70 }}>{m.nom.trim().split(/\s+/)[0]}</span>
                        <span style={{ opacity: 0.55, textDecoration: ok ? "line-through" : "none" }}>{avant ? `${avant.debut}–${avant.fin}` : 'ne travaille pas'}</span>
                        {ok && <><span style={{ opacity: 0.4 }}>→</span><span>{nouvelEvent.heure_debut}–{nouvelEvent.heure_fin}</span></>}
                        {ecart !== null && <span className="pop-sticker" style={{ fontSize: 9, background: ecart === 0 ? "var(--vert)" : ecart > 0 ? "var(--yellow)" : "var(--rose)" }}>{libelleEcart(ecart)}</span>}
                        {ok && !avant && <span className="pop-sticker" style={{ fontSize: 9, background: "var(--yellow)" }}>heures en plus</span>}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Horaires exceptionnels */}
              {((mainTypeUI === 'Soirée Jeux' || isDemiUI) && nouvelEvent.membres.length > 0) && (
                <div className="pop-card" style={{ padding: "12px 14px", background: "var(--cream2)" }}>
                  <p className="bc" style={{ fontSize: 12, letterSpacing: "0.05em", marginBottom: 10 }}>Horaires de travail exceptionnels</p>
                  {['A', 'B', 'Aucun'].filter(grp =>
                    mainTypeUI === 'Soirée Jeux'
                      ? activeEquipe.some(m => (m.groupe || 'Aucun') === grp)
                      : activeEquipe.some(m => nouvelEvent.membres.includes(m.id) && (m.groupe || 'Aucun') === grp)
                  ).map(grp => (
                    <div key={grp} className="pop-card" style={{ padding: "8px 10px", marginBottom: 6, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                      <span style={{ fontSize: 12, fontWeight: 800 }}>{grp === 'Aucun' ? 'Sans équipe' : `Équipe ${grp}`}</span>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <input type="time" value={horairesException[grp]?.debut || ''} onChange={e => setHorairesException({...horairesException, [grp]: {...horairesException[grp], debut: e.target.value}})} className="pop-input" style={{ padding: "5px 7px", fontSize: 12, width: 85 }} />
                        <span style={{ fontSize: 11, fontWeight: 700, color: "rgba(0,0,0,0.35)" }}>→</span>
                        <input type="time" value={horairesException[grp]?.fin || ''} onChange={e => setHorairesException({...horairesException, [grp]: {...horairesException[grp], fin: e.target.value}})} className="pop-input" style={{ padding: "5px 7px", fontSize: 12, width: 85 }} />
                        <div style={{ display: "flex", alignItems: "center", background: "var(--cream2)", border: "1.5px solid rgba(0,0,0,0.1)", borderRadius: 6, padding: "4px 7px", gap: 3 }}>
                          <span style={{ fontSize: 10, fontWeight: 700, color: "rgba(0,0,0,0.4)" }}>🍽</span>
                          <input type="number" step="0.5" min="0" value={horairesException[grp]?.pause !== undefined ? horairesException[grp].pause : 1} onChange={e => setHorairesException({...horairesException, [grp]: {...horairesException[grp], pause: parseFloat(e.target.value) || 0}})} style={{ width: 32, padding: 0, background: "transparent", border: "none", fontSize: 12, fontWeight: 700, outline: "none", textAlign: "center", fontFamily: "inherit" }} />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Récurrence */}
              {(!nouvelEvent.id || editMode === 'series') && (
                <div className="pop-card" style={{ padding: "12px 14px", background: "var(--cream2)" }}>
                  <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                    <input type="checkbox" checked={rep.active} onChange={e => setRep({...rep, active: e.target.checked})} style={{ width: 15, height: 15, accentColor: "var(--ink)" }} />
                    <span style={{ fontWeight: 700, fontSize: 13 }}>Répéter cet événement (Série)</span>
                  </label>
                  {rep.active && (
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 12, paddingTop: 12, borderTop: "1.5px solid rgba(0,0,0,0.08)" }}>
                      <div>
                        <span style={{ fontSize: 10, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.07em", color: "rgba(0,0,0,0.4)", display: "block", marginBottom: 5 }}>Répéter tous les…</span>
                        <div style={{ display: "flex", gap: 6 }}>
                          <input type="number" min="1" value={rep.interval} onChange={e => setRep({...rep, interval: parseInt(e.target.value) || 1})} className="pop-input" style={{ width: 52, textAlign: "center", fontSize: 13 }} />
                          <select value={rep.period} onChange={e => setRep({...rep, period: e.target.value})} className="pop-input" style={{ flex: 1, cursor: "pointer", fontSize: 13 }}>
                            <option value="weeks">Semaine(s)</option>
                            <option value="months">Mois</option>
                          </select>
                        </div>
                      </div>
                      <div>
                        <span style={{ fontSize: 10, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.07em", color: "rgba(0,0,0,0.4)", display: "block", marginBottom: 5 }}>Jusqu'au</span>
                        <input type="date" min={nouvelEvent.date_debut} value={rep.date_limite} onChange={e => setRep({...rep, date_limite: e.target.value})} className="pop-input" style={{ width: "100%", fontSize: 13 }} />
                      </div>
                      <div style={{ gridColumn: "1 / -1" }}>
                        <span style={{ fontSize: 10, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.07em", color: "rgba(0,0,0,0.4)", display: "block", marginBottom: 5 }}>Participants</span>
                        <select value={rep.rotation ? 'true' : 'false'} onChange={e => setRep({...rep, rotation: e.target.value === 'true'})} className="pop-input" style={{ width: "100%", cursor: "pointer", fontSize: 13 }}>
                          <option value="false">Fixes (Tous les sélectionnés participeront)</option>
                          <option value="true">Chacun son tour (Rotation parmi les sélectionnés)</option>
                        </select>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <label className="pop-card" style={{ display: "flex", gap: 10, alignItems: "flex-start", padding: "10px 12px", marginTop: 14, cursor: "pointer", flexShrink: 0, ...(estProvisoire(nouvelEvent) ? { background: "var(--cream2)", backgroundImage: "repeating-linear-gradient(-45deg, rgba(0,0,0,0.06) 0 4px, transparent 4px 9px)", borderStyle: "dashed" } : { background: "var(--white)" }) }}>
              <input type="checkbox" checked={estProvisoire(nouvelEvent)} onChange={e => setNouvelEvent({ ...nouvelEvent, provisoire: e.target.checked ? 1 : 0 })} style={{ width: 16, height: 16, marginTop: 2, accentColor: "var(--ink)", flexShrink: 0 }} />
              <span>
                <span style={{ fontWeight: 800, fontSize: 13 }}>⏳ Provisoire (à valider)</span>
                <span style={{ display: "block", fontSize: 11, color: "rgba(0,0,0,0.55)", marginTop: 2 }}>
                  Affiché hachuré sur le calendrier, mais pas encore compté : ni dans les horaires, ni dans les heures et les soldes, ni dans le planning. Décochez pour le valider.
                </span>
              </span>
            </label>

            <button onClick={sauvegarderEvenement} className="pop-btn" style={{ width: "100%", justifyContent: "center", fontSize: 15, padding: "13px 0", marginTop: 16, flexShrink: 0, background: couleurs.accent, color: "var(--ink)", border: "2.5px solid var(--ink)", boxShadow: "3px 3px 0 var(--ink)" }}>
              {nouvelEvent.id ? 'Mettre à jour' : 'Enregistrer'}
            </button>
          </div>
        </div>
      </div>
      )}

      {showPlanningModal && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.65)", zIndex: 200, display: "flex", alignItems: "center", justifyContent: "center", padding: "calc(var(--nav-h) + 12px) 12px 12px" }}
          onClick={e => { if (e.target === e.currentTarget) setShowPlanningModal(false); }}>
          <div className="pop-card" style={{ width: "100%", maxWidth: 1400, height: "90vh", maxHeight: "100%", display: "flex", flexDirection: "column", overflow: "hidden" }}>
            {/* Header — sur téléphone : titre + croix sur la première ligne
                (toujours visibles), navigation de semaine, puis les actions. */}
            <div style={{ background: "var(--ink)", padding: isMobile ? "10px 12px" : "14px 20px", display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: isMobile ? 8 : 12, flexShrink: 0 }}>
              <span className="bc" style={{ fontSize: 22, color: "var(--cream)", order: 0 }}>Planning</span>
              {isMobile && (
                <button onClick={() => setShowPlanningModal(false)} aria-label="Fermer le planning" style={{ order: 1, width: 40, height: 40, borderRadius: "50%", background: "rgba(255,255,255,0.12)", border: "none", cursor: "pointer", color: "var(--white)", fontSize: 18, display: "flex", alignItems: "center", justifyContent: "center" }}>✕</button>
              )}
              <div style={{ display: "flex", gap: isMobile ? 6 : 8, alignItems: "center", flexWrap: "wrap", order: 2, width: isMobile ? "100%" : undefined }}>
                <button onClick={() => setPlanningDate(subWeeks(planningDate, 1))} className="pop-btn" style={{ padding: "6px 10px", background: "rgba(255,255,255,0.1)", color: "var(--white)", border: "1.5px solid rgba(255,255,255,0.2)" }}>◀</button>
                <span style={{ color: "var(--white)", fontSize: 13, fontWeight: 700, minWidth: isMobile ? 0 : 220, flex: isMobile ? 1 : undefined, textAlign: "center" }}>
                  S{getISOWeek(planningDate)} · {format(startOfWeek(planningDate, { weekStartsOn: 1 }), 'd', { locale: fr })}–{format(endOfWeek(planningDate, { weekStartsOn: 1 }), 'd MMM yyyy', { locale: fr })}
                </span>
                <button onClick={() => setPlanningDate(addWeeks(planningDate, 1))} className="pop-btn" style={{ padding: "6px 10px", background: "rgba(255,255,255,0.1)", color: "var(--white)", border: "1.5px solid rgba(255,255,255,0.2)" }}>▶</button>
                <button onClick={() => setPlanningDate(new Date())} className="pop-btn" style={{ fontSize: 11, padding: "6px 10px", background: "rgba(255,255,255,0.1)", color: "var(--white)", border: "1.5px solid rgba(255,255,255,0.2)" }}>Auj.</button>
                <button onClick={savePlanningWeek} disabled={savingPlanning} className="pop-btn" style={{ fontSize: 12, padding: "6px 16px", background: savingPlanning ? "rgba(168,224,99,0.3)" : "var(--vert)", color: "var(--ink)", border: "2px solid rgba(255,255,255,0.4)", fontWeight: 900, marginLeft: isMobile ? 0 : 8 }}>{savingPlanning ? '…' : '✓ Enregistrer'}</button>
                {(() => {
                  // Combien de créneaux de la semaine manquent de monde (blocs vides compris).
                  const n = slotsVisibles(planningSlots).filter(s => planningDays.some(j => format(j, 'yyyy-MM-dd') === s.dateKey) && !planningJoursFeries[s.dateKey] && s.membreIds.length > 0 && sousEffectif(s, blocs ?? [])).length;
                  return n > 0 && (
                    <span title="Créneaux entamés mais en sous-effectif" style={{ fontSize: 11, fontWeight: 900, padding: "5px 9px", borderRadius: 6, background: "#ea580c", color: "#fff", border: "1.5px solid rgba(255,255,255,0.4)", whiteSpace: "nowrap" }}>
                      ⚠ {n} en sous-effectif
                    </span>
                  );
                })()}
                <button onClick={() => setShowBlocs(true)} disabled={!blocs} className="pop-btn" style={{ fontSize: 12, padding: "6px 14px", background: "rgba(255,255,255,0.1)", color: "var(--white)", border: "1.5px solid rgba(255,255,255,0.3)" }}>Blocs</button>
                <button onClick={() => { setPdfSemaines([planningDate]); setPdfNavDate(planningDate); setShowPdfSelector(true); }} className="pop-btn" style={{ fontSize: 12, padding: "6px 14px", background: "rgba(255,255,255,0.1)", color: "var(--white)", border: "1.5px solid rgba(255,255,255,0.3)" }}>PDF</button>
                <button onClick={() => { setSelectionMode(prev => !prev); setSelectedSlotIds(new Set()); setShowPasteCalendar(false); }} className="pop-btn" style={{ fontSize: 12, padding: "6px 14px", background: selectionMode ? "var(--yellow)" : "rgba(255,255,255,0.1)", color: selectionMode ? "var(--ink)" : "var(--white)", border: selectionMode ? "2px solid rgba(0,0,0,0.3)" : "1.5px solid rgba(255,255,255,0.3)" }}>Sélect.</button>
                {!isMobile && <button onClick={() => setShowPlanningModal(false)} aria-label="Fermer le planning" style={{ width: 30, height: 30, borderRadius: "50%", background: "rgba(255,255,255,0.12)", border: "none", cursor: "pointer", color: "var(--white)", fontSize: 15, display: "flex", alignItems: "center", justifyContent: "center" }}>✕</button>}
              </div>
            </div>
            <div style={{ height: 5, background: "linear-gradient(90deg,#a8e063 0%,#a8e063 16.6%,#f472b6 16.6%,#f472b6 33.2%,#60a5fa 33.2%,#60a5fa 49.8%,#f87171 49.8%,#f87171 66.4%,#fb923c 66.4%,#fb923c 83%,#c084fc 83%,#c084fc 100%)", flexShrink: 0 }} />
            {/* Body — cet éditeur de planning se pilote au glisser-déposer
                (on tire une initiale de la colonne de gauche vers un créneau)
                et reste un outil de bureau : sur téléphone on ne le replie
                pas, on le laisse défiler horizontalement pour qu'il garde ses
                proportions au lieu de s'écraser. */}
            <div style={{ flex: 1, display: "flex", overflowY: "hidden", overflowX: isMobile ? "auto" : "hidden" }}>
              {/* Member sidebar */}
              <div style={{ width: 100, borderRight: "2.5px solid var(--ink)", padding: "16px 8px", display: "flex", flexDirection: "column", gap: 10, overflowY: "auto", background: "var(--cream)", flexShrink: 0 }}>
                <span className="bc" style={{ fontSize: 10, textTransform: "uppercase", letterSpacing: "0.08em", color: "rgba(0,0,0,0.35)", paddingBottom: 6, borderBottom: "1.5px solid rgba(0,0,0,0.1)", display: "block" }}>Équipe</span>
                {activeEquipe.map(m => {
                  const col = getMemberColor({ groupe: m.groupe, couleur: m.horaires?.couleur });
                  const tilt = (m.nom.charCodeAt(0) % 9 - 4) * 0.6;
                  return (
                    <div key={m.id} data-member-id={m.id}
                      onMouseDown={e => {
                        e.preventDefault();
                        multiDragRef.current = { ids: [m.id] };
                        setDragSelectionIds([m.id]);
                        const absentSet = new Set(planningDays.filter(jour => {
                          const dk = format(jour, 'yyyy-MM-dd');
                          return absenceBloquante(evenements, m.id, dk);
                        }).map(j => format(j, 'yyyy-MM-dd')));
                        setDragAbsentDays(absentSet);
                        const ghost = document.createElement('div');
                        ghost.style.cssText = `position:fixed;left:${e.clientX + 14}px;top:${e.clientY + 14}px;pointer-events:none;z-index:9999;display:flex;gap:4px;background:rgba(255,255,255,0.92);border:2px solid #0d0d0d;border-radius:10px;padding:6px 8px;box-shadow:3px 3px 0 #0d0d0d`;
                        const d = memberDataRef.current[m.id];
                        if (d) { const span = document.createElement('span'); span.style.cssText = `font-family:'Barlow Condensed',sans-serif;font-weight:900;font-size:28px;line-height:1;color:${d.color};-webkit-text-stroke:1.5px #0d0d0d;filter:drop-shadow(1.5px 1.5px 0 #0d0d0d);display:inline-block`; span.textContent = d.initial; ghost.appendChild(span); }
                        document.body.appendChild(ghost);
                        ghostRef.current = ghost;
                      }}
                      style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 3, cursor: "grab", padding: "6px 4px", borderRadius: 8, background: dragSelectionIds.includes(m.id) ? "rgba(0,0,0,0.06)" : "transparent", userSelect: "none", transition: "background 0.1s" }}>
                      <span className="bc" style={{ fontSize: 34, lineHeight: 1, display: "inline-block", color: col, WebkitTextStroke: "1.5px var(--ink)", filter: "drop-shadow(1.5px 1.5px 0 #0d0d0d)", transform: `rotate(${tilt}deg)` }}>
                        {m.nom.trim()[0].toUpperCase()}
                      </span>
                      <span style={{ fontSize: 10, fontWeight: 700, color: "rgba(0,0,0,0.45)", textAlign: "center", lineHeight: 1.2 }}>{m.nom.split(' ')[0]}</span>
                    </div>
                  );
                })}
                {/* Vacataires */}
                <div style={{ borderTop: "1.5px solid rgba(0,0,0,0.1)", paddingTop: 8, marginTop: 2, display: "flex", flexDirection: "column", gap: 8 }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <span className="bc" style={{ fontSize: 10, textTransform: "uppercase", letterSpacing: "0.08em", color: "rgba(0,0,0,0.35)" }}>Vacataires</span>
                    <button onClick={addVacataire} style={{ width: 18, height: 18, borderRadius: "50%", background: "var(--ink)", color: "var(--white)", border: "none", cursor: "pointer", fontSize: 13, display: "flex", alignItems: "center", justifyContent: "center", lineHeight: 1, flexShrink: 0 }}>+</button>
                  </div>
                  {vacataires.map(vac => {
                    const label = vac.nom.trim() || '?';
                    const tilt = (label.charCodeAt(0) % 9 - 4) * 0.6;
                    return (
                      <div key={vac.id} style={{ position: "relative" }}>
                        <div data-member-id={vac.id}
                          onMouseDown={e => {
                            e.preventDefault();
                            multiDragRef.current = { ids: [vac.id] };
                            setDragSelectionIds([vac.id]);
                            setDragAbsentDays(new Set());
                            const ghost = document.createElement('div');
                            ghost.style.cssText = `position:fixed;left:${e.clientX + 14}px;top:${e.clientY + 14}px;pointer-events:none;z-index:9999;display:flex;gap:4px;background:rgba(255,255,255,0.92);border:2px solid #0d0d0d;border-radius:10px;padding:6px 8px;box-shadow:3px 3px 0 #0d0d0d`;
                            const d = memberDataRef.current[vac.id];
                            if (d) { const span = document.createElement('span'); span.style.cssText = `font-family:'Barlow Condensed',sans-serif;font-weight:900;font-size:28px;line-height:1;color:${d.color};-webkit-text-stroke:1.5px #0d0d0d;filter:drop-shadow(1.5px 1.5px 0 #0d0d0d);display:inline-block`; span.textContent = d.initial; ghost.appendChild(span); }
                            document.body.appendChild(ghost);
                            ghostRef.current = ghost;
                          }}
                          style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 3, cursor: "grab", padding: "6px 4px", borderRadius: 8, background: dragSelectionIds.includes(vac.id) ? "rgba(0,0,0,0.06)" : "transparent", userSelect: "none" }}>
                          <span className="bc" style={{ fontSize: 34, lineHeight: 1, display: "inline-block", color: vac.couleur, WebkitTextStroke: "1.5px var(--ink)", filter: "drop-shadow(1.5px 1.5px 0 #0d0d0d)", transform: `rotate(${tilt}deg)` }}>
                            {label[0].toUpperCase()}
                          </span>
                          {editingVacId === vac.id ? (
                            <input autoFocus value={vac.nom}
                              onChange={e => setVacataires(prev => prev.map(v => v.id === vac.id ? { ...v, nom: e.target.value } : v))}
                              onBlur={() => setEditingVacId(null)}
                              onKeyDown={e => { if (e.key === 'Enter') setEditingVacId(null); }}
                              style={{ width: 76, fontSize: 10, textAlign: "center", border: "1.5px solid var(--ink)", borderRadius: 3, padding: "2px 4px", fontFamily: "inherit", fontWeight: 700, outline: "none" }} />
                          ) : (
                            <span onClick={() => setEditingVacId(vac.id)} title="Cliquer pour renommer" style={{ fontSize: 10, fontWeight: 700, color: "rgba(0,0,0,0.45)", textAlign: "center", lineHeight: 1.2, cursor: "text", borderBottom: "1px dashed rgba(0,0,0,0.2)" }}>
                              {vac.nom.split(' ')[0]}
                            </span>
                          )}
                        </div>
                        <button onClick={() => removeVacataire(vac.id)} title="Supprimer"
                          style={{ position: "absolute", top: 2, right: 2, width: 14, height: 14, borderRadius: "50%", background: "rgba(0,0,0,0.12)", color: "var(--ink)", border: "none", cursor: "pointer", fontSize: 9, display: "flex", alignItems: "center", justifyContent: "center", lineHeight: 1 }}>✕</button>
                      </div>
                    );
                  })}
                  {vacataires.length === 0 && (
                    <span style={{ fontSize: 10, color: "rgba(0,0,0,0.3)", textAlign: "center", fontStyle: "italic" }}>Aucun</span>
                  )}
                </div>
              </div>
              {/* Grid */}
              <div style={{ flex: 1, minWidth: isMobile ? 440 : undefined, display: "flex", flexDirection: "column", overflow: "hidden" }}>
                {/* Day headers */}
                <div style={{ display: "grid", gridTemplateColumns: "44px repeat(5, 1fr)", background: "var(--white)", borderBottom: "2px solid var(--ink)", flexShrink: 0 }}>
                  <div />
                  {planningDays.map(jour => {
                    const today = isToday(jour);
                    const dk2 = format(jour, 'yyyy-MM-dd');
                    const ferieLabel = planningJoursFeries[dk2];
                    return (
                      <div key={dk2} style={{ padding: "6px 4px", display: "flex", flexDirection: "column", alignItems: "center", gap: 1, background: ferieLabel ? "rgba(250,204,21,0.18)" : today ? "var(--yellow)" : "transparent" }}>
                        <span style={{ fontSize: 10, fontWeight: 900, textTransform: "uppercase", letterSpacing: "0.08em", color: "rgba(0,0,0,0.4)" }}>{format(jour, "EEE", { locale: fr })}</span>
                        <span className="bc" style={{ fontSize: 18, lineHeight: 1 }}>{format(jour, "d")}</span>
                        {ferieLabel && <span style={{ fontSize: 9, fontWeight: 700, color: "rgba(0,0,0,0.5)", textAlign: "center", lineHeight: 1.2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: "100%" }}>{ferieLabel}</span>}
                      </div>
                    );
                  })}
                </div>
                {/* Scrollable time grid */}
                <div style={{ flex: 1, overflowY: "auto" }}>
                  <div style={{ display: "flex", minHeight: 660, position: "relative" }}>
                    {/* Rubber-band selection overlay */}
                    {selectionMode && (
                      <div
                        style={{ position: "absolute", left: 44, right: 0, top: 0, bottom: 0, zIndex: 50, cursor: "crosshair" }}
                        onMouseDown={e => {
                          if (!selectionModeRef.current) return;
                          e.preventDefault();
                          rbStartRef.current = { x: e.clientX, y: e.clientY };
                          setRubberBand({ x1: e.clientX, y1: e.clientY, x2: e.clientX, y2: e.clientY });
                        }}
                      />
                    )}
                    {/* Hour labels */}
                    <div style={{ width: 44, flexShrink: 0, position: "relative", borderRight: "1.5px solid rgba(0,0,0,0.1)", background: "var(--white)" }}>
                      {PLANNING_HEURES.map(h => (
                        <div key={h} style={{ position: "absolute", top: `${planningTopPct(`${h}:00`)}%`, right: 6, fontSize: 10, fontWeight: 700, color: "rgba(0,0,0,0.3)", transform: "translateY(-50%)" }}>{h}h</div>
                      ))}
                    </div>
                    {/* Grid lines */}
                    <div style={{ position: "absolute", left: 44, right: 0, top: 0, bottom: 0, pointerEvents: "none" }}>
                      {PLANNING_HEURES.map(h => (
                        <div key={h} style={{ position: "absolute", width: "100%", borderTop: "1px solid rgba(0,0,0,0.06)", top: `${planningTopPct(`${h}:00`)}%` }} />
                      ))}
                    </div>
                    {/* Day columns */}
                    <div ref={planningGridRef} style={{ flex: 1, display: "grid", gridTemplateColumns: "repeat(5, 1fr)" }}>
                      {planningDays.map(jour => {
                        const dk = format(jour, 'yyyy-MM-dd');
                        const ferie = planningJoursFeries[dk];
                        const daySlots = slotsVisibles(planningSlots).filter(s => s.dateKey === dk);
                        const lanes = couloirs(daySlots, blocs ?? []);
                        const today = isToday(jour);
                        // Les « + » prolongent la salle principale : les blocs n'entrent pas dans le calcul.
                        const principaux = daySlots.filter(s => !estBloc(s));
                        const allDebuts = principaux.map(s => timeToMins(s.debut));
                        const allFins = principaux.map(s => timeToMins(s.fin));
                        const earliestDebut = allDebuts.length ? Math.min(...allDebuts) : -1;
                        const latestFin = allFins.length ? Math.max(...allFins) : -1;
                        const addSlotToDay = (dMins: number, fMins: number) => {
                          const d = minsToTimeStr(dMins); const f = minsToTimeStr(fMins);
                          setPlanningSlots(prev => [...prev, { id: `${dk}-${d}-${Date.now()}`, dateKey: dk, debut: d, fin: f, membreIds: [], room: 'principale' }]);
                        };
                        return (
                          <div key={dk} className={today ? 'today-hatch' : ''} style={{ position: "relative", borderRight: "1px solid rgba(0,0,0,0.08)", background: ferie && !today ? "repeating-linear-gradient(-45deg, rgba(0,0,0,0.025) 0 4px, transparent 4px 10px)" : undefined }}>
                            {ferie && (
                              <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 6, zIndex: 30, pointerEvents: "none" }}>
                                <span className="bc" style={{ fontSize: 11, fontWeight: 900, color: "rgba(0,0,0,0.25)", textTransform: "uppercase", letterSpacing: "0.08em", textAlign: "center", padding: "0 4px" }}>{planningFermetures[dk] && !getJoursFeriesLocaux(jour.getFullYear())[dk] ? '🔒 Fermé' : 'Jour férié'}</span>
                                <span style={{ fontSize: 10, color: "rgba(0,0,0,0.18)", fontWeight: 700, textAlign: "center", padding: "0 4px" }}>{ferie}</span>
                              </div>
                            )}
                            {!ferie && dragAbsentDays.has(dk) && (
                              <div style={{ position: "absolute", inset: 0, background: "repeating-linear-gradient(-45deg, rgba(248,113,113,0.22) 0 5px, transparent 5px 12px)", pointerEvents: "none", zIndex: 40, borderRadius: 0 }}>
                                <div style={{ position: "absolute", bottom: 8, left: 0, right: 0, display: "flex", justifyContent: "center" }}>
                                  <span style={{ fontSize: 9, fontWeight: 800, color: "var(--rouge)", background: "rgba(255,255,255,0.9)", padding: "2px 6px", borderRadius: 4, border: "1.5px solid var(--rouge)" }}>Absent</span>
                                </div>
                              </div>
                            )}
                            {/* Pendant le glisser : en rouge, ce qui sort des horaires des agents tirés. */}
                            {!ferie && !dragAbsentDays.has(dk) && (() => {
                              const tires = dragSelectionIds.map(id => activeEquipe.find(m => m.id === id)).filter((m): m is MembreEquipe => !!m);
                              if (!tires.length) return null;
                              const hors = mergeIntervals(tires.flatMap(m => horsPlages(plagesTravail(m, dk, evenements), PLANNING_START * 60, PLANNING_END * 60))
                                .map(p => ({ start: p.debut, end: p.fin })));
                              return hors.map(p => (
                                <div key={`hors-${p.start}`} style={{
                                  position: "absolute", left: 0, right: 0, top: `${planningTopPct(minsToTimeStr(p.start))}%`,
                                  height: `${planningHPct(minsToTimeStr(p.start), minsToTimeStr(p.end))}%`,
                                  background: "repeating-linear-gradient(-45deg, rgba(248,113,113,0.28) 0 5px, rgba(248,113,113,0.08) 5px 12px)",
                                  borderTop: "2px solid var(--rouge)", borderBottom: "2px solid var(--rouge)", pointerEvents: "none", zIndex: 35,
                                  display: "flex", justifyContent: "center", alignItems: "flex-start", paddingTop: 3, boxSizing: "border-box",
                                }}>
                                  {p.end - p.start >= 45 && (
                                    <span style={{ fontSize: 9, fontWeight: 800, color: "var(--rouge)", background: "rgba(255,255,255,0.9)", padding: "1px 6px", borderRadius: 4, border: "1.5px solid var(--rouge)", whiteSpace: "nowrap" }}>
                                      Hors horaires
                                    </span>
                                  )}
                                </div>
                              ));
                            })()}
                            {!ferie && daySlots.map(slot => {
                              const top = planningTopPct(slot.debut);
                              const height = planningHPct(slot.debut, slot.fin);
                              const isEmpty = slot.membreIds.length === 0;
                              const hovering = hoveringSlotId === slot.id;
                              const bloc = estBloc(slot) ? infoBloc(slot, blocs ?? []) : null;
                              const lane = lanes.get(slot.id) ?? { index: 0, total: 1 };
                              const leftVal = lane.index === 0 ? "4px" : `${(lane.index / lane.total) * 100}%`;
                              const rightVal = lane.index === lane.total - 1 ? "4px" : `${(1 - (lane.index + 1) / lane.total) * 100}%`;
                              const blocBg = bloc ? teinte(bloc.couleur, isEmpty ? 0.08 : 0.2) : undefined;
                              const manque = sousEffectif(slot, blocs ?? []);
                              // Un bloc vide est signalé discrètement ; un créneau entamé mais incomplet, franchement.
                              const alerte = !!manque && !isEmpty;
                              const selectionne = selectedSlotIds.has(slot.id);
                              return (
                                <div key={slot.id} data-slot-id={slot.id} data-date-key={dk} title={[bloc && `${bloc.icone ?? '⭐'} ${bloc.nom} · ${slot.debut}–${slot.fin}`, alerte && `Sous-effectif : ${manque!.message}`].filter(Boolean).join('\n') || undefined}
                                  style={{ position: "absolute", left: leftVal, right: rightVal, top: `${top}%`, height: `${height}%`, borderRadius: 7, border: selectionne ? "2.5px solid var(--bleu)" : hovering ? "2.5px dashed var(--bleu)" : alerte ? "2.5px solid #ea580c" : isEmpty ? "2px dashed rgba(0,0,0,0.18)" : "2px solid var(--ink)", background: selectionne ? "rgba(96,165,250,0.18)" : hovering ? "rgba(96,165,250,0.08)" : alerte ? "repeating-linear-gradient(-45deg, rgba(251,146,60,0.16) 0 6px, rgba(251,146,60,0.06) 6px 12px), var(--white)" : bloc ? blocBg : isEmpty ? "rgba(0,0,0,0.015)" : "var(--white)", boxShadow: selectionne ? "2px 2px 0 var(--bleu)" : alerte ? "2px 2px 0 #ea580c" : isEmpty ? "none" : "2px 2px 0 var(--ink)", display: "flex", flexDirection: "column", overflow: "visible", transition: "border-color 0.1s, background 0.1s", zIndex: selectionne ? 20 : undefined }}>
                                  {alerte && (
                                    <span style={{ position: "absolute", bottom: 4, left: 4, right: 4, zIndex: 3, fontSize: 9, fontWeight: 900, color: "#fff", background: "#ea580c", border: "1.5px solid var(--ink)", borderRadius: 4, padding: "1px 5px", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", width: "fit-content", maxWidth: "calc(100% - 8px)", pointerEvents: "none" }}>
                                      ⚠ {manque!.message}
                                    </span>
                                  )}
                                  {/* Top resize handle */}
                                  <div onMouseDown={e => { e.preventDefault(); resizingRef.current = { slotId: slot.id, edge: 'top', startY: e.clientY, origDebut: slot.debut, origFin: slot.fin }; }}
                                    style={{ position: "absolute", top: 0, left: 0, right: 0, height: 8, cursor: "n-resize", borderRadius: "7px 7px 0 0", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 2 }}>
                                    <div style={{ width: 18, height: 2, borderRadius: 1, background: "rgba(0,0,0,0.2)" }} />
                                  </div>
                                  {/* Delete button */}
                                  <button title={bloc ? "Retirer ce bloc de cette semaine" : "Supprimer le créneau"} onClick={e => {
                                    e.stopPropagation();
                                    // Un bloc est masqué plutôt que supprimé : sinon son modèle le recréerait.
                                    setPlanningSlots(prev => bloc ? prev.map(s => s.id === slot.id ? { ...s, membreIds: [], masque: true } : s) : prev.filter(s => s.id !== slot.id));
                                    appliquerHS(slot.id, null, []);
                                  }}
                                    style={{ position: "absolute", top: 3, right: 3, width: 14, height: 14, borderRadius: "50%", background: "rgba(0,0,0,0.1)", color: "rgba(0,0,0,0.35)", border: "none", cursor: "pointer", fontSize: 8, display: "flex", alignItems: "center", justifyContent: "center", lineHeight: 1, zIndex: 5 }}>✕</button>
                                  {/* Content */}
                                  <div style={{ flex: 1, padding: "10px 6px 6px", display: "flex", flexDirection: "column", gap: 4, overflow: "hidden" }}>
                                    <span style={{ fontSize: 9, fontWeight: 800, color: "rgba(0,0,0,0.35)", lineHeight: 1.15, letterSpacing: "0.04em", paddingRight: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                      {bloc && <span style={{ color: "var(--ink)" }}>{bloc.icone ?? '⭐'} {bloc.nom} · </span>}{slot.debut}–{slot.fin}
                                      {bloc && <span style={{ marginLeft: 4, color: manque ? "#ea580c" : "rgba(0,0,0,0.45)" }}>👥 {slot.membreIds.length}/{bloc.nb}</span>}
                                    </span>
                                    {slot.membreIds.length > 0 && (
                                      <div style={{ display: "flex", gap: 4, flexWrap: "wrap", alignItems: "flex-end" }}>
                                        {slot.membreIds.map(mid => {
                                          const vac = vacataires.find(v => v.id === mid);
                                          const membre = activeEquipe.find(mb => mb.id === mid);
                                          const nomRaw = vac?.nom ?? membre?.nom ?? '';
                                          const nom = nomRaw.trim() || '?';
                                          if (!nomRaw && !membre) return null;
                                          const col = vac ? vac.couleur : getMemberColor({ groupe: membre?.groupe, couleur: membre?.horaires?.couleur });
                                          const tilt = (nom.charCodeAt(0) % 9 - 4) * 0.6;
                                          const enHS = evenements.some(e => e.id?.startsWith(prefixeHS(slot.id)) && e.membres?.includes(mid));
                                          return (
                                            <div key={mid} style={{ position: "relative" }}>
                                              {enHS && (
                                                <span title="Heures supplémentaires (dans l'agenda)" style={{ position: "absolute", bottom: -2, left: -4, fontSize: 12, lineHeight: 1, zIndex: 1, filter: "drop-shadow(1px 1px 0 #0d0d0d)" }}>⭐</span>
                                              )}
                                              <span className="bc" style={{ fontSize: 44, lineHeight: 1, display: "inline-block", color: col, WebkitTextStroke: "1.5px var(--ink)", filter: "drop-shadow(1.5px 1.5px 0 #0d0d0d)", transform: `rotate(${tilt}deg)` }}>
                                                {nom[0].toUpperCase()}
                                              </span>
                                              <button onClick={() => { const apres = { ...slot, membreIds: slot.membreIds.filter(id => id !== mid) }; remplacerSlot(apres); appliquerHS(slot.id, apres, []); }}
                                                style={{ position: "absolute", top: -3, right: -5, width: 13, height: 13, borderRadius: "50%", background: "var(--ink)", color: "var(--white)", border: "none", cursor: "pointer", fontSize: 8, display: "flex", alignItems: "center", justifyContent: "center", lineHeight: 1 }}>✕</button>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                  {/* Bottom resize handle */}
                                  <div onMouseDown={e => { e.preventDefault(); resizingRef.current = { slotId: slot.id, edge: 'bottom', startY: e.clientY, origDebut: slot.debut, origFin: slot.fin }; }}
                                    style={{ position: "absolute", bottom: 0, left: 0, right: 0, height: 8, cursor: "s-resize", borderRadius: "0 0 7px 7px", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 2 }}>
                                    <div style={{ width: 18, height: 2, borderRadius: 1, background: "rgba(0,0,0,0.2)" }} />
                                  </div>
                                </div>
                              );
                            })}
                            {/* + before first slot */}
                            {!ferie && earliestDebut > PLANNING_START * 60 && (
                              <button onClick={() => addSlotToDay(Math.max(PLANNING_START * 60, earliestDebut - 60), earliestDebut)}
                                style={{ position: "absolute", top: `${planningTopPct(minsToTimeStr(earliestDebut))}%`, left: "50%", transform: "translate(-50%, -110%)", zIndex: 10, width: 16, height: 16, borderRadius: "50%", background: "rgba(0,0,0,0.18)", color: "var(--white)", border: "none", cursor: "pointer", fontSize: 13, fontWeight: 900, display: "flex", alignItems: "center", justifyContent: "center", lineHeight: 1 }}>+</button>
                            )}
                            {/* + after last slot */}
                            {!ferie && latestFin >= 0 && latestFin < PLANNING_END * 60 && (
                              <button onClick={() => addSlotToDay(latestFin, Math.min(PLANNING_END * 60, latestFin + 60))}
                                style={{ position: "absolute", top: `${planningTopPct(minsToTimeStr(latestFin))}%`, left: "50%", transform: "translate(-50%, 10%)", zIndex: 10, width: 16, height: 16, borderRadius: "50%", background: "rgba(0,0,0,0.18)", color: "var(--white)", border: "none", cursor: "pointer", fontSize: 13, fontWeight: 900, display: "flex", alignItems: "center", justifyContent: "center", lineHeight: 1 }}>+</button>
                            )}
                            {/* + to start if empty day */}
                            {!ferie && principaux.length === 0 && (
                              <button onClick={() => addSlotToDay(13 * 60, 14 * 60)}
                                style={{ position: "absolute", top: "50%", left: "50%", transform: "translate(-50%, -50%)", zIndex: 10, width: 22, height: 22, borderRadius: "50%", background: "rgba(0,0,0,0.12)", color: "var(--ink)", border: "2px dashed rgba(0,0,0,0.2)", cursor: "pointer", fontSize: 15, fontWeight: 900, display: "flex", alignItems: "center", justifyContent: "center", lineHeight: 1 }}>+</button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
                {/* Action bar for selection mode */}
                {selectionMode && selectedSlotIds.size > 0 && (
                  <div style={{ background: "var(--ink)", display: "flex", alignItems: "center", gap: 12, padding: "10px 16px", zIndex: 60, flexShrink: 0, borderTop: "2.5px solid var(--ink)" }}>
                    <span style={{ color: "var(--white)", fontSize: 13, fontWeight: 700 }}>{selectedSlotIds.size} créneau{selectedSlotIds.size > 1 ? 'x' : ''} sélectionné{selectedSlotIds.size > 1 ? 's' : ''}</span>
                    <button className="pop-btn" onClick={() => { setShowPasteCalendar(true); setPasteCalMonth(planningDate); }}
                      style={{ background: "var(--vert)", color: "var(--ink)", fontSize: 13, padding: "6px 14px" }}>Copier</button>
                    <button className="pop-btn" onClick={() => { setPlanningSlots(prev => prev.map(s => selectedSlotIds.has(s.id) ? { ...s, membreIds: [] } : s)); selectedSlotIds.forEach(id => appliquerHS(id, null, [])); setSelectedSlotIds(new Set()); }}
                      style={{ background: "var(--rouge)", color: "var(--white)", fontSize: 13, padding: "6px 14px" }}>Supprimer</button>
                    <button onClick={() => { setSelectedSlotIds(new Set()); setShowPasteCalendar(false); }} style={{ marginLeft: "auto", background: "transparent", border: "none", color: "rgba(255,255,255,0.5)", cursor: "pointer", fontSize: 13 }}>Annuler</button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Rubber-band visual */}
      {rubberBand && (
        <div style={{ position: "fixed", left: Math.min(rubberBand.x1, rubberBand.x2), top: Math.min(rubberBand.y1, rubberBand.y2), width: Math.abs(rubberBand.x2 - rubberBand.x1), height: Math.abs(rubberBand.y2 - rubberBand.y1), border: "2px solid var(--bleu)", background: "rgba(96,165,250,0.12)", pointerEvents: "none", zIndex: 9999, borderRadius: 4 }} />
      )}

      {/* Paste calendar overlay */}
      {showPasteCalendar && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 300, display: "flex", alignItems: "center", justifyContent: "center" }}
          onClick={e => { if (e.target === e.currentTarget) setShowPasteCalendar(false); }}>
          <div className="pop-card" style={{ width: 360, overflow: "hidden" }}>
            <div style={{ background: "var(--ink)", padding: "12px 16px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span className="bc" style={{ fontSize: 18, color: "var(--cream)" }}>Coller sur…</span>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <button onClick={() => setPasteCalMonth(m => addMonths(m, -1))} style={{ background: "transparent", border: "none", color: "var(--white)", cursor: "pointer", fontSize: 16 }}>◀</button>
                <span style={{ color: "var(--white)", fontSize: 13, fontWeight: 700, minWidth: 120, textAlign: "center" }}>{format(pasteCalMonth, 'MMMM yyyy', { locale: fr })}</span>
                <button onClick={() => setPasteCalMonth(m => addMonths(m, 1))} style={{ background: "transparent", border: "none", color: "var(--white)", cursor: "pointer", fontSize: 16 }}>▶</button>
              </div>
            </div>
            <div style={{ padding: 12 }}>
              {/* Day headers */}
              <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 2, marginBottom: 4 }}>
                {['L','M','M','J','V','S','D'].map((d, i) => (
                  <div key={i} style={{ textAlign: "center", fontSize: 10, fontWeight: 700, color: "rgba(0,0,0,0.35)", padding: "2px 0" }}>{d}</div>
                ))}
              </div>
              {/* Weeks */}
              {(() => {
                const monthStart = startOfMonth(pasteCalMonth);
                const monthEnd = endOfMonth(pasteCalMonth);
                const gridStart = startOfWeek(monthStart, { weekStartsOn: 1 });
                const gridEnd = endOfWeek(monthEnd, { weekStartsOn: 1 });
                const days = eachDayOfInterval({ start: gridStart, end: gridEnd });
                const weeks: Date[][] = [];
                for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
                return weeks.map((week, wi) => {
                  const weekKey = format(week[0], 'yyyy-MM-dd');
                  const isCurrentPlanningWeek = weekKey === planningWeekKey(planningDate);
                  const isHovered = hoveredPasteWeek === weekKey;
                  return (
                    <div key={wi}
                      style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 2, marginBottom: 2, borderRadius: 6, background: isCurrentPlanningWeek ? "rgba(0,0,0,0.06)" : isHovered ? "rgba(96,165,250,0.12)" : "transparent", cursor: isCurrentPlanningWeek ? "default" : "pointer", outline: isHovered ? "2px solid var(--bleu)" : "none", transition: "background 0.1s" }}
                      onMouseEnter={() => !isCurrentPlanningWeek && setHoveredPasteWeek(weekKey)}
                      onMouseLeave={() => setHoveredPasteWeek(null)}
                      onClick={async () => {
                        if (isCurrentPlanningWeek) return;
                        const targetWeekStart = week[0];
                        const targetKey = weekKey;
                        const selectedSlots = planningSlots.filter(s => selectedSlotIds.has(s.id));
                        const data = await fetch(`/api/planning-semaine?key=${targetKey}`).then(r => r.json() as Promise<any>).catch(() => null);
                        const joursCible = eachDayOfInterval({ start: targetWeekStart, end: addDays(targetWeekStart, 6) });
                        const existingSlots: PlanningSlot[] = fusionnerBlocs((data?.slots?.length > 0)
                          ? (data.slots as PlanningSlot[])
                          : getDefaultPlanningSlots(joursCible), joursCible, blocs, evenements);
                        // Salle principale : un créneau par heure de début. Bloc : un seul par jour.
                        const cleSlot = (dk: string, debut: string, room: string) => room === 'principale' ? `${dk}|${debut}|principale` : `${dk}|bloc|${room}`;
                        const resultSlots: PlanningSlot[] = [...existingSlots];
                        const slotMap = new Map<string, number>();
                        existingSlots.forEach((s, i) => slotMap.set(cleSlot(s.dateKey, s.debut, s.room ?? 'principale'), i));
                        for (const src of selectedSlots) {
                          const srcDow = (new Date(src.dateKey).getDay() + 6) % 7;
                          const targetDay = week[srcDow];
                          if (!targetDay) continue;
                          const targetDateKey = format(targetDay, 'yyyy-MM-dd');
                          const room = src.room ?? 'principale';
                          const key = cleSlot(targetDateKey, src.debut, room);
                          if (slotMap.has(key)) {
                            const idx = slotMap.get(key)!;
                            resultSlots[idx] = { ...resultSlots[idx], masque: false, membreIds: [...new Set([...resultSlots[idx].membreIds, ...src.membreIds])] };
                          } else {
                            // Custom-duration slot: add it to the target with adjusted dateKey/id
                            slotMap.set(key, resultSlots.length);
                            resultSlots.push({ ...src, id: room === 'principale' ? `${targetDateKey}-${src.debut}` : `${targetDateKey}-bloc-${room}`, dateKey: targetDateKey });
                          }
                        }
                        const updatedSlots = resultSlots;
                        const targetVacataires: Vacataire[] = (data?.vacataires ?? []) as Vacataire[];
                        const mergedVacataires = [...targetVacataires, ...vacataires.filter(v => !targetVacataires.some(tv => tv.id === v.id))];
                        await fetch('/api/planning-semaine', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ semaine_key: targetKey, slots: updatedSlots, vacataires: mergedVacataires, updated_at: new Date().toISOString() }) });
                        setShowPasteCalendar(false);
                        setSelectedSlotIds(new Set());
                        setSelectionMode(false);
                      }}>
                      {week.map((day, di) => {
                        const inMonth = isSameMonth(day, pasteCalMonth);
                        return (
                          <div key={di} style={{ textAlign: "center", padding: "5px 0", fontSize: 12, fontWeight: inMonth ? 700 : 400, color: inMonth ? "var(--ink)" : "rgba(0,0,0,0.25)", borderRadius: 4, background: isToday(day) ? "var(--yellow)" : "transparent" }}>{format(day, 'd')}</div>
                        );
                      })}
                    </div>
                  );
                });
              })()}
            </div>
            <div style={{ padding: "8px 16px 14px", borderTop: "1.5px solid rgba(0,0,0,0.1)" }}>
              <p style={{ fontSize: 11, color: "rgba(0,0,0,0.45)", margin: 0 }}>Cliquez sur une semaine pour coller les {selectedSlotIds.size} créneaux sélectionnés.</p>
            </div>
          </div>
        </div>
      )}

      {calendrierPdf && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.65)", zIndex: 300, display: "flex", alignItems: "center", justifyContent: "center", padding: "calc(var(--nav-h) + 12px) 12px 12px" }}
          onClick={e => { if (e.target === e.currentTarget) setCalendrierPdf(null); }}>
          <div className="pop-card" style={{ width: "100%", maxWidth: 400, overflow: "hidden" }}>
            <div style={{ background: "var(--ink)", padding: "14px 20px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span className="bc" style={{ fontSize: 20, color: "var(--cream)" }}>Calendrier à imprimer</span>
              <button onClick={() => setCalendrierPdf(null)} style={{ width: 28, height: 28, borderRadius: "50%", background: "rgba(255,255,255,0.12)", border: "none", cursor: "pointer", color: "var(--white)", fontSize: 15 }}>✕</button>
            </div>
            <div style={{ padding: "18px 20px", display: "flex", flexDirection: "column", gap: 16 }}>
              <div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                  <p style={{ fontSize: 10, fontWeight: 800, color: "rgba(0,0,0,0.4)", textTransform: "uppercase", letterSpacing: "0.08em", margin: 0 }}>Mois à imprimer (une page chacun)</p>
                  {calendrierPdf.mois.length > 0 && (
                    <button onClick={() => setCalendrierPdf({ ...calendrierPdf, mois: [] })} style={{ fontSize: 11, background: "none", border: "none", textDecoration: "underline", cursor: "pointer", color: "rgba(0,0,0,0.5)", fontFamily: "inherit" }}>Tout décocher</button>
                  )}
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                  <button onClick={() => setCalendrierPdf({ ...calendrierPdf, annee: calendrierPdf.annee - 1 })} className="pop-btn pop-btn-outline" style={{ padding: "4px 10px" }}>◀</button>
                  <div className="bc" style={{ flex: 1, textAlign: "center", fontSize: 18 }}>{calendrierPdf.annee}</div>
                  <button onClick={() => setCalendrierPdf({ ...calendrierPdf, annee: calendrierPdf.annee + 1 })} className="pop-btn pop-btn-outline" style={{ padding: "4px 10px" }}>▶</button>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6 }}>
                  {Array.from({ length: 12 }, (_, m) => {
                    const cle = `${calendrierPdf.annee}-${String(m + 1).padStart(2, '0')}`;
                    const coche = calendrierPdf.mois.includes(cle);
                    return (
                      <button key={cle} onClick={() => setCalendrierPdf({ ...calendrierPdf, mois: coche ? calendrierPdf.mois.filter(x => x !== cle) : [...calendrierPdf.mois, cle] })}
                        style={{ fontFamily: "inherit", cursor: "pointer", padding: "7px 4px", borderRadius: 8, fontSize: 13, fontWeight: coche ? 800 : 500, textTransform: "capitalize",
                          background: coche ? "var(--yellow)" : "var(--white)", border: coche ? "2px solid var(--ink)" : "2px solid rgba(0,0,0,0.15)", boxShadow: coche ? "2px 2px 0 var(--ink)" : "none" }}>
                        {coche ? '✓ ' : ''}{format(new Date(calendrierPdf.annee, m, 1), 'MMM', { locale: fr })}
                      </button>
                    );
                  })}
                </div>
                {calendrierPdf.mois.length > 0 && (
                  <p style={{ fontSize: 12, color: "rgba(0,0,0,0.6)", margin: "8px 0 0", textTransform: "capitalize" }}>
                    {[...calendrierPdf.mois].sort().map(c => format(new Date(`${c}-01T12:00:00`), 'MMM yyyy', { locale: fr })).join(' · ')}
                  </p>
                )}
              </div>
              <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>
                <input type="checkbox" checked={calendrierPdf.horaires} onChange={e => setCalendrierPdf({ ...calendrierPdf, horaires: e.target.checked })} style={{ width: 16, height: 16 }} />
                Inclure les horaires de l’équipe
              </label>
              <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, fontWeight: 600, cursor: "pointer", marginTop: -8 }}>
                <input type="checkbox" checked={calendrierPdf.sansLundiDimanche} onChange={e => setCalendrierPdf({ ...calendrierPdf, sansLundiDimanche: e.target.checked })} style={{ width: 16, height: 16 }} />
                Sans le lundi ni le dimanche
              </label>
              <p style={{ fontSize: 12, color: "rgba(0,0,0,0.5)", margin: 0 }}>
                A4 paysage, noir et blanc : choisis « Enregistrer au format PDF » dans la fenêtre d’impression.
              </p>
              <button className="pop-btn pop-btn-dark" style={{ justifyContent: "center" }} disabled={calendrierPdf.mois.length === 0}
                onClick={() => { imprimerCalendrier(calendrierPdf.mois, calendrierPdf.horaires, calendrierPdf.sansLundiDimanche); setCalendrierPdf(null); }}>
                {calendrierPdf.mois.length > 1 ? `Générer les ${calendrierPdf.mois.length} mois` : 'Générer le calendrier'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showPdfSelector && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.65)", zIndex: 300, display: "flex", alignItems: "center", justifyContent: "center", padding: "calc(var(--nav-h) + 12px) 12px 12px" }}
          onClick={e => { if (e.target === e.currentTarget) setShowPdfSelector(false); }}>
          <div className="pop-card" style={{ width: "100%", maxWidth: 440, overflow: "hidden" }}>
            <div style={{ background: "var(--ink)", padding: "14px 20px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span className="bc" style={{ fontSize: 20, color: "var(--cream)" }}>Export PDF Planning</span>
              <button onClick={() => setShowPdfSelector(false)} style={{ width: 28, height: 28, borderRadius: "50%", background: "rgba(255,255,255,0.12)", border: "none", cursor: "pointer", color: "var(--white)", fontSize: 15, display: "flex", alignItems: "center", justifyContent: "center" }}>✕</button>
            </div>

            <div style={{ padding: "18px 20px", display: "flex", flexDirection: "column", gap: 16 }}>
              {/* Week navigator to add */}
              <div>
                <p style={{ fontSize: 10, fontWeight: 800, color: "rgba(0,0,0,0.4)", textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 8 }}>Ajouter une semaine</p>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <button onClick={() => setPdfNavDate(subWeeks(pdfNavDate, 1))} className="pop-btn pop-btn-outline" style={{ padding: "6px 10px" }}>◀</button>
                  <div style={{ flex: 1, textAlign: "center", fontWeight: 700, fontSize: 13, background: "var(--cream2)", borderRadius: 8, padding: "8px 12px", border: "2px solid var(--ink)" }}>
                    S{getISOWeek(pdfNavDate)} · {format(startOfWeek(pdfNavDate, { weekStartsOn: 1 }), 'd', { locale: fr })}–{format(endOfWeek(pdfNavDate, { weekStartsOn: 1 }), 'd MMM yyyy', { locale: fr })}
                  </div>
                  <button onClick={() => setPdfNavDate(addWeeks(pdfNavDate, 1))} className="pop-btn pop-btn-outline" style={{ padding: "6px 10px" }}>▶</button>
                  <button
                    onClick={() => {
                      const navKey = planningWeekKey(pdfNavDate);
                      if (!pdfSemaines.some(s => planningWeekKey(s) === navKey)) {
                        setPdfSemaines(prev => [...prev, pdfNavDate].sort((a, b) => a.getTime() - b.getTime()));
                      }
                    }}
                    className="pop-btn pop-btn-dark" style={{ padding: "6px 12px", fontSize: 13, whiteSpace: "nowrap" }}>
                    + Ajouter
                  </button>
                </div>
              </div>

              {/* Selected weeks list */}
              <div>
                <p style={{ fontSize: 10, fontWeight: 800, color: "rgba(0,0,0,0.4)", textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 8 }}>
                  Semaines sélectionnées ({pdfSemaines.length})
                </p>
                {pdfSemaines.length === 0 ? (
                  <p style={{ fontSize: 13, color: "rgba(0,0,0,0.35)", textAlign: "center", padding: "12px 0" }}>Aucune semaine sélectionnée</p>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {pdfSemaines.map((sem, idx) => (
                      <div key={idx} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", background: "var(--cream2)", border: "2px solid var(--ink)", borderRadius: 8, padding: "6px 10px 6px 14px", boxShadow: "2px 2px 0 var(--ink)" }}>
                        <span style={{ fontWeight: 700, fontSize: 13 }}>
                          S{getISOWeek(sem)} · {format(startOfWeek(sem, { weekStartsOn: 1 }), 'd', { locale: fr })}–{format(endOfWeek(sem, { weekStartsOn: 1 }), 'd MMM yyyy', { locale: fr })}
                        </span>
                        <button onClick={() => setPdfSemaines(prev => prev.filter((_, i) => i !== idx))}
                          style={{ width: 22, height: 22, borderRadius: "50%", background: "rgba(0,0,0,0.1)", border: "none", cursor: "pointer", fontSize: 12, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--ink)", flexShrink: 0 }}>✕</button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div style={{ borderTop: "1.5px solid rgba(0,0,0,0.08)", paddingTop: 14, display: "flex", flexDirection: "column", gap: 8 }}>
                <p style={{ fontSize: 10, color: "rgba(0,0,0,0.4)", fontWeight: 600, lineHeight: 1.4 }}>
                  Chaque semaine = une page A4 paysage. La semaine courante sera sauvegardée automatiquement avant export.
                </p>
                <button
                  onClick={genererPDF}
                  disabled={isGeneratingPdf || pdfSemaines.length === 0}
                  className="pop-btn pop-btn-dark"
                  style={{ width: "100%", justifyContent: "center", fontSize: 14, padding: "10px", opacity: pdfSemaines.length === 0 ? 0.4 : 1 }}>
                  {isGeneratingPdf ? '⏳ Génération…' : `🖨️ Générer${pdfSemaines.length > 1 ? ` (${pdfSemaines.length} semaines)` : ''} → Imprimer / PDF`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {hoveredDay && hoverPos && !selectedDay && (() => {
        const jourHov = new Date(hoveredDay + 'T12:00:00');
        const nomFerieHov = joursFeries[hoveredDay];
        const zonesVacancesHov = vacances[hoveredDay] || [];
        const typeSemaineHov = getISOWeek(jourHov) % 2 !== 0 ? 'semaineA' : 'semaineB';
        const nomJourHov = format(jourHov, 'EEEE', { locale: fr }).toLowerCase();
        const evsHov = activeEvenements.filter(e => e.date_debut <= hoveredDay && e.date_fin >= hoveredDay);
        const evsHovTous = activeEvenementsTous.filter(e => e.date_debut <= hoveredDay && e.date_fin >= hoveredDay);

        let presencesHov: any[] = [];
        if (!nomFerieHov) {
          activeEquipe.forEach(m => {
            const h = getHoraireForDay(m, hoveredDay, nomJourHov, typeSemaineHov, evsHov);
            if (h && h.debut && h.fin) {
              let segs = [{ debut: h.debut, fin: h.fin }];
              evsHov.filter(e => ABSENCE_TYPES.includes(e.type) && (!e.membres || e.membres.length === 0 || e.membres.includes(m.id))).forEach(ev => {
                if (!ev.heure_debut || !ev.heure_fin) { segs = []; }
                else { const ns: any[] = []; segs.forEach(s => ns.push(...soustraireHeures(s.debut, s.fin, ev.heure_debut!, ev.heure_fin!))); segs = ns; }
              });
              segs.forEach(seg => presencesHov.push({ nom: m.nom, groupe: m.groupe, debut: seg.debut, fin: seg.fin, id: m.id, couleur: m.horaires?.couleur }));
            }
          });
        }

        const blocsHov = genererBlocsMensuels(presencesHov);
        const nonSpecialEvsHov = evsHovTous.filter(e => !['Soirée Jeux', 'Heures Exceptionnelles'].includes(e.type));
        const specialEvsHov = evsHovTous.filter(e => ['Soirée Jeux', 'Heures Exceptionnelles'].includes(e.type));
        const allCards = [...blocsHov, ...nonSpecialEvsHov, ...specialEvsHov];
        if (allCards.length === 0 && !nomFerieHov) return null;

        const TOOLTIP_W = 260;
        const TOOLTIP_APPROX_H = 80 + allCards.length * 60;
        const showLeft = hoverPos.x + TOOLTIP_W + 12 > window.innerWidth;
        const left = showLeft ? hoverPos.x - TOOLTIP_W - 4 : hoverPos.x + 4;
        const top = Math.min(hoverPos.y, window.innerHeight - TOOLTIP_APPROX_H - 16);

        return (
          <div key="day-hover" style={{ position: "fixed", left, top, width: TOOLTIP_W, zIndex: 190, pointerEvents: "none", animation: "fadeInUp 0.15s ease" }}>
            <div className="pop-card" style={{ padding: 0, overflow: "hidden" }}>
              <div style={{ background: "var(--ink)", padding: "8px 12px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <span className="bc" style={{ fontSize: 13, color: "var(--cream)" }}>
                  {format(jourHov, 'EEEE d MMMM', { locale: fr })}
                </span>
                <VacancePastilles zones={zonesVacancesHov} size={16} />
              </div>
              <div style={{ padding: "10px 12px", display: "flex", flexDirection: "column", gap: 8 }}>
                {nomFerieHov && (
                  <div className="bc" style={{ background: "var(--yellow)", border: "2px solid var(--ink)", borderRadius: 6, padding: "4px 8px", fontSize: 11, fontWeight: 900, textTransform: "uppercase", letterSpacing: "0.05em", boxShadow: "2px 2px 0 var(--ink)", transform: "rotate(-1deg)", alignSelf: "flex-start" }}>
                    {joursFeriesOfficiels[hoveredDay] ? '🎉' : '🔒'} {nomFerieHov}
                  </div>
                )}
                {blocsHov.map((bloc: any, idx: number) => {
                  const bgColor = getBlocColor(bloc.membresInfos, activeEquipe);
                  const rot = idx % 2 === 0 ? -1.5 : 1;
                  return (
                    <div key={`bh-${idx}`} style={{ background: bgColor, border: "2px solid var(--ink)", borderRadius: 7, padding: "6px 10px", display: "flex", alignItems: "center", gap: 6, boxShadow: "2px 2px 0 var(--ink)", transform: `rotate(${rot}deg)` }}>
                      <div style={{ display: "flex", gap: 3, flexWrap: "wrap", alignItems: "flex-end", flex: 1 }}>
                        {bloc.membresInfos.map((m: any, mIdx: number) => {
                          const tilt = (((m.nom.charCodeAt(0) + mIdx * 7) % 9) - 4) * 0.8;
                          return (
                            <span key={mIdx} className="bc" style={{ fontSize: 18, lineHeight: 1, color: getMemberColor(m), WebkitTextStroke: "1px var(--ink)", filter: "drop-shadow(1px 1px 0 #0d0d0d)", transform: `rotate(${tilt}deg)` }}>
                              {m.nom.trim()[0].toUpperCase()}
                            </span>
                          );
                        })}
                      </div>
                      <span style={{ fontSize: 10, fontWeight: 700, opacity: 0.6, whiteSpace: "nowrap" }}>{bloc.debut}–{bloc.fin}</span>
                    </div>
                  );
                })}
                {[...nonSpecialEvsHov, ...specialEvsHov].map((ev, idx) => {
                  const rot = idx % 2 === 0 ? 1 : -0.7;
                  return (
                    <div key={`eh-${idx}`} style={{ background: getEventColor(ev.type), border: "2px solid var(--ink)", borderRadius: 7, padding: "5px 10px", display: "flex", gap: 6, alignItems: "center", boxShadow: "2px 2px 0 var(--ink)", transform: `rotate(${rot}deg)`, ...styleProvisoire(ev) }}>
                      <span style={{ fontSize: 13 }}>{getEventIcon(ev.type)}</span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 800, fontSize: 11, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ev.titre || ev.type}</div>
                        {estProvisoire(ev) && <BadgeProvisoire />}
                        {ev.heure_debut && <div style={{ fontSize: 10, opacity: 0.65, fontWeight: 600 }}>{ev.heure_debut}–{ev.heure_fin}</div>}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })()}

      {selectedDay && (() => {
        const jourSel = new Date(selectedDay + 'T12:00:00');
        const nomFerieSel = joursFeries[selectedDay];
        const zonesVacancesSel = vacances[selectedDay] || [];
        const typeSemaineSel = getISOWeek(jourSel) % 2 !== 0 ? 'semaineA' : 'semaineB';
        const nomJourSel = format(jourSel, 'EEEE', { locale: fr }).toLowerCase();
        const evsDuJour = activeEvenements.filter(e => e.date_debut <= selectedDay && e.date_fin >= selectedDay);
        const evsSelTous = activeEvenementsTous.filter(e => e.date_debut <= selectedDay && e.date_fin >= selectedDay);

        let presencesSel: any[] = [];
        if (!nomFerieSel) {
          activeEquipe.forEach(m => {
            const h = getHoraireForDay(m, selectedDay, nomJourSel, typeSemaineSel, evsDuJour);
            if (h && h.debut && h.fin) {
              let segs = [{ debut: h.debut, fin: h.fin }];
              evsDuJour.filter(e => ABSENCE_TYPES.includes(e.type) && (!e.membres || e.membres.length === 0 || e.membres.includes(m.id))).forEach(ev => {
                if (!ev.heure_debut || !ev.heure_fin) { segs = []; }
                else { const ns: any[] = []; segs.forEach(s => ns.push(...soustraireHeures(s.debut, s.fin, ev.heure_debut!, ev.heure_fin!))); segs = ns; }
              });
              segs.forEach(seg => presencesSel.push({ nom: m.nom, groupe: m.groupe, debut: seg.debut, fin: seg.fin, id: m.id, couleur: m.horaires?.couleur }));
            }
          });
        }

        const blocsSelJour = genererBlocsMensuels(presencesSel);
        const specialEvsSel = evsSelTous.filter(e => ['Soirée Jeux', 'Heures Exceptionnelles'].includes(e.type));
        const absencesSel = evsSelTous.filter(e => !['Soirée Jeux', 'Heures Exceptionnelles'].includes(e.type));
        const isEmpty = !nomFerieSel && blocsSelJour.length === 0 && evsSelTous.length === 0;

        return (
          <div key="day-popup" style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.65)", zIndex: 200, display: "flex", alignItems: "center", justifyContent: "center", padding: "calc(var(--nav-h) + 12px) 12px 12px" }}
            onClick={e => { if (e.target === e.currentTarget) setSelectedDay(null); }}>
            <div style={{ position: "relative", width: "100%", maxWidth: 420, display: "flex", flexDirection: "column", maxHeight: "calc(100dvh - var(--nav-h) - 56px)" }}>
              {/* Sur téléphone la fenêtre touche presque les bords : les pastilles restent dans l'écran. */}
              <VacancePastilles zones={zonesVacancesSel} size={isMobile ? 24 : 30} style={{ position: "absolute", top: isMobile ? -12 : -16, right: isMobile ? 6 : -12, zIndex: 10, gap: 5 }} />
              <div className="pop-card" style={{ width: "100%", maxHeight: "100%", overflow: "hidden", display: "flex", flexDirection: "column" }}>
              <div style={{ background: "var(--ink)", padding: "14px 20px", display: "flex", alignItems: "center", justifyContent: "space-between", flexShrink: 0 }}>
                <div>
                  <div className="bc" style={{ fontSize: 36, color: "var(--cream)", lineHeight: 1 }}>
                    {format(jourSel, 'd')}
                  </div>
                  <div style={{ fontSize: 11, fontWeight: 700, color: "rgba(255,255,255,0.5)", textTransform: "uppercase", letterSpacing: "0.08em", marginTop: 2 }}>
                    {format(jourSel, 'EEEE d MMMM yyyy', { locale: fr })}
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <button onClick={() => { setDateActuelle(jourSel); setVue("Semaine"); setSelectedDay(null); }} className="pop-btn pop-btn-outline" style={{ fontSize: 12, padding: "5px 10px", background: "rgba(255,255,255,0.1)", borderColor: "rgba(255,255,255,0.4)", color: "#fff" }}>Semaine →</button>
                  <button onClick={() => setSelectedDay(null)} style={{ width: 28, height: 28, borderRadius: "50%", background: "rgba(255,255,255,0.12)", border: "none", cursor: "pointer", color: "var(--cream)", fontSize: 16, display: "flex", alignItems: "center", justifyContent: "center" }}>✕</button>
                </div>
              </div>

              <div style={{ padding: "20px", display: "flex", flexDirection: "column", gap: 14, overflowY: "auto" }}>
                {nomFerieSel && (
                  <div className="bc" style={{ background: "var(--yellow)", border: "2.5px solid var(--ink)", borderRadius: 8, padding: "8px 14px", fontWeight: 900, fontSize: 14, textTransform: "uppercase", letterSpacing: "0.06em", boxShadow: "3px 3px 0 var(--ink)", transform: "rotate(-1.5deg)", alignSelf: "flex-start" }}>
                    {joursFeriesOfficiels[selectedDay] ? '🎉' : '🔒'} {nomFerieSel}
                  </div>
                )}

                {blocsSelJour.length > 0 && (
                  <div>
                    <p style={{ fontSize: 10, fontWeight: 800, color: "rgba(0,0,0,0.4)", textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 10 }}>Présences</p>
                    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                      {blocsSelJour.map((bloc: any, idx: number) => {
                        const bgColor = getBlocColor(bloc.membresInfos, activeEquipe);
                        const absInBloc = evsDuJour.filter(e => (ABSENCE_TYPES.includes(e.type) || e.type === GLISSEMENT) && e.membres.some((mId: string) => bloc.membresInfos.find((m: any) => m.id === mId)));
                        const rot = idx % 2 === 0 ? -1.5 : 1;
                        return (
                          <div key={idx} style={{ background: bgColor, border: "2.5px solid var(--ink)", borderRadius: 10, padding: "12px 16px", display: "flex", flexDirection: "column", gap: 6, boxShadow: "3px 3px 0 var(--ink)", transform: `rotate(${rot}deg)`, transformOrigin: "center" }}>
                            <div style={{ display: "flex", gap: 5, flexWrap: "wrap", alignItems: "flex-end" }}>
                              {bloc.membresInfos.map((m: any, mIdx: number) => {
                                const tilt = (((m.nom.charCodeAt(0) + mIdx * 7) % 9) - 4) * 0.8;
                                return (
                                  <span key={mIdx} className="bc" style={{ fontSize: 28, lineHeight: 1, display: "inline-block", flexShrink: 0, color: getMemberColor(m), WebkitTextStroke: "1.5px var(--ink)", filter: "drop-shadow(1.5px 1.5px 0 #0d0d0d)", transform: `rotate(${tilt}deg)` }}>
                                    {m.nom.trim()[0].toUpperCase()}
                                  </span>
                                );
                              })}
                            </div>
                            {absInBloc.length > 0 && (
                              <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                                {absInBloc.map((abs: any, aIdx: number) => (
                                  <span key={aIdx} style={{ fontSize: 10, fontWeight: 800, background: abs.type === GLISSEMENT ? getEventColor(GLISSEMENT) : "var(--rose)", color: "var(--ink)", border: "1.5px solid var(--ink)", borderRadius: 4, padding: "1px 6px" }}>{etiquetteBadge(abs.type)}</span>
                                ))}
                              </div>
                            )}
                            <span style={{ fontSize: 13, fontWeight: 700, opacity: 0.65 }}>{bloc.debut} – {bloc.fin}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {absencesSel.length > 0 && (
                  <div>
                    <p style={{ fontSize: 10, fontWeight: 800, color: "rgba(0,0,0,0.4)", textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 10 }}>Événements</p>
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      {absencesSel.map((ev, idx) => {
                        const rot = idx % 2 === 0 ? 1.2 : -0.8;
                        const membresEv = ev.membres.length > 0 ? activeEquipe.filter(m => ev.membres.includes(m.id)) : [];
                        return (
                          <div key={ev.id || idx}
                            onClick={() => { ouvrirEditionEvenement(ev, 'single'); setSelectedDay(null); }}
                            style={{ background: getEventColor(ev.type), border: "2.5px solid var(--ink)", borderRadius: 10, padding: "10px 14px", display: "flex", flexDirection: "column", gap: 5, boxShadow: "3px 3px 0 var(--ink)", transform: `rotate(${rot}deg)`, cursor: "pointer", ...styleProvisoire(ev) }}>
                            {estProvisoire(ev) && <BadgeProvisoire />}
                            {membresEv.length > 0 && (
                              <div style={{ display: "flex", gap: 4, flexWrap: "wrap", alignItems: "flex-end" }}>
                                {membresEv.map((m, mIdx) => {
                                  const tilt = (((m.nom.charCodeAt(0) + mIdx * 7) % 9) - 4) * 0.8;
                                  return (
                                    <span key={m.id} className="bc" style={{ fontSize: 22, lineHeight: 1, display: "inline-block", flexShrink: 0, color: getMemberColor({ groupe: m.groupe, couleur: m.horaires?.couleur }), WebkitTextStroke: "1.5px var(--ink)", filter: "drop-shadow(1.5px 1.5px 0 #0d0d0d)", transform: `rotate(${tilt}deg)` }}>
                                      {m.nom.trim()[0].toUpperCase()}
                                    </span>
                                  );
                                })}
                              </div>
                            )}
                            <span style={{ fontWeight: 900, fontSize: 14, lineHeight: 1.2 }}>{getEventIcon(ev.type)} {ev.type}</span>
                            {ev.titre && ev.titre !== ev.type && <span style={{ fontSize: 12, fontWeight: 700, opacity: 0.75 }}>{ev.titre}</span>}
                            {ev.heure_debut && <span style={{ fontSize: 11, fontWeight: 600, opacity: 0.65 }}>{ev.heure_debut} – {ev.heure_fin}</span>}
                            {ev.type === GLISSEMENT && membresEv.map(m => {
                              const avant = getHoraireForDay(m, selectedDay, nomJourSel, typeSemaineSel);
                              return (
                                <span key={`gl-${m.id}`} style={{ fontSize: 11, fontWeight: 700, opacity: 0.75 }}>
                                  {m.nom.trim().split(/\s+/)[0]} : {avant ? `au lieu de ${avant.debut} – ${avant.fin}` : 'ne travaille pas d’habitude ce jour-là'}
                                  {avant && ev.heure_debut && ev.heure_fin ? ` (${libelleEcart(timeToMins(ev.heure_fin, true) - timeToMins(ev.heure_debut) - (timeToMins(avant.fin, true) - timeToMins(avant.debut)))})` : ''}
                                </span>
                              );
                            })}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {specialEvsSel.length > 0 && (
                  <div>
                    <p style={{ fontSize: 10, fontWeight: 800, color: "rgba(0,0,0,0.4)", textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 10 }}>Événements spéciaux</p>
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      {specialEvsSel.map((ev, idx) => {
                        const rot = idx % 2 === 0 ? -1 : 1.5;
                        const membresEv = ev.membres.length > 0 ? activeEquipe.filter(m => ev.membres.includes(m.id)) : [];
                        return (
                          <div key={ev.id || idx}
                            onClick={() => { ouvrirEditionEvenement(ev, 'single'); setSelectedDay(null); }}
                            style={{ background: getEventColor(ev.type), border: "2.5px solid var(--ink)", borderRadius: 10, padding: "10px 14px", display: "flex", flexDirection: "column", gap: 5, boxShadow: "3px 3px 0 var(--ink)", transform: `rotate(${rot}deg)`, cursor: "pointer", ...styleProvisoire(ev) }}>
                            {estProvisoire(ev) && <BadgeProvisoire />}
                            {membresEv.length > 0 && (
                              <div style={{ display: "flex", gap: 4, flexWrap: "wrap", alignItems: "flex-end" }}>
                                {membresEv.map((m, mIdx) => {
                                  const tilt = (((m.nom.charCodeAt(0) + mIdx * 7) % 9) - 4) * 0.8;
                                  return (
                                    <span key={m.id} className="bc" style={{ fontSize: 22, lineHeight: 1, display: "inline-block", flexShrink: 0, color: getMemberColor({ groupe: m.groupe, couleur: m.horaires?.couleur }), WebkitTextStroke: "1.5px var(--ink)", filter: "drop-shadow(1.5px 1.5px 0 #0d0d0d)", transform: `rotate(${tilt}deg)` }}>
                                      {m.nom.trim()[0].toUpperCase()}
                                    </span>
                                  );
                                })}
                              </div>
                            )}
                            <span style={{ fontWeight: 900, fontSize: 14, lineHeight: 1.2 }}>{getEventIcon(ev.type)} {ev.titre}</span>
                            {ev.heure_debut && <span style={{ fontSize: 11, fontWeight: 600, opacity: 0.65 }}>{ev.heure_debut} – {ev.heure_fin}</span>}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {isEmpty && (
                  <div style={{ textAlign: "center", padding: "30px 0", color: "rgba(0,0,0,0.35)", fontSize: 13, fontWeight: 600 }}>
                    Aucune activité ce jour
                  </div>
                )}

                <button
                  onClick={() => {
                    setNouvelEvent({ ...eventParDefaut, date_debut: selectedDay, date_fin: selectedDay });
                    setEditMode('single');
                    setRep({ active: false, interval: 1, period: 'weeks', date_limite: format(addMonths(new Date(), 1), 'yyyy-MM-dd'), rotation: false });
                    setSelectedDay(null);
                    setShowEventModal(true);
                  }}
                  className="pop-btn pop-btn-dark"
                  style={{ width: "100%", justifyContent: "center", fontSize: 13 }}>
                  + Ajouter un événement
                </button>
              </div>
              </div>
            </div>
          </div>
        );
      })()}

      {quickEditEv && (
        <div style={{ position: "fixed", top: "var(--nav-h)", bottom: 0, left: 0, right: 0, background: "rgba(0,0,0,0.5)", backdropFilter: "blur(4px)", zIndex: 60, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}
          onClick={e => { if (e.target === e.currentTarget) setQuickEditEv(null); }}>
          <div className="pop-card" style={{ width: "100%", maxWidth: 380 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "16px 20px", borderBottom: "1.5px solid rgba(0,0,0,0.08)" }}>
              <h2 className="bc" style={{ fontSize: 18, margin: 0 }}>Modifier l'absence</h2>
              <button onClick={() => setQuickEditEv(null)} className="pop-btn pop-btn-outline" style={{ width: 32, height: 32, padding: 0, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12 }}>✕</button>
            </div>
            <div style={{ padding: "16px 20px", display: "flex", flexDirection: "column", gap: 14 }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <label className="bc" style={{ fontSize: 10, letterSpacing: "0.08em" }}>Type d'absence</label>
                <div style={{ display: "flex", gap: 6 }}>
                  {(['Congé', 'RTT', 'Récupération', 'Formation'] as const).map(base => {
                    const isActive = quickEditEv.type === base || quickEditEv.type === `Demi-${base}`;
                    return (
                      <button key={base}
                        onClick={() => {
                          const isDemi = quickEditEv.type.startsWith('Demi-');
                          const newType = isDemi ? `Demi-${base}` : base;
                          setQuickEditEv({...quickEditEv, type: newType, titre: newType});
                        }}
                        className={`pop-btn ${isActive ? 'pop-btn-dark' : 'pop-btn-outline'}`}
                        style={{ flex: 1, justifyContent: "center", fontSize: 11, padding: "6px 0" }}>
                        {getEventIcon(base)} {base}
                      </button>
                    );
                  })}
                </div>
                <button
                  onClick={() => {
                    const isDemi = quickEditEv.type.startsWith('Demi-');
                    const base = isDemi ? quickEditEv.type.replace('Demi-', '') : quickEditEv.type;
                    const newType = isDemi ? base : `Demi-${base}`;
                    setQuickEditEv({...quickEditEv, type: newType, titre: newType});
                  }}
                  className="pop-btn pop-btn-outline"
                  style={{ width: "100%", justifyContent: "center", fontSize: 12, padding: "8px 0", background: quickEditEv.type.startsWith('Demi-') ? "var(--yellow)" : "transparent" }}>
                  {quickEditEv.type.startsWith('Demi-') ? '✓ Demi-journée activée' : 'Basculer en demi-journée'}
                </button>
              </div>
              <div style={{ display: "flex", gap: 12 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <label className="bc" style={{ fontSize: 10, letterSpacing: "0.08em", display: "block", marginBottom: 5 }}>Début</label>
                  <input type="date" value={quickEditEv.date_debut}
                    onChange={e => setQuickEditEv({...quickEditEv, date_debut: e.target.value, date_fin: e.target.value > quickEditEv.date_fin ? e.target.value : quickEditEv.date_fin})}
                    className="pop-input" style={{ width: "100%", fontSize: 13 }} />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <label className="bc" style={{ fontSize: 10, letterSpacing: "0.08em", display: "block", marginBottom: 5 }}>Fin</label>
                  <input type="date" value={quickEditEv.date_fin} min={quickEditEv.date_debut}
                    onChange={e => setQuickEditEv({...quickEditEv, date_fin: e.target.value})}
                    className="pop-input" style={{ width: "100%", fontSize: 13 }} />
                </div>
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, padding: "14px 20px", borderTop: "1.5px solid rgba(0,0,0,0.08)" }}>
              <button onClick={() => { supprimerEvenement(quickEditEv.id!); setQuickEditEv(null); }}
                className="pop-btn pop-btn-outline" style={{ fontSize: 12, padding: "8px 12px", borderColor: "rgba(220,38,38,0.4)", color: "#dc2626" }}>
                Supprimer
              </button>
              <button onClick={() => setQuickEditEv(null)}
                className="pop-btn pop-btn-outline" style={{ flex: 1, justifyContent: "center", fontSize: 14 }}>
                Annuler
              </button>
              <button onClick={sauvegarderQuickEdit}
                className="pop-btn pop-btn-dark" style={{ flex: 1, justifyContent: "center", fontSize: 14 }}>
                Enregistrer
              </button>
            </div>
          </div>
        </div>
      )}
      {showBlocs && blocs && <GestionBlocs blocs={blocs} evenements={evenements} onFermer={() => setShowBlocs(false)} onMaj={chargerBlocs} />}

      {/* Confirmation des heures supp. : au-dessus de l'éditeur de planning. */}
      {confirmHS && (() => {
        const jour = new Date(confirmHS.slot.dateKey + 'T12:00:00');
        const nomJour = format(jour, 'EEEE', { locale: fr }).toLowerCase();
        const typeSemaine = getISOWeek(jour) % 2 !== 0 ? 'semaineA' : 'semaineB';
        const total = confirmHS.details.reduce((t, d) => t + dureePlages(d.plages), 0);
        return (
          <div onMouseDown={e => { if (e.target === e.currentTarget) annulerHS(); }}
            style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 10000, display: "flex", justifyContent: "center", alignItems: "center", padding: 16 }}>
            <div className="pop-card" style={{ width: "100%", maxWidth: 440, background: "var(--white)", padding: 0, overflow: "hidden" }}>
              <div style={{ background: "var(--rouge)", padding: "12px 18px", borderBottom: "2.5px solid var(--ink)" }}>
                <h2 className="bc" style={{ margin: 0, fontSize: 22 }}>⚠️ Hors des horaires de travail</h2>
              </div>
              <div style={{ padding: "16px 18px", display: "flex", flexDirection: "column", gap: 12, fontSize: 14 }}>
                <div>
                  Créneau du <b>{format(jour, 'EEEE d MMMM', { locale: fr })}</b>, {confirmHS.slot.debut}–{confirmHS.slot.fin} :
                </div>
                {confirmHS.details.map(({ membre, plages }) => {
                  const h = getHoraireForDay(membre, confirmHS.slot.dateKey, nomJour, typeSemaine, evenements);
                  return (
                    <div key={membre.id} style={{ padding: "8px 12px", borderRadius: 8, border: "2px solid var(--ink)", background: "var(--cream)" }}>
                      <b>{membre.nom}</b> {h ? <>travaille de {h.debut} à {h.fin} ce jour-là</> : <>ne travaille pas ce jour-là</>}.
                      <div style={{ marginTop: 4, fontWeight: 700, color: "#b91c1c" }}>
                        + {formatDuree(dureePlages(plages))} en heures supp. ({plages.map(p => `${minsToTimeStr(p.debut)}–${minsToTimeStr(p.fin)}`).join(', ')})
                      </div>
                    </div>
                  );
                })}
                <div style={{ fontSize: 13, color: "rgba(0,0,0,0.6)" }}>
                  En confirmant, {total > 0 ? formatDuree(total) : 'ces heures'} seront ajoutées à l’agenda en « Heures Exceptionnelles ⭐ ». Elles suivront le créneau : retirer l’agent ou supprimer le créneau les enlève.
                </div>
                <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
                  <button className="pop-btn pop-btn-outline" onClick={annulerHS}>Annuler</button>
                  <button className="pop-btn pop-btn-dark" onClick={validerHS}>Oui, en heures supp.</button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
