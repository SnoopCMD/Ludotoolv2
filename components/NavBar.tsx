"use client";
import { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import CompteMenu from "./CompteMenu";
import { useCompte } from "./AuthProvider";
import { useTempsReel } from "../lib/temps-reel";
import { useChat } from "./chat/ChatProvider";
import { useInstallation } from "./AppInstallee";

type Page = "accueil" | "inventaire" | "atelier" | "agenda" | "reunion" | "store" | "catalogage" | "jv" | "suggestions" | "quoi-de-neuf";

type NavItem = { href: string; label: string; page: Page; color: string };

const NAV_ITEMS: NavItem[] = [
  { href: "/",             label: "Accueil",      page: "accueil",     color: "#facc15" },
  { href: "/inventaire",   label: "Inventaire",   page: "inventaire",  color: "#60a5fa" },
  { href: "/atelier",      label: "Atelier",      page: "atelier",     color: "#a8e063" },
  { href: "/agenda",       label: "Agenda",       page: "agenda",      color: "#c084fc" },
  { href: "/reunion",      label: "Bureau",       page: "reunion",     color: "#2dd4bf" },
  { href: "/store",        label: "Store",        page: "store",       color: "#f472b6" },
  { href: "/catalogage",   label: "Catalogage",   page: "catalogage",  color: "#fb923c" },
  { href: "/jv",           label: "Jeux Vidéo",   page: "jv",          color: "#f87171" },
];

const SUGG_ITEM = { href: "/suggestions", label: "💡 Suggestions", page: "suggestions" as Page, color: "#a78bfa" };
const QDN_ITEM: NavItem = { href: "/quoi-de-neuf", label: "Quoi de neuf", page: "quoi-de-neuf", color: "#facc15" };

export default function NavBar({ current }: { current?: Page }) {
  const pathname = usePathname();
  const { compte } = useCompte();
  const [alertCount, setAlertCount] = useState(0);
  const [suggCount, setSuggCount] = useState(0);
  const [hoveredPage, setHoveredPage] = useState<Page | null>(null);

  // Derive active page from prop or pathname
  const activePage: Page = current ?? (
    NAV_ITEMS.find(i => i.href !== "/" && pathname.startsWith(i.href))?.page ??
    (pathname === "/" ? "accueil" : "accueil")
  );

  const fetchCount = async () => {
    const data = await fetch('/api/navbar-counts', { cache: 'no-store' }).then(r => r.json() as Promise<{ total: number }>).catch(() => ({ total: 0 }));
    setAlertCount(data.total ?? 0);
  };
  // Le total compte aussi les missions prioritaires du compte connecté.
  useEffect(() => { fetchCount(); }, [compte?.id]);
  useTempsReel("alertes", fetchCount);
  useTempsReel("reunion", fetchCount);

  // Pastille Suggestions : nouvelles suggestions (Timothé seul) et commentaires
  // non lus sur ses propres suggestions. La page Suggestions émet
  // « suggestions-vues » quand elle a marqué quelque chose comme vu.
  const compteId = compte?.id ?? null;
  const fetchSugg = () => {
    if (!compteId) return;
    fetch('/api/suggestions/non-vues', { cache: 'no-store' })
      .then(r => r.json() as Promise<{ count?: number }>)
      .then(d => setSuggCount(d.count ?? 0))
      .catch(() => setSuggCount(0));
  };
  useEffect(() => {
    if (!compteId) return;
    fetchSugg();
    window.addEventListener('suggestions-vues', fetchSugg);
    return () => window.removeEventListener('suggestions-vues', fetchSugg);
  }, [compteId]);
  useTempsReel("suggestions", fetchSugg);
  // Après une déconnexion, l'ancien compteur ne doit plus s'afficher.
  const suggVisibles = compteId ? suggCount : 0;

  return (
    <>
    <nav
      className="ludo-nav"
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        zIndex: 100,
        background: "var(--cream)",
        borderBottom: "3px solid var(--ink)",
        // En app plein écran, la barre passe sous l'encoche : on la décale
        // de la zone de sécurité (0 partout ailleurs).
        paddingTop: "var(--safe-top)",
        paddingLeft: "max(var(--page-pad-x), env(safe-area-inset-left))",
        paddingRight: "max(var(--page-pad-x), env(safe-area-inset-right))",
        display: "flex",
        alignItems: "center",
        height: "var(--nav-h)",
        gap: 0,
        isolation: "isolate",
      }}
    >
      {/* Logo stamp */}
      <Link
        href="/"
        className="desktop-only"
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          marginRight: 20,
          padding: "5px 12px",
          background: "var(--ink)",
          color: "var(--white)",
          borderRadius: 6,
          border: "2px solid var(--ink)",
          boxShadow: "3px 3px 0 rgba(0,0,0,0.25)",
          flexShrink: 0,
          textDecoration: "none",
        }}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
          <rect x="1" y="1" width="14" height="14" rx="3" fill="#a8e063" />
          <rect x="4" y="5" width="8" height="2" rx="1" fill="#0d0d0d" />
          <rect x="4" y="9" width="5" height="2" rx="1" fill="#0d0d0d" />
        </svg>
        <span className="bc" style={{ fontSize: 20, letterSpacing: "0.05em" }}>LUDOTOOL</span>
      </Link>

      {/* Téléphone : logo réduit à son pictogramme, suivi du nom de la page,
          comme l'en-tête d'une application native. */}
      <TitreMobile activePage={activePage} />

      <div className="desktop-only" style={{ width: 2, height: 26, background: "rgba(0,0,0,0.1)", marginRight: 16, borderRadius: 1, flexShrink: 0 }} />

      {/* Nav items principaux */}
      <div className="desktop-only" style={{ display: "flex", alignItems: "center", gap: 4, flex: 1, flexWrap: "nowrap" }}>
        {NAV_ITEMS.map(item => {
          const isActive = item.page === activePage;
          const isHovered = item.page === hoveredPage;
          return (
            <Link key={item.page} href={item.href}
              onMouseEnter={() => setHoveredPage(item.page)}
              onMouseLeave={() => setHoveredPage(null)}
              style={{
                position: "relative",
                background: isActive ? item.color : isHovered ? item.color + "55" : "rgba(0,0,0,0.04)",
                color: isActive || isHovered ? "#0d0d0d" : "rgba(0,0,0,0.52)",
                border: isActive ? "2px solid var(--ink)" : "2px solid transparent",
                borderRadius: 6, padding: "5px 12px", fontWeight: isActive ? 700 : 500, fontSize: 15,
                cursor: "pointer", boxShadow: isActive ? "2px 2px 0 var(--ink)" : "none",
                transform: isActive ? "rotate(-1deg) translateY(-1px)" : "none",
                transition: "background 0.12s, color 0.12s, transform 0.12s, box-shadow 0.12s",
                textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 5,
                whiteSpace: "nowrap", fontFamily: "inherit",
              }}>
              {item.label}
              {item.page === "accueil" && alertCount > 0 && <Pastille n={alertCount} />}
            </Link>
          );
        })}
      </div>

      {/* Séparateur + Suggestions isolée à droite */}
      <div className="desktop-only" style={{ width: 1, height: 22, background: "rgba(0,0,0,0.1)", marginLeft: 8, marginRight: 8, flexShrink: 0 }} />
      <div className="desktop-only">
        {(() => {
          const item = SUGG_ITEM;
          const isActive = item.page === activePage;
          const isHovered = item.page === hoveredPage;
          return (
            <Link href={item.href}
              onMouseEnter={() => setHoveredPage(item.page)}
              onMouseLeave={() => setHoveredPage(null)}
              style={{
                background: isActive ? item.color : isHovered ? item.color + "55" : "rgba(0,0,0,0.04)",
                color: isActive || isHovered ? "#0d0d0d" : "rgba(0,0,0,0.45)",
                border: isActive ? "1.5px solid var(--ink)" : "1.5px solid transparent",
                borderRadius: 6, padding: "4px 10px", fontWeight: isActive ? 700 : 500, fontSize: 12,
                cursor: "pointer", boxShadow: isActive ? "2px 2px 0 var(--ink)" : "none",
                transform: isActive ? "rotate(-1deg) translateY(-1px)" : "none",
                transition: "background 0.12s, color 0.12s, transform 0.12s, box-shadow 0.12s",
                textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 4,
                whiteSpace: "nowrap", fontFamily: "inherit", flexShrink: 0,
              }}>
              {item.label}
              {suggVisibles > 0 && <Pastille n={suggVisibles} />}
            </Link>
          );
        })()}
      </div>

      {/* Sur téléphone les onglets passent en bas : on pousse messagerie + compte à droite. */}
      <div className="mobile-only" style={{ flex: 1, minWidth: 0 }} />

      <BoutonChat />

      <CompteMenu />

      {/* Rainbow strip */}
      <div style={{
        position: "absolute", bottom: 0, left: 0, right: 0, height: 3,
        background: `linear-gradient(90deg, ${NAV_ITEMS.map((item, i, arr) => {
          const pct = (100 / arr.length);
          return `${item.color} ${i * pct}%, ${item.color} ${(i + 1) * pct}%`;
        }).join(", ")})`,
        pointerEvents: "none",
      }} />
    </nav>

    {/* Téléphone : navigation principale en bas de l'écran, à portée de pouce.
        Hors de la <nav> exprès : la nav (z-index 100) forme un contexte
        d'empilement, et la barre y passerait au-dessus de toutes les
        fenêtres modales (z ≥ 50) en cachant leurs boutons du bas. */}
    <BarreOnglets activePage={activePage} alertCount={alertCount} suggCount={suggVisibles} />
    </>
  );
}

