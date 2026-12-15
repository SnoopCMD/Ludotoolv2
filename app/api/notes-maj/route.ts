import { NextResponse } from 'next/server';
import { getDB } from '../../../lib/db';
import { compteCourant } from '../../../lib/auth';
import { estEditeurNotes, type EtatNote } from '../../../lib/notesMaj';

export const dynamic = 'force-dynamic';

/**
 * Ce qui a été fait des notes de `lib/notesMaj.ts` : publiées, écartées (une
 * note absente est en attente). `editeur` : le compte connecté tient la file.
 */
export async function GET() {
  try {
    const db = await getDB();
    const compte = await compteCourant();
    const { results } = await db.prepare('SELECT note_id, statut, le, message_id FROM notes_maj').all<EtatNote>();
    return NextResponse.json({ etats: results, editeur: estEditeurNotes(compte) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
