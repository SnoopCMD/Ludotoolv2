"use client";
import Link from "next/link";
import { GENRES_NOTE, MODULES_NOTE, type NoteMaj } from "../lib/notesMaj";

const dateNote = (d: string, court?: boolean) => new Date(`${d}T12:00:00`)
  .toLocaleDateString("fr-FR", court ? { day: "numeric", month: "short" } : { day: "numeric", month: "long", year: "numeric" });

/**
 * Une note de mise à jour, telle qu'on la voit dans la discussion générale
 * (`compact`) et sur la page « Quoi de neuf ». Les liens n'ouvrent pas les
 * réactions du message qui la porte.
 */
export default function CarteNoteMaj({ note, compact, apercu }: {
  note: NoteMaj;
  compact?: boolean;
  /** Avant publication : liens inertes, pour relire sans quitter la file. */
  apercu?: boolean;
}) {
  const genre = GENRES_NOTE[note.genre];
  const mod = MODULES_NOTE[note.module];
  const stop = (e: React.MouseEvent) => e.stopPropagation();
  return (
    <div id={compact ? undefined : `note-${note.id}`} style={{
      background: "var(--white)", border: "2px solid var(--ink)", borderRadius: 10, overflow: "hidden",
      boxShadow: compact ? "2px 2px 0 var(--ink)" : "4px 4px 0 var(--ink)", width: "100%",
      textAlign: "left", color: "var(--ink)", fontStyle: "normal", whiteSpace: "normal",
    }}>
      <div style={{
        display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", padding: compact ? "5px 10px" : "7px 14px",
        background: mod.couleur, borderBottom: "2px solid var(--ink)", fontSize: compact ? 10.5 : 12,
        fontWeight: 900, textTransform: "uppercase", letterSpacing: "0.06em",
      }}>
        <span style={{ background: genre.couleur, border: "1.5px solid var(--ink)", borderRadius: 999, padding: "1px 7px" }}>
          {genre.icone} {genre.label}
        </span>
        <span>{mod.label}</span>
        <span style={{ marginLeft: "auto", fontWeight: 700, textTransform: "none", letterSpacing: 0, opacity: 0.7 }}>{dateNote(note.date, compact)}</span>
      </div>
      <div style={{ padding: compact ? "8px 10px 10px" : "12px 14px 14px", display: "flex", flexDirection: "column", gap: compact ? 7 : 10 }}>
        <div className="bc" style={{ fontSize: compact ? 15 : 20, lineHeight: 1.2 }}>{note.titre}</div>
        {note.image && (
          // Petite dans le chat : un clic l'ouvre en grand.
          <a href={note.image.src} target="_blank" rel="noreferrer" onClick={stop} title="Voir en grand" style={{ display: "block" }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={note.image.src} alt={note.image.alt} loading="lazy" style={{
              width: "100%", height: "auto", aspectRatio: `${note.image.largeur} / ${note.image.hauteur}`,
              border: "2px solid var(--ink)", borderRadius: 8, display: "block", background: "var(--cream2)",
            }} />
          </a>
        )}
        <ul style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 3, fontSize: compact ? 12.5 : 14.5, lineHeight: 1.45 }}>
          {note.points.map((p, i) => <li key={i}>{p}</li>)}
        </ul>
        {(note.lien || compact) && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            {note.lien && (apercu
              ? <span className="pop-btn pop-btn-yellow" style={{ fontSize: 12.5, padding: "4px 10px", opacity: 0.8 }}>{note.lien.label} →</span>
              : <Link href={note.lien.href} onClick={stop} className="pop-btn pop-btn-yellow" style={{ fontSize: 12.5, padding: "4px 10px", textDecoration: "none" }}>{note.lien.label} →</Link>)}
            {compact && !apercu && (
              <Link href="/quoi-de-neuf" onClick={stop} style={{ fontSize: 12, fontWeight: 700, color: "var(--ink)", opacity: 0.65 }}>Toutes les nouveautés</Link>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
