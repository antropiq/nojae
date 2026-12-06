<!-- Moved out of README.md so the front page stays short. The prose is
     verbatim -- edit it here, the README links here. -->

# Serving nojae over HTTPS

By default nojae serves **this machine, on loopback, over plain HTTP** —
nothing to set up, nothing to configure. To put it somewhere another device can
reach, two flags are the whole feature:

```bash
nojae --host 192.168.1.9 --https
```

`--host` takes **one** concrete address or hostname — never an "every
interface" spelling — and the app binds that address **only**, so a LAN address
is reached from the host machine by the same URL a phone uses. `--https`
serves TLS, and it needs `--host`: a certificate names an address, and there is
nothing honest to put in one when the operator has not named the address this
run serves. The flag pair is the entire feature; the sections below are the
lifecycle behind it.

### The offer, and why there is no plain-HTTP fallback

`.certs/` at the install root holds the pair — `nojae.crt` and `nojae.key`. On
the first TLS boot that finds no pair there, the app **asks**: *create a
self-signed one for this host now?* Answer yes and it starts; decline — or have
no terminal to ask — and it **does not start at all**. There is no mode where
the app quietly serves plain HTTP because TLS was missing or was declined: a
half-working app is the dishonest outcome, and a run asked for over TLS serves
TLS or does not serve.

`openssl` makes the pair (on POSIX it is `openssl` on `PATH`; on Windows it is
the one inside the Git for Windows install the terminal already requires). A
generated pair is valid for **365 days** and carries the host first, plus
`localhost` and `127.0.0.1` always, so one certificate stays valid however the
app is later booted.

### The app never replaces a certificate on its own

That rule is deliberate. A folder holding something the app cannot read, or a
pair that has expired, is **the operator's to inspect or delete** —
overwriting it would destroy the evidence of why it stopped working, and could
overwrite a certificate placed deliberately. So generation writes into an empty
folder only, and every other state ends the boot **in words**, naming the folder
and what deleting it makes possible:

- **expired** — the boot names the date and says deleting the folder and
  running again creates a new one;
- **unreadable** — the folder is left untouched so it can be inspected;
- **no `openssl` to read it with** — named, per platform, with the install that
  would supply it.

Renewing is therefore always the same two steps: delete the `.certs/` folder,
run again.

### The expiry warning

Within the last **30 days** of validity the certificate still serves, but the
boot warns with the expiry date and the days left. The console is gone by the
time a browser has a question, so the warning rides on `GET /api/health` too:
the Settings dialog's **boot flags** section shows it, expiry warning and all,
so the answer to "why does my browser complain" does not need the server
console.

### What the browser asks you to accept

No certificate authority is behind a self-signed certificate, so **every
device accepts the browser's warning once** — the first time it opens the app,
and again on each device that has never seen the pair. That is the whole tax
of self-signing; the wire is encrypted exactly as a paid certificate would
encrypt it. The boot log prints the address **with its scheme**
(`https://…`), because a browser handed `http://…` by a TLS server shows an
error that reads like a broken app rather than a wrong URL.

### Plain HTTP is allowed — and says what it costs

Plain HTTP on a LAN address is allowed. On a run that binds a **non-loopback**
address over plain HTTP, the boot warns what that leaves open: the terminal
pane and the model API keys cross the network unencrypted, and every device
that can reach this address can drive the app. Loopback is not the network, so
a run there warns nothing however it is booted.

That warning covers the wire, and the sign-in cookie is part of it: on a
`--https` run the cookie is marked `Secure`, so a browser only ever sends it
over TLS; on a plain-HTTP run there is no such marker, and the cookie — like
everything else on that run — crosses the network in the clear. The app warns
at boot and serves as asked either way; whether a plain-HTTP run should refuse
the gate instead is an open question, and today it does not. The credential
pair, the cookie and the lockout:
[Configuring the app](CONFIGURATION.md#the-installs-technical-settings--the-boot-flags);
what the sign-in screen shows: [What the app does](FEATURES.md#signing-in--the-gate-a-boot-can-ask-for).

TLS on loopback works; it is just not interesting.

### Known limitations

**The server's restart signs every tab out, and the app cannot say so.** The
sign-in cookie is signed with a secret minted **in memory when the app starts**,
so it dies with the process: a restart — a redeploy, a crash, a `Ctrl+C` —
invalidates every cookie the running process ever issued, and every open tab
discovers it by being refused on its next read. There is nothing to record that
would let a tab tell "the server restarted" from "this pair is wrong", so the
refused tab shows its one honest statement — the indicator reading
**"Authentication error"** — and that is the answer: sign in again. Making the
secret outlive the process would change what the credential *is*, from a
boot-time value to an install-time one, and this app deliberately keeps it the
former. The month the cookie names therefore decides only how often a *healthy*
tab is asked; a restart asks every tab, on every run.

A sign-out leaves **no server-side state** behind, either: a signed-in browser
is one that presents a cookie the current process can verify, and nothing is
stored per user — there is nothing to reap when a tab signs out, and nothing to
expire on the server's side beyond the cookie's own month.
