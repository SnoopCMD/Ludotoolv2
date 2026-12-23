import { NextResponse } from 'next/server';
import { getDB } from '../../../../../lib/db';
import { compteCourant } from '../../../../../lib/auth';
import { diffuser } from '../../../../../lib/chat-serveur';
import { jeuArcade, type ActionPartie } from '../../../../../lib/arcade';
import { lirePartie } from '../../../../../lib/arcade-serveur';

export const dynamic = 'force-dynamic';

type Contexte = { params: Promise<{ id: string }> };
const refus = (error: string, status: number) => NextResponse.json({ error }, { status });

/** Une partie et ses joueurs : pour suivre un salon quand le direct est coupé. */
export async function GET(_: Request, { params }: Contexte) {
  try {
    if (!await compteCourant()) return refus('Connecte-toi.', 401);
    const partie = await lirePartie(await getDB(), (await params).id);
    if (!partie) return refus('Partie introuvable.', 404);
    return NextResponse.json({ partie }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return refus((e as Error).message, 500);
  }
}

/**
 * Fait avancer une partie. Corps : `{ action, score? }`.
 *  - `rejoindre` : tant que le salon attend et qu'il reste de la place ;
 *  - `quitter` : avant le départ seulement (l'hôte qui part ferme le salon) ;
 *  - `lancer` : l'hôte, à deux joueurs au moins ;
 *  - `finir` : mon score final. Le dernier à finir clôt la partie.
 * Les conditions sont dans le SQL : deux postes ne peuvent pas se doubler.
 */
export async function POST(request: Request, { params }: Contexte) {
  try {
    const compte = await compteCourant();
    if (!compte) return refus('Connecte-toi.', 401);
    const { id } = await params;
    const { action, score } = await request.json().catch(() => ({})) as { action?: ActionPartie; score?: unknown };
    const db = await getDB();
    const avant = await lirePartie(db, id);
    const jeu = avant && jeuArcade(avant.jeu);
    if (!avant || !jeu) return refus('Partie introuvable.', 404);
    const dedans = avant.joueurs.some(j => j.id === compte.id);

    switch (action) {
      case 'rejoindre': {
        if (dedans) return NextResponse.json({ partie: avant });
        const r = await db.prepare(
          `INSERT OR IGNORE INTO arcade_joueurs (partie_id, utilisateur_id)
           SELECT p.id, ?2 FROM arcade_parties p
            WHERE p.id = ?1 AND p.statut = 'attente' AND (SELECT COUNT(*) FROM arcade_joueurs WHERE partie_id = p.id) < ?3`
        ).bind(id, compte.id, jeu.joueursMax).run();
        if (!r.meta.changes) return refus(avant.statut === 'attente' ? 'Cette partie est complète.' : 'Cette partie a déjà commencé.', 409);
        break;
      }
      case 'quitter': {
        if (!dedans || avant.statut !== 'attente') break;
        if (avant.hote_id === compte.id) {
          await db.prepare("UPDATE arcade_parties SET statut = 'terminee' WHERE id = ? AND statut = 'attente'").bind(id).run();
        } else {
          await db.prepare(
            "DELETE FROM arcade_joueurs WHERE partie_id = ?1 AND utilisateur_id = ?2 AND EXISTS (SELECT 1 FROM arcade_parties WHERE id = ?1 AND statut = 'attente')"
          ).bind(id, compte.id).run();
        }
        break;
      }
      case 'lancer': {
        if (avant.hote_id !== compte.id) return refus('Seul l’hôte peut lancer la partie.', 403);
        const r = await db.prepare(
          `UPDATE arcade_parties SET statut = 'en_cours', lancee_le = ?2
            WHERE id = ?1 AND statut = 'attente' AND (SELECT COUNT(*) FROM arcade_joueurs WHERE partie_id = ?1) >= 2`
        ).bind(id, new Date().toISOString()).run();
        if (!r.meta.changes && avant.statut === 'attente') return refus('Il faut au moins deux joueurs.', 409);
        break;
      }
      case 'finir': {
        if (!dedans) return refus('Tu ne joues pas cette partie.', 403);
        if (avant.statut === 'attente') return refus('La partie n’a pas commencé.', 409);
        if (!Number.isInteger(score) || Number(score) < 0 || Number(score) > jeu.scoreMax) return refus('Score invalide.', 400);
        await db.batch([
          db.prepare('UPDATE arcade_joueurs SET score = ?3 WHERE partie_id = ?1 AND utilisateur_id = ?2 AND score IS NULL').bind(id, compte.id, score),
          db.prepare('INSERT OR IGNORE INTO arcade_scores (id, jeu, utilisateur_id, score, partie_id) VALUES (?, ?, ?, ?, ?)')
            .bind(`multi-${id}-${compte.id}`, jeu.id, compte.id, score, id),
          db.prepare(
            `UPDATE arcade_parties SET statut = 'terminee'
              WHERE id = ?1 AND statut = 'en_cours' AND NOT EXISTS (SELECT 1 FROM arcade_joueurs WHERE partie_id = ?1 AND score IS NULL)`
          ).bind(id),
        ]);
        break;
      }
      default:
        return refus('Action inconnue.', 400);
    }
    const partie = await lirePartie(db, id);
    if (partie) await diffuser({ type: 'arcade_partie', partie }, null);
    return NextResponse.json({ partie });
  } catch (e) {
    return refus((e as Error).message, 500);
  }
}
