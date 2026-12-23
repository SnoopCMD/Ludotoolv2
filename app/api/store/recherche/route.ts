import { NextResponse } from "next/server";
import { appelerRechercheTG, chercherTraderGames, recupererTokenTG, type JeuRecherche } from "../../../../lib/tradergames";
export type { JeuRecherche };

const TIMEOUT_MS = 10000;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

async function fetchAvecTimeout(url: string, options: RequestInit = {}): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// ─── Ludifolie (jeux de société et jouets) ────────────────────────────────────
// Boutique fournisseur, sous PrestaShop : le contrôleur de recherche accepte
// ajax=1 et renvoie alors un tableau de produits déjà structuré (nom français,
// éditeur, prix TTC, jaquette, lien). Une seule requête, contrairement à BGG qui
// enchaîne une recherche puis une fiche par résultat — et qui n'a aucun prix.

const LUDIFOLIE_BASE = "https://www.ludifolie.com";

type LudifolieProduit = {
  id_product?: string;
  name?: string;
  url?: string;
  price_amount?: number;
  reference?: string;
  manufacturer_name?: string | null;
  cover?: { bySize?: Record<string, { url?: string }> } | null;
};

/** Le JSON ne porte pas le stock : il est dans le HTML rendu joint à la réponse. */
function idsEnRupture(html: string): Set<string> {
  const ids = new Set<string>();
  for (const bloc of html.split("js-product-miniature").slice(1)) {
    const m = bloc.match(/data-id-product="(\d+)"/);
    if (m && /out-of-stock/i.test(bloc.slice(0, 3000))) ids.add(m[1]);
  }
  return ids;
}

// La jolie URL « /recherche?s=… » redirige désormais vers /recherche en perdant
// la requête (302) : on passe par le contrôleur brut index.php, qui répond
// toujours le même JSON.
const urlLudifolie = (nom: string) =>
  `${LUDIFOLIE_BASE}/index.php?controller=search&s=${encodeURIComponent(nom)}&ajax=1`;

async function chercherLudifolie(nom: string): Promise<JeuRecherche[]> {
  const url = urlLudifolie(nom);
  try {
    const res = await fetchAvecTimeout(url, {
      headers: {
        "User-Agent": UA,
        "X-Requested-With": "XMLHttpRequest",
        "Accept": "application/json",
        "Accept-Language": "fr-FR,fr;q=0.9",
      },
    });
    if (!res.ok) return [];
    const data = await res.json() as { products?: LudifolieProduit[]; rendered_products?: string };
    const produits = Array.isArray(data.products) ? data.products : [];
    if (produits.length === 0) return [];

    const rupture = idsEnRupture(data.rendered_products ?? "");

    return produits.slice(0, 10).map(p => {
      const tailles = p.cover?.bySize ?? {};
      return {
        nom: (p.name ?? "").trim(),
        editeur: p.manufacturer_name ?? null,
        image_url: tailles.home_default?.url ?? tailles.medium_default?.url ?? tailles.small_default?.url ?? null,
        prix: typeof p.price_amount === "number" ? p.price_amount : null,
        url_source: p.url ?? null,
        bgg_id: null,
        reference: p.reference ?? null,
        rupture: rupture.has(String(p.id_product ?? "")),
      } as JeuRecherche;
    }).filter(r => r.nom.length > 0);
  } catch { return []; }
}

// ─── BoardGameGeek (jeux de société) ──────────────────────────────────────────

// La recherche de l'API interne geekdo exige désormais une session BGG (401),
// tout comme l'API XML officielle, qui demande un jeton d'application
// (https://boardgamegeek.com/applications). Les fiches par identifiant, elles,
// restent publiques : on trouve donc les identifiants autrement, puis on garde
// fetchInfosBGG pour le détail.

const EXCLUSIONS_BGG = /^\d+x\d+mm|sleeve|insert|organizer|overlay|token|dice|storage/i;

/** API XML officielle, si un jeton BGG_TOKEN est configuré (wrangler secret put BGG_TOKEN). */
async function idsBGGOfficiel(nom: string, jeton: string): Promise<number[]> {
  const url = `https://boardgamegeek.com/xmlapi2/search?query=${encodeURIComponent(nom)}&type=boardgame`;
  try {
    const res = await fetchAvecTimeout(url, { headers: { "User-Agent": UA, "Authorization": `Bearer ${jeton}` } });
    if (!res.ok) return [];
    const xml = await res.text();
    const items = [...xml.matchAll(/<item[^>]*\bid="(\d+)"[^>]*>([\s\S]*?)<\/item>/g)].map(m => ({
      id: Number(m[1]),
      nom: m[2].match(/<name[^>]*\bvalue="([^"]*)"/)?.[1] ?? "",
    }));
    const pertinents = items.filter(it => !EXCLUSIONS_BGG.test(it.nom));
    return (pertinents.length > 0 ? pertinents : items).map(it => it.id);
  } catch { return []; }
}