/** Ouvre ou ferme le panneau de messagerie, avec les messages non lus. */
function BoutonChat() {
  const { ouvert, basculer, nonLus } = useChat();
  return (
    <button onClick={basculer} aria-label={ouvert ? "Fermer la messagerie" : "Ouvrir la messagerie"} aria-expanded={ouvert}
      title="Messagerie"
      style={{
        position: "relative", marginLeft: 8, flexShrink: 0, height: 32, minWidth: 38,
        padding: "0 9px", borderRadius: 6, cursor: "pointer", fontFamily: "inherit",
        display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 5,
        background: ouvert ? "var(--yellow)" : "rgba(0,0,0,0.04)",
        color: "var(--ink)",
        border: ouvert ? "2px solid var(--ink)" : "2px solid transparent",
        boxShadow: ouvert ? "2px 2px 0 var(--ink)" : "none",
        fontSize: 16, fontWeight: 700,
        transition: "background 0.12s, box-shadow 0.12s",
      }}>
      💬
      {nonLus > 0 && (
        <span style={{ position: "absolute", top: -7, right: -8, display: "flex" }}>
          <Pastille n={nonLus} />
        </span>
      )}
    </button>
  );
}

/** Compteur rouge, partagé entre l'onglet Accueil, Suggestions et le burger. */
function Pastille({ n }: { n: number }) {
  return (
    <span style={{
      minWidth: 17, height: 17, background: "#f87171", color: "#fff", fontSize: 9, fontWeight: 900,
      borderRadius: "50%", display: "inline-flex", alignItems: "center", justifyContent: "center",
      padding: "0 3px", border: "1.5px solid var(--ink)", boxShadow: "1px 1px 0 var(--ink)", marginLeft: 2,
    }}>
      {n > 99 ? "99+" : n}
    </span>
  );
}

