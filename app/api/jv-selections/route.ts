import { NextResponse } from 'next/server';
import { getDB } from '../../../lib/db';
import { compteCourant } from '../../../lib/auth';

/** Colonne ajoutée par la migration 0038 : tant qu'elle n'est pas appliquée, on fait sans. */
const sansColonneAuteur = (e: unknown) => /auteur_id/i.test(e instanceof Error ? e.message : String(e));

export async function GET() {
  try {
    const db = await getDB();
    let result;
    try {
      // Auteur : nom et couleur de profil (equipe.horaires.couleur, repli sur le groupe côté client).
      result = await db.prepare(
        `SELECT s.*, e.nom AS auteur_nom, e.groupe AS auteur_groupe,
                json_extract(e.horaires, '$.couleur') AS auteur_couleur
           FROM jv_selections s
           LEFT JOIN utilisateurs u ON u.id = s.auteur_id
           LEFT JOIN equipe e       ON e.id = u.equipe_id
          ORDER BY s.groupe, s.ordre`
      ).all();
    } catch (e) {
      if (!sansColonneAuteur(e)) throw e;
      result = await db.prepare('SELECT * FROM jv_selections ORDER BY groupe, ordre').all();
    }
    return NextResponse.json(result.results.map((r: any) => ({
      ...r,
      permanent: !!r.permanent,
    })));
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const db = await getDB();
    const compte = await compteCourant();
    const body = await request.json() as any;
    const normalized = { ...body };
    // Champs calculés par le serveur : jamais acceptés du client.
    for (const k of ['auteur_id', 'auteur_nom', 'auteur_groupe', 'auteur_couleur']) delete normalized[k];
    if ('jeux_ids' in normalized && typeof normalized.jeux_ids !== 'string') {
      normalized.jeux_ids = JSON.stringify(normalized.jeux_ids ?? []);
    }
    const id = normalized.id ?? crypto.randomUUID();
    const inserer = (champs: Record<string, unknown>) => {
      const keys = Object.keys({ ...champs, id });
      const vals = keys.map(k => k === 'id' ? id : (champs[k] ?? null));
      return db.prepare(
        `INSERT OR REPLACE INTO jv_selections (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`
      ).bind(...vals).run();
    };
    try {
      await inserer({ ...normalized, auteur_id: compte?.id ?? null });
    } catch (e) {
      if (!sansColonneAuteur(e)) throw e;
      await inserer(normalized);
    }
    return NextResponse.json({
      id,
      auteur_nom: compte?.nom ?? null,
      auteur_groupe: compte?.groupe ?? null,
      auteur_couleur: compte?.couleur ?? null,
    });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
