"""French catalogue: the English reference sentences, in French."""

CATALOG: dict[str, str] = {
    # --- the workspace seam -------------------------------------------------
    "workspace.empty": "Le dossier de travail ne peut pas être vide",
    "workspace.not_absolute": "Le dossier de travail doit être un chemin absolu : {path}",
    "workspace.not_a_directory": "Le dossier de travail n'est pas un dossier existant : {path}",
    "workspace.denied": "Le dossier de travail est sur la liste refusée : {path}",
    # --- the folder picker's browse step ------------------------------------
    "browse.empty": "Le dossier de travail ne peut pas être vide",
    "browse.not_absolute": "Le dossier doit être un chemin absolu : {path}",
    "browse.is_a_file": "Le chemin est un fichier, pas un dossier : {path}",
    "browse.not_found": "Le dossier n'existe pas : {path}",
    "browse.denied": "Le dossier de travail est sur la liste refusée : {path}",
    "browse.unreadable": "Le dossier ne peut pas être lu : {error}",
    # --- the folder picker's create step ------------------------------------
    "mkdir.not_a_name": "Le nom du dossier doit être un nom simple, pas un chemin : {name}",
    "mkdir.hidden_name": "Le nom du dossier ne peut pas commencer par un point : {name}",
    "mkdir.exists": "Le dossier existe déjà : {name}",
    "mkdir.failed": "Le dossier ne peut pas être créé : {error}",
    # --- the servers and models catalogue ----------------------------------
    "models.empty_url": "Aucune URL de serveur fournie",
    "models.bad_scheme": "L'URL du serveur doit commencer par http:// ou https://",
    "models.fetch_failed": (
        "Impossible de récupérer les modèles depuis {url} : {error}"
    ),
    "servers.duplicate_name": (
        "nom : un serveur nommé {name!r} existe déjà — les noms de serveurs "
        "sont ce qui permet à la boîte de dialogue de les distinguer."
    ),
    "models.duplicate_name": (
        "nom : {server!r} possède déjà un modèle nommé {name!r} — un modèle "
        "est choisi depuis la liste de son propre serveur."
    ),
    "servers.row_missing": (
        "aucune ligne avec l'identifiant {id} — elle ne peut pas être {what} ; "
        "rechargez les serveurs."
    ),
    "models.server_missing": (
        "aucun serveur avec l'identifiant {id} — un modèle appartient à un "
        "serveur ; rechargez les serveurs."
    ),
    "models.row_missing": (
        "aucun modèle avec l'identifiant {id} — il ne peut pas être enregistré ; "
        "rechargez les serveurs."
    ),
    "models.none_configured": "Aucun modèle configuré (ENDPOINT)",
    # --- the agent's connection ---------------------------------------------
    "agents.unknown_mode": "Mode d'agent inconnu {mode!r}. Disponibles : {available}",
    "agents.no_model": (
        "L'agent {who} n'a aucun modèle à utiliser. Veuillez lui assigner un "
        "modèle dans la boîte de dialogue des modes d'agent."
    ),
    "agents.model_row_missing": (
        "L'agent {who} n'a aucun modèle à utiliser : le modèle qu'il désigne "
        "n'est pas dans le magasin de réglages de nojae à {path}. Veuillez "
        "assigner un modèle dans la boîte de dialogue des modes d'agent."
    ),
    "agents.server_row_missing": (
        "L'agent {who} n'a aucun modèle à utiliser : le modèle qu'il désigne "
        "({model!r}) appartient à un serveur absent du magasin de réglages de "
        "nojae à {path}."
    ),
    # --- the connector wizard ------------------------------------------------
    "wizard.unknown_mode": (
        "agentMode : mode d'agent inconnu {mode!r}. Disponibles : {available}"
    ),
    "wizard.unknown_family": (
        "family : famille d'assistant inconnue {family!r} — attendu l'une des "
        "{expected}"
    ),
    "wizard.unknown_entry": (
        "candidate : entrée du catalogue inconnue {entry!r} — {reason}"
    ),
    "wizard.reserved_id": (
        "candidate : l'identifiant {entry!r} appartient à l'application — "
        "Nojaé définit lui-même ce connecteur, choisissez un autre identifiant."
    ),
    # --- the agents dialog ----------------------------------------------------
    "agents.row_missing": (
        "aucun agent avec l'identifiant {id!r} — il ne peut pas être {what} ; "
        "rechargez les agents."
    ),
    "agents.duplicate_id": (
        "id : un agent avec l'identifiant {id!r} existe déjà — l'identifiant "
        "est dérivé du label, choisissez donc un autre label."
    ),
    "agents.duplicate_label": (
        "label : un agent nommé {label!r} existe déjà — l'identifiant est "
        "dérivé du label, cela entrerait donc en collision avec l'agent "
        "existant {id!r}."
    ),
    "agents.readonly_write": (
        "Impossible de modifier l'agent {id!r}. Cet agent appartient à nojae : "
        "ses champs ne peuvent être ni modifiés ni supprimés. Son modèle est "
        "la seule chose que vous puissiez régler."
    ),
    "agents.built_in_delete": (
        "Impossible de supprimer l'agent {id!r}. Cet agent appartient à nojae "
        "et ne peut pas être supprimé — vous pouvez le modifier à la place."
    ),
    # --- the settings store: the one sentence that names an unusable store -------
    "appdb.open_failed": (
        "le magasin de paramètres de nojae en {path} ne peut pas être ouvert ({error})."
    ),
    "appdb.use_failed": (
        "le magasin de paramètres de nojae en {path} ne peut pas être utilisé ({error})."
    ),
    "appdb.read_failed": (
        "le magasin de paramètres de nojae en {path} ne peut pas être lu ({error})."
    ),
    "appdb.write_failed": (
        "le magasin de paramètres de nojae en {path} n'a pas pu être écrit ({error})."
    ),
    "appdb.not_a_database": (
        "le magasin de paramètres de nojae en {path} n'est pas une base de "
        "données utilisable ({error})."
    ),
    "appdb.newer_schema": (
        "le magasin de paramètres de nojae en {path} a été écrit par une version "
        "plus récente de nojae (niveau de schéma {found}, cette application connaît "
        "{known}) ; rien n'a été lu ni modifié."
    ),
    "appdb.create_failed": (
        "le magasin de paramètres de nojae en {path} ne peut pas être créé ({error})."
    ),
    "appdb.open_for_write_failed": (
        "le magasin de paramètres de nojae en {path} n'a pas pu être ouvert en "
        "écriture ({error})."
    ),
    "appdb.no_upgrade_path": (
        "le magasin de paramètres de nojae en {path} est au niveau de schéma "
        "{level}, pour lequel cette application n'a aucune voie de mise à niveau "
        "(elle connaît {known}) ; rien n'a été modifié."
    ),
    "appdb.migrate_failed": (
        "le magasin de paramètres de nojae en {path} n'a pas pu passer du niveau "
        "de schéma {found} au niveau {known} ({error})."
    ),
    "appdb.seed_failed": (
        "le magasin de paramètres de nojae en {path} n'a pas pu être amorcé ({error})."
    ),
    # --- the planning store: workspace, documents, lots --------------------------
    "planning.workspace_unknown": (
        "Rien n'a encore été planifié dans {folder} : il n'y a donc rien à lister."
    ),
    "planning.status_unknown": (
        "status : statut de document inconnu {status!r} — attendu l'un de {expected}"
    ),
    "planning.documentation_unknown": (
        "Aucune documentation {what} dans {folder}. Disponibles : {available}"
    ),
    "planning.title_empty": "title : une documentation a besoin d'un titre",
    "planning.title_too_long": "title : plus long que la limite de {cap} caractères",
    "planning.body_too_large": (
        "content : {size} octets, au-delà de la limite de {cap} octets d'une "
        "documentation"
    ),
    "planning.title_taken": (
        "title : {folder} a déjà une documentation intitulée {title!r} — les "
        "titres adressent un document, celui-ci serait donc ambigu."
    ),
    "planning.task_unknown": "Aucune tâche {what} dans {folder}.",
    "planning.documentation_move_refused": (
        "Une documentation ne peut pas passer de {current} à {requested} ici."
    ),
    "planning.task_move_refused": (
        "Une tâche ne peut pas passer de {current} à {requested}."
    ),
    "planning.row_moved": (
        "{what} a changé pendant l'écriture ; rechargez et réessayez"
    ),
    "planning.remarks_too_large": (
        "la remarque porterait le total à {size} octets, au-delà de la limite de "
        "{cap} octets des remarques d'une tâche"
    ),
    "planning.history_too_large": (
        "le fil capturé fait {size} octets, au-delà de la limite de {cap} octets"
    ),
    "planning.history_unreadable": (
        "le fil de rédaction de {title} ne peut pas être lu ; il n'y a rien à"
        " en lire"
    ),
    # --- the Planner's archive write --------------------------------------------
    "planner.archive_missing": (
        "documentation : l'archivage a besoin de l'identifiant de la "
        "spécification"
    ),
    "planner.archive_connector_off": (
        "Le connecteur planner est désactivé pour cet espace de travail, donc rien"
        " n'a été archivé. Activez-le dans Paramètres pour archiver une "
        "spécification."
    ),
    "planner.archive_connector_unreachable": (
        "Le connecteur planner ne répond pas dans cet espace de travail, donc rien"
        " n'a été archivé."
    ),
    # --- the agents form: the core's rule, in the field's own words --------------
    "agents.id_problem": "l'identifiant doit être une chaîne non vide",
    "agents.label_problem": "le label ne peut pas être vide",
    "agents.persona_problem": "la persona est invalide",
    "agents.iteration_problem": "la limite de tours d'outils est invalide",
    # --- the prompt-helper bullets ----------------------------------------------
    "helpers.row_missing": (
        "aucune aide-mémoire avec l'identifiant {id} — elle ne peut pas être "
        "{what} ; rechargez les puces."
    ),
    # --- the refusal a store raises with no code to render ----------------------
    "refusal.unnamed": "La requête a été refusée",
    # --- the sign-in gate --------------------------------------------------------
    "auth.invalid_credentials": "Identifiants invalides",
    # --- the run's own restart verb ----------------------------------------------
    "restart.not_console_boot": (
        "Cette exécution n'a pas été démarrée avec la commande nojae : ses "
        "indicateurs ne peuvent pas être reportés. Redémarrez-la depuis votre "
        "console."
    ),
    # --- the MCP and LSP hubs --------------------------------------------------
    "hubs.ceiling": (
        "Trop d'espaces de travail sont ouverts à la fois : nojae en garde au "
        "plus {limit} actifs, et voici les actifs — {live}.{counted} Orientez "
        "un autre onglet vers un autre dossier, ou attendez qu'un espace "
        "inactif soit libéré."
    ),
    "hubs.chat_streaming": (
        "Impossible de {action} : {root} a une réponse de discussion en cours "
        "dans ce dossier"
    ),
    "hubs.mcp.unknown_connector": "Connecteurs MCP inconnus : {names}",
    "hubs.lsp.unknown_server": "Serveurs LSP inconnus : {names}",
    "hubs.lsp.no_log": "Aucun journal LSP disponible",
    # --- the batch lots ---------------------------------------------------------
    "batches.chat_busy": (
        "Impossible de démarrer une réponse de discussion : cet onglet a déjà "
        "une réponse en cours sur {root}"
    ),
    "batches.tab_streaming": (
        "Impossible de démarrer un lot en arrière-plan : cet onglet a une "
        "réponse de discussion en cours sur {root}"
    ),
    "batches.lot_busy": (
        "Impossible de démarrer un lot : {root} a déjà un lot en cours en "
        "mode {holder}"
    ),
    "batches.background_busy": (
        "Un lot est déjà en cours en arrière-plan sur cet espace de travail"
    ),
    "batches.needs_mcp_agent": (
        "Le mode lot a besoin que l'agent {label!r} ait des outils MCP — il "
        "n'en a aucun, une tâche ne pourrait donc ni modifier le projet ni se "
        "marquer terminée"
    ),
    "batches.needs_connectors": (
        "Le mode lot a besoin des connecteurs MCP {names} — activez-les "
        "(Paramètres -> MCP), cochez-les pour cette conversation, puis "
        "relancez"
    ),
    "batches.documentation_not_taskified": (
        "{title!r} est {status}, pas « taskified » : il n'y a donc aucun lot à "
        "lancer — demandez au Todo builder de transformer la spécification "
        "verrouillée en lot, puis lancez-le"
    ),
    "batches.lot_without_ready_task": (
        "{title!r} n'a plus aucune tâche « ready » à exécuter — remettez en "
        "« ready » les tâches à exécuter, ou demandez au Todo builder d'écrire "
        "un nouveau lot"
    ),
    "batches.documentation_missing": (
        "documentation : la lecture a besoin de l'identifiant de la "
        "documentation — choisissez un lot dans la liste"
    ),
    "batches.runner_missing": (
        "un lot de tâches s'exécute avec l'agent Task runner de nojae "
        "({mode!r}) et avec aucun autre, et cet agent est absent du magasin de "
        "paramètres"
    ),
    # --- the background lot's frozen pins ---------------------------------------
    "pins.connection": "L'agent {who} ne peut pas lancer de tour de tâche : {error}",
    # --- the tab's session header --------------------------------------------------
    "session.id_required": (
        "{header} : une requête doit nommer la session de l'onglet avec un "
        "UUID — lisez-en un avec GET /api/session"
    ),
    # --- the chat turn --------------------------------------------------------------
    "chat.no_reply": "Aucune réponse de discussion n'est en cours sur {root}",
    "chat.answer.none_pending": (
        "Aucune question n'attend de réponse sur {root}"
    ),
    "chat.answer.other_question": (
        "La question en attente sur {root} n'est pas celle que vous venez de "
        "répondre"
    ),
    "chat.answer.already_answered": (
        "La question en attente sur {root} a déjà reçu une réponse ou a été "
        "fermée"
    ),
    "prompt.empty_draft": (
        "Aucun message à améliorer : écrivez d'abord quelque chose"
    ),
    # --- the editor's file surface: the path locks ------------------------------------
    "editor.nul_byte": "Le chemin ne doit pas contenir d'octet NUL",
    "editor.qualified": (
        "Le chemin doit être relatif à l'espace de travail : {path!r} — "
        "{reason} (espace de travail {root})"
    ),
    "editor.qualified.unc": "c'est une racine de partage UNC",
    "editor.qualified.absolute": (
        "c'est un chemin absolu, enraciné dans la machine et non ici"
    ),
    "editor.qualified.drive": "il nomme un lecteur ({drive}), pas l'espace de travail",
    "editor.qualified.drive_relative": (
        "il nomme un lecteur ({drive}), pas l'espace de travail "
        "(un chemin relatif au lecteur)"
    ),
    "editor.home": (
        "Le chemin doit être relatif à l'espace de travail : {path} — un « ~ » "
        "en tête est un dossier personnel que l'espace de travail ne possède "
        "pas, et il n'est pas développé (espace de travail {root})"
    ),
    "editor.parent_traversal": "Le chemin ne doit pas contenir « .. » : {path}",
    "editor.outside": (
        "Le chemin est en dehors du dossier de travail : {path} "
        "(espace de travail {root})"
    ),
    "editor.policy_denied": "Le dossier de travail est sur la liste refusée : {path}",
    # --- the editor's file surface: the policy refusals --------------------------------
    "editor.policy_refusal": "Refusé par {level} : {pattern} ({mode}){tail}",
    "editor.policy_refusal.subtree": (
        "Refusé par {level} : {pattern} ({mode}) — {tail} — dans {folder}"
    ),
    "editor.policy.level.app": "les règles propres de nojae pour cet espace de travail",
    "editor.policy.level.workspace": "la règle de l'espace de travail",
    "editor.policy.mode.read_write": "lecture-écriture",
    "editor.policy.mode.read_only": "lecture seule",
    "editor.policy.mode.hidden": "caché",
    "editor.policy.tail.ro": "rien en dessous ne peut être modifié",
    "editor.policy.file_blocked": (
        "La règle de l'espace de travail n'a pas chargé : rien ne peut être "
        "modifié dans cet espace de travail tant qu'elle ne charge pas : "
        "{detail}"
    ),
    # --- the editor's file surface: the tree and the paths ------------------------------
    "editor.path_is_a_file": "Le chemin est un fichier, pas un dossier : {path}",
    "editor.no_such_directory": "Le dossier n'existe pas : {path}",
    "editor.path_does_not_exist": "Le chemin n'existe pas : {path}",
    "editor.path_is_a_directory": "Le chemin est un dossier, pas un fichier : {path}",
    "editor.path_not_a_regular_file": "Le chemin n'est pas un fichier ordinaire : {path}",
    "editor.file_cap": (
        "Le fichier fait {size} octets, au-dessus de la limite de "
        "{cap} octets que l'éditeur charge"
    ),
    "editor.file_unreadable": "Le fichier ne peut pas être lu : {error}",
    "editor.image_extension": (
        "Extension d'image non desservie : {path} — cette route ne sert que "
        "des fichiers image web"
    ),
    "editor.image_cap": (
        "L'image fait {size} octets, au-dessus de la limite image de "
        "{cap} octets"
    ),
    "editor.buffer_cap": (
        "Le tampon fait {size} octets, au-dessus de la limite de "
        "{cap} octets que l'éditeur écrit"
    ),
    "editor.save_conflict": (
        "{path} a changé sur le disque depuis sa lecture "
        "(disque {disk}, tampon {buffer})"
    ),
    "editor.name_needs_workspace": (
        "Un nouveau fichier ou dossier doit porter un nom dans l'espace de travail"
    ),
    "editor.parent_is_a_file": "Le chemin parent est un fichier, pas un dossier : {path}",
    "editor.parent_missing": "Le dossier parent n'existe pas : {path}",
    "editor.create_permission": "Impossible de créer {path} : {error}",
    "editor.rename_root": "Le dossier de travail lui-même ne peut pas être renommé",
    "editor.rename_symlink": (
        "Le chemin est un lien symbolique, pas un fichier à renommer : {path} "
        "(sa cible peut être en dehors du dossier de travail, et renommer le "
        "lien le déplacerait sans déplacer ce qu'il désigne)"
    ),
    "editor.rename_same_path": "La source et la cible sont le même chemin",
    "editor.move_into_itself": (
        "Impossible de déplacer {frm} dans lui-même : {to} est en dessous"
    ),
    "editor.path_exists": (
        "{path} existe déjà ({kind}), et une création ne le remplace jamais"
    ),
    "editor.exists_kind.dir": "un dossier",
    "editor.exists_kind.file": "un fichier",
    "editor.move_cross_device": (
        "Impossible de déplacer {frm} vers {to} : ils sont sur des systèmes "
        "de fichiers différents, et une copie puis une suppression ne serait "
        "pas atomique"
    ),
    "editor.move_needs_files": "Un déplacement exige au moins un fichier",
    "editor.move_cap": (
        "Un déplacement nomme au plus {cap} fichiers à la fois, et celui-ci "
        "en nomme {count}"
    ),
    "editor.move_root": "Le dossier de travail lui-même ne peut pas être déplacé",
    "editor.move_folder_source": (
        "Le chemin est un dossier, pas un fichier à déplacer : {path} (un lot "
        "déplace des fichiers vers un dossier ; déplacer un arbre entier, c'est "
        "ce que fait Renommer)"
    ),
    "editor.move_symlink": (
        "Le chemin est un lien symbolique, pas un fichier à renommer : {path} "
        "(sa cible peut être en dehors du dossier de travail, et renommer le "
        "lien le déplacerait sans déplacer ce qu'il désigne)"
    ),
    "editor.move_two_to_one": (
        "Deux fichiers déplacés atterriraient sur le même nom : {first} et "
        "{second} tous deux vers {to}"
    ),
    "editor.delete_root": "Le dossier de travail lui-même ne peut pas être supprimé",
    "editor.delete_symlink": (
        "Le chemin est un lien symbolique, pas un fichier à supprimer : {path} "
        "(sa cible peut être en dehors du dossier de travail, et déplacer le "
        "lien vers la corbeille le casserait)"
    ),
    "editor.subtree_uncheckable": (
        "Impossible de vérifier l'arborescence sous {folder} : {path}"
    ),
    "editor.subtree_outside": (
        "Le chemin est en dehors du dossier de travail : {path} (un lien sous "
        "{folder}) — aucune règle ne peut le garantir"
    ),
    # --- the workspace search -----------------------------------------------------------
    "search.empty_query": "La recherche ne peut pas être vide",
    # --- the editor's git queries ---------------------------------------------------------
    "editor.git.unavailable": (
        "git n'est pas disponible, l'état des fichiers ne peut pas être signalé"
    ),
    "editor.git.timed_out": "git a expiré après {seconds} s",
    "editor.git.status_failed": "git status a échoué : {error}",
    "editor.git.not_a_repository": "Le dossier de travail n'est pas un dépôt git",
    # --- the terminal ---------------------------------------------------------------------
    "terminal.no_hub": "Terminal indisponible",
    "terminal.origin_refused": "Origine refusée : {origin}",
    "terminal.no_driver": (
        "Le terminal n'a aucun pilote de pseudo-console disponible "
        "(sous Windows : installez l'extra « windows », pywinpty)"
    ),
    "terminal.capacity": "Trop de sessions de terminal (limite {cap})",
    "terminal.session_cap": (
        "Trop de sessions de terminal ({count} sur {cap}) ; fermez-en une "
        "avant d'en ouvrir une autre"
    ),
    "terminal.spawn_failed": "Impossible de démarrer le shell",
    "terminal.configured_shell": (
        "le shell configuré n'est pas utilisable sous Windows : "
        "{key}='{value}' {why}. Réglez-le sur un chemin Windows complet (un "
        "chemin qualifié par un lecteur tel que "
        "C:\\Program Files\\Git\\bin\\bash.exe), ou laissez-le vide pour "
        "utiliser Git Bash."
    ),
    "terminal.no_shell": (
        "le terminal n'a trouvé aucun shell à lancer : {key} n'est pas "
        "défini, `git` n'était pas dans le PATH, aucun des candidats "
        "d'installation Git ({searched}) ne porte usr\\bin\\ls.exe, et "
        "{override} ne nomme aucune installation utilisable. Ce pane lance "
        "Git Bash ; installez Git pour Windows, pointez {override} vers sa "
        "racine d'installation, ou réglez {key} sur un chemin de shell "
        "qualifié par un lecteur. cmd.exe et pwsh/powershell ne sont pas "
        "lancés ici."
    ),
}