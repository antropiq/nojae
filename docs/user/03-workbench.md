# WorkBench

## À quoi ça sert

Le WorkBench est l'écran de conversation avec l'agent.
On y écrit des messages, on choisit l'agent qui répond, on attache des images.
La conversation affiche la réponse de l'agent : texte, titres, blocs de code, schémas.
Elle garde aussi la trace des fichiers que l'agent a modifiés dans le dossier de travail.

## Comment faire

### Envoyer un message

1. Cliquer dans la zone de texte en bas de l'écran.
2. Écrire le message.
3. Appuyer sur « Entrée » pour l'envoyer.
   Pour écrire un message sur plusieurs lignes sans l'envoyer, appuyer sur « Maj + Entrée ».
   Le bouton en forme de touche « Entrée », à droite de la zone de texte, inverse les deux :
   « Entrée » écrit alors un saut de ligne et « Maj + Entrée » envoie.
4. Attendre la réponse.
   Pendant que l'agent répond, le composer reste verrouillé : les boutons d'envoi et d'attache sont inactifs.

![La zone de composition : champ de texte, sélecteur d'agent, boutons d'attache, de mise en scène et d'envoi.](imgs/workbench-composer.png)

### Préparer plusieurs messages d'un coup (« Stage »)

1. Écrire un premier message.
2. Appuyer sur « Ctrl + Entrée », ou cliquer sur le bouton « Stage the draft » (mettre le brouillon de côté).
   Le message rejoint une bande numérotée en bas de la conversation : il n'est pas encore envoyé.
3. Écrire un second message, puis le mettre de côté de la même façon.
4. Cliquer sur le bouton d'envoi pour envoyer la bande entière : les messages partent dans l'ordre, en un seul envoi.
   Chaque ligne de la bande se remet dans le composer avec la flèche « Pull message 1 back into the composer » ou se supprime avec la croix « Remove message 1 from the strip » ; le numéro change selon la ligne.

![La bande des messages mis de côté : deux messages numérotés, prêts à partir ensemble.](imgs/workbench-staged.png)

### Revenir sur un message envoyé

1. Appuyer sur « Ctrl + Flèche haut » pour rappeler le dernier message envoyé dans ce dossier de travail ; « Ctrl + Flèche bas » remonte vers les plus récents.
   Sur Mac, la touche est « Cmd » : « Cmd + Flèche haut » et « Cmd + Flèche bas ».
2. Le message rappelé remplace tout le texte de la zone de composition ; les images attachées ne bougent pas.
   Le brouillon en cours n'est pas perdu : il revient en dernier, avec « Ctrl + Flèche bas » depuis le message le plus récent.
3. Le souvenir est celui du dossier de travail, ni de la conversation ni de l'agent : il survit à un redémarrage de la conversation et à la fermeture de l'onglet.
   Un message déjà retenu n'est pas noté deux fois.
4. En haut ou en bas du parcours, la combinaison ne fait rien et n'affiche rien ; elle ne fait rien non plus pendant que l'agent répond.

### Choisir l'agent

1. Ouvrir le menu déroulant « Agent mode » (mode d'agent), à droite de la zone de composition.
2. Choisir l'agent : « Chat » (conversation), « Code » (code), « Architect » (architecte) ou « Todo builder » (constructeur de tâches).
3. Le choix s'applique au message suivant.
   L'indicateur sous le menu, au survol du sélecteur, rappelle le modèle et les outils dont l'agent dispose.
4. Cliquer sur le crayon à côté du menu pour ouvrir la gestion des agents ; le détail est dans [les agents](06-agents.md).

### Lire la conversation

1. La réponse de l'agent s'affiche en markdown : titres, gras, listes, blocs de code colorés et schémas de dossiers.
2. Chaque réponse porte un bouton copier en forme de feuille : cliquer dessus copie la réponse.
3. En bas de la conversation, le bouton « Copy conversation (markdown) » (copier la conversation) copie tout le fil.

![La conversation : une réponse de l'agent avec titres, bloc de code coloré et bouton copier.](imgs/workbench-conversation.png)

### Attacher une image

1. Cliquer sur le bouton « Attach image » (attacher une image), à gauche de la zone de composition.
2. Choisir un fichier image dans la fenêtre du navigateur.
   La vignette apparaît au-dessus du champ de texte ; le bouton « Attach image » devient « Add another image » (ajouter une autre image) pour en joindre d'autres.
3. Écrire le message, puis l'envoyer normalement : l'image voyage avec.
   Un envoi porte au maximum six images.

![Le composer avec une vignette d'image attachée au message en cours.](imgs/workbench-attach.png)

### Le panneau de gauche : raisonnement et outils

1. Repérer la colonne de gauche : elle affiche le raisonnement de l'agent ligne à ligne,
   avec les badges des outils appelés (par exemple « fedit::apply_edit »).
2. Sous le raisonnement, les panneaux « MCP TOOLS » et « LSP TOOLS » listent les connecteurs actifs pour cette conversation, avec un interrupteur par connecteur.
3. Les boutons de la fine colonne entre les deux panneaux plient ou déplient la colonne des outils et du raisonnement.
   Le détail de ce panneau est dans [les outils](07-outils.md).

### Suivre, interrompre, relancer

1. Pendant que l'agent répond, la barre d'état affiche « REASONING... » (réflexion) et deux boutons remplacent l'envoi :
   « Pause » (pause) garde la réponse partielle et rend la main ;
   « Stop » (stop) coupe la génération.
2. Cliquer sur le bouton en forme de flèche circulaire, « Restart conversation » (redémarrer la conversation), vide la conversation et repart d'une page blanche.

![Pendant la réponse : les boutons « Pause » et « Stop » sont visibles à la place de l'envoi.](imgs/workbench-streaming.png)

### Voir les fichiers modifiés par l'agent

1. Quand l'agent a modifié ou créé des fichiers, la barre d'état affiche le compteur « SESSION FILES » (fichiers de la session), par exemple « (2) SESSION FILES ».
2. Cliquer dessus pour ouvrir la liste : une pastille verte marque un fichier créé, une pastille jaune un fichier modifié depuis le dernier engagement.
3. Cliquer sur un fichier pour l'ouvrir dans l'onglet « Editor ».

![La liste des fichiers de la session : un fichier créé (pastille verte) et un fichier modifié (pastille jaune).](imgs/workbench-session-files.png)

### Sauvegarder et recharger une conversation

1. Cliquer sur le bouton de téléchargement, « Save session (JSON) » (sauvegarder la session), pour enregistrer la conversation dans un fichier JSON.
2. Cliquer sur le bouton de chargement, « Load session (JSON) » (charger la session), pour relire un fichier JSON.
3. Confirmer le remplacement : la conversation chargée remplace la conversation affichée.

## Bon à savoir

- Le bouton « Restart conversation » efface la conversation affichée ; passer par « Save session (JSON) » d'abord si on veut la garder.
- Le menu des agents se fige pendant qu'un lot de tâches tourne : le lot a choisi son agent au lancement.
- Le détail du panneau des outils, à gauche de la conversation, est dans [les outils](07-outils.md).

## Liens

- Précédent : [L'interface](02-interface.md)
- Suivant : [Le mode lot](04-mode-lot.md)
