# Running the Playtest

How to host the West Wiki playtest from your own computer: start it, let players in through a
tunnel, add their accounts, back it up, and update it. Commands are given for PowerShell (Windows)
and for a macOS/Linux shell where they differ. Run them from the repository root.

For how the pieces fit together, see `doc/DEVELOPMENT.md` § *Local data*.

---

## What runs

`npm run playtest` starts three programs together and stops them together:

| Program | Address | Reachable from |
|---|---|---|
| Knowledge base | `http://127.0.0.1:7390` | this computer only |
| Application (production server) | `http://localhost:3000` | this computer and your local network |
| Front end | `http://localhost:5173` | this computer and your local network |

Players only ever talk to the **front end**. It serves the pages and passes `/api` requests on to
the application. The tunnel points at port **5173** and nothing else.

Everything the playtest knows lives in two files, which belong together:

| File | Holds |
|---|---|
| `data/runtime/playtest/app.db` | accounts, memberships, campaign settings, commitments |
| `data/runtime/kb.db` | the world: regions, locations, characters and their history |

Git ignores both. They exist only on this computer, so back them up (see below).

---

## One-time setup

1. **Node 26.** `.nvmrc` pins it. With fnm: `fnm install` in the repository. On Windows, see
   `doc/DEVELOPMENT.md` § *Developing on Windows*.
2. **Packages:** `npm ci`
3. **The world:** `npm run import:map` creates `data/runtime/kb.db` from the map. Run it once.
   Running it again does nothing.

---

## First start: create your Administrator

The first start creates `app.db` and its first Administrator from two variables. They are read
**only** when `app.db` does not exist yet, never afterwards. The password needs at least
12 characters.

PowerShell. `Read-Host` keeps the password out of your command history:

```powershell
$env:APP_ADMIN_EMAIL = "you@example.com"
$env:APP_ADMIN_PASSWORD = Read-Host "Administrator password"
npm run playtest
```

macOS/Linux (`read -s` doesn't echo the password):

```sh
export APP_ADMIN_EMAIL="you@example.com"
read -rs APP_ADMIN_PASSWORD && export APP_ADMIN_PASSWORD
npm run playtest
```

If something is missing, the launcher refuses before starting anything and names what to fix.

Open `http://localhost:5173` on this computer and sign in with that email and password. Once it
works, close the terminal or clear the variables (`Remove-Item Env:APP_ADMIN_PASSWORD`, or
`unset APP_ADMIN_PASSWORD`). Later starts don't need them.

**Every later start** is just:

```
npm run playtest
```

**Stop** with Ctrl-C. All three programs stop together. If any one of them stops on its own, the
launcher stops the other two and says which one failed.

Keep the computer awake while players are on. Sleep cuts the tunnel.

---

## Letting players in: the tunnel

A tunnel gives your players a public `https://` address that leads to port 5173 on this computer,
without opening your router. Start the playtest first, then the tunnel in a second terminal.

### ngrok

1. Install it: `winget install ngrok.ngrok` (Windows) or `brew install ngrok` (macOS).
2. Create a free account at ngrok.com, then once: `ngrok config add-authtoken <your token>`
3. Start it:

   ```
   ngrok http 5173
   ```

4. Its **Forwarding** line shows an address like `https://something.ngrok-free.app`. That's the
   address you give players.

ngrok shows first-time visitors a warning page with a **Visit Site** button. That's expected. On
the free plan the address changes every time ngrok starts, unless your ngrok dashboard offers you
a fixed domain. Either way, tell players the current address.

### Cloudflare quick tunnel (no account)

```
cloudflared tunnel --url http://localhost:5173
```

It prints an `https://….trycloudflare.com` address. It's random and changes on every start.
(Install with `winget install Cloudflare.cloudflared` or `brew install cloudflared`.)

Whichever tunnel you use, point it at **5173 only**. Never at 3000 (the application) or 7390 (the
knowledge base).

If Windows Firewall asks whether Node may accept connections, you can refuse. The tunnel connects
outwards and needs no inbound rule. Allowing "Private networks" lets people on your own network
use `http://<this computer's IP>:5173`.

---

## Adding players

1. Sign in, then open **Administration** → **Members**.
2. Enter the player's email address, an initial password (12+ characters) and their role (Player).
3. **No email is sent.** Give the player the tunnel address, their email address and the password
   yourself, by a private channel.
4. The player signs in and uses **Change password** on their dashboard to choose their own. That
   also signs them out anywhere else the first password was used.

**A player forgot their password?** In **Members**, use **Reset password** on their row and type a
new one (12+ characters). That signs them out everywhere. Send them the new password privately, and
they change it after signing in, as in step 4. Your own row has no reset button; you use
**Change password** like everyone else.

---

## Backing up

Back up **before every update**, and whenever a session has produced something you would hate to
lose. Copy both files together, with the playtest **stopped**, so they match each other.

PowerShell:

```powershell
$backup = "$HOME\west-wiki-backups\$(Get-Date -Format yyyy-MM-dd-HHmm)"
New-Item -ItemType Directory -Force $backup | Out-Null
Copy-Item data\runtime\playtest\app.db, data\runtime\kb.db $backup
```

macOS/Linux:

```sh
backup="$HOME/west-wiki-backups/$(date +%Y-%m-%d-%H%M)"
mkdir -p "$backup"
cp data/runtime/playtest/app.db data/runtime/kb.db "$backup"
```

Keep backups outside the repository folder.

**Restoring:** stop the playtest, copy both files from one backup folder back to
`data/runtime/playtest/app.db` and `data/runtime/kb.db`, and start again. Always restore the pair
from the same backup: characters in `kb.db` are owned by accounts in `app.db`.

---

## Updating to a new version

1. Tell players. Everyone is signed out by a restart, because sessions aren't kept.
2. Stop the playtest (Ctrl-C).
3. **Back up** (above).
4. Get the new version and its packages:

   ```
   git pull
   npm ci
   ```

5. `npm run playtest`

Your data carries over: the application upgrades `app.db` itself when its layout changes.

**Map changes don't reach a running playtest.** `kb.db` was built from the map once. If the map's
regions or locations change, `npm run import:map` refuses rather than overwrite the world. The only
way to re-import is to delete `kb.db`, which also deletes every character and its history. Don't
do that during a playtest without a plan for the characters, and talk to the knowledge-base owner
first.

---

## Never

- **Never expose the dev server** (`npm run dev --workspace packages/app-be`). Its Administrator
  password is committed to this repository, so anyone could sign in as Administrator. The playtest
  uses the production server and its own `data/runtime/playtest/` files. Keep it that way.
- **Never point a tunnel at port 3000 or 7390.** Only at 5173.
- **Never share the Administrator password.** Create GM or Player accounts for other people.
- **Never commit `data/runtime/`.** Git ignores it; don't force it.

---

## When something goes wrong

| What you see | What it means |
|---|---|
| `A playtest cannot start yet` | The launcher refused before starting anything; follow the lines it prints (import the map, or set the Administrator variables). |
| `EADDRINUSE` / address already in use | Something already holds port 3000, 5173 or 7390, usually a dev server left running. Stop it, then start again. |
| Players get `KB_UNAVAILABLE` | The knowledge base isn't answering. Restart the playtest; if it persists, check the `[kb]` lines in its output. |
| The tunnel address stopped working | The tunnel or the computer stopped (sleep, network). Restart the tunnel and send players the new address if it changed. |
| A player can't sign in | Check their email under **Members**, and that they're using the tunnel's current address. If they've forgotten their password, use **Reset password** on their row (see *Adding players*). Don't create a second account for them: their characters belong to the first. |
