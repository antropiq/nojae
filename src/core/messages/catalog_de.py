"""German catalogue: the English reference sentences, in German."""

CATALOG: dict[str, str] = {
    # --- the workspace seam -------------------------------------------------
    "workspace.empty": "Der Arbeitsordner darf nicht leer sein",
    "workspace.not_absolute": "Der Arbeitsordner muss ein absoluter Pfad sein: {path}",
    "workspace.not_a_directory": "Der Arbeitsordner ist kein existierendes Verzeichnis: {path}",
    "workspace.denied": "Der Arbeitsordner steht auf der Ausschlussliste: {path}",
    # --- the folder picker's browse step ------------------------------------
    "browse.empty": "Der Arbeitsordner darf nicht leer sein",
    "browse.not_absolute": "Der Ordner muss ein absoluter Pfad sein: {path}",
    "browse.is_a_file": "Der Pfad ist eine Datei, kein Verzeichnis: {path}",
    "browse.not_found": "Das Verzeichnis existiert nicht: {path}",
    "browse.denied": "Der Arbeitsordner steht auf der Ausschlussliste: {path}",
    "browse.unreadable": "Das Verzeichnis kann nicht gelesen werden: {error}",
    # --- the folder picker's create step ------------------------------------
    "mkdir.not_a_name": "Der Ordnername muss ein einzelner Name sein, kein Pfad: {name}",
    "mkdir.hidden_name": "Der Ordnername darf nicht mit einem Punkt beginnen: {name}",
    "mkdir.exists": "Der Ordner existiert bereits: {name}",
    "mkdir.failed": "Der Ordner kann nicht erstellt werden: {error}",
    # --- the servers and models catalogue ----------------------------------
    "models.empty_url": "Keine Server-URL angegeben",
    "models.bad_scheme": "Die Server-URL muss mit http:// oder https:// beginnen",
    "models.fetch_failed": "Modelle konnten nicht von {url} abgerufen werden: {error}",
    "servers.duplicate_name": (
        "name: ein Server namens {name!r} existiert bereits — über die "
        "Namen unterscheiden der Dialog die Server."
    ),
    "models.duplicate_name": (
        "name: {server!r} hat bereits ein Modell namens {name!r} — ein Modell "
        "wird aus der Liste seines eigenen Servers gewählt."
    ),
    "servers.row_missing": (
        "keine Zeile mit der ID {id} — sie kann nicht {what} werden; laden "
        "Sie die Server neu."
    ),
    "models.server_missing": (
        "kein Server mit der ID {id} — ein Modell gehört zu einem; laden Sie "
        "die Server neu."
    ),
    "models.row_missing": (
        "kein Modell mit der ID {id} — es kann nicht gespeichert werden; laden "
        "Sie die Server neu."
    ),
    "models.none_configured": "Keine Modelle konfiguriert (ENDPOINT)",
    # --- the agent's connection ---------------------------------------------
    "agents.unknown_mode": "Unbekannter Agentenmodus {mode!r}. Verfügbar: {available}",
    "agents.no_model": (
        "Der Agent {who} hat kein Modell zur Ausführung. Bitte weisen Sie im "
        "Dialog für Agentenmodi ein Modell zu."
    ),
    "agents.model_row_missing": (
        "Der Agent {who} hat kein Modell zur Ausführung: das benannte Modell "
        "befindet sich nicht in nojaes Einstellungsdatenbank unter {path}. "
        "Bitte weisen Sie im Dialog für Agentenmodi ein Modell zu."
    ),
    "agents.server_row_missing": (
        "Der Agent {who} hat kein Modell zur Ausführung: das benannte Modell "
        "({model!r}) gehört zu einem Server, der nicht in nojaes "
        "Einstellungsdatenbank unter {path} liegt."
    ),
    # --- the connector wizard ------------------------------------------------
    "wizard.unknown_mode": (
        "agentMode: unbekannter Agentenmodus {mode!r}. Verfügbar: {available}"
    ),
    "wizard.unknown_family": (
        "family: unbekannte Assistentenfamilie {family!r} — erwartet wurde "
        "eine von {expected}"
    ),
    "wizard.unknown_entry": (
        "candidate: unbekannter Katalogeintrag {entry!r} — {reason}"
    ),
    "wizard.reserved_id": (
        "candidate: die ID {entry!r} gehört zur Anwendung — Nojaé definiert "
        "diesen Konnektor selbst, wählen Sie eine andere ID."
    ),
    # --- the agents dialog ----------------------------------------------------
    "agents.row_missing": (
        "kein Agent mit der ID {id!r} — er kann nicht {what} werden; laden "
        "Sie die Agenten neu."
    ),
    "agents.duplicate_id": (
        "id: ein Agent mit der ID {id!r} existiert bereits — die ID wird aus "
        "dem Label abgeleitet, wählen Sie also ein anderes Label."
    ),
    "agents.duplicate_label": (
        "label: ein Agent namens {label!r} existiert bereits — die ID wird "
        "aus dem Label abgeleitet, das würde mit dem bestehenden Agenten "
        "{id!r} kollidieren."
    ),
    "agents.readonly_write": (
        "Der Agent {id!r} kann nicht geändert werden. Dieser Agent gehört zu "
        "nojae: seine Felder können weder bearbeitet noch gelöscht werden. "
        "Sein Modell ist das Einzige, das Sie setzen können."
    ),
    "agents.built_in_delete": (
        "Der Agent {id!r} kann nicht gelöscht werden. Dieser Agent gehört zu "
        "nojae und kann nicht gelöscht werden — Sie können ihn stattdessen "
        "bearbeiten."
    ),
    # --- the settings store: the one sentence that names an unusable store -------
    "appdb.open_failed": (
        "nojaes Einstellungsstore unter {path} kann nicht geöffnet werden ({error})."
    ),
    "appdb.use_failed": (
        "nojaes Einstellungsstore unter {path} kann nicht verwendet werden ({error})."
    ),
    "appdb.read_failed": (
        "nojaes Einstellungsstore unter {path} kann nicht gelesen werden ({error})."
    ),
    "appdb.write_failed": (
        "nojaes Einstellungsstore unter {path} konnte nicht geschrieben werden ({error})."
    ),
    "appdb.not_a_database": (
        "nojaes Einstellungsstore unter {path} ist keine benutzbare Datenbank ({error})."
    ),
    "appdb.newer_schema": (
        "nojaes Einstellungsstore unter {path} wurde von einer neueren Version "
        "von nojae geschrieben (Schemastufe {found}, diese App kennt {known}); "
        "es wurde nichts gelesen oder geändert."
    ),
    "appdb.create_failed": (
        "nojaes Einstellungsstore unter {path} kann nicht erstellt werden ({error})."
    ),
    "appdb.open_for_write_failed": (
        "nojaes Einstellungsstore unter {path} konnte nicht zum Schreiben "
        "geöffnet werden ({error})."
    ),
    "appdb.no_upgrade_path": (
        "nojaes Einstellungsstore unter {path} befindet sich auf Schemastufe "
        "{level}, für die diese App keinen Upgrade-Pfad hat (sie kennt {known}); "
        "es wurde nichts geändert."
    ),
    "appdb.migrate_failed": (
        "nojaes Einstellungsstore unter {path} konnte von Schemastufe {found} "
        "nicht auf {known} gebracht werden ({error})."
    ),
    "appdb.seed_failed": (
        "nojaes Einstellungsstore unter {path} konnte nicht befüllt werden ({error})."
    ),
    # --- the planning store: workspace, documents, lots --------------------------
    "planning.workspace_unknown": (
        "In {folder} wurde noch nichts geplant, es gibt also nichts aufzulisten."
    ),
    "planning.status_unknown": (
        "status: unbekannter Dokumentstatus {status!r} — erwartet wird einer von "
        "{expected}"
    ),
    "planning.documentation_unknown": (
        "Keine Dokumentation {what} in {folder}. Verfügbar: {available}"
    ),
    "planning.title_empty": "title: eine Dokumentation braucht einen Titel",
    "planning.title_too_long": "title: länger als die Obergrenze von {cap} Zeichen",
    "planning.body_too_large": (
        "content: {size} Bytes, über der Obergrenze von {cap} Bytes für eine "
        "Dokumentation"
    ),
    "planning.title_taken": (
        "title: {folder} hat bereits eine Dokumentation mit dem Titel {title!r} — "
        "Titel adressieren ein Dokument, dieser wäre also mehrdeutig."
    ),
    "planning.task_unknown": "Keine Aufgabe {what} in {folder}.",
    "planning.documentation_move_refused": (
        "Eine Dokumentation kann hier nicht von {current} nach {requested} gehen."
    ),
    "planning.task_move_refused": (
        "Eine Aufgabe kann nicht von {current} nach {requested} gehen."
    ),
    "planning.row_moved": (
        "{what} hat sich während des Schreibens geändert; neu laden und erneut "
        "versuchen"
    ),
    "planning.remarks_too_large": (
        "die Notiz ergäbe {size} Bytes, über der Obergrenze von {cap} Bytes für "
        "die Notizen einer Aufgabe"
    ),
    "planning.history_too_large": (
        "der aufgezeichnete Verlauf ist {size} Bytes, über der Obergrenze von "
        "{cap} Bytes"
    ),
    "planning.history_unreadable": (
        "der Redaktionsverlauf von {title} kann nicht gelesen werden, deshalb"
        " ist daraus nichts zu lesen"
    ),
    # --- the Planner's archive write --------------------------------------------
    "planner.archive_missing": (
        "documentation: das Archivieren braucht die ID der Spezifikation"
    ),
    "planner.archive_connector_off": (
        "Der Planner-Connector ist für diesen Arbeitsbereich ausgeschaltet, also"
        " wurde nichts archiviert. Schalten Sie ihn in den Einstellungen ein, um"
        " eine Spezifikation zu archivieren."
    ),
    "planner.archive_connector_unreachable": (
        "Der Planner-Connector antwortet nicht in diesem Arbeitsbereich, also"
        " wurde nichts archiviert."
    ),
    # --- the agents form: the core's rule, in the field's own words --------------
    "agents.id_problem": "die ID muss eine nicht leere Zeichenkette sein",
    "agents.label_problem": "das Label darf nicht leer sein",
    "agents.persona_problem": "die Persona ist ungültig",
    "agents.iteration_problem": "die Obergrenze der Tool-Schleife ist ungültig",
    # --- the prompt-helper bullets ----------------------------------------------
    "helpers.row_missing": (
        "kein Prompt-Helfer mit der ID {id} — er kann nicht {what} werden; "
        "laden Sie die Aufzählungspunkte neu."
    ),
    # --- the refusal a store raises with no code to render ----------------------
    "refusal.unnamed": "Die Anfrage wurde abgelehnt",
    # --- the sign-in gate --------------------------------------------------------
    "auth.invalid_credentials": "Ungültige Anmeldedaten",
    # --- the run's own restart verb ----------------------------------------------
    "restart.not_console_boot": (
        "Dieser Lauf wurde nicht mit dem nojae-Befehl gestartet, daher können "
        "die Flags nicht übernommen werden. Starten Sie ihn über die Konsole neu."
    ),
    # --- the MCP and LSP hubs --------------------------------------------------
    "hubs.ceiling": (
        "Es sind zu viele Arbeitsbereiche gleichzeitig geöffnet: nojae hält "
        "höchstens {limit} aktiv, und diese sind die aktiven — {live}."
        "{counted} Richten Sie einen anderen Tab auf einen anderen Ordner aus "
        "oder warten Sie, bis ein inaktiver freigegeben wird."
    ),
    "hubs.chat_streaming": (
        "{action} nicht möglich: {root} hat eine laufende Chat-Antwort darin"
    ),
    "hubs.mcp.unknown_connector": "Unbekannte MCP-Connectoren: {names}",
    "hubs.lsp.unknown_server": "Unbekannte LSP-Server: {names}",
    "hubs.lsp.no_log": "Kein LSP-Protokoll verfügbar",
    # --- the batch lots ---------------------------------------------------------
    "batches.chat_busy": (
        "Chat-Antwort kann nicht gestartet werden: dieser Tab hat bereits "
        "eine laufende Chat-Antwort auf {root}"
    ),
    "batches.tab_streaming": (
        "Batch kann nicht im Hintergrund gestartet werden: dieser Tab hat "
        "eine laufende Chat-Antwort auf {root}"
    ),
    "batches.lot_busy": (
        "Batch-Lot kann nicht gestartet werden: {root} hat bereits einen "
        "laufenden Batch-Lot im Modus {holder}"
    ),
    "batches.background_busy": (
        "Auf diesem Arbeitsbereich läuft bereits ein Batch im Hintergrund"
    ),
    "batches.documentation_not_taskified": (
        "{title!r} ist {status}, nicht taskifiziert — es gibt also keinen Lot "
        "zum Starten. Lassen Sie den Todo-Builder die gesperrte Spezifikation "
        "in einen Lot umwandeln und starten Sie ihn dann"
    ),
    "batches.lot_without_ready_task": (
        "{title!r} hat keine Aufgabe mehr im Zustand „ready“ — setzen Sie die "
        "Aufgaben, die laufen sollen, wieder auf „ready“, oder lassen Sie den "
        "Todo-Builder einen neuen Lot schreiben"
    ),
    "batches.documentation_missing": (
        "documentation: die Abfrage braucht die Id der Dokumentation — wählen "
        "Sie einen Lot aus der Liste"
    ),
    "batches.runner_missing": (
        "ein Aufgaben-Lot läuft als nojaes eigener Task-runner-Agent "
        "({mode!r}) und als sonst nichts, und dieser Agent fehlt im "
        "Einstellungsspeicher"
    ),
    "batches.needs_mcp_agent": (
        "Der Batch-Modus braucht, dass der Agent {label!r} MCP-Tools hat — er "
        "hat keine, eine Aufgabe könnte das Projekt also weder bearbeiten noch "
        "sich als erledigt markieren"
    ),
    "batches.needs_connectors": (
        "Der Batch-Modus braucht die MCP-Connectoren {names} — aktivieren Sie "
        "sie (Einstellungen -> MCP), markieren Sie sie für diese "
        "Unterhaltung und starten Sie erneut"
    ),
    # --- the background lot's frozen pins ---------------------------------------
    "pins.connection": "Der Agent {who} kann keinen Aufgabe-Turn starten: {error}",
    # --- the tab's session header --------------------------------------------------
    "session.id_required": (
        "{header}: eine Anfrage muss die Session des Tabs als UUID benennen — "
        "lesen Sie eine mit GET /api/session"
    ),
    # --- the chat turn --------------------------------------------------------------
    "chat.no_reply": "Auf {root} läuft keine Chat-Antwort",
    "chat.answer.none_pending": "Auf {root} wartet keine Frage auf eine Antwort",
    "chat.answer.other_question": (
        "Die auf {root} wartende Frage ist nicht die, die Sie gerade "
        "beantwortet haben"
    ),
    "chat.answer.already_answered": (
        "Die auf {root} wartende Frage wurde bereits beantwortet oder "
        "verworfen"
    ),
    "prompt.empty_draft": (
        "Es gibt keine Nachricht zum Verbessern: schreiben Sie zuerst etwas"
    ),
    # --- the editor's file surface: the path locks ------------------------------------
    "editor.nul_byte": "Der Pfad darf kein NUL-Zeichen enthalten",
    "editor.qualified": (
        "Der Pfad muss relativ zum Arbeitsbereich sein: {path!r} — {reason} "
        "(Arbeitsbereich {root})"
    ),
    "editor.qualified.unc": "es ist eine UNC-Freigabewurzel",
    "editor.qualified.absolute": (
        "es ist ein absoluter Pfad, an der Maschine verankert und nicht hier"
    ),
    "editor.qualified.drive": (
        "er benennt ein Laufwerk ({drive}), nicht den Arbeitsbereich"
    ),
    "editor.qualified.drive_relative": (
        "er benennt ein Laufwerk ({drive}), nicht den Arbeitsbereich "
        "(ein laufwerkrelativer Pfad)"
    ),
    "editor.home": (
        "Der Pfad muss relativ zum Arbeitsbereich sein: {path} — ein „~“ am "
        "Anfang ist ein Heimverzeichnis, das der Arbeitsbereich nicht "
        "besitzt, und es wird nicht erweitert (Arbeitsbereich {root})"
    ),
    "editor.parent_traversal": "Der Pfad darf kein „..“ enthalten: {path}",
    "editor.outside": (
        "Der Pfad liegt außerhalb des Arbeitsorts: {path} "
        "(Arbeitsbereich {root})"
    ),
    "editor.policy_denied": "Der Arbeitsordner steht auf der Ausschlussliste: {path}",
    # --- the editor's file surface: the policy refusals --------------------------------
    "editor.policy_refusal": "Verweigert von {level}: {pattern} ({mode}){tail}",
    "editor.policy_refusal.subtree": (
        "Verweigert von {level}: {pattern} ({mode}) — {tail} — in {folder}"
    ),
    "editor.policy.level.app": "nojaes eigene Regeln für diesen Arbeitsbereich",
    "editor.policy.level.workspace": "die Arbeitsbereichsregel",
    "editor.policy.mode.read_write": "lesen-schreiben",
    "editor.policy.mode.read_only": "schreibgeschützt",
    "editor.policy.mode.hidden": "verborgen",
    "editor.policy.tail.ro": "nichts darunter darf sich ändern",
    "editor.policy.file_blocked": (
        "Die Arbeitsbereichsregel hat nicht geladen, bis sie es tut kann in "
        "diesem Arbeitsbereich nichts geändert werden: {detail}"
    ),
    # --- the editor's file surface: the tree and the paths ------------------------------
    "editor.path_is_a_file": "Der Pfad ist eine Datei, kein Verzeichnis: {path}",
    "editor.no_such_directory": "Das Verzeichnis existiert nicht: {path}",
    "editor.path_does_not_exist": "Der Pfad existiert nicht: {path}",
    "editor.path_is_a_directory": "Der Pfad ist ein Verzeichnis, keine Datei: {path}",
    "editor.path_not_a_regular_file": "Der Pfad ist keine reguläre Datei: {path}",
    "editor.file_cap": (
        "Die Datei hat {size} Bytes und liegt über dem {cap}-Byte-Limit, das "
        "der Editor lädt"
    ),
    "editor.file_unreadable": "Die Datei kann nicht gelesen werden: {error}",
    "editor.image_extension": (
        "Nicht auslieferbare Bildendung: {path} — diese Route liefert nur "
        "Web-Bilder aus"
    ),
    "editor.image_cap": (
        "Das Bild hat {size} Bytes und liegt über dem Bildlimit von "
        "{cap} Bytes"
    ),
    "editor.buffer_cap": (
        "Der Puffer hat {size} Bytes und liegt über dem {cap}-Byte-Limit, das "
        "der Editor schreibt"
    ),
    "editor.save_conflict": (
        "{path} hat sich seit dem Lesen auf der Festplatte geändert "
        "(Festplatte {disk}, Puffer {buffer})"
    ),
    "editor.name_needs_workspace": (
        "Eine neue Datei oder ein neuer Ordner braucht einen Namen im "
        "Arbeitsbereich"
    ),
    "editor.parent_is_a_file": (
        "Der übergeordnete Pfad ist eine Datei, kein Ordner: {path}"
    ),
    "editor.parent_missing": "Der übergeordnete Ordner existiert nicht: {path}",
    "editor.create_permission": "{path} kann nicht erstellt werden: {error}",
    "editor.rename_root": "Der Arbeitsordner selbst kann nicht umbenannt werden",
    "editor.rename_symlink": (
        "Der Pfad ist ein symbolischer Link, keine umbenennbare Datei: {path} "
        "(sein Ziel kann außerhalb des Arbeitsorts liegen, und das Umbenennen "
        "des Links würde ihn verschieben, ohne was er benennt, mitzunehmen)"
    ),
    "editor.rename_same_path": "Quelle und Ziel sind derselbe Pfad",
    "editor.move_into_itself": (
        "{frm} kann nicht in sich selbst verschoben werden: {to} liegt darunter"
    ),
    "editor.path_exists": (
        "{path} existiert bereits ({kind}), und eine Erstellung ersetzt ihn "
        "nie"
    ),
    "editor.exists_kind.dir": "ein Ordner",
    "editor.exists_kind.file": "eine Datei",
    "editor.move_cross_device": (
        "{frm} kann nicht nach {to} verschoben werden: sie liegen auf "
        "unterschiedlichen Dateisystemen, und ein Kopieren-plus-Löschen wäre "
        "nicht atomar"
    ),
    "editor.move_needs_files": "Verschieben braucht mindestens eine Datei",
    "editor.move_cap": (
        "Verschieben benennt höchstens {cap} Dateien auf einmal, und dieser "
        "Fall benennt {count}"
    ),
    "editor.move_root": "Der Arbeitsordner selbst kann nicht verschoben werden",
    "editor.move_folder_source": (
        "Der Pfad ist ein Ordner, keine zu verschiebende Datei: {path} (ein "
        "Los verschiebt Dateien in einen Ordner; einen ganzen Baum zu "
        "verschieben, ist Umbenennen)"
    ),
    "editor.move_symlink": (
        "Der Pfad ist ein symbolischer Link, keine umbenennbare Datei: {path} "
        "(sein Ziel kann außerhalb des Arbeitsorts liegen, und das Umbenennen "
        "des Links würde ihn verschieben, ohne was er benennt, mitzunehmen)"
    ),
    "editor.move_two_to_one": (
        "Zwei verschobene Dateien würden auf denselben Namen landen: {first} "
        "und {second} beide nach {to}"
    ),
    "editor.delete_root": "Der Arbeitsordner selbst kann nicht gelöscht werden",
    "editor.delete_symlink": (
        "Der Pfad ist ein symbolischer Link, keine löschbare Datei: {path} "
        "(sein Ziel kann außerhalb des Arbeitsorts liegen, und das Verschieben "
        "des Links in den Papierkorb würde ihn brechen)"
    ),
    "editor.subtree_uncheckable": (
        "Der Unterbaum unter {folder} kann nicht geprüft werden: {path}"
    ),
    "editor.subtree_outside": (
        "Der Pfad liegt außerhalb des Arbeitsorts: {path} (ein Link unter "
        "{folder}) — keine Regel kann dafür bürgen"
    ),
    # --- the workspace search -----------------------------------------------------------
    "search.empty_query": "Die Suchanfrage darf nicht leer sein",
    # --- the editor's git queries ---------------------------------------------------------
    "editor.git.unavailable": (
        "git ist nicht verfügbar, der Dateisstatus kann nicht gemeldet werden"
    ),
    "editor.git.timed_out": "git ist nach {seconds} s in Zeitlauf gelaufen",
    "editor.git.status_failed": "git status ist fehlgeschlagen: {error}",
    "editor.git.not_a_repository": "Der Arbeitsordner ist kein git-Repository",
    # --- the terminal ---------------------------------------------------------------------
    "terminal.no_hub": "Terminal nicht verfügbar",
    "terminal.origin_refused": "Ursprung verweigert: {origin}",
    "terminal.no_driver": (
        "Dem Terminal steht kein Pseudo-Konsolen-Treiber zur Verfügung "
        "(unter Windows: installieren Sie das „windows“-Extra, pywinpty)"
    ),
    "terminal.capacity": "Zu viele Terminal-Sessions (Limit {cap})",
    "terminal.session_cap": (
        "Zu viele Terminal-Sessions ({count} von {cap}); schließen Sie eine, "
        "bevor Sie eine weitere öffnen"
    ),
    "terminal.spawn_failed": "Shell konnte nicht gestartet werden",
    "terminal.configured_shell": (
        "die konfigurierte Shell ist unter Windows nicht nutzbar: "
        "{key}='{value}' {why}. Legen Sie sie auf einen vollständigen "
        "Windows-Pfad fest (einen laufwerkqualifizierten wie "
        "C:\\Program Files\\Git\\bin\\bash.exe) oder lassen Sie sie leer, um "
        "Git Bash zu verwenden."
    ),
    "terminal.no_shell": (
        "das Terminal hat keine Shell zum Starten gefunden: {key} ist nicht "
        "gesetzt, `git` war nicht im PATH, keiner der Git-Installationskandid"
        "aten ({searched}) trägt usr\\bin\\ls.exe, und {override} benennt "
        "keine nutzbare Installation. Dieses Fenster startet Git Bash; "
        "installieren Sie Git für Windows, zeigen Sie {override} auf dessen "
        "Installationsstamm, oder setzen Sie {key} auf einen "
        "laufwerkqualifizierten Shell-Pfad. cmd.exe und pwsh/powershell "
        "werden hier nicht gestartet."
    ),
}