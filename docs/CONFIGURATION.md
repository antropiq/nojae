<!-- Moved out of README.md so the front page stays short. The prose is
     verbatim -- edit it here, the README links here. -->

# Configuring the app

What the settings store holds, the two declaration files, the working
location, and the flags the app boots with.

Three kinds of thing configure the app. The **model connection, the agents and
the prompt-helper bullets** are rows of one SQLite database — `nojae.db`, at the
install root, created by the app on first boot and edited from the dialogs. The
**declarations** stay files, in a workspace's reserved `.nojae/`, and they are
the only settings a folder carries. The **boot flags** are neither: they are this
run's, given on the command line that starts `nojae`, and nothing writes them
down (see [The install's technical settings](#the-installs-technical-settings--the-boot-flags)).

| | Holds | Written by |
|---|---|---|
| `nojae.db` (install root) | The servers and the models under them, each server with its key; the agents; the prompt helpers. | the Settings and Agents dialogs — and nothing else |
| the flags on the command line | The install-scoped technical settings: `--host` and `--port` (the address and the port this run serves on), `--https` (serve over TLS), `--user` and `--password` (the sign-in credential), `--llm-debug` (log every request payload), `--network-max-retry` and `--network-wait-for` (the two numbers of the model-endpoint wait), `--last-sent-message-buffer` (how many asks the composer remembers per workspace). Nothing is written to a file; the interpreter the connectors run on is worked out at boot. | the command that starts `nojae` — and nothing else |
| `.nojae/mcp-settings.json` | The MCP connectors **you** declared, and every connector's `enable` switch — the app's own three included. | by hand, and by the dialog's toggles, which write each `enable` flag; the first write with something to record creates the file |
| `.nojae/lsp-settings.json` (written from the seeded `.nojae/lsp-settings.template.json`) | The language servers. | by hand; same |

The database is **binary and single-writer**: never hand-edited, and with no
committed template, because it has no member you would type into it. It holds the
model keys, so it is gitignored like the other secret-bearing files, and it is
hidden from the Editor's tree, from file reads and search, and from both
connectors — the protection the install's own configuration has always had. A
store the app cannot open is a
**named state**, never a silent empty one: the app bar says so in the one sentence
that names the path, and a chat turn refuses with that same sentence.

The two declaration files may carry API keys too, so they are gitignored and their
secrets are never returned by the API. Both belong to a workspace; only the LSP
*template* is seeded.

What the MCP file holds is the **user's** connectors: the app **brings**
`console`, `fedit` and `planner` instead of declaring them. Their definition is
the running process's own — its interpreter, its install folder, the workspace the
request named and the store this install opened — so it is produced from code in
every workspace and never read from a file. What a workspace keeps of them is the
`enable` switch, in `mcp-settings.json`, beside the user's entries. That file is
written **by you** — by the first connector you declare, or the first switch you
turn off — and until then there is no file, which is a normal state and not
something to fix.

The LSP side is unchanged: when a folder is first admitted, the app leaves its
*template* in the reserved folder, a copy of
`lsp_connectors/lsp_servers.example.json`. No seed ever overwrites an existing file:
the template is left as it is on every later admission. The LSP declaration is never
seeded as a working file — its entries name machine-local paths — you write it
yourself from the template.

Nothing about the connection, the agents or the bullets travels with the folder:
point a tab at another project and the same servers, the same agents and the same
bullets answer there. The store is read afresh at the start of every turn, so a
dialog save needs no restart at all. The **boot flags** follow the other rule:
what a run was started with is what it stays, so changing one means booting
again. That booting again is the **power button in the app bar** — the app's one
restart-the-process control — and the boot-flags tab reads the flags without
holding a control of its own.

### The model connection — Settings → **Servers**

A connection is two things, and the dialog edits them one after the other:

1. **Add a server** — a name you will recognise, its OpenAI-compatible base URL
   (`http://127.0.0.1:8080/v1` for a local llama.cpp), and its API key, which
   stays on the server and is never sent to a connector, a log or a tool listing.
   **Fetch models** asks that server what it offers: the names it answers with are
   listed in a table under the button, each with a **+** that adds that model
   under the server. The server must be saved first; the fetch dials its saved URL
   and key.
2. **Add a model under it** — the id *exactly as the server names it*, the system
   prompt that model is given, its samplers, and whether it accepts images. A
   sampler left empty is left out of the request rather than defaulted, so `0` and
   "not set" stay different values.

A server with no model under it dials nothing, and an agent with no model cannot
run — there is no default model to fall back on, so the composer says which agent
is unrunnable before the Send button lets you find out. Which agent runs on which
model is the agent's own field, set in the Agents dialog.

### The agents — the pencil beside the composer's dropdown

The **Agents** dialog holds the personas the composer offers, and its left column
is the agent list under a toolbar of three verbs —
add, save, delete — each acting on **the selected agent**: a row click shows that
agent's form, which holds a label, the two hub switches (whether the MCP tools and
the language servers reach it at all), the persona, the cap on that agent's tool
loop, and the model it runs on.

Add opens an empty form — a new agent joins the list only when a save succeeds —
and a save writes just the agent in view, leaving the dialog open. Delete asks
first, in the toolbar; `Close` is the only way out and asks the same way before
discarding typed edits. The agents nojae ships with are seeded into the store on
every boot, so no hand-edit and no damaged file can lose them; the one the lot
contract pins is **read-only** — it is listed like the others and its model is
yours to set, but everything else about it is re-asserted from code at each start.

Deleting a server, a model or an agent first copies the whole database into the
app's dated backup folder (`logs/editor_backups/`, kept as long as every other
backup the app makes), so the mistake is recoverable. And since the store has no
hand-edited member, that is the whole reset story: stop the app, remove `nojae.db`
and its `-wal`/`-shm` sidecars beside it, start it — the app rebuilds it with the
built-in agents and no servers.

