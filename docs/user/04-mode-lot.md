# Mode lot (« Batch mode »)

## À quoi ça sert

Le mode lot confie une série de tâches à l'agent, une par une, sans intervention.
Chaque tâche est un petit fichier texte numéroté dans un dossier du dossier de travail.
Un dossier complet, un « lot », s'exécute de la première à la dernière tâche.
C'est utile pour une série de petites demandes indépendantes, du type d'une liste à cocher.

## Comment faire

### Préparer le lot

1. Créer un dossier de lot dans le dossier de travail, par exemple « todos ».
2. Y poser un fichier par tâche, nommés avec le même préfixe et un numéro :
   « demo-01-titre.md », « demo-02-notes.md ». Le numéro fixe l'ordre d'exécution.
3. Écrire dans chaque fichier la demande, comme dans un message de conversation.
4. Créer aussi un sous-dossier « done » dans le dossier de lot :
   les tâches terminées y seront déplacées ; Nojaé ne crée pas ce dossier tout seul.
5. Préparer les fichiers de tâches avec l'agent « Todo builder » (constructeur de tâches),
   si on préfère décrire les tâches en conversation plutôt qu'à la main.

### Lancer le lot

1. Cliquer sur le bouton « Batch mode » (mode lot), à gauche de la zone de composition.
2. Choisir le lot dans la liste « Task lot » : chaque entrée indique le préfixe et le
   nombre de tâches trouvées, par exemple « demo- (2 tasks) ».
3. Vérifier le dossier « Lot folder (relative to the workspace) » (dossier du lot,
   relatif au dossier de travail) : il contient les fichiers de tâches, préfixe compris.
4. Laisser « Run in background » (lancer en arrière-plan) coché pour garder la main
   sur l'application pendant l'exécution, ou le décocher pour voir chaque tâche se
   dérouler dans la conversation.
5. Cliquer sur « LAUNCH » (lancer).
   Le lot démarre sur une conversation vide : Nojaé affiche « Restart the conversation
   first » (redémarrez d'abord la conversation) si le fil n'est pas vide ;
   passer par « Restart conversation » avant de relancer.

![Le dialogue « Batch mode » : lot « demo » détecté dans « todos », 2 tâches trouvées, option « Run in background ».](imgs/lot-dialog.png)

### Suivre le lot

1. Surveiller le bouton « Batch mode » : sa description indique l'avancement,
   par exemple « Batch is running in background (task 1/2) »
   (le lot tourne en arrière-plan, tâche 1 sur 2).
2. Cliquer sur le bouton pendant l'exécution pour ouvrir le dialogue « Background batch »
   (lot en arrière-plan) : il nomme le lot et la tâche en cours, par exemple
   « 1/2 task: demo-01-titre.md ».
3. Cliquer sur « STOP » (stop) pour arrêter le lot ; « CLOSE » (fermer) referme
   simplement le dialogue.
   Quand le lot se termine, le dialogue « Background batch » affiche qu'aucun lot
   ne tourne plus, et le bouton « Batch mode » retrouve son état normal.

![Le dialogue « Background batch » ouvert pendant l'exécution : lot « demo- », tâche 1 sur 2 en cours.](imgs/lot-running.png)

![Le même dialogue une fois le lot terminé : aucun lot en cours sur le dossier de travail.](imgs/lot-ended.png)

### Entre deux tâches

1. À chaque nouvelle tâche, la conversation est réinitialisée : l'agent ne garde
   aucune mémoire de la tâche précédente.
2. Quand une tâche est terminée, son fichier est déplacé dans le sous-dossier « done »
   du dossier de lot.
3. En fin de parcours, le dossier de lot ne contient plus que « done » :
   rouvrir le dialogue « Batch mode » affiche alors qu'aucune tâche n'existe plus,
   et renvoie vers l'agent « Todo builder » pour créer de nouvelles tâches.

![Le dossier de lot vidé après l'exécution : plus aucune tâche détectée, renvoi vers l'agent « Todo builder ».](imgs/lot-empty.png)

### Pendant que le lot tourne

1. Travailler normalement pendant l'exécution : changer d'onglet, ouvrir l'éditeur,
   consulter d'autres fichiers, tout est possible.
2. Attendre la fin du lot avant de lancer une nouvelle conversation de travail dans
   le même fil : le lot utilise la conversation du WorkBench.

## Bon à savoir

- Le choix de l'agent se fige pendant qu'un lot tourne : le lot a choisi son agent au lancement.
- Les fichiers produits par le lot apparaissent dans la liste « SESSION FILES »
  (fichiers de la session), comme les modifications faites en conversation normale.
- « Batch mode » refuse un lot vide et demande une conversation vierge : ce sont
  deux garde-fous, aucun n'empêche de relancer le lot une fois les fichiers remis en place.

## Liens

- Précédent : [Le WorkBench](03-workbench.md)
- Suivant : [L'éditeur](05-edition.md)
