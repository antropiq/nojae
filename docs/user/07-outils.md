# Le panneau des outils (« Tools »)

## À quoi ça sert

Le panneau « Tools » (outils), à gauche de la conversation, montre les connecteurs que l'agent peut employer : serveurs d'outils (« MCP TOOLS ») et serveurs de langage (« LSP TOOLS »).
Chaque ligne porte un interrupteur qui décide si l'agent a accès à ce connecteur dans cette conversation.
On règle ces interrupteurs au fil de l'eau, conversation au repos.

## Comment faire

### Repérer le panneau

1. Regarder la colonne de gauche du WorkBench, sous le raisonnement de l'agent.
2. Repérer le bandeau « TOOLS » (outils) et ses deux panneaux : « MCP TOOLS » (outils MCP) liste les serveurs d'outils, « LSP TOOLS » (outils de langage) liste les serveurs de langage.
3. Repérer, sur chaque ligne, l'interrupteur du connecteur et le point d'état : vert quand le connecteur répond.
4. Repérer, en haut de chaque panneau, le bouton « Set me up! » (installez-moi !) et le bouton de relance du panneau.

![Le panneau « Tools » : les panneaux « MCP TOOLS » et « LSP TOOLS », un interrupteur et un point d'état par connecteur.](imgs/tools-panel-overview.png)

### Activer ou désactiver un connecteur

1. Repérer la ligne du connecteur à activer ou à désactiver, par exemple « fedit ».
2. Cliquer sur son interrupteur : éteint, l'agent n'utilise plus ce connecteur ; rallumé, il met ses outils à contribution dans la conversation.
3. Attendre la suite : pendant que l'agent répond, les interrupteurs sont figés — la liste des outils d'un envoi est décidée avant son départ ; le nouveau réglage s'applique à la conversation suivante.
4. Au cas où un réglage ne prendrait pas, cliquer sur le bouton de relance du panneau (« Restart MCP hub » ou « Restart LSP hub ») : tous les connecteurs du panneau repartent.

![La ligne « fedit » avec son interrupteur éteint : l'agent n'utilise plus ce connecteur dans cette conversation.](imgs/tools-panel-switch-off.png)

### Ce que voit et fait l'agent

1. Un connecteur allumé est à la disposition de l'agent : il peut lire des informations ou agir, selon ce que le connecteur apporte.
2. Un connecteur éteint est invisible pour l'agent : il ne le nomme jamais et ne l'appelle jamais.
3. Les serveurs de langage suivent les fichiers du dossier de travail : ils alimentent la coloration fine, les diagnostics et le saut à la définition dans l'éditeur (« Ctrl + clic »).
4. Quand aucun serveur de langage n'est allumé, le panneau « LSP TOOLS » le dit, et l'éditeur ne peut pas répondre à un « Ctrl + clic » sur un symbole : le geste reste inerte, sans message d'erreur.

### Déclarer de nouveaux connecteurs

1. Le panneau ne liste que les connecteurs déjà déclarés sur l'installation.
2. Pour en ajouter — un serveur d'outils ou un serveur de langage —, suivre la procédure du chapitre [Utilisation avancée : déclarer des serveurs](avance/11-serveurs-outils.md).
3. Le bouton « Set me up! » de chaque panneau prépare une entrée de configuration à coller dans le fichier de déclaration ; c'est un point de départ, pas une installation automatique.

## Bon à savoir

- Les interrupteurs valent pour la conversation en cours ; ceux d'un agent, réglés dans le dialogue « Agents », valent pour toutes ses conversations (voir le chapitre précédent).
- Un agent peut couper tout le « MCP » d'un coup : ses interrupteurs d'agent priment sur ceux du panneau.
- Les boutons de la fine colonne entre les panneaux plient ou déplient la colonne des outils : le raisonnement reprend alors toute la place.

![La colonne des outils repliée : le bandeau « TOOLS » a disparu, la conversation occupe la place libérée.](imgs/tools-column-collapsed.png)

## Liens

- Précédent : [Les agents](06-agents.md)
- Suivant : [Les paramètres](08-parametres.md)