### The MCP setup file — `.nojae/mcp-settings.json`

The file holds two kinds of row. One is a connector **you** declared: one entry per
connector id, each with an `enable` flag that is the only switch that counts, and one
of two shapes:

- **`remote`** — a Streamable HTTP endpoint (`url` plus optional `headers`);
- **`local`** — a stdio child the hub starts and owns (`command` as an argv list,
  e.g. launched through `npx`).

The other kind is a row carrying **only a switch**, for one of the app's own three.
`console`, `fedit` and `planner` belong to the app, so those ids are reserved: the
app defines those connectors, and an entry naming one is never read as a definition.
Its `enable` flag is read, though — the app's three are switched per workspace with
that same flag, so it is how a workspace turns one of them off, and how a folder that
already recorded the preference keeps it. An entry that also tries to define one (a
command, a URL, a type, another description) earns one sentence per id in **Settings
→ MCP**: the app starts this connector itself, so the entry is not read and may be
deleted. The app's own row is drawn there too, under its label — **Console**, **File
editor**, **Planner** — with its switch as the only control: it cannot be edited or
removed there. Deleting a stale entry is your act, and an empty object left behind is
a valid file.

A workspace with **no** such file is a normal one: nothing is declared there, and the
app's three simply run — **Settings → MCP** says there are no user connectors yet,
and that declaring one creates the file. Nothing creates it at admission: it appears
the first time something is written into it, a connector you declare or a switch you
turn off. A file that cannot be parsed — not JSON, not an object, a folder at that
path — is **damage**, and it is reported as damage: it costs **your** connectors and
their switches, never the app's tools, which keep running on the switch's default,
which is on. Absence and damage are therefore two different facts, and the panel says
which one it is looking at.

Any `url`, `command`, `headers` or `env` value may reference an environment
variable as `${NAME}`, or `${NAME:-fallback}` when the variable is optional. The
reference is expanded when the file is read, using the environment the connector
runs with — so one declaration works on every machine and a secret can stay out
of the file. **Three names answer from the app itself instead, and the
environment is never consulted for them**: `${PROJECT_ROOT}` is this install's
folder, `${NOJAE_PATH_LOCATION}` the workspace the request named, and
`${NOJAE_PYTHON_ROOT}` the interpreter this process runs on — all three always
right by construction, and all three unredirectable by a stray export of the
same name. Only the braced `${…}` form is special, an
expanded value is never re-split into arguments, and an unset name is left
written as-is and reported as a validation note in **Settings → MCP** rather
than blanked.

