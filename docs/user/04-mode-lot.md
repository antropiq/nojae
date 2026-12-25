# Mode lot (« Batch mode »)

## À quoi ça sert

Le mode lot confie une série de tâches à l'agent, une par une, sans intervention.
Un « lot », c'est la suite des tâches d'une spécification : l'agent « Architect »
(architecte) écrit la spécification, puis l'agent « Todo builder » (constructeur de
tâches) la découpe en tâches ordonnées. Le lot s'exécute de la première à la dernière.
C'est utile pour une série de petites demandes indépendantes, du type d'une liste à cocher.

## Comment faire

### Préparer le lot

1. Écrire la spécification avec l'agent « Architect » : décrire la fonctionnalité en
   conversation, répondre à ses questions, puis la laisser verrouiller le document.
2. Demander à l'agent « Todo builder » de découper cette spécification en un lot :
   il pose la vue d'ensemble, puis une tâche par étape, dans l'ordre d'exécution.
3. Constater qu'aucun fichier n'apparaît dans le dossier de travail : la spécification
   et ses tâches sont enregistrées dans Nojaé, rattachées à ce dossier de travail, et
   nulle part ailleurs.
4. Pour changer d'avis avant de lancer : rouvrir la spécification avec l'agent
   « Architect » et la verrouiller à nouveau. Une fois le lot découpé, la
   spécification se fige : demander l'abandon du lot avant de la corriger.

### Lancer le lot

1. Cliquer sur le bouton « Batch mode » (mode lot), à gauche de la zone de composition.
2. Choisir le lot dans la liste « Task lot » : chaque entrée est le titre de la
   spécification, suivi du nombre de tâches, par exemple « demo (2 tasks) ».
   Seules les spécifications déjà découpées en tâches apparaissent dans la liste.
3. Lire les deux lignes sous la liste : la première compte les tâches encore à
   exécuter, la seconde nomme la vue d'ensemble du lot — le rappel que chaque
   tâche reçoit pendant son tour.
4. Laisser « Run in background » (lancer en arrière-plan) coché pour garder la main
   sur l'application pendant l'exécution, ou le décocher pour voir chaque tâche se
   dérouler dans la conversation.
5. Cliquer sur « LAUNCH » (lancer).
   Le lot démarre sur une conversation vide : Nojaé affiche « Restart the conversation
   first » (redémarrez d'abord la conversation) si le fil n'est pas vide ;
   passer par « Restart conversation » avant de relancer.

![Le dialogue « Batch mode » : le lot choisi par son titre, le nombre de tâches trouvées, l'option « Run in background ». La capture montre encore l'ancien champ de dossier, retiré depuis : le lot se choisit uniquement dans la liste.](imgs/lot-dialog.png)

### Suivre le lot

1. Surveiller le bouton « Batch mode » : sa description indique l'avancement,
   par exemple « Batch is running in background (task 1/2) »
   (le lot tourne en arrière-plan, tâche 1 sur 2).
2. Cliquer sur le bouton pendant l'exécution pour ouvrir le dialogue « Background batch »
   (lot en arrière-plan) : il rappelle le titre du lot et nomme la tâche en cours
   par son titre, par exemple « 1/2 tâche : le dialogue de lancement ».
3. Cliquer sur « STOP » (stop) pour arrêter le lot ; « CLOSE » (fermer) referme
   simplement le dialogue.
   Quand le lot se termine, le dialogue « Background batch » affiche qu'aucun lot
   ne tourne plus, et le bouton « Batch mode » retrouve son état normal.

![Le dialogue « Background batch » ouvert pendant l'exécution : le titre du lot, la tâche 1 sur 2 en cours. La capture nomme encore une tâche par son ancien nom de fichier ; c'est son titre qui s'affiche désormais.](imgs/lot-running.png)

![Le même dialogue une fois le lot terminé : aucun lot en cours sur le dossier de travail.](imgs/lot-ended.png)

### Entre deux tâches

1. À chaque nouvelle tâche, la conversation est réinitialisée : l'agent ne garde
   aucune mémoire de la tâche précédente.
2. Quand l'agent a fini une tâche, il l'a déjà marquée « done » dans le lot : c'est
   cette marque, et rien d'autre, qui prouve qu'elle est terminée.
3. Une tâche qui se termine sans cette marque est relancée avec une note qui l'explique,
   jusqu'à trois fois ; ensuite le lot s'arrête et la tâche reste « failed ».
   Une tâche en échec peut repartir : demander à un agent de la repasser à
   « ready », le prochain lancement la reprend.
4. En fin de parcours, toutes les tâches sont « done » et la spécification passe à
   « done » : rouvrir le dialogue « Batch mode » ne la propose plus, et renvoie vers
   les agents « Architect » et « Todo builder » pour un nouveau lot.

![Le dialogue « Batch mode » après l'exécution : le lot terminé n'est plus proposé, renvoi vers les agents « Architect » et « Todo builder ». La capture date du dossier de lot : c'est le message qui compte, pas le reste.](imgs/lot-empty.png)

### Pendant que le lot tourne

1. Travailler normalement pendant l'exécution : changer d'onglet, ouvrir l'éditeur,
   consulter d'autres fichiers, tout est possible.
2. Attendre la fin du lot avant de lancer une nouvelle conversation de travail dans
   le même fil : le lot utilise la conversation du WorkBench.

## Bon à savoir

- Le choix de l'agent se fige pendant qu'un lot tourne, et le lot est épinglé au
  lancement : ce qui tourne est la liste de tâches de ce moment-là. Découper à
  nouveau la spécification pendant l'exécution ne change aucune tâche du lot.
- Un seul lot à la fois par dossier de travail : un second lancement est refusé,
  le premier continue. Un lot dont aucune tâche n'est prête est refusé aussi, et
  un lot démarre toujours sur une conversation vierge.
- Les fichiers modifiés par le lot apparaissent dans la liste « SESSION FILES »
  (fichiers de la session), comme les modifications faites en conversation normale.

## Liens

- Précédent : [Le WorkBench](03-workbench.md)
- Suivant : [L'éditeur](05-edition.md)
