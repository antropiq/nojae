# L'accès réseau

> Chapitre avancé : ce bloc suppose que le parcours courant a été lu (voir l'[accueil](../README.md)).

## À quoi ça sert

Nojaé tourne sur une machine du réseau privé ; d'autres appareils du même réseau peuvent l'utiliser depuis leur navigateur.
Côté utilisateur, rien ne se configure : on ouvre l'adresse de l'application et on travaille normalement.
Le reste — l'adresse servie par la machine, le chiffrement — est réglé par la personne qui administre l'installation.

## Comment faire

### Ouvrir Nojaé depuis un autre appareil

1. Demander à l'administrateur de l'installation l'adresse de l'application : il n'y a qu'une seule chose à faire.
2. Ouvrir cette adresse dans le navigateur de l'appareil — ordinateur, tablette ou téléphone.
3. Attendre que l'indicateur en haut à droite affiche « Connected » (connecté) : l'appareil travaille alors sur le dossier de travail qu'il choisit, comme depuis la machine qui sert l'application (voir [le démarrage](../01-demarrage.md)).
4. Changer de dossier de travail si besoin, avec « Select another workspace... » (choisir un autre dossier de travail) : le dossier se choisit sur la machine qui sert l'application.

### Savoir ce que l'administrateur a réglé

1. Ouvrir le dialogue « Settings » (paramètres), onglet « BOOT FLAGS » (options de démarrage).
2. Lire la ligne « --host » (l'adresse servie par cette machine) : tant qu'elle vaut « 127.0.0.1 », l'application ne répond qu'à elle-même ; une adresse du réseau privé la rend joignable des autres appareils.
3. Lire la ligne « --https » : à « off », l'échange entre les appareils passe sans chiffrement — l'administrateur peut l'activer ; le détail technique est dans [docs/HTTPS.md](../../HTTPS.md).
4. Constater que rien de cet onglet n'est modifiable depuis le dialogue : il ne fait que lire les options avec lesquelles la machine a été démarrée.

![L'onglet « BOOT FLAGS » du dialogue « Settings » : les options de démarrage de la machine, dont « --host », « --port » et « --https ».](../imgs/reseau-boot-flags.png)

### Réagir aux avertissements du navigateur

1. Si l'installation sert les échanges en « https », le navigateur affiche un avertissement la première ouverture : le certificat est auto-signé, aucune autorité ne le cautionne. Chaque appareil n'accepte cet avertissement qu'une fois.
2. Accepter une fois pour toutes : l'échange est chiffré exactement comme avec un certificat payant.
3. Si l'indicateur affiche « Disconnected » (déconnecté) après l'ouverture, l'adresse est peut-être mal saisie ou l'application est éteinte : vérifier l'adresse auprès de l'administrateur, puis consulter [le dépannage](../09-depannage.md).

## Bon à savoir

- Chaque onglet pointe son propre dossier de travail : deux appareils, ou deux onglets, peuvent travailler sur deux dossiers en même temps sans se déranger.
- Sur une installation qui demande une connexion, un redémarrage de l'application par l'administrateur referme les sessions ouvertes : chaque onglet demande la connexion une fois de plus.
- L'échange chiffré (« https ») est une décision de l'administrateur ; l'utilisateur la constate dans l'onglet « BOOT FLAGS », il ne la change pas.

## Liens

- Précédent : [Les serveurs d'outils](11-serveurs-outils.md)
- Suivant : [Retour à l'accueil](../README.md)
