# L'éditeur (« Editor »)

## À quoi ça sert

L'onglet « Editor » est l'atelier des fichiers du dossier de travail.
On y parcourt l'arborescence, on ouvre des fichiers dans des onglets, on les modifie, on prévisualise les documents « .md », on compare les versions et on lance des commandes dans un terminal.
Chaque fichier ouvert reste ouvert quand on revient sur le WorkBench, avec ses modifications en cours.

## Comment faire

### Ouvrir l'éditeur

1. Cliquer sur l'onglet « Editor » dans la barre du haut.
2. Repérer les trois zones de l'écran : l'arborescence des fichiers à gauche, la zone d'édition au centre, le terminal en bas.
3. Repérer, en haut de l'arborescence, le badge du dossier de travail : « READ-WRITE » (lecture-écriture) quand les fichiers sont modifiables, « READ-ONLY » (lecture seule) sinon.
4. Repérer, en bas de l'écran, la barre d'état : son détail est dans « Lire les diagnostics » plus bas.

### Parcourir l'arborescence

1. Cliquer sur un dossier pour l'ouvrir ou le fermer ; sa liste de fichiers s'affiche juste en dessous.
2. Cliquer sur un fichier pour l'ouvrir dans un onglet au centre.
3. Cliquer avec le bouton droit sur une ligne pour ouvrir son menu : « Open » (ouvrir), « Rename… » (renommer), « Move to… » (déplacer vers), « Delete » (supprimer), « Copy relative path » (copier le chemin relatif) et d'autres selon la ligne.
4. Repérer, sous le nom d'un fichier, le petit point coloré ; son infobulle dit ce qu'il signifie : un point ambre pour « modified since the last commit » (modifié depuis le dernier commit), un point vert pour « not tracked by git » (non suivi par git) ou « new since the last commit » (nouveau depuis le dernier commit) ; un dossier porte un point gris quand un fichier à l'intérieur est modifié.

