# Les agents (« Agents »)

## À quoi ça sert

Un agent est un assistant avec son nom, son caractère et ses règles d'emploi.
Chaque agent a un persona — les consignes qui disent comment il se comporte —, un modèle, un accès aux outils et un plafond.
Le menu du composer propose les agents prêts à répondre ; ce chapitre dit comment les créer et les ajuster.

## Comment faire

### Ouvrir le dialogue « Agents »

1. Repérer, à droite du menu « Agent mode » (mode d'agent) du composer, le bouton en forme de crayon « Edit modes » (modifier les modes).
2. Cliquer dessus : le dialogue « Agents » (Agents) s'ouvre.
   Une liste à gauche nomme les agents ; le formulaire à droite décrit l'agent sélectionné.

![Le dialogue « Agents » : la liste des agents à gauche, le formulaire de l'agent sélectionné à droite.](imgs/agents-dialog.png)

### Créer un agent

1. Cliquer sur le bouton « Add agent » (ajouter un agent), en haut du dialogue.
2. Remplir le champ « Label » (libellé) : c'est le nom qui apparaîtra dans le menu du composer.
3. Écrire le persona dans « System prompt » (consignes système) : ces consignes disent à l'agent comment se comporter.
   Un compteur sous la zone indique la taille du texte.
4. Choisir un modèle dans « Model » (modèle).
   Sans modèle, l'agent ne peut pas tourner : le champ le dit, voir plus bas.
5. Allumer ou éteindre les interrupteurs « MCP tools » (outils MCP) et « LSP tools » (outils de langage) pour dire si l'agent peut utiliser les outils.
6. Régler « Max tool iterations » (itérations d'outils maximum) : c'est le nombre maximal d'allers-retours entre l'agent et les outils pendant une réponse.
7. L'agent est enregistré au fur et à mesure : il apparaît aussitôt dans la liste et dans le menu « Agent mode » du composer.

![Le formulaire d'un nouvel agent : libellé, plafond d'itérations, interrupteurs d'outils, persona et modèle.](imgs/agents-create-form.png)

### Modifier ou supprimer un agent

1. Cliquer sur le nom de l'agent dans la liste : son formulaire s'affiche à droite.
2. Modifier les champs : les changements sont pris en compte aussitôt.
3. Pour supprimer : cliquer sur le bouton de corbeille du dialogue.
4. Lire la confirmation « Delete agent "[nom]" ? » (supprimer l'agent ?), puis valider ou annuler avec « Cancel delete » (annuler la suppression).

![La confirmation de suppression d'un agent, affichée dans le dialogue avant de valider.](imgs/agents-delete-confirm.png)

### L'agent fourni « Todo builder »

1. Repérer « Todo builder » (constructeur de tâches) dans la liste : c'est un agent fourni avec l'application.
2. Constater qu'il ne se modifie pas : tous ses champs sont grisés et son bouton de suppression porte l'avertissement « nojae owns this agent, so it cannot be deleted. » (l'application possède cet agent, il ne peut pas être supprimé).
3. Le choisir tel quel dans le menu « Agent mode » du composer pour le mode lot (décrit dans le chapitre précédent).

![L'agent « Todo builder » en lecture seule : champs grisés et bouton de suppression désactivé.](imgs/agents-todo-readonly.png)

### Un agent sans modèle

1. Repérer, sous le champ « Model », la mention « — no model: this agent cannot run — » (aucun modèle : cet agent ne peut pas tourner).
2. Pour résoudre : ouvrir la liste « Model » et choisir un modèle de l'installation.
3. Fermer le dialogue : l'agent peut de nouveau répondre.

## Bon à savoir

- Le persona d'un agent s'ajoute à son rôle ; écrire des consignes courtes et claires donne des réponses plus prévisibles.
- Les interrupteurs d'un agent valent pour toutes ses conversations ; ceux du panneau « Tools » du WorkBench valent pour une conversation donnée (voir le chapitre suivant).
- Un agent sans modèle ne bloque pas l'application : seul cet agent-là refuse de tourner, les autres répondent normalement.

## Liens

- Précédent : [L'édition](05-edition.md)
- Suivant : [Les outils](07-outils.md)
