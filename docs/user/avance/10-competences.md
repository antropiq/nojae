# Les compétences (« Skills »)

> Chapitre avancé : ce bloc suppose que le parcours courant a été lu (voir l'[accueil](../README.md)).

## À quoi ça sert

Une compétence est un savoir-faire écrit une fois et réutilisable : un dossier qui contient un fichier `SKILL.md`.
L'agent connaît l'existence de chaque compétence et lit son contenu seulement quand le sujet correspond.
Rien n'a besoin d'être activé : le dossier est au bon endroit, la compétence est disponible.

## Comment faire

### Comprendre ce qu'est une compétence

1. Repérer le dossier `.agents/skills` du dossier de travail : chaque sous-dossier y est une compétence.
2. Constater que chaque sous-dossier contient un fichier `SKILL.md` : le nom du dossier, son contenu, c'est tout.
3. Ouvrir l'onglet « Editor » (éditeur), dérouler l'arborescence : « .agents » puis « skills ».
   Le dossier des compétences est un dossier ordinaire, visible comme les autres.

### Écrire une compétence

1. Ouvrir l'onglet « Editor » et créer le dossier de la compétence dans `.agents/skills` — par exemple `.agents/skills/commit-message`.
2. Créer dedans un fichier nommé exactement `SKILL.md`.
3. Écrire un en-tête avec deux champs : « name », identique au nom du dossier qui contient le fichier, et « description », une seule ligne qui répond à la question « quand utiliser cette compétence ? ».
4. Écrire la procédure sous l'en-tête, en markdown ordinaire.
5. Enregistrer : le prochain message voit la compétence. Modifier le fichier, le prochain message voit la modification. Supprimer le dossier, la prochaine conversation n'a plus cette entrée.

Voici une compétence complète, à copier telle quelle dans `.agents/skills/commit-message/SKILL.md` :

```markdown
---
name: commit-message
description: How this project writes git commit messages. Use when committing, or when describing a change in words.
---

Subject line: imperative, under 50 characters, no trailing period.

Body: what changed and why, wrapped at 72 columns. Never list files the diff
already shows.
```

![L'arborescence « .agents / skills / commit-message » avec le fichier « SKILL.md » ouvert dans l'éditeur, en-tête et procédure.](../imgs/competences-editor-skill.png)

### Choisir où poser la compétence

1. Poser la compétence dans le dossier de travail (`.agents/skills` du workspace) quand elle concerne ce projet : elle voyage avec le dossier.
2. Poser-la dans le dossier utilisateur (`.agents/skills` du dossier personnel) quand elle sert dans tous les dossiers de travail : elle est alors disponible partout.
3. Soigner la description : c'est elle qui fait le travail. L'agent ne reçoit que le nom, la description et le chemin du fichier ; il n'ouvre le contenu que quand le sujet de la conversation correspond à la description.

### Vérifier que l'agent voit la compétence

1. Poser la question dans le WorkBench : « Liste les compétences que tu vois dans ce dossier de travail. »
2. Comparer la réponse au contenu du dossier `.agents/skills`.
3. Constater que le message suivant voit la compétence sans aucune manipulation : pas de réglage, pas de dialogue, aucun bouton.

![La réponse de l'agent : la compétence « commit-message » est listée avec son dossier et sa description.](../imgs/competences-agent-list.png)

### Réutiliser une collection existante

1. Les compétences suivent une convention ouverte, pas un format propriétaire : une collection installée pour un autre produit d'agent est souvent déjà un dossier de compétences valides.
2. L'application ne lit que le dossier `.agents/skills` : le pont se fait avec un lien symbolique qui pointe la collection existante vers ce chemin (un lien par emplacement voulu : dossier de travail, ou dossier utilisateur).
3. Un lien est suivi jusqu'à son aboutissant : c'est à l'endroit où il mène que la compétence compte, avec les règles de lecture de cet endroit.

## Bon à savoir

- Une compétence reste votre fichier : l'agent reçoit consigne de n'en créer, renommer, modifier ni supprimer aucune — l'écriture se fait dans l'éditeur, ou en copiant un dossier.
- Une compétence n'est proposée qu'à une conversation dont l'agent a un connecteur capable d'ouvrir un fichier ; un agent sans outils ne reçoit jamais la liste.
- Le dossier `.agents` peut être marqué « lecture seule » ou « masqué » dans la politique d'écriture du dossier de travail : « lecture seule » garde le savoir-faire lisible par l'agent sans le laisser le modifier — c'est le réglage recommandé ; « masqué » retire ce projet des conversations.

## Liens

- Précédent : [Le dépannage](../09-depannage.md)
- Suivant : [Les serveurs d'outils](11-serveurs-outils.md)