/** Sans jeton : recherche web restreinte aux fiches BGG (même méthode que /api/enrichir). */
async function idsBGGRechercheWeb(nom: string): Promise<number[]> {
  const q = `site:boardgamegeek.com/boardgame ${nom}`;
  try {
    const res = await fetchAvecTimeout(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`, {
      headers: { "User-Agent": UA, "Accept-Language": "fr-FR,fr;q=0.9" },
    });
    if (!res.ok) return [];
    const html = await res.text();
    // Les liens de résultats sont encodés (uddg=https%3A%2F%2F…) : on accepte les deux formes.
    const ids = [...html.matchAll(/boardgamegeek\.com(?:\/|%2F)boardgame(?:\/|%2F)(\d+)/gi)].map(m => Number(m[1]));
    return [...new Set(ids)];
  } catch { return []; }
}

/** Trouve des identifiants BGG, puis récupère les détails en parallèle. */
async function chercherBGG(nom: string): Promise<JeuRecherche[]> {
  const jeton = process.env.BGG_TOKEN;
  let ids = jeton ? await idsBGGOfficiel(nom, jeton) : [];
  if (ids.length === 0) ids = await idsBGGRechercheWeb(nom);
  ids = ids.slice(0, 6);
  if (ids.length === 0) return [];

  // Récupérer images + éditeur pour chaque ID en parallèle
  const fiches = (await Promise.all(ids.map(fetchInfosBGG)))
    .filter((f): f is JeuRecherche => f !== null && f.nom.length > 0 && !EXCLUSIONS_BGG.test(f.nom));

  // Préférer les résultats avec éditeur (jeux réels vs accessoires sans publisher)
  const avecEditeur = fiches.filter(f => f.editeur !== null);
  return avecEditeur.length > 0 ? avecEditeur : fiches;
}

/** Récupère les infos d'un jeu BGG via l'API geekdo (pas de clé requise). */
async function fetchInfosBGG(id: number): Promise<JeuRecherche | null> {
  const url = `https://api.geekdo.com/api/geekitems?objecttype=thing&subtype=boardgame&objectid=${id}&nosession=1`;
  try {
    const res = await fetchAvecTimeout(url, {
      headers: {
        "User-Agent": UA,
        "Accept": "application/json",
        "Origin": "https://boardgamegeek.com",
        "Referer": "https://boardgamegeek.com/",
      },
    });
    if (!res.ok) return null;
    const data = await res.json() as { item?: Record<string, unknown> };
    const item = data.item;
    if (!item) return null;

    const links = (item.links || {}) as Record<string, Array<{ name: string }>>;
    const editeur = (links.boardgamepublisher?.[0]?.name) ?? null;
    const images = item.images as Record<string, string> | undefined;
    const image_url = images?.square200 || images?.original || null;

    return {
      nom: (item.name as string) || "",
      editeur,
      image_url,
      prix: null,
      url_source: `https://boardgamegeek.com/boardgame/${id}`,
      bgg_id: id,
    };
  } catch { return null; }
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const nom = searchParams.get("nom");
  const type = searchParams.get("type") ?? "JdS";
  const debug = searchParams.get("debug") === "true";

  if (!nom || nom.trim().length < 2) {
    return NextResponse.json({ error: "Paramètre 'nom' requis" }, { status: 400 });
  }

  if (debug) {
    const q = encodeURIComponent(nom.trim());
    const bggHeaders = { "User-Agent": UA, "Accept": "application/json", "Origin": "https://boardgamegeek.com", "Referer": "https://boardgamegeek.com/" };
    const urls = [
      `https://api.geekdo.com/api/geekitems?objecttype=thing&subtype=boardgame&nosession=1&pageid=1&search=${q}`,
      `https://api.geekdo.com/api/suggest?q=${q}&objecttype=boardgame&nosession=1`,
    ];
    const results: Record<string, unknown> = {};
    try {
      const res = await fetchAvecTimeout(urlLudifolie(nom.trim()), {
        headers: { "User-Agent": UA, "X-Requested-With": "XMLHttpRequest", "Accept": "application/json" },
        redirect: "manual",
      });
      const text = await res.text();
      results["ludifolie"] = { status: res.status, ct: res.headers.get("content-type"), location: res.headers.get("location"), body: text.slice(0, 300) };
    } catch (e) { results["ludifolie"] = { error: String(e) }; }
    for (const url of urls) {
      try {
        const res = await fetchAvecTimeout(url, { headers: bggHeaders });
        const text = await res.text();
        results[url] = { status: res.status, ct: res.headers.get("content-type"), body: text.slice(0, 600) };
      } catch (e) { results[url] = { error: String(e) }; }
    }
    const token = await recupererTokenTG(true);
    results["tradergames:token"] = token ?? "introuvable";
    if (token) results["tradergames:search"] = await appelerRechercheTG(nom.trim(), token);
    return NextResponse.json({ debug: results });
  }

  if (type === "JV") {
    const { resultats, bloque } = await chercherTraderGames(nom.trim());
    return NextResponse.json({ resultats, source: "tradergames", bloque });
  }

  // Le fournisseur d'abord (prix réels), BGG en filet quand le jeu n'est pas
  // référencé chez lui — le prix devra alors être saisi à la main.
  const boutique = await chercherLudifolie(nom.trim());
  if (boutique.length > 0) {
    return NextResponse.json({ resultats: boutique, source: "ludifolie", bloque: false });
  }

  const resultats = await chercherBGG(nom.trim());
  return NextResponse.json({ resultats, source: "bgg", bloque: false });
}
