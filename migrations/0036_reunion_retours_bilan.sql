-- Bilan d'animation : le retour sur événement s'enrichit du nombre d'animateurs
-- et de la liste des jeux joués (tableau JSON de noms, libres ou tirés du
-- catalogue). `frequentation` sert de « nombre de participants ».
ALTER TABLE reunion_retours ADD COLUMN nb_animateurs INTEGER;
ALTER TABLE reunion_retours ADD COLUMN jeux TEXT NOT NULL DEFAULT '[]';
