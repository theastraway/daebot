# astra-hands: the shared Mac helper

Reads what is on screen through accessibility, clicks and types, draws the companion and the task bubble, and watches for Esc. Used by Daebot
and by the MIND Mac app. Our own code. It has no network access and no model in it.

## Folder and build

- Source: `agent/desktop/native/hands/` in `theastraway/daebot` (`*.swift`, `Info.plist`). MIND should build from this folder, not fork it.
- Build: `node agent/desktop/scripts/build-hands-helper.mjs [--out DIR]` gives one universal binary, `DIR/astra-hands` (default `agent/desktop/build/bin/`). Needs Xcode or the Command Line Tools. macOS 12 or later.
- Ship it inside your app bundle (`Contents/Resources/bin/`) and sign it with the app's identity and hardened runtime.

## Launch contract

1. The app starts `astra-hands serve` as a **direct child** with pipes for stdin and stdout, and `HANDS_TOKEN=<32+ random hex characters>` in its environment. Make a new token every launch. Never log it.
2. The first line sent must be `{"id":1,"op":"hello","v":1,"token":"<the same token>","app":"Daebot"}`. Anything else and the helper exits with code 3.
3. The helper exits by itself when stdin closes. One helper per app; restart it if it dies.
4. macOS attributes permissions to the **app that started it**, so the user sees and grants your app's name. The app's Info.plist needs `NSMicrophoneUsageDescription` and `NSSpeechRecognitionUsageDescription`, and the entitlement `com.apple.security.device.audio-input`.
5. The helper never asks for a permission unless you send `perms.ask`. Only do that from a button the user pressed.

## Protocol, version 1

One JSON object per line, UTF-8. Request `{"id":N,"op":"...",...}`. Reply `{"id":N,"ok":true,"result":{}}` or `{"id":N,"ok":false,"code":"...","error":"plain words"}`.
Events have `ev` and no `id`. Coordinates are global screen points, origin top left of the primary display.

| op | fields | result |
|---|---|---|
| `hello` | `v`, `token`, `app` | `v`, `version`, `perms` |
| `perms` | | `accessibility`, `screenRecording`, `microphone`, `speech` (booleans) |
| `perms.ask` | `which` | shows the macOS prompt, then the same as `perms` |
| `apps` | | `apps: [{pid, name, bundle, front}]` (terminals left out) |
| `snapshot` | `pid?` (default: front app), `max?` (200) | `pid, app, bundle, window, windowId, url?, menus, elements, truncated`. `menus` is the top-level menu titles. An element: `ref, role, label, value?, x, y, w, h, enabled, focused, secure?`. A `ref` is good until the element goes away (`stale`); the same element keeps its ref across snapshots. The choices of an open pop-up menu are listed as `MenuItem`. After 5000 refs the table starts over and old ones are `not_found` |
| `run.begin` | `run`, `mode` (`show`, `background`, `full`, `guide`), `pid?`, `behind?` (no pid, and your own window is in front because the user typed there: use the app behind it, brought forward in `full`), `ignoreKeys?` (such as `["opt+shift+space"]`) | starts a run and clears an old stop. All `act` calls need a live run. `busy` when another app's helper has one: one live run per Mac user |
| `run.target` | `run`, `pid` | change the app a background run works in |
| `run.resume`, `run.end` | `run` | |
| `stop` | | stops the run now |
| `act` | `run`, `kind`, see below, `confirmed?` | `done` or `shown`, `how`, `verified` (true, false, or absent when it cannot be known) |
| `grab` | `pid`, `maxWidth?` (1366) | one window: `jpeg` (base64), `width, height, x, y, scale` (picture pixels per point), `masked` |
| `point` | `ref` or `x,y`, `text?` | moves the companion there |
| `point.hide` | | |
| `bubble` | `title, steps: [{text, state}], ask?: {id, text}`, `state?` | shows or updates the task bubble |
| `bubble.hide` | | |
| `watch` | `hold`: `ctrl_option` (both, nothing else), `right_option`, `right_command`, `fn` or null | starts or stops hold-key events |
| `listen.start`, `listen.stop` | `locale?` | on-device speech only |

`act` kinds: `click`, `double_click`, `right_click` (`ref`, or `x,y`); `type` (`text`, `ref?`, `replace?`); `press` (`keys`, such as `cmd+t`);
`scroll` (`dir`: up, down, left, right, top, bottom; `amount?` pages; `ref?`); `drag` (`ref` or `x,y`, then `toRef` or `toX,toY`); `choose` (`ref` of a pop-up button, `text` of the choice); `open` (`app` or `url`); `menu` (`path`, such as `["File", "New"]`).

Events: `{"ev":"hold","down":true}`, `{"ev":"stopped","reason":"esc"|"button"|"client"}`, `{"ev":"paused","reason":"mouse"|"keyboard"}`,
`{"ev":"user_step"}` (guide runs: about 0.6 s after the user's last click or key in the target app), `{"ev":"bubble","action":"resume"}`, `{"ev":"bubble","action":"yes"|"no","ask":"<id>"}`, `{"ev":"speech","text":"...","final":false}`, `{"ev":"speech.error","error":"..."}`.

Background runs: `click` on a pop-up button, and `choose`, answer `covers` when the menu would open over the app in front. Ask the user, then send it again with `cover: true`.

Error codes: `covers`, `bad_request`, `no_run`, `stopped`, `paused`, `no_permission`, `terminal`, `secure_field`, `needs_confirm`, `not_found`, `stale`, `unsupported`, `busy`, `failed`.

## The planner is shared too

The helper has no planner. The command grammar, planner prompt, instant commands, confirm rules and test cases are plain JSON with a short
spec in `agent/src/hands/shared/` (`README.md`, `hands-v1.json`, `cases.json`), so Daebot and MIND behave the same through their own model routes.

## What the helper enforces, whatever the app sends

- `show` and `guide` runs never produce input. `act` only moves the companion and returns `shown`.
- Terminals are refused, both as the target and as the app that would receive keys.
- A password field's value is never returned, nothing is typed into it (`secure_field`), and it is painted over in `grab`. If the fields cannot be checked while macOS secure input is on, `grab` is refused.
- Controls whose label means send, delete, pay or post, and buttons with no label at all, return `needs_confirm` unless `confirmed: true`. Send that only after the user said yes.
- Return is judged by the focused control: allowed in a field named search, address, url, find or filter, and in the text area of a known editor. Anywhere else, or with Cmd, it is `needs_confirm`. So are Delete outside a text field and Cmd+Q.
- Esc twice within half a second stops the run. After a stop every `act` fails until a new `run.begin`.
- In `full`, any real mouse or keyboard input pauses the run. In `background`, only input that goes to the target app does. Mouse movement is ignored for 1 s after `run.resume` or an answer in the bubble, and `ignoreKeys` never pause.
- `watch` and `listen.*` never start on their own.
- Key presses by the user are looked at only for Esc and the hold key. They are never stored or sent anywhere.
- No capture stream is ever opened. `grab` is one short `screencapture` process at a time.