// ─── Téléphone ────────────────────────────────────────────────────────────────

/** Onglets toujours visibles en bas ; le reste est rangé derrière « Plus ». */
const ONGLETS_BAS: Page[] = ["accueil", "inventaire", "atelier", "agenda"];
const ITEMS_PLUS: NavItem[] = [
  ...NAV_ITEMS.filter(i => !ONGLETS_BAS.includes(i.page)),
  { ...SUGG_ITEM, label: "Suggestions" },
  QDN_ITEM,
];
const LIBELLES_COURTS: Partial<Record<Page, string>> = { jv: "Jeux vidéo", suggestions: "Suggestions" };

/** Pictogrammes au trait, dessinés pour une grille 24 × 24. */
function Icone({ page, taille = 24 }: { page: Page | "plus"; taille?: number }) {
  const chemins: Record<Page | "plus", React.ReactNode> = {
    "quoi-de-neuf": <><path d="M12 3.5l1.9 5.1 5.1 1.9-5.1 1.9L12 17.5l-1.9-5.1-5.1-1.9 5.1-1.9z" /><path d="M18.5 15.5v4M16.5 17.5h4" /></>,
    accueil: <><path d="M3.5 10.5 12 3.5l8.5 7" /><path d="M5.5 9v11h13V9" /><path d="M10 20v-6h4v6" /></>,
    inventaire: <><rect x="3" y="4" width="18" height="5" rx="1.5" /><path d="M5 9v10.5h14V9" /><path d="M10 13h4" /></>,
    atelier: <><path d="M14.5 6.5a4 4 0 0 0 5 5L12 19a2.1 2.1 0 0 1-3-3l7.5-7.5" /><path d="m14.5 6.5 2-2a4 4 0 0 1 3 3l-2 2" /><circle cx="10.5" cy="17.5" r=".6" /></>,
    agenda: <><rect x="3.5" y="5" width="17" height="15.5" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4" /><path d="M8 14h2M13 14h3M8 17.5h2" /></>,
    reunion: <><rect x="3" y="7.5" width="18" height="12.5" rx="2" /><path d="M9 7.5V5.5a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 5.5v2" /><path d="M3 13h18" /></>,
    store: <><path d="M5 8h14l-1.2 12H6.2z" /><path d="M9 8V6.5a3 3 0 0 1 6 0V8" /></>,
    catalogage: <><path d="M4 6v12M7 6v12M10.5 6v12M13 6v12M16.5 6v12M20 6v12" /></>,
    jv: <><path d="M7 8h10a4 4 0 0 1 4 4.5l-.6 3.5a2.5 2.5 0 0 1-4.3 1.2L14.5 15h-5l-1.6 2.2a2.5 2.5 0 0 1-4.3-1.2L3 12.5A4 4 0 0 1 7 8z" /><path d="M8 11v3M6.5 12.5h3" /><circle cx="15.5" cy="11.5" r=".6" /><circle cx="17" cy="13.5" r=".6" /></>,
    suggestions: <><path d="M9 17.5h6M10 21h4" /><path d="M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1 2V16h5.2v-.2c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z" /></>,
    plus: <><rect x="4" y="4" width="6.5" height="6.5" rx="1.8" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.8" /></>,
  };
  return (
    <svg width={taille} height={taille} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {chemins[page]}
    </svg>
  );
}

