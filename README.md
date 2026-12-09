# Grizzl-E dashboard

A local page for a Grizzl-E charger (EVEUS Pro hardware) that reads the charger's own web API.

This version is read-only. The page shows live readings, session history and every setting with
its current value, but the controls are disabled and the local server has no route that writes to
the charger.

## Run

Needs Node 22 or newer, and nothing else.

```bash
cp .env.example .env    # then fill in the charger's address and web login
npm start               # or: npm run dev, to restart on changes
```

Open http://localhost:8740. With `HOST=0.0.0.0` the server also prints the address to open it
from a phone on the same Wi-Fi.

The page has four tabs, following the charger's own page: Home (live status, session, quick
controls, chart, history), Schedule (windows, rates, limits, the charger clock), Network (Wi-Fi,
hotspot, page login) and Advanced (adaptive mode, charger options, cloud, device). Each has its own
address, such as `/#schedule`, so a reload or a bookmark opens the same tab. They sit in a sidebar
on a wide screen and in a bottom bar on a phone.

The page speaks English and Ukrainian, and has a light and a dark theme. Both switches sit in the
header. The first visit follows the browser's language and the system theme; a choice made in the
header is remembered in `localStorage`. `public/boot.js` applies the saved choice before the page
draws, so it never flashes the wrong theme or language.

Ukrainian lives in `public/uk.js`, keyed by the English text it replaces. Text written in
`index.html` is translated in place; text the code builds goes through `t()` in `public/i18n.js`.
`test/i18n.test.mjs` fails when a string in either place has no Ukrainian entry, so a new label
cannot ship in English only.

## How it works

```
browser ──GET /api/status───▶ server.mjs ──POST /main──────────▶ charger
browser ──GET /api/sessions─▶ server.mjs ──POST /get_logResult─▶ charger
browser ──GET /api/network──▶ server.mjs ──POST /init──────────▶ charger
```

`server.mjs` holds the login, so it never reaches the browser, and it caches answers (one second
for status, fifteen for sessions, thirty for network settings), so several open tabs ask the
charger only once.

`/init` returns every Wi-Fi password and the page password in plain text. The server never passes
it on: `network.mjs` picks the fields the page shows and replaces each password with
`passwordSet: true | false`, and only that projection is cached. The page has no login of its own,
so anyone on the home network can open it; that is why the passwords stay on the server.

`public/model.js` turns the charger's raw fields into what the page shows; the labels follow the
charger's own web page. `public/app.js` polls every two seconds while the tab is visible and keeps
the last fifteen minutes of readings in `localStorage` for the chart.

## Charger API notes

Everything is a `POST` with HTTP basic auth.

| Endpoint          | Does                                                                     |
| ----------------- | ------------------------------------------------------------------------ |
| `/main`           | Returns live state, meters, limits, schedules, rates, firmware           |
| `/get_logResult`  | Returns recent sessions: start date and time, duration, kWh, cost        |
| `/init`           | Returns Wi-Fi and login settings, passwords in plain text                |
| `/pageEvent`      | Writes one setting as a form body `name=value`, hotspot `broadcastMode` too |
| `/config`         | Writes all three Wi-Fi networks, static IP, MAC binding and DNS at once  |
| `/configAP`       | Writes the hotspot: `ssidNameAP`, `ssidPasswordAP`, `ssidPasswordAPConf` |
| `/configHttp`     | Writes the page login: `httpUsername`, `httpPassword`, `httpPasswordConf` |
| `/scan`, `/scanResult` | Starts a Wi-Fi scan on the charger, then reads its result           |

`/config` takes every field in one body, passwords included: `ssidName`, `ssidPassword`, the same
with `2` and `3`, `WifiMode` (3 joins Wi-Fi, 2 is hotspot only), `mac_bind*`, `STA_MAC*`,
`auto_conn*`, `stat_ip_s*`, `stat_ip*`, `stat_gw*`, then `stat_sn` (the subnet mask, read back as
`stat_nm`), `dns1` and `dns2`. Its page checks only that a password is empty or at least 8 ASCII
characters.

### Writing network settings later

Because `/config` resends every password, the browser should send only what changed, with an
empty password meaning "keep it". The server then reads `/init` again, applies the change and posts
the full body, so passwords still never reach the page. Two cautions for that version:

- A wrong network, static IP or MAC binding takes the charger off Wi-Fi. Keep the hotspot on
  "Always on" as the way back in (its page is then at `192.168.4.1` on the charger's own Wi-Fi),
  and ask before saving.
- Changing the page login through `/configHttp` also changes the login this server uses, so it has
  to update `.env` in the same step or it locks itself out.

Fields worth knowing:

- `state`: 0 power up, 1 self-test, 2 standby, 3 car connected, 4 charging, 5 complete,
  6 disabled, 7 error. `subState` is the limit reason, or the error reason when `state` is 7.
- `evseEnabled` is inverted: `1` means charging is stopped.
- `tarif`, `tarifAValue` and `tarifBValue` are in hundredths (`432` is 4.32 per kWh).
- `sh1Start`, `tarifAStart` and the other window times are minutes after midnight.
- `systemTime` is already in the charger's local time, offset by `timeZone` hours from UTC.

## Test

```bash
npm test
```

The fixtures in `test/fixtures` are real answers from the charger; `init.json` has its passwords replaced with fake ones.