**On Linux:**

```json
{
  "context7": {
    "type": "remote",
    "enable": true,
    "url": "${MCP_BASE_URL:-https://mcp.context7.com/mcp}",
    "headers": { "CONTEXT7_API_KEY": "${CONTEXT7_API_KEY}" }
  },
  "chrome-devtools": {
    "type": "local",
    "enable": true,
    "command": ["npx", "-y", "chrome-devtools-mcp@latest",
                "--executablePath=/usr/bin/chromium", "--headless"]
  },
  "my-python-tool": {
    "type": "local",
    "enable": true,
    "description": "A connector of my own, run on the app's own interpreter",
    "command": ["${NOJAE_PYTHON_ROOT}",
                "${PROJECT_ROOT}/my_connector.py",
                "--root-dir", "${NOJAE_PATH_LOCATION}", "--transport", "stdio"]
  }
}
```

**On Windows**, the same entries with the interpreter written the way a Windows
venv lays out — and nothing else about the file changes:

```json
{
  "context7": {
    "type": "remote",
    "enable": true,
    "url": "${MCP_BASE_URL:-https://mcp.context7.com/mcp}",
    "headers": { "CONTEXT7_API_KEY": "${CONTEXT7_API_KEY}" }
  },
  "chrome-devtools": {
    "type": "local",
    "enable": true,
    "command": ["npx", "-y", "chrome-devtools-mcp@latest",
                "--executablePath=C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
                "--headless"]
  },
  "my-python-tool": {
    "type": "local",
    "enable": true,
    "description": "A connector of my own, run on the app's own interpreter",
    "command": ["C:\\Users\\me\\venvs\\nojae\\Scripts\\python.exe",
                "${PROJECT_ROOT}/my_connector.py",
                "--root-dir", "${NOJAE_PATH_LOCATION}", "--transport", "stdio"]
  }
}
```

The `npx` lines work as they do on Linux — the connector process inherits your
`PATH`, where npm put `npx` — so the only real difference is which Python you
name. Two rules of thumb anyway: the brace closes right after the variable name
(`${NOJAE_PATH_LOCATION}/web`, never `${NOJAE_PATH_LOCATION/web}`),
and a backslash inside a JSON string is written twice.

Naming an interpreter is the one field of a local entry that is easy to get wrong,
which is why `${NOJAE_PYTHON_ROOT}` answers from the app itself: written instead of
a path, it runs the entry on the interpreter that started `nojae`, on either
system, with no per-machine line to keep true — or leave a path in, as the Windows
example above does, to run the entry on another Python. That placeholder is exactly
how the app starts its own connectors: its three are built that way, from the
running process, by construction.

`console`, `fedit` and `planner` are the connectors shipped with the app — the
shell command surface, the file-edit surface (read, preview, apply, revert), and
the planning store of the workspace it is launched on. Their definition is the app's:
no command, URL or description of theirs is written in this file — only their switch
— and a hand-written entry naming one of their ids is not read as a definition. They
take `--root-dir`, so their reach is bounded by their own deny-list, and `console`
execs one command with no shell: no pipes, no redirections, no command chains.
`planner` also takes `--store` — the store **this install** uses, test and throw-away
ones included, never a path spelled in a file — and answers planning verbs only: no
verb of its takes a path, a workspace id or a workspace name. `chrome-devtools` and
`context7` are third-party and entirely optional.

The MCP panel's **Set me up!** button is the guided way in: it offers the
committed catalogue (`mcp_connectors/catalog-mcp.json`), prepares the chosen
entry for this machine and this folder, and hands over a JSON **member** to
paste into this file. The member is put through the app's own loader and the
page prints its verdict in the loader's own words, so a member the loader would
refuse is refused there, naming the field to change, before any restart. The
wizard never offers an id the app owns, and an id that spells one is refused in
its own words: it belongs to the app, so choose another. Nothing in the wizard
writes this file for you — it is created when you first write into it, and that
paste is often the write — and the panel's **restart** is what applies it, since
the hub reads the declaration at start-up. One rule at the paste: a slot spelling
`__put_your_api_key_here__` must be replaced with your key before the entry
authenticates, and a snippet never carries a key the app has seen — the `${…}`
form above is the alternative when the key belongs outside the file.

