# Repository guidance

## Scope

This repository contains exactly one GNOME Shell extension, **OpenCode Prices**, with all files at the repo root (no enclosing extension folder). Git remote: `git@github.com:mst-ghi/opencode-go-prices.git`; default branch `main`.

The former `opencode-gnome-extension-spec.md` was a one-off build spec. Its useful facts now live in this file and `README.md`; do not recreate it.

## Toolchain and target

- GNOME Shell 46–49 (developed/verified on 48.7). Write directly for this range; no legacy `imports.*` compatibility shims.
- GJS ES modules (`gi://…`, `resource:///org/gnome/shell/…`).
- HTTP via `Soup.Session` from `gi://Soup?version=3.0`; no external libraries.
- Preferences via Libadwaita (`Adw.*`); settings via GSettings.
- Styling via Shell theme variables only (e.g. `-st-accent-color`, `-st-accent-fg-color`) so dark, light, and high-contrast themes work. Never introduce hardcoded colors or emoji icons.

## File map

- `extension.js` — indicator, FREE/NOT FREE tabs, popup model rows, fetch/cache/throttle/stale logic, ranking, notifications, panel label.
- `prefs.js` — `Adw.PreferencesPage` with `SpinRow`, `ComboRow`, `SwitchRow` bound to settings.
- `metadata.json` — uuid `opencode-go-prices@mst-ghi.github.io`, shell versions, `settings-schema`.
- `stylesheet.css` — popup and panel styling.
- `schemas/org.gnome.shell.extensions.opencode-go-prices.gschema.xml` — the only schema definition.
- `README.md` — user-facing docs and developer workflow.
- `logo.png` — 512×512 documentation asset shown at the top of `README.md`. Never use it as the live panel icon; the indicator stays the theme-aware `starred-symbolic`. TODO: upload it in the `extensions.gnome.org` submission icon field.
- `.gitignore` — ignores `*.shell-extension.zip` and `schemas/gschemas.compiled`.

## API facts (verified 2026-12-19; re-check with curl if behavior changes)

```
GET https://opencode.ai/inference/go/v1/models
```

- Prices: `cost.text.input.price` / `cost.text.output.price` in USD per 1M tokens; `0` means free.
- `go.monthly_usage` keys are `go`, `go-plus`, `go-teams` (kebab-case) and may be `null` — render `—`, do not crash.
- `go.featured` (boolean) is the only highlight signal. There is **no** promotion/expiry/badge/tag/expires field. Do not implement a countdown or fabricate an end date.
- `cost.multipliers` are time-of-day factors, not dated promotions; intentionally ignored.
- The catalog contains embedding models (`text-embedding-3-small`, etc.). Always filter `type === "chat"` before ranking.
- The popup has FREE (`effectivePrice === 0`) and NOT FREE (`effectivePrice > 0`) tabs; each tab shows up to `max-models` (default 15) chat models.
- Per-tab ranking: pick that tab's N lowest-effective-price chat models first, then reorder only that fixed set so `go.featured` models come first (each group still price-ascending). Featured status never adds a model outside that tab's cheapest N.
- Effective price: `input * 0.75 + output * 0.25`, constants at top of `extension.js`.
- Panel icon is `starred-symbolic`; `tag-outline-symbolic` is not in the default Adwaita symbolic set on GNOME 48.

## Conventions

- Keep settings keys, uuid, and shell-version metadata backward compatible unless the task explicitly allows a breaking change.
- Any object owning a `Soup.Session`, `Gio.Cancellable`, `GLib` timeout, or signal handler must clean it up in `destroy()` / `disable()`. Never leave detached work.
- Fetch with a per-request cancellable; check HTTP 200 and the expected JSON shape; handle `Gio.IOErrorEnum.CANCELLED` separately.
- Render the last successful cache with a `STALE` marker on refresh failure; show a loading state only when no cache exists.
- Reuse the cache for non-forced refreshes within `REFETCH_THROTTLE_SECONDS` (60).
- Keep `rankModels`, `effectivePrice`, `priceText`, and `allowanceText` as small pure helpers so they are easy to test.
- Wire row clicks through a child `St.Button` `'clicked'` signal, not the `PopupBaseMenuItem` `activate` signal; activating the item closes the popup and hides the copy toast.
- Tab switches also use `St.Button` `'clicked'` signals and only replace the model section, leaving the header, toast, and footer intact.
- Do not edit generated files (`schemas/gschemas.compiled`, `*.shell-extension.zip`, `target/`-style artifacts) by hand.

## Verification gates

Run these before claiming a change is done, and report exact commands and outcomes:

```bash
node --input-type=module --check < extension.js
node --input-type=module --check < prefs.js
python3 -m json.tool metadata.json
glib-compile-schemas --strict schemas/

rm -f opencode-go-prices@mst-ghi.github.io.shell-extension.zip
gnome-extensions pack --force --extra-source=stylesheet.css .
zip -q opencode-go-prices@mst-ghi.github.io.shell-extension.zip schemas/gschemas.compiled
unzip -l opencode-go-prices@mst-ghi.github.io.shell-extension.zip
```

CSS can additionally be parsed with `St.Theme.load_stylesheet()` using the GNOME Shell typelib/library paths available on the dev machine.

## Packaging gotcha

`gnome-extensions pack` does not embed `schemas/gschemas.compiled`. Compile with `glib-compile-schemas --strict schemas/`, then add it manually at the correct archive path:

```bash
zip -q <zip> schemas/gschemas.compiled
```

Confirm the archive contains `metadata.json`, `extension.js`, `prefs.js`, `stylesheet.css`, the schema XML, and `schemas/gschemas.compiled`.

## Install / debug

```bash
gnome-extensions install --force opencode-go-prices@mst-ghi.github.io.shell-extension.zip
gnome-extensions enable opencode-go-prices@mst-ghi.github.io
gnome-extensions prefs opencode-go-prices@mst-ghi.github.io
journalctl -f -o cat /usr/bin/gnome-shell
```

X11: `Alt+F2`, `r`, Enter. Wayland: log out and back in.
