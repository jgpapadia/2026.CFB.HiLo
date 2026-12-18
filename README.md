# College Football Hi-Lo Bowl Pool

Express + Postgres app for a Hi-Lo bowl pool: entrants pick 12 "high" and 12 "low" teams from the Dec 24 – Jan 2 bowl games (incl. the four CFP quarterfinals), plus a required Rose Bowl total-points tiebreaker (hidden until lock). Entry names are unique. High − Low wins. No accounts — entrants choose a PIN to edit their picks until lock. Scores sync from ESPN automatically during bowl week.

## Deploy on Railway (≈10 minutes)

1. **Create a project** in Railway → *Deploy from GitHub repo* → pick this repo (or *Empty project* and `railway up` from this folder with the CLI).
2. **Add Postgres**: in the project, *+ New → Database → PostgreSQL*. Railway creates `DATABASE_URL`.
3. **Link the variable** on the web service: *Variables → + New Variable → Add Reference → Postgres → DATABASE_URL*.
4. **Set the commissioner password**: add variable `ADMIN_PASSWORD` = something strong. (Optional: `POLL_MINUTES`, default 10; `AUTO_SCORES=false` to turn off ESPN polling.)
5. **Generate a domain**: *Settings → Networking → Generate Domain*. Share that URL with the group. Add a custom domain there if you like.

On first boot the server creates the tables and seeds the 26-game schedule. Nothing else to run.

## Day to day

- **Entrants**: open the link → *My Picks* → *+ New entry* → name, email, 4–6 digit PIN, tiebreaker, picks → *Submit*. To change picks later: *Edit an entry with your PIN*. Multiple entries per person are fine.
- **Commissioner**: *Commissioner* tab → password. From there: change or lock the deadline, enter/override scores, rename the TBD CFP opponents once the first round is played, edit any entry, reset a forgotten PIN, mark entries paid/unpaid, post an announcement banner, remove entries, copy all entries as CSV, or force a score refresh.
- **Scores**: the server checks ESPN every `POLL_MINUTES` during Dec 24 – Jan 2 and fills in live and final scores. A game you save by hand is marked *Manual* and left alone by the sync; untick *Manual* to hand it back.
- **Picks privacy**: the API never returns anyone's picks until the pool is locked (deadline passed or commissioner lock), so nobody can peek by refreshing.

## Local run

```bash
npm install
DATABASE_URL=postgres://... ADMIN_PASSWORD=test npm start
# open http://localhost:3000
```

## Layout

- `server.js` — API, schema/seed, ESPN sync
- `public/index.html` — the whole front end (no build step)
