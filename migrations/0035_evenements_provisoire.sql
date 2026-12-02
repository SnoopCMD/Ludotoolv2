-- Événement provisoire (demande à valider) : affiché hachuré sur l'agenda, mais
-- compté nulle part (horaires, heures, soldes, planning, calendrier imprimable)
-- tant qu'il n'est pas validé. 0 pour tous les événements existants.
ALTER TABLE evenements ADD COLUMN provisoire INTEGER NOT NULL DEFAULT 0;
