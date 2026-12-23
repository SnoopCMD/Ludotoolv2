-- Jeux de l'équipe (menu Discussions) : parties à plusieurs et scores.
-- « arcade » et non « jeux » : la table `jeux`, ce sont les jeux de la ludothèque.

CREATE TABLE IF NOT EXISTS arcade_parties (
  id          TEXT PRIMARY KEY,
  jeu         TEXT NOT NULL,
  hote_id     TEXT NOT NULL REFERENCES utilisateurs(id) ON DELETE CASCADE,
  -- attente | en_cours | terminee
  statut      TEXT NOT NULL DEFAULT 'attente',
  -- Tirage des objets : le même pour tous les joueurs.
  graine      INTEGER NOT NULL,
  -- Partie dont celle-ci est la revanche : une seule revanche par partie,
  -- pour que deux « Rejouer » simultanés mènent au même salon.
  revanche_de TEXT UNIQUE,
  cree_le     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  lancee_le   TEXT
);
CREATE INDEX IF NOT EXISTS idx_arcade_parties_statut ON arcade_parties(statut, cree_le);

CREATE TABLE IF NOT EXISTS arcade_joueurs (
  partie_id      TEXT NOT NULL REFERENCES arcade_parties(id) ON DELETE CASCADE,
  utilisateur_id TEXT NOT NULL REFERENCES utilisateurs(id) ON DELETE CASCADE,
  rejoint_le     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  -- NULL tant que le joueur n'a pas fini.
  score          INTEGER,
  PRIMARY KEY (partie_id, utilisateur_id)
);

-- Un score par partie terminée (seul ou à plusieurs) ; le classement garde le
-- meilleur de chacun.
CREATE TABLE IF NOT EXISTS arcade_scores (
  -- Tiré par le navigateur en solo, partie + joueur à plusieurs : un renvoi ne double rien.
  id             TEXT PRIMARY KEY,
  jeu            TEXT NOT NULL,
  utilisateur_id TEXT NOT NULL REFERENCES utilisateurs(id) ON DELETE CASCADE,
  score          INTEGER NOT NULL,
  partie_id      TEXT,
  cree_le        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_arcade_scores_jeu ON arcade_scores(jeu, utilisateur_id, score);
