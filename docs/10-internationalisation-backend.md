# 10 — Internationalisation des messages du backend

## Pourquoi

L'interface est déjà internationale : l'utilisateur choisit sa langue
(français, allemand, anglais) dans les paramètres, et tout le frontend est
traduit. En revanche, les messages d'erreur que le **backend** renvoie sont
écrits en anglais, en dur, dans les routes.

Résultat : un utilisateur qui navigue une interface en français peut se retrouver
face à « Server URL must start with http:// or https:// » au milieu d'un
formulaire de configuration. Sur les parcours sensibles — configuration des
serveurs, wizard de connexion, refus du workspace — l'expérience est cassée,
d'autant plus pour un utilisateur non technique qui bute sur un refus qu'il ne
comprend pas.

Ces messages comptent une cinquantaine de phrases, toutes statiques, réparties
sur les routes (serveurs, agents, workspace, hubs MCP/LSP, sessions, édition).

## Périmètre

### Ce qui est traduit

Tout message d'erreur **écrit par le backend lui-même** et susceptible d'être
affiché à l'utilisateur, c'est-à-dire les refus explicites levés par les routes
(erreur HTTP 4xx avec un texte descriptif). Exemples :

- refus du workspace (chemin manquant, chemin hors du dossier autorisé) ;
- validation des serveurs et des modèles (URL invalide, échec de connexion) ;
- refus liés aux agents et aux hubs d'outils ;
- refus liés à l'édition de fichiers et au terminal.

### Ce qui n'est PAS traduit

- **Les erreurs techniques automatiques (HTTP 422)** : quand le corps d'une
  requête est invalide, le framework génère le message de validation, sans
  passer par le code de l'application. Ce sont des messages de diagnostic, pas
  des messages d'usage : un formulaire frontend valide toujours son contenu
  avant d'envoyer, donc l'utilisateur normal ne les rencontre jamais. Leur
  place est dans les **logs**, pas dans l'interface. Ils sont exclus du
  périmètre, sans personnalisation ni catalogue.
- **Les personas d'agents et les prompts système** : ce sont des instructions
  adressées au modèle, pas à l'humain. Ils restent dans leur langue
  d'origine quel que soit la langue de l'interface.
- **Le contenu généré par le modèle** (réponses, raisonnement) : hors périmètre,
  il dépend du modèle.
- **Les codes d'état et identifiants** (noms de champs, codes internes) : ils ne
  sont jamais traduits, même s'ils apparaissent dans un message.

## Comportement attendu

### 1. Le frontend indique sa langue

Chaque requête au backend transporte la langue active de l'interface, via un
**en-tête HTTP standard** (`Accept-Language`), en suivant le même mécanisme que
les autres en-têtes déjà envoyés (clé d'API du modèle, etc.). Le backend ne
stocke pas la langue : elle accompagne chaque requête, comme les préférences
envoyées par le navigateur.

**Limite assumée — le terminal.** Le socket du terminal ne porte **pas** la
langue : une poignée de main WebSocket ne peut porter aucun en-tête qu'un
navigateur puisse être amené à envoyer, et l'en-tête ajouté par le client fait
échouer l'upgrade (le shell et le panneau compris). Ses refus — dossier refusé,
pilote absent, capacité atteinte — sont donc rendus en **anglais**, seule langue
de référence. Tous les autres surfaces, requêtes comprises, suivent la langue
de l'interface.

### 2. Le backend choisit la langue de la réponse

- Si la langue demandée est prise en charge par le backend, les messages
  d'erreur sont rendus dans cette langue.
- Sinon, **repli systématique sur l'anglais**, exactement comme le frontend.
- Une réponse partiellement traduite ne doit jamais arriver à l'utilisateur :
  si une phrase manque dans la langue demandée, c'est la version anglaise qui
  sert.

### 3. Les messages deviennent des codes + des paramètres

Aujourd'hui, une erreur est une phrase complète assemblée à la volée dans la
route. Le backend adopte le même principe que le frontend :

- chaque erreur est identifiée par un **code de message stable** (une clé) ;
- les valeurs variables (un nom de champ, une URL, un chemin) sont des
  **paramètres** interpolés dans la phrase traduite ;
- la phrase finale est assemblée dans la langue choisie.

La règle de design déjà en vigueur dans le code est préservée : **une même
erreur est toujours décrite avec les mêmes mots**, où qu'elle se produise
(les routes partagent les mêmes erreurs métier). Le catalogue rend cette règle
encore plus stricte : deux routes ne peuvent pas décrire la même erreur avec
des formulations différentes, car elles référencent la même clé.

### 4. Un catalogue par langue, au même titre que le frontend

Le backend possède un catalogue de phrases par langue, dans l'esprit de celui
du frontend :

- un catalogue par langue prise en charge (anglais de référence, français,
  allemand au départ) ;
- ajouter une langue = ajouter un fichier de catalogue et une ligne
  d'enregistrement, sans toucher aux routes ;
- **repli vers l'anglais garanti** pour toute clé absente ;
- les phrases du catalogue sont courtes et fonctionnelles : elles disent à
  l'utilisateur ce qui a été refusé et, quand c'est utile, quoi corriger.

## Critères d'acceptation

1. Un utilisateur dont l'interface est en français reçoit les refus du backend
   en français.
2. Un utilisateur dans une langue non couverte par le backend reçoit les refus
   en anglais, jamais une phrase à moitié traduite ni un code interne brut.
3. Une erreur métier identique se produit dans deux routes différentes : le
   texte affiché est exactement le même.
4. Le changement de langue dans les paramètres du frontend est pris en compte
   immédiatement, sans redémarrage du backend ni de l'application.
5. Aucun message du catalogue ne régresse en anglais de façon silencieuse en
   production : une clé manquante dans la langue active retombe sur l'anglais
   et c'est le seul repli possible.
6. Les personas, prompts système et contenu du modèle ne sont jamais affectés
   par la langue de l'interface.
7. Les erreurs 422 du framework ne sont pas traduites et restent consignées
   dans les logs.

## Ordre de déclinaison proposé

Pour garder des lots de tâches petits et testables indépendamment :

1. **Socle** : mécanisme du catalogue côté backend (clés, paramètres,
   repli anglais), lecture de la langue depuis l'en-tête, migration des
   messages les plus visibles — **workspace** et **connexion/servers**, qui
   sont les parcours où l'utilisateur non technique bute en premier.
2. **Lot agents & hubs** : refus liés aux agents, aux hubs MCP et LSP.
3. **Lot édition & sessions** : refus liés à l'édition de fichiers, au
   terminal et aux sessions.
4. **Vérification croisée** : contrôle que toutes les routes lèvent bien des
   messages référencés dans un catalogue, et qu'aucune phrase en anglais dur
   ne subsiste dans les refus affichés à l'utilisateur.

## Hors périmètre (rappel)

- Traduction des erreurs 422 Pydantic (exclues par décision : logs uniquement).
- Traduction des personas, prompts et conventions de batch.
- Détection automatique de la langue du système : le frontend résout déjà la
  langue au démarrage (préférence stockée, sinon langues du navigateur) ; le
  backend se contente de lire ce que le frontend lui envoie.