![L'onglet « Editor » : arborescence à gauche avec les points de suivi git, onglets ouverts au centre, terminal en bas.](imgs/editor-tree-overview.png)

### Créer un fichier ou un dossier

1. Cliquer avec le bouton droit sur le dossier qui doit recevoir la nouvelle entrée — le dossier racine porte le nom du dossier de travail.
2. Choisir « New file… » (nouveau fichier) ou « New folder… » (nouveau dossier).
3. Taper le nom dans la ligne de saisie qui apparaît dans l'arborescence, puis appuyer sur « Entrée » ou cliquer sur la coche « Create it » (créer).
4. Le fichier apparaît dans l'arborescence et s'ouvre dans un onglet vide.

![Le menu contextuel du dossier racine : « New file… » et « New folder… » pour créer, « Refresh » pour re-lister.](imgs/editor-context-menu.png)

### Renommer, déplacer, supprimer

1. Pour renommer : cliquer avec le bouton droit sur la ligne, choisir « Rename… » (renommer), taper le nouveau nom — ou un chemin complet pour déplacer le fichier — puis appuyer sur « Entrée ». Le raccourci « F2 » ouvre le même champ.
2. Pour déplacer : choisir « Move to… » (déplacer vers), taper le chemin du dossier de destination dans le champ « Destination folder » (dossier de destination) du dialogue, puis valider avec « Entrée ».
3. Pour supprimer : choisir « Delete » (supprimer). Un dialogue de confirmation demande vérification : « Delete [nom du fichier] », avec la phrase « Deleting this file. It is not erased — it is moved to the trash and can be put back from there. » (ce fichier n'est pas effacé, il est déplacé vers la corbeille).
4. Cliquer sur « DELETE » (supprimer) pour confirmer, ou sur « CANCEL » (annuler) pour renoncer.
5. Après la suppression, un message en bas de l'écran nomme la corbeille : « Deleted [nom] — kept in .nojae/trash/… for 30 days » (conservé pendant 30 jours).

![Le dialogue de confirmation de suppression : la phrase « It is not erased — it is moved to the trash and can be put back from there. » et la durée de conservation de 30 jours.](imgs/editor-delete-dialog.png)

![Le message affiché après la suppression : le nom du fichier et l'emplacement exact dans la corbeille.](imgs/editor-deleted-notice.png)

### Écrire et enregistrer

1. Cliquer sur un fichier pour l'ouvrir : son contenu s'affiche au centre, avec la coloration syntaxique.
2. Écrire directement dans la zone d'édition.
3. L'onglet du fichier affiche « (unsaved changes) » (modifications non enregistrées) tant que rien n'est sauvé ; le bouton en forme de disquette à droite de la barre d'onglets devient actif avec l'indication « Save this file » (enregistrer ce fichier).
4. Appuyer sur « Ctrl + S » pour enregistrer, ou cliquer sur le bouton disquette.
5. Si plusieurs fichiers portent des modifications non enregistrées, un second bouton disquette avec une coche apparaît : « Save every unsaved file » (enregistrer tous les fichiers non enregistrés).

### Comparer avec la version enregistrée (« View diff… »)

1. Cliquer avec le bouton droit sur un fichier déjà modifié — un fichier suivi par git qui porte un point ambre ou vert.
2. Choisir « View diff… » (voir la comparaison) : l'ancien contenu s'affiche à gauche, l'actuel à droite, dans un onglet nommé « [nom du fichier] (diff) ».
3. Lire la mention sous la barre d'onglets : « left: as of the last commit — right: as it is on disk » (à gauche : tel qu'au dernier commit — à droite : tel qu'il est sur le disque).
4. Cet onglet est en lecture seule : il se ferme comme n'importe quel onglet, sans rien modifier.

![La comparaison affichée côte à côte : la version du dernier commit à gauche, la version actuelle à droite.](imgs/editor-tree-diff.png)

### Prévisualiser un fichier Markdown (« Preview »)

1. Cliquer avec le bouton droit sur un fichier « .md », puis choisir « Preview » (prévisualiser) : le fichier s'affiche rendu — titres, listes, tableaux, coloration du code — dans un onglet à part, sans l'ouvrir comme texte brut.
2. Lire la ligne sous la barre d'onglets : « rendered from the copy read when this tab opened — Preview again to refresh » (rendu d'après la copie lue à l'ouverture de cet onglet — relancer « Preview » pour rafraîchir).
3. Savoir que ce rendu est une photographie : une modification enregistrée sur le disque n'apparaît pas toute seule. Cliquer de nouveau sur « Preview » relit le fichier et rafraîchit l'affichage — les images comprises.
4. Insérer une image en la référencant **relativement au fichier Markdown**, avec ou sans le préfixe « ./ » : `![schéma](img/schema.png)`, ou `![schéma](./images/schema.png)` depuis un sous-dossier. Les formats « PNG », « JPEG », « GIF », « WebP », « SVG », « BMP », « ICO » et « AVIF » sont affichés, à leur taille naturelle sans dépasser la largeur de la prévisualisation.
5. Repérer une image qui ne peut pas s'afficher — absente du dossier, ou supérieure à 10 Mo : à sa place reste un encadré pointillé marqué « image unavailable » (image non disponible), et le reste du document s'affiche normalement.
6. Fermer l'onglet comme n'importe quel autre : « Ctrl + W ».

### Utiliser le terminal

1. Repérer le panneau « Terminal » en bas de l'écran : son titre nomme la session et son dossier, et l'état affiche « running » (en cours) à côté d'un point vert.
2. Cliquer dans la zone du terminal et taper une commande, puis « Entrée ».
3. Pour agrandir ou réduire le terminal : cliquer sur le bouton à chevron en bas à droite du titre, avec l'indication « Hide the terminal » (masquer le terminal) ou « Show the terminal » (afficher le terminal). Le fichier affiché reprend la place libérée.
4. Pour redimensionner le panneau, glisser la fine barre juste au-dessus du titre ; un double-clic sur cette barre remet la taille par défaut.
5. Deux boutons complètent le titre : un « + » lance une nouvelle session de terminal, une croix la ferme.

![Le terminal en cours d'exécution : une commande « ls -la » exécutée dans le dossier de travail, état « running ».](imgs/editor-terminal-running.png)

![Le terminal masqué : la zone d'édition occupe toute la hauteur libérée, le titre reste visible pour le rouvrir.](imgs/editor-terminal-folded.png)

### Lire les diagnostics

1. Repérer, dans la zone d'édition, les soulignés colorés sous une ligne de code : chaque souligné signale un problème relevé par le serveur de langage.
2. Survoler un souligné pour lire le message du problème.
3. Consulter la barre d'état en bas de l'écran : à gauche, le serveur de langage qui suit le fichier affiché, puis le compte des problèmes — par exemple « 2 errors, 1 warning » — ou la mention « no problems » (aucun problème) quand le fichier est analysé et propre.
4. Quand aucun serveur de langage ne couvre le type de fichier affiché, la barre d'état le dit — par exemple « no active language server handles .md » (aucun serveur actif ne traite les .md) — et le bouton de revérification reste inactif.
5. Cliquer sur le bouton en forme de flèche circulaire de la barre d'état, avec l'indication « Re-check [nom du fichier] » (revérifier), pour relancer l'analyse à la demande.

### Corbeille et sauvegardes automatiques

1. Rien n'est détruit par un « Delete » : le fichier est déplacé vers la corbeille du dossier de travail et y reste 30 jours, comme l'annonce le dialogue de confirmation.
2. Chaque enregistrement (« Ctrl + S ») laisse une copie de la version précédente du fichier avant de l'écraser ; cette copie est conservée de côté par l'application.
3. En résumé : entre la corbeille des suppressions et les copies d'avant-enregistrement, une modification manquée se rattrape.

## Bon à savoir

- « Ctrl + S » enregistre le fichier affiché ; « Ctrl + Maj + S » enregistre tous les fichiers modifiés ; « Ctrl + W » ferme l'onglet affiché (avec confirmation s'il porte des modifications non enregistrées) ; « Ctrl + P » ouvre la recherche rapide de fichier.
- Le terminal garde le dossier de travail dans lequel il est né : changer de dossier de travail en haut de l'écran ne le déplace pas.
- Un fichier peut être protégé en lecture seule par la politique du dossier de travail : dans ce cas les boutons et commandes d'écriture refusent, avec un message qui le dit.
- Seules les images référencées **relativement au fichier** prévisualisé s'affichent : un chemin absolu, un chemin qui sortirait du dossier de travail ou un fichier hors des formats image restent tels quels, sans être chargés.

## Liens

- Précédent : [Le mode lot](04-mode-lot.md)
- Suivant : [Les agents](06-agents.md)
