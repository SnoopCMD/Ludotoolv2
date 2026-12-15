"use client";
import { useEffect, useState } from "react";
import NavBar from "../../components/NavBar";
import CarteNoteMaj from "../../components/CarteNoteMaj";
import { EVENEMENT_NOTES, NOTES_MAJ, type EtatNote, type NoteMaj } from "../../lib/notesMaj";

export default function QuoiDeNeuf() {
  const [etats, setEtats] = useState<EtatNote[] | null>(null);
  const [editeur, setEditeur] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  const charger = () => fetch("/api/notes-maj", { cache: "no-store" })
    .then(r => r.ok ? r.json() as Promise<{ etats: EtatNote[]; editeur: boolean }> : Promise.reject())
    .then(d => { setEtats(d.etats); setEditeur(d.editeur); })
    .catch(() => setErreur("Impossible de charger les nouveautés."));
  useEffect(() => { charger(); }, []);

  const etatDe = (id: string) => etats?.find(e => e.note_id === id);
  const publiees = NOTES_MAJ.filter(n => etatDe(n.id)?.statut === "publiee")
    .sort((a, b) => (etatDe(b.id)!.le).localeCompare(etatDe(a.id)!.le) || b.date.localeCompare(a.date));
  const enAttente = NOTES_MAJ.filter(n => !etatDe(n.id));
  const ecartees = NOTES_MAJ.filter(n => etatDe(n.id)?.statut === "ecartee");

  const agir = async (n: NoteMaj, action: "publier" | "ecarter" | "remettre", contenu?: string) => {
    setErreur(null);
    const r = await fetch(`/api/notes-maj/${encodeURIComponent(n.id)}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, contenu }),
    }).catch(() => null);
    if (!r?.ok) {
      const d = await r?.json().catch(() => null) as { error?: string } | null;
      setErreur(d?.error ?? "L'action n'a pas abouti.");
      return false;
    }
    await charger();
    window.dispatchEvent(new Event(EVENEMENT_NOTES));
    return true;
  };

  return (
    <div style={{ minHeight: "100dvh", background: "var(--cream)" }}>
      <NavBar current="quoi-de-neuf" />
      <div className="pop-page" style={{ display: "flex", flexDirection: "column", gap: 24, paddingTop: "calc(var(--nav-h) + 20px)", maxWidth: 760, margin: "0 auto" }}>
        <div>
          <div className="bc" style={{ fontSize: 56, lineHeight: 0.95, textTransform: "uppercase", letterSpacing: "-1px" }}>Quoi de neuf ?</div>
          <div style={{ fontSize: 14, color: "rgba(0,0,0,0.45)", fontWeight: 500, marginTop: 6 }}>
            Les nouveautés et améliorations de LudoTool, de la plus récente à la plus ancienne.
          </div>
        </div>

        {erreur && <div style={{ fontWeight: 700, color: "#b91c1c" }}>{erreur}</div>}

        {editeur && enAttente.length > 0 && (
          <section style={{ display: "flex", flexDirection: "column", gap: 14, padding: 14, borderRadius: 12, border: "2.5px dashed var(--ink)", background: "rgba(250,204,21,0.12)" }}>
            <div>
              <div className="bc" style={{ fontSize: 22 }}>📥 À valider · {enAttente.length}</div>
              <div style={{ fontSize: 13, opacity: 0.65 }}>Visible de toi seul. Rien n’est envoyé tant que tu ne cliques pas sur « Publier ».</div>
            </div>
            {enAttente.map(n => <NoteEnAttente key={n.id} note={n} onAgir={(a, c) => agir(n, a, c)} />)}
          </section>
        )}

        {etats === null && !erreur && <div style={{ opacity: 0.5, fontWeight: 600 }}>Chargement…</div>}
        {etats !== null && publiees.length === 0 && (
          <div style={{ border: "2px dashed rgba(0,0,0,0.2)", borderRadius: 10, padding: 24, textAlign: "center", opacity: 0.6 }}>
            Pas encore de nouveauté annoncée.
          </div>
        )}
        {publiees.map(n => <CarteNoteMaj key={n.id} note={n} />)}

        {editeur && ecartees.length > 0 && (
          <details style={{ fontSize: 14 }}>
            <summary style={{ cursor: "pointer", fontWeight: 700, opacity: 0.6 }}>Écartées · {ecartees.length}</summary>
            <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 10 }}>
              {ecartees.map(n => (
                <div key={n.id} style={{ display: "flex", gap: 10, alignItems: "center", justifyContent: "space-between", padding: "8px 12px", background: "var(--white)", border: "2px solid var(--ink)", borderRadius: 8 }}>
                  <span style={{ fontWeight: 700 }}>{n.titre}</span>
                  <button className="pop-btn pop-btn-outline" style={{ fontSize: 12, padding: "3px 10px" }} onClick={() => agir(n, "remettre")}>Remettre en attente</button>
                </div>
              ))}
            </div>
          </details>
        )}
      </div>
    </div>
  );
}

function NoteEnAttente({ note, onAgir }: { note: NoteMaj; onAgir: (a: "publier" | "ecarter", contenu?: string) => Promise<boolean> }) {
  const [contenu, setContenu] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const lancer = async (a: "publier" | "ecarter") => {
    if (a === "publier" && !confirm(`Annoncer « ${note.titre} » dans la discussion générale ?`)) return;
    setEnvoi(true);
    await onAgir(a, a === "publier" ? contenu : undefined);
    setEnvoi(false);
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <CarteNoteMaj note={note} apercu />
      <textarea value={contenu} onChange={e => setContenu(e.target.value)} rows={2} className="pop-input"
        placeholder="Un mot pour accompagner l’annonce (facultatif)" style={{ resize: "vertical", fontFamily: "inherit", fontSize: 14 }} />
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <button className="pop-btn pop-btn-outline" disabled={envoi} onClick={() => lancer("ecarter")}>Écarter</button>
        <button className="pop-btn pop-btn-dark" disabled={envoi} onClick={() => lancer("publier")}>{envoi ? "…" : "📣 Publier dans le chat"}</button>
      </div>
    </div>
  );
}
