# OpenCode Prices

A GNOME Shell extension that surfaces the cheapest OpenCode Go chat models in the top panel.

Click the panel icon to see a popup with the cheapest chat models ranked by effective price. Featured models are boosted to the top and badged, and each row shows your plan's monthly usage allowance. Click a row to copy the model id straight into your opencode config.

Data comes from the public, key-free endpoint [`GET https://opencode.ai/inference/go/v1/models`](https://opencode.ai/inference/go/v1/models).

## Features

- Panel indicator with the cheapest model's effective price (optional).
- Popup with a title, "last updated" timestamp, refresh button, and a **View all models** link to the Go console.
- Ranking restricted to `type === "chat"` models so embeddings do not crowd the list.
- `go.featured` models sorted first and marked with a `FEATURED` badge.
- Per-model input/output price per 1M tokens and the selected plan's monthly allowance.
- In-memory cache: a failed refresh keeps the last good list and marks it `STALE`.
- Short toast after copying a model id to the clipboard.
- Optional desktop notifications when the cheapest or featured model list changes.
- Preferences for refresh interval, number of rows, plan, panel price, and notifications.
- Follows the active GNOME theme: dark, light, and high-contrast. Colors use Shell theme variables and the preferences window uses Libadwaita.

> The Go API has **no promotion expiry field**. `go.featured` is the only highlight signal; there is deliberately no countdown or end date anywhere in the UI.

## Requirements

- GNOME Shell 46–49 (developed and verified on 48.7).
- GJS with ES module support (GNOME 45+) and `Soup` 3.0.
- No third-party runtime dependencies.

## Install

Build and install from a clone of this repository:

```bash
git clone git@github.com:mst-ghi/opencode-go-prices.git
cd opencode-go-prices

# 1. Compile the GSettings schema.
glib-compile-schemas --strict schemas/

# 2. Pack the extension.
gnome-extensions pack --force --extra-source=stylesheet.css .

# 3. gnome-extensions pack does not embed gschemas.compiled; add it at the right path.
zip -q opencode-go-prices@mst-ghi.github.io.shell-extension.zip schemas/gschemas.compiled

# 4. Install and enable.
gnome-extensions install --force opencode-go-prices@mst-ghi.github.io.shell-extension.zip
gnome-extensions enable opencode-go-prices@mst-ghi.github.io
```

Reload the shell to pick up a fresh install: press `Alt+F2`, type `r`, press Enter (X11). On Wayland, log out and back in.

Open preferences with:

```bash
gnome-extensions prefs opencode-go-prices@mst-ghi.github.io
```

## Usage

| Action | Result |
| --- | --- |
| Click the panel icon | Open/close the popup. |
| Click a model row | Copy the model id to the clipboard and show a `Copied …` toast. |
| Click the header refresh button | Force a fetch, bypassing the 60-second anti-spam throttle. |
| Click **View all models** | Open <https://opencode.ai/console/go> in your default browser. |
| See `STALE` | The last successful fetch is shown because the refresh failed. |

Opening the popup also triggers a fetch, but repeated opens within 60 seconds reuse the cache.

## Settings

Managed with GSettings under `org.gnome.shell.extensions.opencode-go-prices`:

| Key | Type | Default | Range / choices | Purpose |
| --- | --- | --- | --- | --- |
| `refresh-interval` | int | `30` | 1–720 minutes | Auto-refresh period. |
| `max-models` | int | `5` | 1–20 | Number of rows in the popup. |
| `plan` | string | `go` | `go`, `go-plus`, `go-teams` | Which monthly allowance to display. |
| `show-price-in-panel` | bool | `false` | — | Show the cheapest effective price next to the icon. |
| `notifications-enabled` | bool | `false` | — | Notify when the cheapest/featured set changes. |

You can also set keys directly, for example:

```bash
gsettings set org.gnome.shell.extensions.opencode-go-prices plan go-plus
```

## How it works

### Data and ranking

The extension fetches the Go model catalog as JSON and:

1. Keeps only `model.type === "chat"` entries (the catalog also contains embedding models).
2. Computes `effectivePrice = input.price * 0.75 + output.price * 0.25` (input-heavy coding workloads). The weights are constants at the top of `extension.js`.
3. Sorts featured models first, then by `effectivePrice` ascending. Free (`0`-price) models participate and naturally sort to the top; they do not get a separate section.
4. Truncates to `max-models`.
5. Displays `go.monthly_usage[plan]` from `go`, `go-plus`, or `go-teams`. A `null` allowance renders as `—`.

The API also exposes `cost.multipliers` (time-of-day price factors) and `go.limited_regions`; the extension intentionally ignores both. `go.featured` has no end date, so no countdown is implemented.

### File layout

```
.
├── extension.js          # indicator, popup, fetch/cache, ranking, rendering
├── prefs.js              # Adw preferences page bound to GSettings
├── metadata.json         # uuid, name, shell versions, schema id
├── stylesheet.css        # Shell theme variable based styling
├── schemas/
│   └── org.gnome.shell.extensions.opencode-go-prices.gschema.xml
├── README.md
├── AGENTS.md             # contributor/agent guidance
└── .gitignore
```

Everything lives at the repository root; there is no enclosing extension directory.

### Lifecycle

`enable()` creates the indicator and adds it with `Main.panel.addToStatusArea()`. The indicator owns the `Soup.Session`, per-request `Gio.Cancellable`, auto-refresh timeout, toast timeout, and settings signal, and cancels/removes all of them in `destroy()`. `disable()` destroys the indicator only.

## Development

Useful checks before proposing a change:

```bash
# Syntax (the files are GJS ES modules; node can parse them).
node --input-type=module --check < extension.js
node --input-type=module --check < prefs.js

# Metadata and schema.
python3 -m json.tool metadata.json
glib-compile-schemas --strict schemas/

# Package and inspect.
rm -f opencode-go-prices@mst-ghi.github.io.shell-extension.zip
gnome-extensions pack --force --extra-source=stylesheet.css .
zip -q opencode-go-prices@mst-ghi.github.io.shell-extension.zip schemas/gschemas.compiled
unzip -l opencode-go-prices@mst-ghi.github.io.shell-extension.zip
```

`gnome-extensions pack` does **not** include `schemas/gschemas.compiled` automatically, so the explicit `zip -q … schemas/gschemas.compiled` step is required. Generated files (`*.shell-extension.zip`, `schemas/gschemas.compiled`) are ignored by git.

Watch the shell log while testing:

```bash
journalctl -f -o cat /usr/bin/gnome-shell
```

See [AGENTS.md](AGENTS.md) for repository conventions and constraints.

## Screenshot

_To be added._
