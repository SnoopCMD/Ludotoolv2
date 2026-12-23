-- Sélections JV : qui a ajouté le jeu (avatar à côté des groupes « À venir »).
-- Renseigné par l'API à partir de la session, jamais par le client ; NULL hors
-- connexion et pour toutes les sélections antérieures.
ALTER TABLE jv_selections ADD COLUMN auteur_id TEXT REFERENCES utilisateurs(id) ON DELETE SET NULL;
