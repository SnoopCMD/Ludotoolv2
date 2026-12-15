-- Notes de mise à jour (« Quoi de neuf ») : leur contenu vit dans le code
-- (`lib/notesMaj.ts`) ; ici, seulement ce que l'éditeur en a fait. Une note
-- sans ligne est en attente de validation.
CREATE TABLE IF NOT EXISTS notes_maj (
  note_id     TEXT PRIMARY KEY,
  -- publiee | ecartee
  statut      TEXT NOT NULL,
  -- Le message de la discussion générale qui l'a annoncée.
  message_id  INTEGER,
  par         TEXT,
  le          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
