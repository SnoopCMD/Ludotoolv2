import { NextResponse } from 'next/server';
import { getDB } from '../../../../lib/db';
import { compteCourant } from '../../../../lib/auth';
import { CONVERSATION_GENERALE, LONGUEUR_MAX_MESSAGE, SELECT_MESSAGE, versMessage, type PieceNoteMaj } from '../../../../lib/chat';
import { diffuser } from '../../../../lib/chat-serveur';
import { estEditeurNotes, noteMaj } from '../../../../lib/notesMaj';

/**
 * Décide du sort d'une note de mise à jour (éditeur seul). Corps :
 *  - `{ action: "publier", contenu? }` : l'annonce dans la discussion générale,
 *    au nom de l'éditeur, avec un mot d'accompagnement facultatif ;
 *  - `{ action: "ecarter" }` : la sort de la file sans l'annoncer ;
 *  - `{ action: "remettre" }` : remet une note écartée en attente.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const compte = await compteCourant();
    if (!estEditeurNotes(compte) || !compte) return NextResponse.json({ error: 'Réservé à l’éditeur des notes.' }, { status: 403 });
    const { id } = await params;
    const note = noteMaj(id);
    if (!note) return NextResponse.json({ error: 'Note inconnue.' }, { status: 404 });
    const body = await request.json().catch(() => ({})) as { action?: unknown; contenu?: unknown };
    const db = await getDB();
    const etat = await db.prepare('SELECT statut FROM notes_maj WHERE note_id = ?').bind(id).first<{ statut: string }>();

    if (body.action === 'ecarter' || body.action === 'remettre') {
      if (etat?.statut === 'publiee') return NextResponse.json({ error: 'Cette note est déjà publiée.' }, { status: 409 });
      if (body.action === 'ecarter') {
        await db.prepare(`INSERT INTO notes_maj (note_id, statut, par) VALUES (?1, 'ecartee', ?2)
          ON CONFLICT (note_id) DO UPDATE SET statut = 'ecartee', par = ?2, le = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`).bind(id, compte.id).run();
      } else {
        await db.prepare('DELETE FROM notes_maj WHERE note_id = ?').bind(id).run();
      }
      return NextResponse.json({ ok: true });
    }

    if (body.action !== 'publier') return NextResponse.json({ error: 'Action inconnue.' }, { status: 400 });
    if (etat?.statut === 'publiee') return NextResponse.json({ error: 'Cette note est déjà publiée.' }, { status: 409 });
    const contenu = typeof body.contenu === 'string' ? body.contenu.trim().slice(0, LONGUEUR_MAX_MESSAGE) : '';
    const piece: PieceNoteMaj = { type: 'note_maj', id: note.id, titre: note.titre };
    // client_id tiré de la note : un double clic ne l'annonce pas deux fois.
    const clientId = `note-${note.id}`.slice(0, 64);
    await db.prepare(
      `INSERT INTO chat_messages (conversation_id, auteur_id, contenu, client_id, piece) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (auteur_id, client_id) DO NOTHING`
    ).bind(CONVERSATION_GENERALE, compte.id, contenu, clientId, JSON.stringify(piece)).run();
    const ligne = await db.prepare(`${SELECT_MESSAGE} WHERE m.auteur_id = ? AND m.client_id = ?`)
      .bind(compte.id, clientId).first<Record<string, unknown>>();
    if (!ligne) return NextResponse.json({ error: "L'annonce n'a pas été enregistrée." }, { status: 500 });

    await db.batch([
      db.prepare(`INSERT INTO notes_maj (note_id, statut, message_id, par) VALUES (?1, 'publiee', ?2, ?3)
        ON CONFLICT (note_id) DO UPDATE SET statut = 'publiee', message_id = ?2, par = ?3, le = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`)
        .bind(id, Number(ligne.id), compte.id),
      db.prepare(`INSERT INTO chat_lectures (utilisateur_id, conversation_id, dernier_lu) VALUES (?1, ?2, ?3)
        ON CONFLICT (utilisateur_id, conversation_id) DO UPDATE SET dernier_lu = MAX(dernier_lu, ?3)`)
        .bind(compte.id, CONVERSATION_GENERALE, Number(ligne.id)),
    ]);
    const message = versMessage(ligne);
    await diffuser({ type: 'message', message }, null);
    return NextResponse.json({ ok: true, message });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
