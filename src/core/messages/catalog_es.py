"""Spanish catalogue: the English reference sentences, in Spanish."""

CATALOG: dict[str, str] = {
    # --- the workspace seam -------------------------------------------------
    "workspace.empty": "El lugar de trabajo no puede estar vacío",
    "workspace.not_absolute": "El lugar de trabajo debe ser una ruta absoluta: {path}",
    "workspace.not_a_directory": "El lugar de trabajo no es un directorio existente: {path}",
    "workspace.denied": "El lugar de trabajo está en la lista denegada: {path}",
    # --- the folder picker's browse step ------------------------------------
    "browse.empty": "El lugar de trabajo no puede estar vacío",
    "browse.not_absolute": "La carpeta debe ser una ruta absoluta: {path}",
    "browse.is_a_file": "La ruta es un archivo, no un directorio: {path}",
    "browse.not_found": "El directorio no existe: {path}",
    "browse.denied": "El lugar de trabajo está en la lista denegada: {path}",
    "browse.unreadable": "El directorio no se puede leer: {error}",
    # --- the folder picker's create step ------------------------------------
    "mkdir.not_a_name": "El nombre de la carpeta debe ser un nombre simple, no una ruta: {name}",
    "mkdir.hidden_name": "El nombre de la carpeta no puede empezar por un punto: {name}",
    "mkdir.exists": "La carpeta ya existe: {name}",
    "mkdir.failed": "La carpeta no se puede crear: {error}",
    # --- the servers and models catalogue ----------------------------------
    "models.empty_url": "No se proporcionó ninguna URL de servidor",
    "models.bad_scheme": "La URL del servidor debe empezar por http:// o https://",
    "models.fetch_failed": "No se pudieron obtener los modelos de {url}: {error}",
    "servers.duplicate_name": (
        "nombre: ya existe un servidor llamado {name!r} — los nombres de "
        "servidor son como el diálogo los distingue."
    ),
    "models.duplicate_name": (
        "nombre: {server!r} ya tiene un modelo llamado {name!r} — un modelo "
        "se elige de la lista de su propio servidor."
    ),
    "servers.row_missing": (
        "ninguna fila con id {id} — no puede ser {what}; vuelve a leer los servidores."
    ),
    "models.server_missing": (
        "ningún servidor con id {id} — un modelo pertenece a uno; vuelve a leer los servidores."
    ),
    "models.row_missing": (
        "ningún modelo con id {id} — no se puede guardar; vuelve a leer los servidores."
    ),
    "models.none_configured": "Ningún modelo configurado (ENDPOINT)",
    # --- the agent's connection ---------------------------------------------
    "agents.unknown_mode": "Modo de agente desconocido {mode!r}. Disponibles: {available}",
    "agents.no_model": (
        "El agente {who} no tiene modelo con el que correr. Asigna un modelo "
        "en el diálogo de Modos de agente."
    ),
    "agents.model_row_missing": (
        "El agente {who} no tiene modelo con el que correr: el modelo que nombra "
        "no está en el almacén de ajustes de nojae en {path}. Asigna un modelo "
        "en el diálogo de Modos de agente."
    ),
    "agents.server_row_missing": (
        "El agente {who} no tiene modelo con el que correr: el modelo que nombra "
        "({model!r}) pertenece a un servidor que no está en el almacén de "
        "ajustes de nojae en {path}."
    ),
    # --- the connector wizard ------------------------------------------------
    "wizard.unknown_mode": (
        "agentMode: modo de agente desconocido {mode!r}. Disponibles: {available}"
    ),
    "wizard.unknown_family": (
        "family: familia de asistente desconocida {family!r} — se esperaba una "
        "de {expected}"
    ),
    "wizard.unknown_entry": (
        "candidate: entrada de catálogo desconocida {entry!r} — {reason}"
    ),
    "wizard.reserved_id": (
        "candidate: el id {entry!r} pertenece a la aplicación — Nojaé define "
        "ese conector él mismo, así que elige otro id."
    ),
    # --- the agents dialog ----------------------------------------------------
    "agents.row_missing": (
        "ningún agente con id {id!r} — no puede ser {what}; vuelve a leer los agentes."
    ),
    "agents.duplicate_id": (
        "id: ya existe un agente con el id {id!r} — el id se deriva "
        "de la etiqueta, así que elige otra etiqueta."
    ),
    "agents.duplicate_label": (
        "label: ya existe un agente etiquetado {label!r} — el id se deriva "
        "de la etiqueta, así que esto chocaría con el agente existente {id!r}."
    ),
    "agents.readonly_write": (
        "No se puede cambiar el agente {id!r}. Este agente es propio de nojae: "
        "sus campos no se pueden editar ni eliminar. Su modelo es lo único "
        "que puedes configurar."
    ),
    "agents.built_in_delete": (
        "No se puede eliminar el agente {id!r}. Este agente es uno de los "
        "propios de nojae y no se puede eliminar — puedes editarlo en su lugar."
    ),
    # --- the settings store: the one sentence that names an unusable store -------
    "appdb.open_failed": (
        "el almacén de ajustes de nojae en {path} no se puede abrir ({error})."
    ),
    "appdb.use_failed": (
        "el almacén de ajustes de nojae en {path} no se puede usar ({error})."
    ),
    "appdb.read_failed": (
        "el almacén de ajustes de nojae en {path} no se puede leer ({error})."
    ),
    "appdb.write_failed": (
        "el almacén de ajustes de nojae en {path} no se pudo escribir ({error})."
    ),
    "appdb.not_a_database": (
        "el almacén de ajustes de nojae en {path} no es una base de datos "
        "utilizable ({error})."
    ),
    "appdb.newer_schema": (
        "el almacén de ajustes de nojae en {path} fue escrito por una versión "
        "más reciente de nojae (nivel de esquema {found}, esta app conoce {known}); "
        "no se leyó ni cambió nada."
    ),
    "appdb.create_failed": (
        "el almacén de ajustes de nojae en {path} no se puede crear ({error})."
    ),
    "appdb.open_for_write_failed": (
        "el almacén de ajustes de nojae en {path} no se pudo abrir para "
        "escritura ({error})."
    ),
    "appdb.no_upgrade_path": (
        "el almacén de ajustes de nojae en {path} está en el nivel de esquema "
        "{level}, para el que esta app no tiene vía de actualización (conoce "
        "{known}); no se cambió nada."
    ),
    "appdb.migrate_failed": (
        "el almacén de ajustes de nojae en {path} no se pudo llevar del nivel de "
        "esquema {found} al nivel {known} ({error})."
    ),
    "appdb.seed_failed": (
        "el almacén de ajustes de nojae en {path} no se pudo inicializar ({error})."
    ),
    # --- the planning store: workspace, documents, lots --------------------------
    "planning.workspace_unknown": (
        "Todavía no se ha planificado nada en {folder}, así que no hay nada que listar."
    ),
    "planning.status_unknown": (
        "status: estado de documento desconocido {status!r} — se esperaba uno de "
        "{expected}"
    ),
    "planning.documentation_unknown": (
        "Ninguna documentación {what} en {folder}. Disponibles: {available}"
    ),
    "planning.title_empty": "title: una documentación necesita un título",
    "planning.title_too_long": "title: más largo que el límite de {cap} caracteres",
    "planning.body_too_large": (
        "content: {size} bytes, por encima del límite de {cap} bytes de una "
        "documentación"
    ),
    "planning.title_taken": (
        "title: {folder} ya tiene una documentación titulada {title!r} — los "
        "títulos son cómo se direcciona un documento, así que este sería ambiguo."
    ),
    "planning.task_unknown": "Ninguna tarea {what} en {folder}.",
    "planning.documentation_move_refused": (
        "Una documentación no puede pasar de {current} a {requested} aquí."
    ),
    "planning.task_move_refused": "Una tarea no puede pasar de {current} a {requested}.",
    "planning.row_moved": (
        "{what} cambió mientras se escribía; vuelve a leer e inténtalo de nuevo"
    ),
    "planning.remarks_too_large": (
        "la nota dejaría {size} bytes, por encima del límite de {cap} bytes de las "
        "notas de una tarea"
    ),
    "planning.history_too_large": (
        "el hilo capturado ocupa {size} bytes, por encima del límite de {cap} bytes"
    ),
    "planning.history_unreadable": (
        "el hilo de redacción de {title} no se puede leer, así que no hay nada"
        " que leer de él"
    ),
    # --- the Planner's archive write --------------------------------------------
    "planner.archive_missing": (
        "documentation: el archivado necesita el id de la especificación"
    ),
    "planner.archive_connector_off": (
        "El conector planner está desactivado en este espacio de trabajo, así que"
        " no se archivó nada. Actívalo en Ajustes para archivar una especificación."
    ),
    "planner.archive_connector_unreachable": (
        "El conector planner no responde en este espacio de trabajo, así que no se"
        " archivó nada."
    ),
    # --- the agents form: the core's rule, in the field's own words --------------
    "agents.id_problem": "el id debe ser una cadena no vacía",
    "agents.label_problem": "la etiqueta no puede estar vacía",
    "agents.persona_problem": "la persona no es válida",
    "agents.iteration_problem": "el límite de iteraciones de herramientas no es válido",
    # --- the prompt-helper bullets ----------------------------------------------
    "helpers.row_missing": (
        "ningún asistente de prompt con id {id} — no puede ser {what}; vuelve a "
        "leer las balas."
    ),
    # --- the refusal a store raises with no code to render ----------------------
    "refusal.unnamed": "La petición fue rechazada",
    # --- the sign-in gate --------------------------------------------------------
    "auth.invalid_credentials": "Credenciales no válidas",
    # --- the run's own restart verb ----------------------------------------------
    "restart.not_console_boot": (
        "Esta ejecución no se inició con el comando nojae, así que sus flags no "
        "pueden recuperarse. Reiníciala desde tu consola."
    ),
    # --- the MCP and LSP hubs --------------------------------------------------
    "hubs.ceiling": (
        "Demasiados espacios de trabajo abiertos a la vez: nojae mantiene vivos "
        "como máximo {limit}, y estos son los activos — {live}.{counted} Apunta "
        "otra pestaña fuera de uno de ellos, o espera a que se libere uno inactivo."
    ),
    "hubs.chat_streaming": (
        "No se puede {action}: {root} tiene una respuesta de chat en streaming"
    ),
    "hubs.mcp.unknown_connector": "Conectores MCP desconocidos: {names}",
    "hubs.lsp.unknown_server": "Servidores LSP desconocidos: {names}",
    "hubs.lsp.no_log": "Ningún log LSP disponible",
    # --- the batch lots ---------------------------------------------------------
    "batches.chat_busy": (
        "No se puede iniciar una respuesta de chat: esta pestaña ya tiene una "
        "respuesta de chat en streaming sobre {root}"
    ),
    "batches.tab_streaming": (
        "No se puede iniciar un lote en segundo plano: esta pestaña tiene una "
        "respuesta de chat en streaming sobre {root}"
    ),
    "batches.lot_busy": (
        "No se puede iniciar un lote de tareas: {root} ya tiene un lote de "
        "tareas corriendo en modo {holder}"
    ),
    "batches.background_busy": (
        "Ya hay un lote corriendo en segundo plano sobre este espacio de trabajo"
    ),
    "batches.needs_mcp_agent": (
        "El modo lote necesita que el agente {label!r} tenga herramientas MCP — "
        "no tiene ninguna, así que una tarea no podría editar el proyecto ni "
        "marcarse como terminada"
    ),
    "batches.needs_connectors": (
        "El modo lote necesita los conectores MCP {names} — activarlos "
        "(Ajustes -> MCP) y marcarlos para esta conversación, luego lanza "
        "de nuevo"
    ),
    "batches.documentation_not_taskified": (
        "{title!r} está en {status}, no «taskified», así que no tiene ningún "
        "lote que ejecutar — pide al Todo builder que convierta la "
        "especificación bloqueada en un lote, y lánzalo"
    ),
    "batches.lot_without_ready_task": (
        "{title!r} no tiene ninguna tarea «ready» que ejecutar — vuelve a poner "
        "en «ready» las tareas que quieras ejecutar, o pide al Todo builder que "
        "escriba un lote nuevo"
    ),
    "batches.documentation_missing": (
        "documentation: la lectura necesita el id de la documentación — elige "
        "un lote de la lista"
    ),
    "batches.runner_missing": (
        "un lote de tareas se ejecuta como el agente Task runner propio de nojae "
        "({mode!r}) y como ningún otro, y ese agente no está en el almacén de "
        "ajustes"
    ),
    # --- the background lot's frozen pins ---------------------------------------
    "pins.connection": "El agente {who} no puede ejecutar un turno de tarea: {error}",
    # --- the tab's session header --------------------------------------------------
    "session.id_required": (
        "{header}: una petición debe nombrar la sesión de la pestaña como un "
        "UUID — lee uno de GET /api/session"
    ),
    # --- the chat turn --------------------------------------------------------------
    "chat.no_reply": "Ninguna respuesta de chat está en streaming sobre {root}",
    "chat.answer.none_pending": "Ninguna pregunta espera una respuesta sobre {root}",
    "chat.answer.other_question": (
        "La pregunta en espera sobre {root} no es la que acaba de responder"
    ),
    "chat.answer.already_answered": (
        "La pregunta en espera sobre {root} ya fue respondida o descartada"
    ),
    "prompt.empty_draft": (
        "No hay ningún mensaje que mejorar: escriba algo primero"
    ),
    # --- the editor's file surface: the path locks ------------------------------------
    "editor.nul_byte": "La ruta no debe contener un byte NUL",
    "editor.qualified": (
        "La ruta debe ser relativa al espacio de trabajo: {path!r} — {reason} "
        "(espacio de trabajo {root})"
    ),
    "editor.qualified.unc": "es una raíz de recurso UNC",
    "editor.qualified.absolute": (
        "es una ruta absoluta, enraizada en la máquina y no aquí"
    ),
    "editor.qualified.drive": "nombra una unidad ({drive}), no el espacio de trabajo",
    "editor.qualified.drive_relative": (
        "nombra una unidad ({drive}), no el espacio de trabajo "
        "(una ruta relativa a una unidad)"
    ),
    "editor.home": (
        "La ruta debe ser relativa al espacio de trabajo: {path} — un '~' "
        "inicial es un directorio personal que el espacio de trabajo no posee, "
        "y no se expande (espacio de trabajo {root})"
    ),
    "editor.parent_traversal": "La ruta no debe contener '..': {path}",
    "editor.outside": (
        "La ruta está fuera del lugar de trabajo: {path} (espacio de trabajo {root})"
    ),
    "editor.policy_denied": "El lugar de trabajo está en la lista denegada: {path}",
    # --- the editor's file surface: the policy refusals --------------------------------
    "editor.policy_refusal": (
        "Rechazado por {level}: {pattern} ({mode}){tail}"
    ),
    "editor.policy_refusal.subtree": (
        "Rechazado por {level}: {pattern} ({mode}) — {tail} — dentro de {folder}"
    ),
    "editor.policy.level.app": "las reglas propias de nojae para este espacio de trabajo",
    "editor.policy.level.workspace": "la regla del espacio de trabajo",
    "editor.policy.mode.read_write": "lectura-escritura",
    "editor.policy.mode.read_only": "solo lectura",
    "editor.policy.mode.hidden": "oculto",
    "editor.policy.tail.ro": "nada bajo él puede cambiar",
    "editor.policy.file_blocked": (
        "La regla del espacio de trabajo no cargó, así que nada en este espacio "
        "de trabajo puede cambiar hasta que cargue: {detail}"
    ),
    # --- the editor's file surface: the tree and the paths ------------------------------
    "editor.path_is_a_file": "La ruta es un archivo, no un directorio: {path}",
    "editor.no_such_directory": "El directorio no existe: {path}",
    "editor.path_does_not_exist": "La ruta no existe: {path}",
    "editor.path_is_a_directory": "La ruta es un directorio, no un archivo: {path}",
    "editor.path_not_a_regular_file": "La ruta no es un archivo regular: {path}",
    "editor.file_cap": (
        "El archivo tiene {size} bytes, sobre el límite de {cap} bytes que carga el editor"
    ),
    "editor.file_unreadable": "El archivo no se puede leer: {error}",
    "editor.image_extension": (
        "Extensión de imagen no servible: {path} — esta ruta solo sirve "
        "archivos de imagen web"
    ),
    "editor.image_cap": (
        "La imagen tiene {size} bytes, sobre el límite de {cap} bytes de imagen"
    ),
    "editor.buffer_cap": (
        "El buffer tiene {size} bytes, sobre el límite de {cap} bytes que escribe el editor"
    ),
    "editor.save_conflict": (
        "{path} cambió en disco desde que se leyó "
        "(disco {disk}, buffer {buffer})"
    ),
    "editor.name_needs_workspace": (
        "Un archivo o carpeta nueva necesita un nombre dentro del espacio de trabajo"
    ),
    "editor.parent_is_a_file": "La ruta padre es un archivo, no una carpeta: {path}",
    "editor.parent_missing": "La carpeta padre no existe: {path}",
    "editor.create_permission": "No se puede crear {path}: {error}",
    "editor.rename_root": "El lugar de trabajo mismo no se puede renombrar",
    "editor.rename_symlink": (
        "La ruta es un enlace simbólico, no un archivo que renombrar: {path} "
        "(su destino puede estar fuera del lugar de trabajo, y renombrar el "
        "enlace lo movería sin mover lo que señala)"
    ),
    "editor.rename_same_path": "El origen y el destino son la misma ruta",
    "editor.move_into_itself": (
        "No se puede mover {frm} dentro de sí mismo: {to} está bajo él"
    ),
    "editor.path_exists": (
        "{path} ya existe ({kind}), y una creación nunca lo reemplaza"
    ),
    "editor.exists_kind.dir": "una carpeta",
    "editor.exists_kind.file": "un archivo",
    "editor.move_cross_device": (
        "No se puede mover {frm} a {to}: están en sistemas de archivos "
        "distintos, y una copia-luego-borrado no sería atómica"
    ),
    "editor.move_needs_files": "Un movimiento necesita al menos un archivo",
    "editor.move_cap": (
        "Un movimiento nombra como máximo {cap} archivos a la vez, y este nombra {count}"
    ),
    "editor.move_root": "El lugar de trabajo mismo no se puede mover",
    "editor.move_folder_source": (
        "La ruta es una carpeta, no un archivo que mover: {path} (un lote mueve "
        "archivos hacia una carpeta; mover un árbol entero es lo que hace Renombrar)"
    ),
    "editor.move_symlink": (
        "La ruta es un enlace simbólico, no un archivo que renombrar: {path} "
        "(su destino puede estar fuera del lugar de trabajo, y renombrar el "
        "enlace lo movería sin mover lo que señala)"
    ),
    "editor.move_two_to_one": (
        "Dos archivos movidos caerían en el mismo nombre: {first} y {second} "
        "ambos a {to}"
    ),
    "editor.delete_root": "El lugar de trabajo mismo no se puede eliminar",
    "editor.delete_symlink": (
        "La ruta es un enlace simbólico, no un archivo que eliminar: {path} "
        "(su destino puede estar fuera del lugar de trabajo, y mover el enlace "
        "a la papelera lo rompería)"
    ),
    "editor.subtree_uncheckable": (
        "No se puede comprobar el subárbol bajo {folder}: {path}"
    ),
    "editor.subtree_outside": (
        "La ruta está fuera del lugar de trabajo: {path} (un enlace bajo "
        "{folder}) — ninguna política puede avalarlo"
    ),
    # --- the workspace search -----------------------------------------------------------
    "search.empty_query": "La consulta de búsqueda no puede estar vacía",
    # --- the editor's git queries ---------------------------------------------------------
    "editor.git.unavailable": (
        "git no está disponible, así que el estado de los archivos no se puede informar"
    ),
    "editor.git.timed_out": "git agotó el tiempo de espera tras {seconds}s",
    "editor.git.status_failed": "git status falló: {error}",
    "editor.git.not_a_repository": "El lugar de trabajo no es un repositorio git",
    # --- the terminal ---------------------------------------------------------------------
    "terminal.no_hub": "Terminal no disponible",
    "terminal.origin_refused": "Origen rechazado: {origin}",
    "terminal.no_driver": (
        "El terminal no tiene ningún controlador de consola pseudo disponible "
        "(en Windows: instala el extra 'windows', pywinpty)"
    ),
    "terminal.capacity": "Demasiadas sesiones de terminal (límite {cap})",
    "terminal.session_cap": (
        "Demasiadas sesiones de terminal ({count} de {cap}); cierra una antes "
        "de abrir otra"
    ),
    "terminal.spawn_failed": "No se pudo iniciar la shell",
    "terminal.configured_shell": (
        "la shell configurada no es utilizable en Windows: "
        "{key}='{value}' {why}. Fíjala a una ruta Windows completa (una "
        "cualificada por unidad, como C:\\Program Files\\Git\\bin\\bash.exe), "
        "o déjala sin fijar para usar Git Bash."
    ),
    "terminal.no_shell": (
        "el terminal no encontró ninguna shell que ejecutar: {key} no está "
        "fijado, `git` no estaba en el PATH, ninguno de los candidatos de "
        "instalación de Git ({searched}) lleva usr\\bin\\ls.exe, y {override} "
        "no nombra ninguna instalación utilizable. Este panel ejecuta Git Bash; "
        "instala Git para Windows, apunta {override} a su raíz de instalación, "
        "o fija {key} a una ruta de shell cualificada por unidad. cmd.exe y "
        "pwsh/powershell no se inician aquí."
    ),
}
