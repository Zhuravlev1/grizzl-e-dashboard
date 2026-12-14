# Grizzl-E dashboard

A local page for a Grizzl-E charger (EVEUS Pro hardware) that reads and changes the charger
through its own web API.

The page shows live readings, session history and every setting with its current value, and every
control changes the charger directly.

## Quick start

You need:

- **Node.js 22.13 or newer.** Check with `node --version`. The project has no dependencies, so there
  is no `npm install`: recorded charges go into Node's built-in `node:sqlite`.
- **The charger's address on your network**, such as `http://192.168.1.69`. Find it in your router's
  list of connected devices. Give the charger a fixed address (a DHCP reservation) in the router, so
  the address in `.env` stays right.
- **The login of the charger's own web page,** the user name and password it asks for when you open
  that address in a browser.

Any computer on the same network as the charger can run it: a laptop, a Mac mini, a Raspberry Pi with
a 64-bit OS.

```bash
git clone <this repository> grizzl-e-dashboard
cd grizzl-e-dashboard
cp .env.example .env    # then fill in CHARGER_URL, CHARGER_USER and CHARGER_PASSWORD
npm start               # or: npm run dev, to restart when a file changes
```

Open http://localhost:8740. To try the page without a charger, run `npm run demo` instead (see
[Demo mode](#demo-mode)).

### Configuration

`.env` is read at start. It holds the charger's login, so it stays out of git.

| Variable                 | Default            | What it does                                                        |
| ------------------------ | ------------------ | ------------------------------------------------------------------- |
| `CHARGER_URL`            | required           | The charger's address, such as `http://192.168.1.69`                |
| `CHARGER_USER`           | required           | The user name of the charger's web page                             |
| `CHARGER_PASSWORD`       | required           | Its password                                                        |
| `HOST`                   | `127.0.0.1`        | `0.0.0.0` opens the page to phones and other computers on the Wi-Fi |
| `PORT`                   | `8740`             | The port the page is served on                                      |
| `DB_FILE`                | `data/charges.db`  | Where recorded charges are kept                                     |
| `RECORD_INTERVAL_MS`     | `10000`            | How often a charge is recorded                                      |
| `LOGIN_CHECK_TIMEOUT_MS` | `45000`            | How long a page-login change waits for the charger to come back     |
| `ENV_FILE`               | `.env`             | The file a page-login change writes the new login into              |
| `DEMO_PORT`              | `8752`             | The port of `npm run demo`                                          |

With `HOST=0.0.0.0` the server prints the address to open from a phone on the same Wi-Fi, such as
`http://192.168.1.0:8740`. The page has no login of its own: anyone who can open it can change the
charger. Keep it on your home network and never forward its port on the router. To reach it from
outside, use a VPN to your home network.

### Keep it running

The dashboard records charges only while the server runs, so on an always-on computer start it as a
service. On a Raspberry Pi or any Linux with systemd, save this as
`/etc/systemd/system/grizzl-e.service`, with your own user and folder:

```ini
[Unit]
Description=Grizzl-E dashboard
After=network-online.target
Wants=network-online.target

[Service]
User=pi
WorkingDirectory=/home/pi/grizzl-e-dashboard
ExecStart=/usr/bin/npm start
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now grizzl-e
journalctl -u grizzl-e -f    # the log
```

If Node came from nvm, put the full path of its `npm` in `ExecStart` (`which npm` prints it).

### Update

```bash
git pull
sudo systemctl restart grizzl-e    # or stop npm start with Ctrl+C and start it again
```

Then reload the page. A restart is needed whenever something under `src/` changed; a change to the
page alone (`public/`) shows after a reload. `.env` and the recorded charges in `data/` are not in
git, so a pull keeps them.

### Demo mode

Run `npm run demo` and open **http://127.0.0.1:8752**. The simulated charger has live readings, an
active charge, completed charges with charts, and sample sessions and events. Try pausing and
resuming charging, changing the current, applying a schedule, or scanning for Wi-Fi. This mode
runs locally without a charger or a project `.env`. Its settings and recorded charges reset on
restart. Stop it with Ctrl+C, or set `DEMO_PORT` if port 8752 is in use.

### Troubleshooting

- **`Missing CHARGER_URL, …`** at start: `.env` is missing or incomplete. Copy `.env.example` to
  `.env` and fill it in.
- **`Port 8740 is taken`**: another program uses the port. Set `PORT` in `.env` to a free one.
- **`No such built-in module: node:sqlite`**: Node is older than 22.13. Update it.
- **The page stays on "Connecting" or goes offline**: open `CHARGER_URL` in a browser on the same
  computer. If the charger's own page does not open, the address is wrong or the charger left the
  Wi-Fi; if it asks for a login that `.env` does not match, fix `.env` and restart.
- **Readings stall now and then**: the charger serves one connection at a time and drops the one in
  progress when another arrives. Close the charger's own page in other tabs while the dashboard runs.
- **A phone cannot open the page**: set `HOST=0.0.0.0`, restart, and use the address the server
  prints. On a Mac, allow incoming connections for Node when macOS asks.

## Using the page

The page has five tabs: Home (live status, session, quick controls, chart, recent sessions),
Schedule (windows, rates, limits, the charger clock), History (recorded charges with date filters
and totals, plus a charger-log view), Network (Wi-Fi, hotspot, page login) and Advanced (adaptive
mode, charger options, cloud, device). Each has its own address, such as `/#schedule`, so a reload
or a bookmark opens the same tab. Use the sidebar on a wide screen or the floating **Menu** button
on a phone; the button slides away while you scroll down and comes back when you scroll up. The logo
always leads back to Home.

When the charger holds a charge back, Home says why under the status: the limit's name, and a line
on what it means, such as when the schedule window opens and how long until then, or which session
limit was reached. Select the limit to open the page where it is set: Schedule for schedules and
session limits, Advanced for adaptive mode.

The session card counts the way the charger does: a session runs from plug-in to unplug, waiting
for a schedule included, so **Plugged in** is that whole time. **Average power** counts only the
readings the dashboard recorded while current flowed (0.5 A or more), so a wait does not pull it
down; it shows "—" until the dashboard has recorded some charging in that session.

### Good to know

- **The cloud overrides the schedule.** With **Connect to the cloud** on (Advanced), the Grizzl-E
  cloud starts a charge within seconds of connecting, and the charger's own schedule does not stop
  it. Seen on firmware GRM070A-R3.06.0. Keep the cloud off to charge by the schedules set here;
  with it on, the Grizzl-E app decides when the car charges.
- **A pause wins over the schedule.** **Pause charging** stops the charger until you select
  **Allow charging**, whatever the schedule says. After that the schedule applies again.
- **The cloud can hold the current.** While it does, Home shows "External limit" and the current
  limit here is locked; change it in the app.

## Languages and themes

The page speaks English and Ukrainian, and has a light and a dark theme. The language follows the
charger's own page language, set under Advanced: UA shows Ukrainian, and EN, FR and SP show English.
The theme switch sits in the header. The first visit follows the browser's language and the system
theme until the charger answers; both are remembered in `localStorage`, and `public/boot.js` applies
them before the page draws, so it never flashes the wrong theme or language.

Each language is one entry in `public/locales/index.js`: its dictionary, how it writes numbers and
dates, and which of the charger's languages it stands for. The dictionaries sit side by side, one
file per language, `public/locales/en.js` and `public/locales/uk.js`, and hold the same ids:
`'tabs.home': 'Home'` in one, `'tabs.home': 'Головна'` in the other. A text that counts something
holds one form per plural category instead of a single string.

Nothing else holds text. The code asks for it by id, `t('tabs.home')` or `tc('sessions.count', 3)`
from `public/i18n.js`. `index.html` is written in English, so the page reads right before any
script runs, and each element names the id of its text in `data-i18n`, or in `data-i18n-title`,
`data-i18n-aria-label` and `data-i18n-placeholder` for those attributes. English is the source
language: an id a language lacks falls back to it.

`test/i18n.test.mjs` keeps the three in step. It fails when the page or the code names an id that
`en.js` does not have, when `en.js` has one nothing uses, when the English in `index.html` differs
from `en.js`, and when a language misses an id, a value the text is filled with, or a plural form
it uses, so a new label cannot ship in English only.

To add a text, give it an id in `en.js` and in every other dictionary, then use the id.

To add a language:

1. Copy `public/locales/en.js` to, say, `public/locales/fr.js`, rename the export and translate the
   values.
2. Add it to `Locales` and `LocaleDefinitions` in `public/locales/index.js`, with the charger
   language it follows (`2` is FR, `3` is SP).
3. Add its code to the `locales` list at the top of `public/boot.js`. That script runs before the
   modules load, so it keeps its own copy, and the test fails while the two lists differ.

## Editing

The Home controls write to the charger when you use them. Pending changes and errors appear beside
the control. Confirmations appear briefly at the bottom of the screen. The current limit accepts an
exact amperage as well as slider input. Anyone who can open the page can change the charger, so
with `HOST=0.0.0.0` that is anyone on the home network.

Schedule, rate and session-limit edits stay in the browser until you select **Apply changes**.
The charger accepts one setting at a time. If a write fails, the editor shows the result for each
attempted field and keeps the remaining edits available. The schedule summary follows the charger
clock and shows the next charging window or rate change.

Some changes ask first, because they cannot be undone or can take the charger off the network:
resetting a counter, turning every limit and schedule off, a factory reset, and every save on the
Network tab.

The Network tab works as a form instead. Wi-Fi, hotspot and page login each have their own Save
button, which lights up once something in that section changed. A password field left empty keeps
the saved password. **Scan for networks** lists nearby networks and lets you choose which Wi-Fi
slot to put one in. If a save restarts the charger, the form checks when it is reachable again.

- **Wi-Fi** saves all three networks, static IP and MAC binding at once. The charger restarts to
  apply it and is off the network for about a minute. If a name or password is wrong, it cannot
  come back: join its own hotspot and open `http://192.168.4.1` to fix it. That is why the hotspot
  is best left on "Always on".
- **Hotspot** changes when the charger's own Wi-Fi is on, and its name and password. A new name or
  password restarts the charger.
- **Page login** changes the login of the charger's page, which is also the login this server
  uses. The server tries the new login until the charger answers to it, then writes it into
  `.env`, so it keeps working after a restart. If the charger does not come back within 45 seconds, the page says so and the new
  login has to go into `.env` by hand.

## How it works

```
browser ──GET  /api/status─────────────▶ server.mjs ──POST /main──────────▶ charger
browser ──GET  /api/sessions───────────▶ server.mjs ──POST /get_logResult─▶ charger
browser ──GET  /api/network────────────▶ server.mjs ──POST /init──────────▶ charger
browser ──POST /api/settings───────────▶ server.mjs ──POST /pageEvent─────▶ charger
browser ──POST /api/actions────────────▶ server.mjs ──POST /pageEvent─────▶ charger
browser ──POST /api/network/station────▶ server.mjs ──POST /config────────▶ charger
browser ──POST /api/network/hotspot────▶ server.mjs ──POST /configAP──────▶ charger
browser ──POST /api/network/page-access▶ server.mjs ──POST /configHttp────▶ charger
browser ──POST /api/network/scan───────▶ server.mjs ──POST /scan, /scanResult▶ charger
browser ──GET  /api/events─────────────▶ server.mjs ──POST /getLogData─────▶ charger
browser ──GET  /api/events.csv─────────▶ server.mjs ──POST /getLogData─────▶ charger
browser ──GET  /api/charges────────────▶ server.mjs ──reads───────────────▶ data/charges.db
browser ──GET  /api/charge?id=…────────▶ server.mjs ──reads───────────────▶ data/charges.db
```

The server holds the login, so it never reaches the browser, and it caches answers (one second
for status, fifteen for sessions, thirty for network settings, a minute for the event log), so
several open tabs ask the charger only once. A write clears the cache it affects, so the next read
shows the new value.

### Layout

```
server.mjs          starts the process: reads the config, builds the app, listens
src/
  app.mjs           builds every layer and hands each one what it needs
  config.mjs        the environment, read once
  errors.mjs        the errors the layers pass up, turned into a status code in src/http
  http/             routes, the same-origin and JSON checks, responses, static files
  services/         what the dashboard does: status, settings, network, event log, charges, counters
  repositories/     where data lives: the charger and its caches, the SQLite tables, .env
  clients/          the HTTP connection to the charger
  models/           what the data means: shapes, rules and encodings, with no I/O
  utils/
public/             the page
```

A request goes one way down: a route calls a service, a service calls a repository, and a repository
calls the charger or the database. The models are plain functions every layer may use. Nothing
reaches back up, and only `src/app.mjs` knows which class gets which.

The charger serves one HTTP connection at a time and drops the one in progress when another
arrives, so `src/clients/charger.client.mjs` queues every request, reads and writes alike, and sends the next only
when the last has answered.

`/init` returns every Wi-Fi password and the page password in plain text. The server never passes
it on: `src/models/network.model.mjs` picks the fields the page shows and replaces each password with
`passwordSet: true | false`, and only that projection is cached. The page has no login of its own,
so anyone on the home network can open it; that is why the passwords stay on the server.

Writes have a few rules:

- Every write needs a JSON body and a request from this page itself (`Origin` and
  `Sec-Fetch-Site`), so another site open in the same browser cannot change the charger.
- `src/models/write.model.mjs` turns each change into the exact form the charger's page posts, and refuses a value
  outside what the charger accepts before anything is sent.
- Writes go to the charger one at a time. The log names each write's endpoint and field, never its
  value.
- The charger answers a refused write with HTTP 200 and the reason in the body, so each write says
  which answer means success: `OK` for `/pageEvent` and `/ocppEvent`, an empty body for `/config`,
  `/configAP` and `/configHttp`. Anything else comes back as `422 charger_refused` with the
  charger's words, and the page shows them instead of "Saved".

The browser sends network changes as a difference: what changed, with an empty password meaning
"keep it". The server reads `/init` again, applies the change and posts the full form, so passwords
never travel to the page and back.

`public/model.js` turns the charger's raw fields into what the page shows, and the edited values
back into settings; the labels follow the charger's own web page. `public/app.js` polls every two
seconds while the tab is visible and keeps the last fifteen minutes of readings in `localStorage`
for the chart. The chart draws power, current, voltage, or both temperatures (relay and plug) as
two lines; hovering it, tapping it or the arrow keys read out the values at one moment, and Escape
or a tap elsewhere puts it back to now. `public/editor.js` sends each write and runs the confirmations and the
Network forms.

History reads the charger's event log once a minute while the Charger log view is open. `src/models/event-log.model.mjs` parses
the CSV on the server; `public/events.js` rebuilds each charging session from its start, meter
readings and end, names each event in plain words, groups them by day and folds a run of the same
event (Wi-Fi lost ×12) into one line. "Key events" hides the cloud chatter (heartbeats, meter
readings, acknowledgements); "Everything" shows every row. The list shows 20 events a page, newest
first, with Newer and Older to page through. Download CSV saves the raw log. The charger has no way
to read part of the log, so the server always reads it whole (cached for a minute); the summary and
the sessions come from that same read and cost nothing extra.

### Recorded charges

The charger keeps no readings inside a charge: `/get_logResult` holds the last four sessions as
totals, and the event log has meter readings only while the cloud is connected. The Grizzl-E app's
charge details come from the cloud, which stored those readings. So the server records each charge
itself.

`src/services/charge-recorder.service.mjs` reads `/main` every 10 seconds (it shares the status cache, so it costs the charger no
extra request while a page is open). It keeps them in SQLite, in `data/charges.db`: a `charges` row
per charge (start, when recording began, end) and, while `sessionStarted` is 1, a `samples` row per
reading with this computer's time, voltage, current, power, the session's kWh and cost as the charger
counts them, both temperatures, and the active rate with its price. An 8-hour charge is about
440 KB. The database runs in WAL mode, so a power cut loses at most the last reading, never the
file. The list reads only each charge's last reading; the detail reads one charge's readings.

The History tab lists the recorded charges; one opens with a chart (current, power, voltage or
temperature), the totals, average current, peak power, the voltage range, the time plugged in
against the time actually charging, and the energy and cost under each rate. The split by rate
follows which rate the charger reported as active at each reading, and the cost is the charger's own.

`/api/status` also returns `latestCharge`, the newest recorded charge with its average power over
the readings taken while charging, for the Home session card. The page uses it only when it is the
session the charger reports: still open while a session runs, or ending with the same energy once it
has ended.

It records only while the server runs. Started part-way into a charge, it carries on: what came
before it is one sum, and the detail says how far in it began. Restarted during a charge, it carries
on the same charge; if the charge ended while it was down, it closes it at its last reading.
`DB_FILE` moves the database, and `RECORD_INTERVAL_MS` changes the 10 seconds. `data/` is in
`.gitignore`. `node:sqlite` is still marked experimental, so the npm scripts start Node with
`--disable-warning=ExperimentalWarning` to keep its notice out of the log.

### Counter reset dates

The charger does not say when counter A or B was last reset, so `src/services/counter.service.mjs` keeps it in a
`counter_resets` table of the same database. A reset from the dashboard is dated at once. One made
from the app or the charger's own page is dated when the 10-second reading sees it: a counter grows
only with the lifetime total, so `totalEnergy` minus the counter stays the same until a reset raises
it. That difference is stored with the date, and a page shows the date only while the two still
agree within 0.5 kWh. A reset made while the dashboard was not running therefore hides the date
rather than leaving a wrong one.

### Event log limits

The log has limits worth knowing. Session energy is the last meter reading logged, one about every
16 minutes, so it can be a little short. Events written before the charger set its clock after a
power cut have no time, and are filed under the day that follows. Rows stay in the order the charger
wrote them even when its clock went back, and the list says so where it happened.

## Charger API notes

Everything is a `POST` with HTTP basic auth.

| Endpoint               | Does                                                                         |
| ---------------------- | ---------------------------------------------------------------------------- |
| `/main`                | Returns live state, meters, limits, schedules, rates, firmware               |
| `/get_logResult`       | Returns recent sessions: start date and time, duration, kWh, cost            |
| `/init`                | Returns Wi-Fi and login settings, passwords in plain text                    |
| `/pageEvent`           | Writes one setting as a form body `name=value`                               |
| `/ocppEvent`           | The same, for the cloud settings `ocppEnabled` and `ocppOfflineAva`          |
| `/config`              | Writes all three Wi-Fi networks, static IP, MAC binding and DNS at once      |
| `/configAP`            | Writes the hotspot: `ssidNameAP`, `ssidPasswordAP`, `ssidPasswordAPConf`     |
| `/configHttp`          | Writes the page login: `httpUsername`, `httpPassword`, `httpPasswordConf`    |
| `/scan`, `/scanResult` | Starts a Wi-Fi scan; `/main` reports `scanComplete: 1`, then read the result |
| `/getLogData`          | Returns the whole event log as CSV, oldest first, with no paging             |
| `/cleanLogData`        | **Erases the event log. The dashboard never calls it.**                      |
| `/autoupdate`          | The charger's own firmware update page, linked from the Device card          |

`/getLogData` columns are `TS,Src,Evt,cId,Data0,Data1,Data2,v1,v2,v3,c1,c2,c3,power,energy`. `TS`
is the charger's local time, `0000-00-00T00:00:00` or a year-2000 date until its clock is set.
`Src` is `SYS` (power on, offline mode), `WI` (Wi-Fi), `WS` (the cloud socket), `TX`/`RX` (OCPP
messages to and from the cloud) or `OFF` (OCPP messages saved while offline). `MeterValues` rows
carry volts, amps, kW and the session's Wh; `Data2` carries the session id on the start, meter,
stop and remote-stop rows. About 80 KB covered four months and took a second to read.

`/pageEvent` and `/ocppEvent` also want the field's name in a `pageEvent` header, spelled with that
capital E, and `Content-type: application/x-www-form-urlencoded`. Node's `fetch` lowercases header
names, so `src/clients/charger.client.mjs` posts with `node:http`.

`/config` takes every field in one body, passwords included: `ssidName`, `ssidPassword`, the same
with `2` and `3`, `WifiMode` (3 joins Wi-Fi, 2 is hotspot only), `mac_bind*`, `STA_MAC*`,
`auto_conn*`, `stat_ip_s*`, `stat_ip*`, `stat_gw*`, then `stat_sn` (the subnet mask, read back as
`stat_nm`), `dns1` and `dns2`. Its page checks only that a password is empty or at least 8 ASCII
characters.

Fields worth knowing:

- `state`: 0 power up, 1 self-test, 2 standby, 3 car connected, 4 charging, 5 complete,
  6 disabled, 7 error. `subState` is the limit reason, or the error reason when `state` is 7.
- `evseEnabled` is inverted: `1` means charging is stopped.
- `subState` 9 (outside an error) means the cloud is setting the current through an OCPP charging
  profile. The charger then answers `OK` to a `currentSet` write and ignores it, so the dashboard
  disables the current limit, says the cloud app holds it, and the server refuses the write with
  `409 external_limit`. Change the current in the app instead.
- `tarif`, `tarifAValue` and `tarifBValue` are in hundredths (`432` is 4.32 per kWh), both ways.
- `energyLimit` reads in kWh but is written in Wh; `timeLimit` is written in seconds.
- `timeLimit` reads 500000 or more and `moneyLimit` more than 20000 when the limit was never set;
  the page shows them as not set.
- The undervoltage threshold `aiVoltage` runs from `minVoltage` + 10 to 220 V; the server refuses
  anything outside that.
- In auto adaptive mode `aiVoltageStart` is the voltage measured at the start, and the current drops
  20 % at a 6 % voltage drop, 30 % at 8 % and to the minimum at 10 %. Power mode holds back at most
  200 W.
- `verFWStatus` 0 marks the firmware as not verified. `SNflag` is the result of the serial number
  registration done on the charger's own page.
- `sh1Start`, `tarifAStart` and the other window times are minutes after midnight.
- `aiMode` writes adaptive mode (0 off, 1 voltage, 2 auto, 3 power) and reads back as `aiStatus`.
- `chargeNow=0` turns off every limit and schedule. `rstEM1`, `rstEM2` and `factoryReset` are sent
  with no value, as the charger's own page does.
- `systemTime` is already in the charger's local time, offset by `timeZone` hours from UTC. To set
  the clock, write `timeZone` first, then `systemTime` as Unix seconds.

## Test

```bash
npm test
```

The fixtures in `test/fixtures` are real answers from the charger; `init.json` has its passwords
replaced with fake ones.

`test/server.test.mjs` starts `server.mjs` against `tools/fake-charger.mjs`, a stand-in that
speaks the same API, applies the writes it receives and records them, so every write path is
tested without touching the real charger. Run it on its own to try changes by hand:

```bash
PORT=8751 node tools/fake-charger.mjs
CHARGER_URL=http://127.0.0.1:8751 CHARGER_USER=owner CHARGER_PASSWORD=charger-pass \
  PORT=8752 ENV_FILE=/tmp/fake.env node server.mjs
```

`ENV_FILE` points the login rewrite at a scratch file, so a page-login change against the fake
leaves the real `.env` alone.