### The LSP setup file — `.nojae/lsp-settings.json`

When a folder is first admitted, the app leaves
`.nojae/lsp-settings.template.json` in its reserved folder — a copy of the
committed `lsp_connectors/lsp_servers.example.json`, never overwritten. Copy
it to `.nojae/lsp-settings.json` and adapt it; the app reads only
`lsp-settings.json`, and a workspace without one simply has no language
servers. One entry per server id: a stdio `command`, the `workspaceRoot` it
indexes, the file `extensions` it owns and the `tools` to expose. An enabled
server adds `lsp_<id>_<action>` tools — diagnostics, hover, definition,
references, symbols, completion, formatting — to the WorkBench tab.
`${NAME}` expansion works here exactly as it does for MCP.

The LSP panel's **Set me up!** button is the guided way in, and it starts from
this folder: it proposes the servers the project's own files ask for, prepares
the chosen one for this machine, and hands over a JSON **member** — checked by
the app's own loader before it is offered, and reported as `looks installed` or
`not installed` by resolving its command, never by running it. What has to be
installed stays the user's line to run. When `lsp-settings.json` does not exist
yet the page prints the path to create and the member still goes inside an
object at its top level: the wizard writes nothing, so the seeded file stays a
template and the paste stays yours. The panel's **restart** is what applies it,
since the hub reads the declaration at start-up.

One gate decides whether a server runs in this workspace: its `enable` flag in
`lsp-settings.json`. That file is the single source of truth, exactly as
`mcp-settings.json` is for the connectors — so a declaration you copy in with
`enable: true` starts those servers on first open, and a workspace cloned from
another machine runs what its own file says with nothing else to tick. The
Settings dialog's LSP section is an editor over that flag: a ticked row means
"this server runs here", the save writes the flag back to the file, and a
hand-edit of the file takes effect on the next hub restart (the LSP panel's
restart button, or an app restart).

There used to be a second switch agreeing with that flag, so a prepared
declaration could stay entirely dormant until servers were ticked. It is gone,
and with it the state where a declaration full of `enable: true` started nothing
— which is the honest reading of a file that says "enabled", and what MCP has
always meant by its own flag. The name `lspEnabled` survives in one place, for a
different question: the **conversation**-scoped `lspEnabled` the WorkBench Tools
panel holds and the Editor's code pane sends, which narrows the running servers
to the ones this conversation may use and can never add one that the declaration
has switched off.

Install the servers themselves with npm, the same line on either system (the
`lsp` extra only brings the Python client side). The frontend is React with MUI
and TypeScript, so the two entries below are all this repo needs:

```bash
npm install -g pyright typescript-language-server
```

**Do not install `typescript` globally for this.** `typescript-language-server`
needs a `tsserver.js`, and TypeScript 7 — the native compiler — no longer ships
one: its `lib/` holds only `tsc.js` and `version.cjs`. The `tsserver` the server
uses comes from the workspace: it looks in the `workspaceRoot`'s own
`node_modules/typescript` and prefers that, which is why `typescript` stays a
devDependency of `web/` and why the `typescript` entry's `workspaceRoot` has to
name the folder that holds it. A global `typescript` buys nothing here and
occupies the name the fallback then resolves to.

**On Linux** — the form of the committed example, where `${VOLTA_BIN:-/usr/local/bin}`
covers both a Volta-managed install and a plain global one:

```json
{
  "pyright": {
    "enable": true,
    "label": "Pyright (Python)",
    "extensions": [".py", ".pyi"],
    "command": ["${VOLTA_BIN:-/usr/local/bin}/pyright-langserver", "--stdio"],
    "workspaceRoot": "${NOJAE_PATH_LOCATION}",
    "env": { "PATH": "${VOLTA_BIN:-/usr/local/bin}:/usr/local/bin:/usr/bin:/bin" },
    "initializationOptions": { "typeCheckingMode": "standard" },
    "tools": ["diagnostics", "hover", "definition", "references", "document_symbols"],
    "idleShutdownSeconds": 300
  },
  "typescript": {
    "enable": true,
    "label": "TypeScript",
    "extensions": [".ts", ".tsx", ".js", ".mjs", ".cjs", ".json"],
    "command": ["typescript-language-server", "--stdio"],
    "workspaceRoot": "${NOJAE_PATH_LOCATION}/web",
    "lazy": true,
    "tools": ["diagnostics", "hover", "definition", "references", "document_symbols",
              "completion", "signature_help", "formatting"],
    "idleShutdownSeconds": 300
  }
}
```

The `typescript` entry carries **no `initializationOptions`**, and that is the
shape to copy. The server resolves its tsserver in this order: the
`workspaceRoot`'s own `node_modules/typescript` first, then a path named by
`initializationOptions.tsserver.path`, then a bundled TypeScript. So the field is
only ever a fallback — and pointing it at a global install is the way to break a
working setup, because the workspace search wins anyway and an invalid path is
logged and ignored rather than reported as a failure. With `workspaceRoot` set to
the folder that holds `typescript` (`web/` here), the right tsserver is already
found and there is nothing to point at. Set the field only to make the server use
a TypeScript *other* than the workspace's, and then it must name one that actually
ships `tsserver.js`.

**On Windows** the same two entries take a different shape, and the two
differences are exactly why a Linux declaration copied verbatim fails there:

```json
{
  "pyright": {
    "enable": true,
    "extensions": [".py", ".pyi"],
    "command": ["pyright-langserver", "--stdio"],
    "workspaceRoot": "${NOJAE_PATH_LOCATION}",
    "env": { "PATH": "${LOCALAPPDATA}\\Volta\\bin;${ProgramFiles}\\Volta" },
    "initializationOptions": { "typeCheckingMode": "standard" },
    "tools": ["diagnostics", "hover", "definition", "references", "document_symbols"],
    "idleShutdownSeconds": 300
  },
  "typescript": {
    "enable": true,
    "extensions": [".ts", ".tsx", ".js", ".mjs", ".cjs", ".json"],
    "command": ["typescript-language-server", "--stdio"],
    "workspaceRoot": "${NOJAE_PATH_LOCATION}/web",
    "lazy": true,
    "env": { "PATH": "${LOCALAPPDATA}\\Volta\\bin;${ProgramFiles}\\Volta" },
    "tools": ["diagnostics", "hover", "definition", "references", "document_symbols",
              "completion", "signature_help", "formatting"],
    "idleShutdownSeconds": 300
  }
}
```

- **The `PATH` separator is `;`, not `:`** — and an `env.PATH` *replaces* the
  child's `PATH` wholesale, so it must carry every folder the command resolves
  through: with Volta, both the shim folder and the one holding `volta.exe` and
  `node.exe`, otherwise the shim starts and immediately fails.
- **Write the command as the bare program name.** What npm and Volta install
  under `pyright-langserver` is a `#!/bin/bash` script Windows cannot exec; the
  hub resolves `argv[0]` with `shutil.which` over the child's own `PATH`, which
  honours `PATHEXT` and finds the `.cmd` beside it. When nothing answers the
  name, the server is left at `error` with a sentence naming the command and the
  folders searched.

`${VOLTA_BIN}` is a POSIX idea and there is no conditional in `${…}` — no
platform test, no OS-dependent default — which is why the example file states the
Windows form in a `_windows_note` instead of pretending one string fits both.

Two more knobs worth knowing:

- **`"lazy": true`** spawns a server on its first tool call instead of with the
  app (tsserver's cold start is multi-second and eats RAM). A settings panel
  listing a lazy server as *stopped* is not a failure.
- **`lsp_connectors/restricted-paths.txt`** lists, one prefix per line and in
  both platforms' path forms (`/etc`, `${SystemRoot}`, `${HOME}/.ssh`,
  `${USERPROFILE}/.aws`, …), the roots no `workspaceRoot` may sit inside. A
  language server indexing a secret tree would put that tree in the model's
  context window, so the declaration is refused instead.