/** En-tête téléphone : pictogramme LudoTool + nom de la page ouverte. */
function TitreMobile({ activePage }: { activePage: Page }) {
  const item = [...NAV_ITEMS, SUGG_ITEM].find(i => i.page === activePage);
  const accueil = activePage === "accueil";
  return (
    <Link href="/" className="mobile-only" aria-label="LudoTool — accueil" style={{
      display: "flex", alignItems: "center", gap: 10, minWidth: 0, textDecoration: "none", color: "var(--ink)",
    }}>
      <span style={{
        width: 34, height: 34, borderRadius: 9, background: "var(--ink)", flexShrink: 0,
        display: "flex", alignItems: "center", justifyContent: "center",
        boxShadow: "2px 2px 0 rgba(0,0,0,0.25)",
      }}>
        <svg width="20" height="20" viewBox="0 0 16 16" fill="none">
          <rect x="1" y="1" width="14" height="14" rx="3" fill="#a8e063" />
          <rect x="4" y="5" width="8" height="2" rx="1" fill="#0d0d0d" />
          <rect x="4" y="9" width="5" height="2" rx="1" fill="#0d0d0d" />
        </svg>
      </span>
      <span className="bc" style={{
        fontSize: 22, letterSpacing: "0.03em", textTransform: "uppercase", lineHeight: 1,
        whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
        // Soulignement à la couleur de la page : le même repère que l'onglet actif du bureau.
        boxShadow: accueil ? "none" : `inset 0 -7px 0 ${item?.color ?? "transparent"}`,
        padding: "0 2px",
      }}>
        {accueil || !item ? "LudoTool" : (LIBELLES_COURTS[item.page] ?? item.label)}
      </span>
    </Link>
  );
}

