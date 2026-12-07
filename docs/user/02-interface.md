# L'interface

## À quoi ça sert

Nojaé s'ouvre dans une seule fenêtre, découpée en deux écrans : « WorkBench » et « Editor ».
La barre du haut reste la même d'un écran à l'autre : elle donne accès au dossier de travail, aux paramètres et au thème.
Chaque écran a son propre contenu : la conversation d'un côté, les fichiers de l'autre.

## Comment faire

1. Repérer, dans la barre du haut, le nom « Nojaé » à gauche.
2. Juste à droite du nom, relever le dossier de travail courant : c'est le dossier ouvert dans l'application.
   Le bouton « Select another workspace... » (Choisir un autre dossier de travail), en forme de dossier, permet d'en changer.
3. Repérer au centre de la barre du haut les deux onglets : « WorkBench » (espace de travail, où se passe la conversation) et « Editor » (éditeur, pour modifier les fichiers).
   L'onglet souligné est celui qui s'affiche.
4. Repérer à droite de la barre du haut : l'indicateur de connexion affiche « Connected » (Connecté) quand le serveur répond.
   Vient ensuite le bouton « Settings » (Paramètres), en forme d'engrenage.
   Les deux derniers boutons gèrent le son de fin de réponse et le thème.

![La barre du haut : nom, dossier de travail, onglets, indicateur « Connected » et boutons de contrôle à droite.](imgs/interface-appbar.png)

5. Cliquer sur l'onglet « Editor ».
   L'écran affiche l'arborescence des fichiers du dossier de travail à gauche, la zone d'édition au centre et le terminal en bas.
   Le détail de cet écran est dans [l'édition](05-edition.md).

![L'onglet « Editor » : arborescence à gauche, zone d'édition au centre, terminal en bas.](imgs/interface-editor.png)

6. Cliquer sur l'onglet « WorkBench » pour revenir à la conversation.
7. Repérer, juste sous la barre du haut, la fine bande des indicateurs de session : l'état de la conversation (« IDLE » quand rien ne tourne), l'horloge, la vitesse de génération « RATE » et l'occupation du contexte « CTX ».
   Le détail de cet écran est dans [le WorkBench](03-workbench.md).

## Bon à savoir

- Le thème sombre s'obtient avec le bouton de bascule de thème en haut à droite ; toutes les captures de cette documentation sont prises en thème clair.
- Tant que l'agent répond, le bouton du dossier de travail et le bouton « Settings » sont inactifs ; ils redeviennent actifs quand la conversation est au repos.
- Chaque onglet du navigateur garde son propre dossier de travail : ouvrir Nojaé dans un second onglet permet de travailler sur un autre dossier sans déranger le premier.

## Liens

- Précédent : [Démarrage](01-demarrage.md)
- Suivant : [Le WorkBench](03-workbench.md)