### The working location

The working location belongs to **the tab**, not the app: each tab points at one
folder, holds it in its own `sessionStorage`, and sends it with every request that
needs it. A reload keeps the folder; a new tab starts on the installation
directory; the address bar never carries it, so two tabs on the same address can
work on two folders at once.

Two tabs pointed at the **same** folder share everything about it — one set of
connectors, one set of language servers, one batch lot — and share no reply:
each tab holds its own, with its own agent and its own conversation, so Pause in
one stops that tab's reply and leaves the other streaming.

The **app bar** shows this tab's folder as a read-only label; the one control
beside it, **"Select another workspace"**, opens the **Browse for folder**
dialog, and browsing is the only way to change it. The dialog walks the server's
filesystem from the tab's current folder — up to the drive top, one folder level
per read — and shows the chosen folder as a full path; **Apply** points that
tab's MCP and LSP tools, the Editor's tree and new terminal sessions at it in
one step, and the label adopts the server's resolved answer, never the walked
text. **Dismiss** changes nothing. A folder under a restricted path is not
offered or entered while browsing, and Apply refuses one with the app's refusal
sentence while the dialog stays open. The button and **Apply** are inert while a
WorkBench reply or a batch is running **in this tab** — a session must not have
its root moved out from under it. The folder must exist and must not sit under a
restricted path. The server resolves the folder for each request; no setting
holds it. In a declaration, reference it as `${NOJAE_PATH_LOCATION}` — the
placeholder expands to the workspace being served, so one declaration is correct
in every tab. `${PROJECT_ROOT}` keeps meaning the installation.

That folder gets its own read/write policy in `.nojae/read-write-policy.json`
inside it, which answers one question per file — `rw`, `ro` or `hidden` — for the
Editor *and* for the agent's file tools: a folder you mark `ro` is not editable by
an agent either. The file is seeded for you (dependency and build folders come
read-only) and edited outside the app. The
settings store is deliberately **not** part of that switch: the servers, the
agents and the bullets are the install's, so moving a tab invalidates only that
workspace's hubs, policy and tree caches.

