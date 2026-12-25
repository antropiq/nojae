# Les paramètres (« Settings »)

## À quoi ça sert

Le dialogue « Settings » (paramètres) réunit les réglages de l'installation : les serveurs de modèles, leurs modèles et leurs propriétés d'inférence, et les interrupteurs des connecteurs.
Il se déclenche depuis le bouton en forme d'engrenage, en haut à droite de la barre du haut.
Chaque réglage est enregistré tout seul, dès qu'il ne change plus : aucun bouton « Save » n'existe.

## Comment faire

### Ouvrir le dialogue

1. Attendre que la conversation soit au repos : tant que l'agent répond, le bouton « Settings » est inactif.
2. Cliquer sur le bouton en forme d'engrenage, en haut à droite : le dialogue « Settings » s'ouvre.
   Quatre onglets le composent : « SERVERS » (serveurs), « MCP », « LSP » et « BOOT FLAGS » (options de démarrage).

### Ajouter ou modifier un serveur et ses modèles

1. Repérer, dans l'onglet « SERVERS », la liste des serveurs : chaque ligne porte un nom et le nombre de modèles entre crochets, par exemple « aipc [2] ».
2. Cliquer sur la petite flèche d'une ligne pour déplier ou replier sa liste de modèles.
3. Cliquer sur un nom de serveur ou sur un nom de modèle : son formulaire s'affiche à droite.
4. Pour un serveur : vérifier « Name » (nom), « Server URL » (adresse du serveur) et « API key » (clé d'API).
   Le bouton « Fetch models » (récupérer les modèles) interroge le serveur et remplit la liste « name / Add » (nom / ajouter) qui suit : cliquer sur « Add » d'une ligne l'ajoute au serveur.
5. Pour un modèle : l'onglet « Settings » (réglages) de la page porte « Model name » (nom du modèle), « Reasoning level » (niveau de raisonnement), les propriétés d'inférence « Temperature » (température), « Top-p », « Top-k », « Min-p », « Repeat penalty » (pénalité de répétition), « Presence penalty » (pénalité de présence), et l'option « Model accepts image input (vision) » (le modèle accepte des images).
   L'onglet « System prompt » (consignes système) de la page porte le persona du modèle.
6. Quitter le champ : le réglage est enregistré aussitôt, sans bouton « Save ».
7. Pour ajouter un serveur : cliquer sur « Add » (ajouter), en haut de la liste, remplir son formulaire, puis « Fetch models » pour peupler sa liste de modèles.
8. Pour supprimer : cliquer sur la ligne visée puis sur « Delete » (supprimer), et répondre à la question « Delete server "nom" ? » (supprimer le serveur ?) avec « Confirm delete » (confirmer la suppression) ou « Cancel delete » (annuler la suppression).

![L'onglet « SERVERS » du dialogue « Settings » : la liste des serveurs avec leurs modèles, et la mention « Select a server or a model to edit it. » tant qu'aucune ligne n'est cliquée.](imgs/settings-servers.png)

### Activer les connecteurs

1. Ouvrir l'onglet « MCP » : la liste « MCP connectors » (connecteurs MCP) mêle deux sortes de lignes, toujours dans cet ordre. D'abord celles que Nojaé apporte — « Console », « File editor », « Planner » — présentées sous leur nom, avec en dessous une phrase qui dit à quoi elles servent et qu'elles ne se modifient ni ne se suppriment ici : leur interrupteur est le seul réglage. Ensuite celles que vous avez déclarées, sous leur identifiant.
2. Ouvrir l'onglet « LSP » : même présentation pour les serveurs de langage ; tant qu'aucun n'est déclaré, le panneau le dit.
3. Allumer ou éteindre un interrupteur : le réglage est enregistré aussitôt, dans ce dossier de travail — il y reste d'une relance à l'autre, et il ne touche pas les autres dossiers ; une conversation déjà lancée garde la liste figée au moment de son départ.
4. Pour repartir tous les serveurs d'un panneau d'un coup, utiliser le bouton de relance du panneau « Tools » du WorkBench (voir le chapitre précédent).

![L'onglet « MCP » du dialogue « Settings » : une ligne par connecteur, chacune avec son interrupteur et son état « running ».](imgs/settings-mcp.png)

### Se lancer avec l'assistant « Set me up! »

1. Repérer, dans le panneau « LSP TOOLS » (outils de langage) du WorkBench, le bouton « Set me up! » (installez-moi !).
2. Cliquer dessus : le dialogue « Set me up! » s'ouvre ; une ligne indique avec quel agent il travaille.
3. Lire la proposition : l'assistant a regardé le dossier de travail et propose un ou plusieurs serveurs adaptés, avec la raison, par exemple « python » pour un dossier qui contient un fichier Python sans serveur déclaré.
4. Cliquer sur la proposition retenue, puis sur « Continue » (continuer) : l'assistant prépare une entrée prête à coller, avec sa vérification sur cette machine.
5. Cliquer à nouveau sur « Continue » : la page finale montre l'entrée à coller, le bouton « Copy the member » (copier l'entrée) et le fichier de déclaration où la coller.
6. Coller l'entrée dans ce fichier, puis cliquer sur le bouton de relance du panneau « LSP TOOLS » : l'application ne lit ce fichier qu'au démarrage, la relance est le geste qui l'applique.
7. Cliquer sur « Close » (fermer) : l'assistant ne crée aucun fichier et n'écrit rien lui-même.

![Le dialogue « Set me up! » : la proposition de serveur pour le dossier de travail, avec la raison de la proposition.](imgs/settings-setmeup-choose.png)

### Rouvrir le dialogue « Agents »

1. Repérer, à droite du menu « Agent mode » du composer, le bouton en forme de crayon « Edit modes » (modifier les modes).
2. Cliquer dessus : le dialogue « Agents » (agents) s'ouvre, avec la liste des agents à gauche et le formulaire de l'agent sélectionné à droite.
3. Le détail complet des agents est dans le chapitre [Les agents](06-agents.md).

## Bon à savoir

- Tout s'applique immédiatement, à la conversation suivante ; la seule exception est l'onglet « BOOT FLAGS » : il ne fait que lire les options de démarrage, rien dans le dialogue ne peut les changer.
- Un connecteur que Nojaé apporte ne se déclare pas et ne se retire pas : son interrupteur est le seul réglage, et un dossier de travail qui n'a jamais rien déclaré n'a pas de fichier `.nojae/mcp-settings.json` — c'est normal, les trois outils y fonctionnent quand même.
- L'API key d'un serveur ne s'affiche jamais en clair : le bouton en forme d'œil à côté du champ la montre ou la cache.
- Le thème sombre se règle avec le bouton de bascule de thème, tout à droite de la barre du haut.

## Liens

- Précédent : [Les outils](07-outils.md)
- Suivant : [Le dépannage](09-depannage.md)
