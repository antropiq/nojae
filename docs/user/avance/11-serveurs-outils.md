# Les serveurs d'outils (« MCP ») et de langage (« LSP »)

> Chapitre avancé : ce bloc suppose que le parcours courant a été lu (voir l'[accueil](../README.md)).

## À quoi ça sert

Un serveur d'outils (« MCP ») donne à l'agent des gestes : lire une page web, piloter un navigateur, exécuter une commande.
Un serveur de langage (« LSP ») sert les fichiers du dossier de travail : coloration fine, diagnostics, saut à la définition dans l'éditeur.
Le panneau « Tools » du WorkBench liste les deux. Les trois outils apportés par Nojaé — Console, File editor et Planner — y figurent d'office ; les serveurs que vous ajoutez, vous, se déclarent dans les fichiers de configuration du dossier de travail. Dans les deux cas, un interrupteur les active.

## Comment faire

### Distinguer les deux familles

1. Regarder la colonne de gauche du WorkBench, sous le raisonnement : deux panneaux, « MCP TOOLS » (outils MCP) et « LSP TOOLS » (outils de langage).
2. Retenir la différence vue de l'usage : les interrupteurs « MCP TOOLS » décident de ce que l'agent peut faire ; les interrupteurs « LSP TOOLS » décident de ce que l'éditeur et l'agent savent des fichiers.
3. Constater qu'un point vert sur une ligne dit que le connecteur répond.
4. Repérer que les trois outils que Nojaé apporte — « Console », « File editor » et « Planner » — sont disponibles dans chaque dossier de travail sans rien déclarer, que le fichier de déclaration des outils n'apparaît qu'au premier connecteur déclaré ou au premier interrupteur éteint, et que la première ouverture laisse, dans le dossier réservé `.nojae/`, un modèle à recopier pour les serveurs de langage : `.nojae/lsp-settings.template.json`.

### Déclarer un serveur

1. Ouvrir le fichier de déclaration du dossier de travail : `.nojae/mcp-settings.json` pour un serveur d'outils ; `.nojae/lsp-settings.json` pour un serveur de langage — ce dernier se crée en copiant le modèle `.nojae/lsp-settings.template.json` laissé par l'application. Le premier n'existe pas encore dans un dossier neuf : c'est votre première entrée — ou le premier interrupteur éteint dans les Paramètres — qui le crée.
2. Ajouter une entrée par serveur, avec un repère d'identification et l'indicateur « enable » (activé) à vrai. Ne pas nommer une entrée « console », « fedit » ni « planner » : ces identifiants appartiennent à l'application, qui définit ces trois connecteurs elle-même, et une telle entrée n'est pas lue. Le détail des champs techniques est dans [docs/CONFIGURATION.md](../../CONFIGURATION.md).
3. Pour se faire préparer une entrée vérifiée sur la machine, cliquer sur « Set me up! » (installez-moi !) en haut du panneau concerné : l'assistant propose, vérifie, et remet l'entrée prête à coller — le collage dans le fichier reste votre geste (voir le chapitre [Les paramètres](../08-parametres.md)).
4. Cliquer sur le bouton de relance du panneau (« Restart MCP hub » ou « Restart LSP hub ») : l'application ne lit les fichiers de déclaration qu'au démarrage du panneau, la relance est le geste qui applique.

![L'onglet « LSP » du dialogue « Settings » : la liste des serveurs de langage déclarés, avec l'indication du fichier de déclaration à créer quand la liste est vide.](../imgs/serveurs-lsp-tab-empty.png)

### Activer et vérifier

1. Regarder le panneau « Tools » du WorkBench : chaque ligne y a son interrupteur et son point d'état — les trois outils que Nojaé apporte comme chaque serveur que vous avez déclaré.
2. Allumer l'interrupteur du serveur : allumé, l'agent met ses outils à contribution dans la conversation (réglage de la conversation en cours ; celui d'un agent se règle dans le dialogue « Agents », pour toutes ses conversations).
3. Vérifier que le serveur répond : le point d'état passe au vert. Pour un serveur de langage, ouvrir un fichier qu'il couvre dans l'onglet « Editor » : saut à la définition par « Ctrl + clic », diagnostics, coloration fine suivent.
4. Si le point reste inactif, relire la déclaration : une écriture à la main dans le fichier ne prend effet qu'après une relance du panneau.

![Le panneau « LSP TOOLS » sans serveur déclaré : le panneau nomme le fichier de déclaration à créer et le chemin du modèle laissé par l'application.](../imgs/serveurs-lsp-panel.png)

## Bon à savoir

- Un serveur désactivé est invisible pour l'agent : il ne le nomme jamais et ne l'appelle jamais (voir [les outils](../07-outils.md)).
- Sans serveur de langage allumé, le geste « Ctrl + clic » sur un symbole dans l'éditeur reste inerte, sans message d'erreur.
- Un serveur marqué « paresseux » (lazy) dans la déclaration ne démarre qu'au premier appel de ses outils : le voir « arrêté » dans la liste n'est pas une panne.

## Liens

- Précédent : [Les compétences](10-competences.md)
- Suivant : [L'accès réseau](12-acces-reseau.md)
