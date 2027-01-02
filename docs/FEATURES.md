<!-- Moved out of README.md so the front page stays short. The prose is
     verbatim -- edit it here, the README links here. -->

# What the app does

The two tabs in detail, the skills folder, and how one configuration and
one streaming layer serve both.

### WorkBench — where the work happens 💬

![The WorkBench tab: the streaming conversation on the right, the agent's tool calls on the left, and the MCP and LSP tools it may use](imgs/workbench-tab.png)

A streaming chat with your configured model, in an **agent** you pick from the
composer: **Chat** (no tools at all), **Code** (file tools and language
servers — the agent that implements, and leaves the tree compiling and tested),
**Architect** (reads and asks, writes only a specification into the planning
store), and **Todo builder**, which turns a specification into a numbered lot of
tasks and is defined by the app.
An agent replaces the persona sent to the model, decides whether a whole tool hub
reaches it at all, and names the model the turn runs on; it can only ever narrow
what Settings already allows. The composer opens on the agent this browser used
last, like the theme and the other per-browser preferences.

The **pencil** beside that dropdown opens the **Agents** dialog: the store's agent
rows in a list under a toolbar of three verbs — add, save, delete — each acting on
**the selected agent**. A row's form holds a label, the two hub switches, the
persona, the cap on that agent's tool loop and its model, with the app's caps
enforced as you type; a save writes just the agent in view and leaves the dialog
open. The four agents nojae ships with are listed there too, and the app-owned
**Todo builder** is the read-only one: its tab renders, its model is yours to set,
and everything else about it is re-asserted from code at every boot, so no edit —
here or anywhere — can drift it. An agent with no model shows a warning beside the
pencil and cannot be sent to; the fix is either to give it a model in that dialog
or to pick an agent that has one.

**Batch mode** runs a task lot out of the planning store: the tasks of one
`taskified` documentation, in `position` order, with the row at position 0 as the
lot's big picture, which rides on every request. The dialog offers one entry per
taskified documentation of the tab's workspace, by title and with its task count.
One task is one chat turn; the app reads the task's body from its row and puts it
in the message, because there is no file for the model to open. A task counts as
finished when the agent **marks its row `done`** through the planning connector —
that write is its acknowledgement — so a row still not `done` is relaunched with
a note saying why, up to three times, after which the lot aborts. Each relaunch
first waits a rising interval (5s, then 15s, then 30s), so a slow trailing write
is absorbed rather than costing a wasted turn; Stop cuts that wait short. An
endpoint that refuses mid-task is waited out by the round wait described under
[One configuration, one streaming layer](#one-configuration-one-streaming-layer),
not by a relaunch: the turn is not lost, so the lot sees its usual outcome and
its own rules are untouched — a wait that runs out of budget still ends the lot.
A refusal that says the prompt **exceeded the model's context window** is the one
hard refusal a lot does relaunch: the oversized prompt is gone with the
conversation reset between attempts, so the retry starts on a fresh context and
counts against the same three-retry budget.
The agent is pinned when the lot launches
— the one the composer's dropdown shows, the same agent a standard session of that
choice would run as — so moving the composer's choice mid-lot reaches no task, and
a lot whose selected agent is missing or has no model refuses at launch rather
than running under an agent nobody chose. The conversation is reset between tasks,
and continuity comes from disk and from the lot's own rows: git, the files the
tasks changed, and the big picture re-sent on every turn.
Batch mode refuses to start unless the connectors it depends on are on — including
the planning connector, which is what marks a task done — and unless the selected
agent can reach them.

A **reply belongs to the tab that started it**, not to the folder it runs on. So a
workspace where a lot is running in one tab can be talked to in another: that
second tab has its own agent, its own conversation, its own draft and its own
meters, and the two progress side by side without either waiting on the other.
**Pause** reaches the reply of the tab that asks and no other. A tab is only ever
serial with itself, so a second message in one tab while its own reply streams is
refused, in a sentence that names this tab rather than the folder. What stays the
folder's is what cannot be two: the batch lot — one per folder, so a second
launch is refused naming that folder, whichever tab asks — and the tools, since
an MCP or LSP restart is refused while any reply streams there, because a restart
would tear down the very processes both replies are calling. Closing or reloading
one tab ends only that tab's turn.

Around the composer: the reasoning and tool panel (every tool call, its result
and the server that answered), image attach when the model in view accepts images,
the prompt-helper bullets (the install's, so the same bullets answer in every
workspace — as many as you have added, and no fixed count), and Save / Load of a
conversation as a plain JSON file. Markdown renders with KaTeX, highlighted code
and Mermaid diagrams, always through the sanitizer.

An agent that needs a decision to carry on can ask for it with a click: the
question is drawn inside its own reply as a few short options, and the reply
waits for the choice. The option you pick is what the agent acts on, in that same
reply, with everything it was holding still in mind — no new prompt, no
re-explaining. The **X** at the card's corner says none of them fits: the
question is dropped, the cursor lands in the prompt field and you say it yourself.
Any agent that may reach its tools can ask, and the affordance is switched off
per conversation by the **Interaction** row of the WorkBench **Tools** panel's MCP
list, beside **Console**, **File editor** and **Planner**; with it off, the agent
simply asks in prose, as it always did.

When the model endpoint refuses and could answer later, one quiet line appears in
that strip for as long as the wait lasts — **`Reconnecting 2/3`**, then the
endpoint's own sentence quoted exactly as it came, and the seconds until the
request goes out again. Nothing else changes on screen: the conversation gains no
message and no marker for a wait, the composer stays shut and the running
indicator stays lit, because the reply is still in flight — and **Stop** ends the
wait at once.

The app bar also shows this tab's working folder, and **Select another
workspace** beside it opens a **Browse for folder** dialog — a lazy walk of the
server's filesystem, restricted folders hidden — whose **Apply** points the tab's
tools, tree and terminals at the chosen folder.

The app bar carries the session meters: the elapsed clock, the generation speed
and the context-window occupancy. They describe the **conversation**, not one
reply, so they keep their figures when an answer lands and the next question
continues the same totals. Only **Restart conversation** in the composer puts
them back to zero — and the connector wizard's reasoning belongs to **no
conversation**, so its model calls add to none of these figures and none of
their numbers is shown. The clock counts the time the conversation worked: it
**excludes** the seconds a turn spent waiting on the model endpoint — a wait is
neither inference nor thinking, so a 40-minute provider outage is not a
40-minute session — while the turn's own span **keeps** them. The speed figure
holds either way, since a wait contributes no token.

The session's own meters share the status strip with the session's file list: every
file git reports as changed in this working location, **green** for one new since the
last commit and **amber** for one modified. Those names are **links**, and the bullet
decides what a click opens: the file, as an ordinary tab, for a green row; its
**diff** — the last committed version beside what is on disk — for an amber one.
Either way the click switches to the Editor tab and opens into its existing tabs,
closing nothing. The one row that is not a link is a file git reports as **deleted**:
it keeps its amber bullet, is named "(deleted)", and carries no action, because there
is no content left to open.

`Enter` sends and `Shift`+`Enter` writes a new line. The toggle left of the Stage
button swaps the two, so a long message can be finished — and reread — before it
is sent. It is a preference of this browser, remembered between sessions.

`Ctrl`+`Enter` — `Cmd`+`Enter` on a Mac — or the **Stage** button beside that
toggle stages the draft instead: the message, with its images, moves to a
numbered strip above the draft preview, and the composer empties for the next one,
so a brief spanning several messages is written before the model sees any of it.
Staging is not about newlines, so it means the same under either setting of the
toggle. A row of the strip can be removed, or pulled back into the composer to be
edited, and the sending key then sends the whole set as **one** turn — the strip
in its order, then the draft — on one connection, with one reply and one set of
meters answering for all of it. Images belong to the message they were attached
to, and a message may carry several; up to six images fit across what one turn
carries, and the seventh is refused as you attach it. Restarting the conversation
clears the strip with it.

`Ctrl`+`ArrowUp` — `Cmd`+`ArrowUp` on a Mac, where the command key is the chord
and `Ctrl`+arrow is an OS-level gesture that never reaches the app — walks the
composer back through **what this workspace was asked**: the newest ask first,
then older ones, and `Ctrl`+`ArrowDown` back toward the newer. The half-written
draft is the bottom of that walk and always comes back, exactly as it was, an
empty field included; a recalled message is an ordinary draft, so editing it and
sending it adds the edited text. The walk ends on a send, a Restart or another
workspace, and reaching either end is a silent no-op — nothing is said, and no
message is owed at the far end. Like typing, the chord does nothing while a reply
streams or a lot owns the conversation.

The memory is the **workspace's**, held in the app's own store, so it survives a
Restart, a tab close and an app restart, and every agent sees the same one per
folder. It holds **distinct** messages: a text already in it is not written
twice, so walking never offers the same ask twice, and a message over 8000
characters is not remembered at all. `--last-sent-message-buffer` sets how many
it holds — **200** by default, **1000** at most, and `0` switches the feature off
— and the Settings dialog's boot-flags section reads the number this run booted
with.

What it is **not** is worth as much as what it is. It is not a search, not a
history list, not the conversation's and not the agent's: there is no picker, no
list to browse and no way to drop one entry, and the composer's field is the only
place it is ever read. Nothing in it reaches a model, a system message or a tool
result — it is an input affordance of the field, and a lot's task instructions,
which arrive as user turns too, never enter it.

Every reply carries its own copy button, on the top-right corner of its panel:
half-visible until the pointer enters the card, it puts that one answer on the
clipboard as the model wrote it. The composer's own button above the textarea is
the one that copies the whole conversation, as markdown.

### Editor — the same tree, in your hands 🗂

![The Editor tab: the same file tree, a Monaco pane and a real terminal in one screen](imgs/editor-tab.png)

This tab's folder as a file tree and a Monaco pane: create, rename, move and
delete, save with a diff against the last commit, git status badges on the rows,
a search that answers for the same set of files the tree lists, and **one
terminal per connection**, on the platform's pseudo-terminal — `$SHELL` on
POSIX, Git Bash on Windows. The terminal's header carries the session's pid,
path and state beside two buttons that renew and kill the shell, and a chevron
that folds the pane away so the code pane takes the room — click it again and
the terminal comes back at the height you left it.

Nothing here is destroyed. Every save keeps the bytes it replaced in a backup
folder, and a delete moves the file into a dated batch under the reserved
`.nojae/trash/` of the current workspace (kept 30 days), so a restore is
one `mv` away. `Ctrl`+click a group of rows, right-click, `Move to…`: the set
moves whole in one request, and a file that is open keeps its tab and its
unsaved edits at the new path.

The code pane is served by the same language servers the WorkBench tools use:
`Ctrl`+click a name to land on its definition, hover a symbol for its type and
docstring, and find its references — answered about the buffer on screen, unsaved
edits included. They are the servers you declared and switched on for the
conversation, so a server switched off in the WorkBench **Tools** panel is a dead
`Ctrl`+click here too. Setting the servers up is *The LSP setup file*, under
[Configuring the app](CONFIGURATION.md#the-lsp-setup-file--nojaelsp-settingsjson).

The status bar along the bottom of the screen names the server serving the file
on screen and answers the question an editor without it would answer with a lie
— *is this file OK?* A real defect is underlined in red, marked on the overview
ruler so an off-screen one still shows at the right edge, and named by hovering
it; fixing it takes the underline away, hints and information are counted
without a mark, and the underlines stay put while the pane is read-only — a
running lot owns the folder between its task turns. A file no server claims gets
none and the bar says why, reading **analysing…** until an analysis exists and
**no problems** only once a server has actually judged the file. One control in
the strip re-checks by hand.

Its right edge answers a different question — *what is this buffer?* — the way a
code editor does: the caret's line and column, the indentation the buffer
actually uses (`Spaces: 2`, `Tab: 4`), its line ending (`LF` / `CRLF`) and the
file's kind by its grammar's own name (`JSON`, `Python`). The indentation is the
one Monaco guessed from the text rather than a default, and these fields are
absent — not stale — while a diff tab, a preview or an empty pane is on screen.

Each tab remembers **where you were reading it**: switch away and come back and
the pane is scrolled to the same line, with the caret where you left it.

The Editor's writes are the browser's own surface — never reachable from a
connector, a tool or a chat path — and they land while a reply streams: the pane
is yours to type into while the agent works. Only a view tab, which has no buffer
to type into, or a running lot, which owns the folder between its task turns,
still holds it read-only. What a save still meets is the file's own modified
time: a file that moved on disk since the buffer was read is not overwritten, and
the buffer is marked instead — most often the cause is the agent's own edit of
the file in front of you. That the writes are reachable from the browser and from
nothing else is asserted by a test rather than trusted.

### Signing in — the gate a boot can ask for 🔐

A run booted with a **credential** (`--user` and `--password`, given together
or not at all) asks every browser to sign in before it may use the app; a run
without them serves as it always did, and no sign-in screen exists. Signing in
trades the pair for a cookie the browser carries from then on — one month, read
by no script, and the only thing the browser ever holds of the credential.
`/api/health` is the one route an unauthenticated caller may read, and its
answer of *must this caller sign in?* is computed **per caller** — a refreshed
tab still holding a valid cookie never sees the sign-in screen.

Whether a tab is signed in is **shared state, re-askable while the tab runs**:
every screen reads the same answer, and a tab that is already up can discover
it is signed out — a refusal on any gated request, or a terminal socket closed
for sign-in, reaches one shared seam that the whole app consults. The sign-in
screen then covers the surface, but nothing is torn down: the transcript, the
layout, the open Editor buffers and the terminal stay mounted behind it.

About a lost sign-in the app makes exactly **one statement**: the app bar's
connection indicator gains a fourth state — **"Authentication error"**, beside
its `Checking…`, `Connected` and `Disconnected` — and a refused tab never reads
"Connected", whatever the open health probe answered. The label sits in the
indicator's reserved slot, so it resizes nothing and carries the detail only in
its tooltip; the same indicator is hosted on the sign-in screen in the bar's
own right-hand slot, where its label is the screen's only statement about the
session. The server's refusal sentence is **never painted by the app surface** —
no bar line and no error line repeats it — and a failure that is *not* about
sign-in keeps surfacing exactly as before, in the place that owns it. The one
place the refusal sentence still appears is the sign-in form's own error line:
it concerns the pair just typed, and a locked-out address is answered with the
same sentence as a wrong one, so the form never counts attempts and never
diagnoses.

A **batch lot that loses its sign-in is stopped**, not suspended: the task in
flight is abandoned, the lot ends there — never advanced, never reported as
finished — with an outcome of its own saying it stopped because the sign-in was
lost. The transcript and the lot's position stay on screen as they were, and
**nothing resumes by itself** after signing in: the lot is started again by
hand. The folder's lot slot is nonetheless released — locally when the ending
could not reach the server, and re-asked once after the next sign-in if it was
— so a stopped lot never leaves its folder refusing the next launch.

A successful sign-in **returns the tab whole**: every read the sign-out had
refused is asked again — the gate, the install's rows, this tab's folder — the
tab's session id is re-minted so the next turn carries a usable one, and no
stale refusal is left on screen; no reload is needed. The cookie is the only
"remember me", and it dies with the process that signed it: any restart of the
server asks every open tab to sign in once again. See the known limitation
under [Serving nojae over HTTPS](HTTPS.md#known-limitations).

### Skills — packaged know-how the agent reads on demand 📚

A **skill** is a folder holding a `SKILL.md` file: one procedure, one file
format, one house style, written down once. You put such a folder inside a
`.agents/skills` folder — either in the **workspace**, so it travels with the
checkout, or in your **home folder**, so it is available in every workspace —
and the agent starts every conversation already knowing it exists.

What the agent is given is the **catalogue**: every skill's name, its
description, and the path of its `SKILL.md`. That is all it sees until it needs
one — the body of the file reaches the conversation only when the model opens
it, and only when the subject of the conversation actually matches the
description. So the description is the part doing the work: write it as an
answer to "when should this be used?".

The header needs two fields: `name`, matching the folder that holds it, and a
one-line `description` saying what the skill is for and when to use it.

```markdown
---
name: commit-message
description: How this project writes git commit messages. Use when committing, or when describing a change in words.
---

Subject line: imperative, under 50 characters, no trailing period.

Body: what changed and why, wrapped at 72 columns. Never list files the diff
already shows.
```

That is a whole skill — copy it to `.agents/skills/commit-message/SKILL.md` and
it works. **Nothing needs enabling**: there is no setting, no dialog and no key
for this. Put the folder there and the next message sees it; edit the file and
the next message sees that; delete the folder and the next message has no such
entry.

One condition: a skill is offered only to a turn that has a connector able to
open a file, so an agent with no tools is never told about a list it could not
read.

A skill stays **your file**: the catalogue tells the model never to create,
rename, edit or delete one, so a skill is written by you — in the Editor, or by
copying a folder in. It is an ordinary project folder, not a reserved one.

**Skills are a convention, not one product's property**, so a collection
installed for another agent product is usually a folder of valid skills
already. nojae scans `.agents/skills` and nothing else, so the bridge is a link
you make:

```bash
# reuse a machine-wide collection installed for another product
ln -s ~/.other-product/skills ~/.agents/skills

# reuse a project's collection
ln -s ../.other-product/skills .agents/skills
```

Two things a link costs, both better read here than discovered by being
confused:

- **A link is followed, and it is judged where it lands.** Inside the workspace,
  the connector resolves the link and applies the workspace policy to the
  target, so a link out of the workspace is not a way to read a file the policy
  refuses. Outside it, the connector's own deny-lists apply to the target — a
  collection under a folder that holds credentials is refused there too.
- **A link whose target is outside the workspace is catalogued with its real
  path**, and that is the path the agent is told to open. Correct, but
  surprising the first time: the entry does not sit under your project.

### One configuration, one streaming layer

Both tabs call the model through the same client against an
OpenAI-compatible endpoint — llama.cpp, vLLM, or a hosted one — so adding a model
is configuration, never code. Every reply is one stream that closes with exactly
one terminal event, so a paused answer still ends as a kept partial turn.
Configuration changes are live the moment the Settings dialog saves them; a
hand-edit of a hub declaration file is picked up by its **Refresh**, and only the
install's own technical settings — the **boot flags** the app was started with —
wait for a server restart. That restart is the **power button in the app bar**,
the app's one restart-the-process control; the boot-flags tab reads the flags and
holds no control of its own.

When that endpoint answers a request with a failure that says *ask again later* —
a provider-side `5xx`, a rate limit, a refusal to connect, a stalled read — the
turn does not end there: nojae waits out the pause and sends the **identical**
request again, until the endpoint answers usefully or the budget of
`--network-max-retry` is spent. That is where the whole guard sits and why it
is invisible to the browser: the link that broke is between **this server and the
endpoint**, never the one between the page and the server — the page's own
connectivity is innocent and is never watched. The resume is exact rather than
approximate, because the failure lands before a single byte of the reply exists:
the replay carries what the failed attempt was about to send, the earlier rounds'
tool results still in the message list, and the turn closes on its normal
terminal frame — so a batch lot reads its usual outcome and moves on, which is
how an unattended lot finishes by itself instead of waiting for someone to press
Start again.

Two things are deliberately **not** waited on: a hard refusal — a revoked key, an
unknown model, a malformed request, anything the endpoint is certain about — and
any stream that broke *after* text had arrived. Both stay final because waiting
on a diagnosis turns a one-second error line into a silent stall, and replaying a
cut stream would duplicate the text on screen or discard it without saying so.
