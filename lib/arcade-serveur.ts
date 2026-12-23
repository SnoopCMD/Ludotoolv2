import type { Compte } from './auth';
import type { CompteChat } from './chat';
import { ATTENTE_MAX_MIN, MARGE_FIN_S, jeuArcade, type JoueurPartie, type PartieArcade } from './arcade';

/** Jeux de l'équipe, côté serveur : lecture des parties. */

export const SELECT_JOUEUR = `u.id, e.id AS equipe_id, e.nom, e.groupe, json_extract(e.horaires, '$.couleur') AS couleur`;
export const JOIN_JOUEUR = `JOIN utilisateurs u ON u.id = x.utilisateur_id JOIN equipe e ON e.id = u.equipe_id`;

export const versCompte = (r: Record<string, unknown>): CompteChat => ({
  id: String(r.id), equipe_id: String(r.equipe_id), nom: String(r.nom),
  groupe: (r.groupe as string | null) ?? null, couleur: (r.couleur as string | null) ?? null,
});

export const compteVersChat = (c: Compte): CompteChat =>
  ({ id: c.id, equipe_id: c.equipe_id, nom: c.nom, groupe: c.groupe, couleur: c.couleur });

const ilYA = (secondes: number) => new Date(Date.now() - secondes * 1000).toISOString();

/** Les parties données (100 au plus), joueurs compris. */
async function lire(db: D1Database, ou: string, ...valeurs: unknown[]): Promise<PartieArcade[]> {
  const [parties, joueurs] = await db.batch<Record<string, unknown>>([
    db.prepare(`SELECT p.* FROM arcade_parties p WHERE ${ou} ORDER BY p.cree_le DESC LIMIT 20`).bind(...valeurs),
    db.prepare(
      `SELECT x.partie_id, x.score, ${SELECT_JOUEUR} FROM arcade_joueurs x ${JOIN_JOUEUR}
         JOIN arcade_parties p ON p.id = x.partie_id WHERE ${ou} ORDER BY x.rejoint_le`
    ).bind(...valeurs),
  ]);
  return parties.results.map(p => {
    const duree = (jeuArcade(p.jeu)?.dureeMulti ?? 0) + MARGE_FIN_S;
    // Un joueur parti sans prévenir (onglet fermé) ne bloque pas les autres.
    const depassee = p.statut === 'en_cours' && String(p.lancee_le) < ilYA(duree);
    return {
      id: String(p.id), jeu: String(p.jeu), hote_id: String(p.hote_id), graine: Number(p.graine),
      statut: depassee ? 'terminee' : p.statut as PartieArcade['statut'],
      joueurs: joueurs.results.filter(j => j.partie_id === p.id)
        .map((j): JoueurPartie => ({ ...versCompte(j), score: j.score === null ? null : Number(j.score) })),
    };
  });
}

export const lirePartie = async (db: D1Database, id: string): Promise<PartieArcade | null> =>
  (await lire(db, 'p.id = ?', id))[0] ?? null;

/** Salons encore ouverts, les plus récents d'abord. */
export const partiesOuvertes = (db: D1Database) =>
  lire(db, "p.statut = 'attente' AND p.cree_le > ?", ilYA(ATTENTE_MAX_MIN * 60));