function BarreOnglets({ activePage, alertCount, suggCount }: { activePage: Page; alertCount: number; suggCount: number }) {
  const [plusOuvert, setPlusOuvert] = useState(false);
  // Chaque page rend sa propre NavBar : changer de page la remonte, et la
  // feuille repart donc fermée sans effet à écrire.

  const pagePlus = ITEMS_PLUS.find(i => i.page === activePage);
  const onglets = NAV_ITEMS.filter(i => ONGLETS_BAS.includes(i.page));

  return (
    <>
      <div className="ludo-tabbar mobile-only" role="navigation" aria-label="Navigation principale">
        {onglets.map(item => {
          const actif = item.page === activePage && !plusOuvert;
          return (
            <Link key={item.page} href={item.href} className="ludo-tab" data-actif={actif || undefined}
              aria-current={actif ? "page" : undefined}
              style={{ "--tab-couleur": item.color } as React.CSSProperties}
              onClick={() => setPlusOuvert(false)}>
              <span className="ludo-tab-icone">
                <Icone page={item.page} />
                {item.page === "accueil" && alertCount > 0 && <span className="ludo-tab-pastille"><Pastille n={alertCount} /></span>}
              </span>
              <span className="ludo-tab-libelle">{item.label}</span>
            </Link>
          );
        })}
        <button type="button" className="ludo-tab" data-actif={(pagePlus || plusOuvert) || undefined}
          aria-expanded={plusOuvert} aria-haspopup="dialog"
          style={{ "--tab-couleur": plusOuvert ? "var(--yellow)" : (pagePlus?.color ?? "var(--yellow)") } as React.CSSProperties}
          onClick={() => setPlusOuvert(o => !o)}>
          <span className="ludo-tab-icone">
            <Icone page={pagePlus && !plusOuvert ? pagePlus.page : "plus"} />
            {suggCount > 0 && <span className="ludo-tab-pastille"><Pastille n={suggCount} /></span>}
          </span>
          <span className="ludo-tab-libelle">
            {pagePlus && !plusOuvert ? (LIBELLES_COURTS[pagePlus.page] ?? pagePlus.label) : "Plus"}
          </span>
        </button>
      </div>

      {plusOuvert && <FeuillePlus activePage={activePage} suggCount={suggCount} onFermer={() => setPlusOuvert(false)} />}
    </>
  );
}

/** Feuille qui monte du bas : les autres modules, et l'installation de l'app. */
function FeuillePlus({ activePage, suggCount, onFermer }: { activePage: Page; suggCount: number; onFermer: () => void }) {
  const { standalone, peutInstaller, ios, installer } = useInstallation();
  const [aideIOS, setAideIOS] = useState(false);

  useEffect(() => {
    const echap = (e: KeyboardEvent) => { if (e.key === "Escape") onFermer(); };
    window.addEventListener("keydown", echap);
    return () => window.removeEventListener("keydown", echap);
  }, [onFermer]);

  return (
    <div className="ludo-feuille-fond mobile-only" onClick={e => { if (e.target === e.currentTarget) onFermer(); }}>
      <div className="ludo-feuille" role="dialog" aria-label="Autres modules">
        <div className="ludo-feuille-poignee" aria-hidden />
        <div className="ludo-feuille-grille">
          {ITEMS_PLUS.map(item => {
            const actif = item.page === activePage;
            return (
              <Link key={item.page} href={item.href} onClick={onFermer} className="ludo-tuile"
                data-actif={actif || undefined} aria-current={actif ? "page" : undefined}
                style={{ "--tab-couleur": item.color } as React.CSSProperties}>
                <span className="ludo-tuile-icone"><Icone page={item.page} taille={26} /></span>
                <span className="ludo-tuile-libelle">{LIBELLES_COURTS[item.page] ?? item.label}</span>
                {item.page === "suggestions" && suggCount > 0 && (
                  <span style={{ position: "absolute", top: 6, right: 6, display: "flex" }}><Pastille n={suggCount} /></span>
                )}
              </Link>
            );
          })}
        </div>

        {/* L'app installée n'a plus de bouton « recharger » : on l'offre ici. */}
        {standalone && (
          <button type="button" className="ludo-feuille-action" onClick={() => window.location.reload()}>
            ↻ Recharger LudoTool
          </button>
        )}
        {!standalone && peutInstaller && (
          <button type="button" className="ludo-feuille-action ludo-feuille-action-forte" onClick={() => { installer(); }}>
            📲 Installer l&apos;application
          </button>
        )}
        {!standalone && !peutInstaller && ios && (
          <>
            <button type="button" className="ludo-feuille-action ludo-feuille-action-forte" onClick={() => setAideIOS(a => !a)} aria-expanded={aideIOS}>
              📲 Installer l&apos;application
            </button>
            {aideIOS && (
              <ol className="ludo-aide-ios">
                <li>Touchez <b>Partager</b> <span aria-hidden>(le carré avec une flèche ↑)</span> dans la barre de Safari.</li>
                <li>Choisissez <b>Sur l&apos;écran d&apos;accueil</b>.</li>
                <li>Touchez <b>Ajouter</b> : LudoTool s&apos;ouvrira en plein écran, comme une app.</li>
              </ol>
            )}
          </>
        )}
      </div>
    </div>
  );
}
