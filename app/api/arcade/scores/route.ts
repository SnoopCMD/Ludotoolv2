import { NextResponse } from 'next/server';
import { getDB } from '../../../../lib/db';
import { compteCourant } from '../../../../lib/auth';
import { jeuArcade, type ReponseScores } from '../../../../lib/arcade';
import { JOIN_JOUEUR, SELECT_JOUEUR, versCompte } from '../../../../lib/arcade-serveur';

export const dynamic = 'force-dynamic';

/** Le classement d'un jeu (`?jeu=`) : le meilleur score de chacun. */
export async function GET(request: Request) {
  try {
    if (!await compteCourant()) return NextResponse.json({ error: 'Connecte-toi.' }, { status: 401 });
    const jeu = jeuArcade(new URL(request.url).searchParams.get('jeu'));
    if (!jeu) return NextResponse.json({ error: 'Jeu inconnu.' }, { status: 404 });
    const db = await getDB();
    // Avec MAX(), SQLite prend les autres colonnes sur la ligne du maximum :
    // `cree_le` est bien la date du record.
    const { results } = await db.prepare(
      `SELECT ${SELECT_JOUEUR}, MAX(x.score) AS score, x.cree_le, COUNT(*) AS parties
         FROM arcade_scores x ${JOIN_JOUEUR}
        WHERE x.jeu = ? GROUP BY x.utilisateur_id ORDER BY score DESC, x.cree_le`
    ).bind(jeu.id).all<Record<string, unknown>>();
    const corps: ReponseScores = {
      classement: results.map(r => ({ ...versCompte(r), score: Number(r.score), cree_le: String(r.cree_le), parties: Number(r.parties) })),
    };
    return NextResponse.json(corps, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

/** Enregistre une partie solo. Corps : `{ jeu, score, client_id }` ; un renvoi du même `client_id` est ignoré. */
export async function POST(request: Request) {
  try {
    const compte = await compteCourant();
    if (!compte) return NextResponse.json({ error: 'Connecte-toi.' }, { status: 401 });
    const { jeu: idJeu, score, client_id } = await request.json().catch(() => ({})) as Record<string, unknown>;
    const jeu = jeuArcade(idJeu);
    if (!jeu) return NextResponse.json({ error: 'Jeu inconnu.' }, { status: 404 });
    if (!Number.isInteger(score) || Number(score) < 0 || Number(score) > jeu.scoreMax || typeof client_id !== 'string' || !/^[\w-]{8,64}$/.test(client_id)) {
      return NextResponse.json({ error: 'Score invalide.' }, { status: 400 });
    }
    const db = await getDB();
    await db.prepare('INSERT OR IGNORE INTO arcade_scores (id, jeu, utilisateur_id, score) VALUES (?, ?, ?, ?)')
      .bind(`solo-${compte.id}-${client_id}`, jeu.id, compte.id, score).run();
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
