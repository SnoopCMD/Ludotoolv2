import { NextResponse } from 'next/server';
import { getDB } from '../../../../lib/db';
import { compteCourant } from '../../../../lib/auth';
import { diffuser } from '../../../../lib/chat-serveur';
import { jeuArcade } from '../../../../lib/arcade';
import { compteVersChat, lirePartie, partiesOuvertes } from '../../../../lib/arcade-serveur';

export const dynamic = 'force-dynamic';

/** Les salons ouverts, tous jeux confondus. */
export async function GET() {
  try {
    if (!await compteCourant()) return NextResponse.json({ error: 'Connecte-toi.' }, { status: 401 });
    return NextResponse.json({ parties: await partiesOuvertes(await getDB()) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

/**
 * Ouvre un salon et prévient l'équipe. Corps : `{ jeu, revanche_de? }`.
 * Une partie n'a qu'une revanche : le premier « Rejouer » la crée, les
 * suivants la rejoignent.
 */
export async function POST(request: Request) {
  try {
    const compte = await compteCourant();
    if (!compte) return NextResponse.json({ error: 'Connecte-toi.' }, { status: 401 });
    const { jeu: idJeu, revanche_de } = await request.json().catch(() => ({})) as Record<string, unknown>;
    const jeu = jeuArcade(idJeu);
    if (!jeu) return NextResponse.json({ error: 'Jeu inconnu.' }, { status: 404 });
    const db = await getDB();
    const revanche = typeof revanche_de === 'string' && revanche_de.length <= 64 ? revanche_de : null;

    // Mon salon encore ouvert pour ce jeu : on y retourne plutôt que d'en empiler.
    if (!revanche) {
      const mien = (await partiesOuvertes(db)).find(p => p.hote_id === compte.id && p.jeu === jeu.id);
      if (mien) return NextResponse.json({ partie: mien });
    }

    const id = crypto.randomUUID();
    const graine = crypto.getRandomValues(new Uint32Array(1))[0];
    const creation = await db.prepare('INSERT OR IGNORE INTO arcade_parties (id, jeu, hote_id, graine, revanche_de) VALUES (?, ?, ?, ?, ?)')
      .bind(id, jeu.id, compte.id, graine, revanche).run();
    if (!creation.meta.changes) {
      const existante = await db.prepare('SELECT id FROM arcade_parties WHERE revanche_de = ?').bind(revanche).first<{ id: string }>();
      return NextResponse.json({ existante: existante?.id ?? null });
    }
    await db.prepare('INSERT INTO arcade_joueurs (partie_id, utilisateur_id) VALUES (?, ?)').bind(id, compte.id).run();
    const partie = await lirePartie(db, id);
    if (partie) await diffuser({ type: 'arcade_partie', partie }, null);
    await diffuser({ type: 'arcade_invitation', partie_id: id, jeu: jeu.id, par: compteVersChat(compte) }, null);
    return NextResponse.json({ partie });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
