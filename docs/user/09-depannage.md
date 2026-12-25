# Le dépannage

## À quoi ça sert

Ce chapitre réunit les messages que l'application affiche quand quelque chose ne se passe pas comme prévu, et le geste qui répare dans chaque cas.
Aucune compétence technique n'est requise : chaque message nomme ce qui bloque, et la suite est indiquée.

## Comment faire

### Lire l'indicateur de connexion

1. Regarder la barre du haut, à droite : l'indicateur de connexion affiche « Connected » (connecté) quand l'application répond.
2. Constater que « Checking… » (vérification en cours) s'affiche juste après l'ouverture de la page : c'est l'état normal le temps de la première vérification, il ne dure qu'un instant.
3. Constater que « Disconnected » (déconnecté) s'affiche : l'application ne répond plus.
   Ne rien changer dans les paramètres : recharger la page d'abord. Si l'indicateur reste « Disconnected » après un rechargement, passer à l'administrateur de l'installation.

### Comprendre « Reconnecting »

1. Pendant qu'une réponse est attendue, une ligne « Reconnecting 2/3 — … retrying in 10s » (reconnexion 2 sur 3, nouvelle tentative dans 10 secondes) peut s'afficher au-dessus de la zone de composition.
2. Lire ce que la ligne dit : le serveur de modèles n'a pas répondu, l'application attend un peu et retente d'elle-même, jusqu'à trois fois par défaut.
3. Ne pas envoyer d'autre message pendant ce temps : la conversation est en attente, la zone de composition reste fermée.
4. Cliquer sur « Stop » (stop), le bouton carré qui a remplacé « Send » (envoyer), pour couper l'attente sans attendre la fin des tentatives.
5. Si le serveur de modèles est injoignable durablement, le message d'erreur s'affiche au-dessus de la zone de composition à la place : il nomme la cause. Le réglage du serveur se corrige dans le dialogue « Settings » (voir le chapitre précédent).

### Agir sur une réponse lente ou un modèle injoignable

1. Repérer l'indicateur « Connected » dans la barre du haut : il dit que l'application répond, pas que le modèle répond.
2. Si la réponse tarde, attendre : la ligne de vitesse « RATE » et l'horloge de la barre d'état montrent que la génération tourne.
3. Si une erreur s'affiche au-dessus de la zone de composition, la lire : elle nomme le sujet — un fichier refusé, un serveur injoignable, une conversation déjà occupée.
4. Pour changer de modèle : ouvrir le dialogue « Agents » (le crayon « Edit modes » à côté du menu « Agent mode »), sélectionner l'agent et choisir un autre modèle dans « Model » (modèle).
5. Pour vérifier qu'un serveur de modèles répond : ouvrir le dialogue « Settings », onglet « SERVERS », sélectionner le serveur et cliquer sur « Fetch models » (récupérer les modèles) : la liste qui répond est la preuve que le serveur est joignable, le message d'échec dit l'inverse.

### Relancer un lot refusé

1. Cliquer sur le bouton « Batch mode » (mode lot) pendant qu'un lot tourne déjà sur le même dossier de travail.
2. Constater que « LAUNCH » (lancer) est grisé : le dialogue refuse le second lancement tant que le premier tourne — un seul lot à la fois par dossier de travail.
3. Cliquer sur « Cancel » (annuler) pour fermer le dialogue.
4. Attendre la fin du lot, ou l'arrêter depuis le dialogue « Background batch » (lot en arrière-plan) avec « STOP » (voir le chapitre du mode lot).
5. Rouvrir le dialogue « Batch mode » et relancer : le dossier est de nouveau libre.

### Ne rien trouver à lancer

1. Ouvrir le dialogue « Batch mode » et constater qu'il ne propose aucun lot : la liste est vide et le message renvoie aux agents.
2. Lire le message : il dit d'où vient un lot — l'agent « Architect » écrit et verrouille une spécification, puis l'agent « Todo builder » la découpe en tâches.
3. Vérifier que la spécification a bien été découpée : tant qu'elle ne l'est pas, la liste ne la propose pas.
4. Constater qu'un lot déjà terminé ne réapparaît pas : ses tâches sont toutes « done », il n'y a plus rien à lancer.
5. Revenir au WorkBench, écrire ou découper la spécification avec l'agent indiqué, puis rouvrir le dialogue.

### Demander de l'aide

1. Constater que l'indicateur reste « Disconnected » après un rechargement de la page.
2. Constater qu'un message d'erreur affiché au-dessus de la zone de composition revient à chaque envoi, alors que les réglages sont corrects.
3. Dans ces deux cas, demander de l'aide à la personne qui administre l'installation : c'est elle qui configure les serveurs de modèles et les connecteurs.
4. Joindre au signalement le message affiché, tel quel : il nomme la cause.

## Bon à savoir

- « Connected » ne veut rien dire sur les modèles : un serveur de modèles peut être injoignable pendant que l'application, elle, répond très bien.
- Un lot refusé n'a rien cassé : le refus est un garde-fou, le premier lot continue de tourner normalement.
- Aucune de ces situations ne demande de redémarrer l'application ; recharger la page suffit à repartir d'un état propre.

## Liens

- Précédent : [Les paramètres](08-parametres.md)
- Suivant : Utilisation avancée — [Les compétences](avance/10-competences.md)