The skills folder is one path this switch answers about in a particular way,
because what it governs is a folder the agent reads (see *Skills* under
[What the app does](FEATURES.md#what-the-app-does)):

| mode on `.agents` | catalogue | the agent can read a skill | the agent can change one |
|---|---|---|---|
| `rw` (default) | yes | yes | yes — **prompted not to** |
| `ro` | yes | yes | refused by the policy |
| `hidden` | **no** | no — unreachable | no |

**`ro` is the recommended setting** for a skills folder: it keeps the know-how
readable by the agent and takes away the one thing it should not do, without
touching your own editor. And **`hidden` is the per-workspace off switch** — it
removes that project's skills from every turn, which is why the scan honours it
rather than listing files the connectors would refuse.

### The install's technical settings — the boot flags

There is no `.env` file. What used to be its four keys are now either a **flag on
the command line that booted the app** or something the app **works out for
itself**:

```bash
nojae --host 127.0.0.1                 # the address this run binds and prints
nojae --port 8001                      # the port the UI and the API are served on
nojae --https                          # serve over TLS; needs --host
nojae --user NAME --password PASSWORD  # ask every browser to sign in
nojae --llm-debug                      # log every request payload to the console
nojae --network-max-retry 3            # how often a refused round is asked again
nojae --network-wait-for 10            # seconds between two attempts at it
nojae --last-sent-message-buffer 200   # asks the composer remembers, per workspace
```

Every flag is optional and every one is **this run's**: none is written to a file,
so booting again without it clears it, and two checkouts of one install can be
booted differently without either editing anything the other reads. `--https` is the
one flag that drags another along: it needs `--host`, because a certificate names an
address. The model connection — servers, their models, keys, prompts, sampling and
the vision flag — is in the settings store and edited from the Settings dialog; the
tool-loop cap is a number on each agent. Nothing the boot flags decide is editable
from the dialog.

`--user` and `--password` are **one credential with two halves**: both or neither,
and the boot refuses the pair with one missing. Given both, the run asks every
browser to sign in before it may use the API, and a successful sign-in hands the
browser a cookie — one month, unreadable by scripts, `Secure` on a `--https` run
and plain otherwise — that is the only thing the browser ever holds of the pair.
The credential is never written to a file, never reported by the health probe and
never printed. Two things about the gate are **fixed, not flags**: a signed-in
browser is remembered for **one month** (the cookie's whole life), and **three
wrong pairs from one address** lock that address out for **15 minutes** — silently,
since a locked-out address is answered with the same sentence as a wrong pair and
no other address is affected. What the two flags gate, and what the app shows
about a lost sign-in:
[Signing in](FEATURES.md#signing-in--the-gate-a-boot-can-ask-for).

`--host` and `--https` are the two that serve the app somewhere other than this
machine. `--host` takes **one** concrete address or hostname — `0.0.0.0` and every
other "every interface" spelling are refused at boot — and the app binds that
address **only**, so a LAN address is reached from the host machine by the same URL
a phone uses. `--https` serves TLS with the **self-signed certificate** the app
keeps in `.certs/` at the install root: it offers to create the pair on the first
TLS boot and never replaces one it finds, so an expired or unreadable certificate
ends the boot by naming why, and renewing is deleting the folder and running again.
The lifecycle, the browser's one-time warning and the boot's own lines:
[Serving nojae over HTTPS](HTTPS.md).

`--llm-debug` makes the LLM client log the payload of every request to the server
console — very verbose, and switched back off by booting without the flag. The
*status and upstream body* of a refused call reach the UI's error line whether or
not it is on; what the flag adds is the request payload.

`--last-sent-message-buffer` is how many of the asks a workspace's composer
remembers, so the walk back through them reaches that many and no more. The
default is **200** and the ceiling is **1000**; `0` switches the feature off —
nothing is remembered and the gesture does nothing. A blank, non-numeric,
negative or over-ceiling value ends the boot and names the option, like the two
network flags.

`NOJAE_PYTHON_ROOT` left the set entirely, because it was never a choice: it named
which interpreter this app is, and only the running process can answer that. It is
now `sys.executable`, the interpreter that started `nojae`, and the stdio
connectors run on it — they import the same packages from the same environment, so
booting the app from another interpreter moves them with it. A stale hand-written
path, which nothing used to check, is no longer a thing that can happen. The
placeholder keeps its name (`${NOJAE_PYTHON_ROOT}`) inside the declaration files,
where it always resolves; see the note on expansion under
[The MCP setup file](#the-mcp-setup-file--nojaemcp-settingsjson).

The two network flags are the numbers of the endpoint wait described under
[One configuration, one streaming layer](FEATURES.md#one-configuration-one-streaming-layer):
how many times one refused round is asked again, and the seconds between two
attempts at it. Both defaults are non-zero, so the wait is **on with no
configuration at all**; `--network-max-retry 0` switches it off and a refused
round fails on its first attempt. One round can hold the turn for at most the
product of the two — `120 × 30s` is one hour — and that hold is not free: a
reply stays in flight through the wait, so **that tab's workspace button stays
inert and the folder's tools cannot be restarted** until the round lands. A
generous budget is therefore a long window to sit through, and **Stop** closes
it at once. A blank, non-numeric or negative value is never silently coerced
into a default either: the boot **refuses** and names the option, because the app
has not started yet and the person who typed it is standing there.
`GET /api/config` answers the effective pair, and `GET /api/health` the whole set
of flags this run was given, so a run can be read off the screen — which is what the
Settings dialog's **boot flags** section shows, expiry warning and all, so the
answer to "why does my browser complain" does not need the server console.

### Run

Both systems, once the two builds above are done:

```bash
nojae          # API + UI on http://127.0.0.1:8001
```

Nothing else is required for the Editor. A fresh checkout's WorkBench needs one
thing: the model connection, which **Settings → Servers** writes into the install's
settings store — a fresh one holds no server and says so in the app bar, and until
an agent is given a model no turn can run. The connectors and servers only decide
how far the agent may reach.
