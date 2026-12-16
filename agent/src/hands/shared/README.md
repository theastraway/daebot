# Hands, shared behaviour (version 1)

The planner without a programming language: `hands-v1.json` is the behaviour, `cases.json` is the test every implementation must pass. Daebot's
is `../core.ts`. MIND runs the same two files through its own model route. The helper contract is `agent/desktop/native/hands/README.md`.
Change behaviour here, add a case, and both apps pick it up. A breaking change makes a new `hands-v2.json`.

## Command format

The model replies with one JSON object per line. Run a line when its newline arrives; run the last line when the stream ends. Skip any line that
is not valid. `commands` lists each command's required fields (`a|b` means one of them). Keep only known fields. Stop reading after `look`, `ask` or `done`.

Types: `path` is 2 or more strings, `seconds` and `amount` are numbers, `replace` is a boolean, the rest are non-empty strings. `dir` is up, down,
left, right, top or bottom. `url` is http or https only.

Commands map to the helper's `act` with `kind` = `do` and the same fields, except: `see` (find it in a picture first, then send `x,y`),
`wait`, `point`, `say`, `look`, `ask`, `done`.

## One request, start to finish

1. **Instant.** Trim, drop end punctuation, try each `instant` pattern in order. `$n` is a group, lower-cased unless `keepCase`. `finalOnly` waits for the end of the request. `not` rejects the match. `onlyIfApp` needs a real installed app. On a partial transcript, run it only after the words have stood still for 350 ms, since "scroll down" may become "scroll down to pricing". No model call.
2. **Clear?** For a partial transcript: `clear.start` matches and `clear.dangling` does not. The first time this is true is the moment the request is clear, and first-action time is measured from it. Call the planner at once, and hold its commands until the words have stood still for 250 ms.
3. **Changed?** Compare new words with what was planned on, ignoring case and punctuation. Same: carry on. Extends (the old words plus more, whose added part does not match `changed`): carry on, and give the longer request on the next call. Anything else: cancel the stream and plan again.
4. **Plan.** System: `plannerPrompt` (or `guidePrompt`), plus `stillTalking` while the user talks. User: the request, what was done so far with results, then the control list. Ask for no reasoning or low effort: the first line is what matters.
   **Half a clause only shows things.** While the user talks, a command that `early` does not allow (typing, shortcuts, menu choices, buttons they have not named) is held until the request ends or the added words match `nextClause`. If the clause itself grew instead, plan again.
   **Meant for me?** Only for speech that does not match `clear.start`: ask the `meant` judge before acting.
5. **Decide** each command: refuse, wait, confirm or allow (below). Then `act`.
6. After `look`, when a step fails, or after a click on a PopUpButton or MenuButton (its choices are new controls), take a fresh snapshot and go to 4. Stop after 16 calls. After `done`, the `done` judge may send it back once.

**Never twice.** A toggle that was already clicked, a control the user already said yes to, or a click that changed nothing is not run again in the same task. Skip it, tell the model it was already done, and go on with the rest of its reply. After the third repeat, stop and say it got stuck; never say it is done.

**Finished parts of a long sentence.** While the user talks, the words before the last place where the rest matches `clear.nextClause` are complete and may be
carried out in full (`settled`). Never split words that match `clear.noSplit`. Words that match `clear.thenOnly` (dictated text) split only at "then".
The whole request, once it has ended, splits the same way. Do the parts in order.

**No model when the words name the control.** For each part, try `instant`, then `direct.rules`. A direct rule counts only when exactly one control of that kind has
that label. If neither fits, give the model the rest, and do not try direct rules again in that request. If the words come to name a control while the model is still answering, do not wait for it.

**Show something at once.** Put the task bubble up as soon as the request is clear, before any model call. Move the companion to a control the words name.

**Menus.** The helper answers `covers` when a pop-up menu would open over the app the user is in. Ask once per request, then send the same `act` with `cover: true`.

**Done means changed.** Compare the control list before and after the last step. If nothing changed, say so instead of reporting success.

`stopWords` as the whole request stops the run.

## Control list sent to the model

`App: Notes. Window: All iCloud. Menus: File, Edit, View.` then one line per control: `e12 Button "Save"`, `e5 TextField "Search" = "abc" (focused)`,
also `(disabled)`, `(password)`, and `(on)` or `(off)` for check boxes, radio buttons and switches. End with: `Next commands? If every part of the request is done, reply done.`

## Confirm rules, in this order

- **refuse**: a terminal app (as the app in use, or to open); typing into a password field; text matching `secretText`; a `ref` not in the list; `see` with a guarded model; in read-only, everything except scroll, point, say, look, wait, ask, done.
- **wait**: it would be a confirm, but the user is still talking. Hold it until they finish.
- **confirm**: a control whose role is in `controlRoles` and whose label (80 characters or less) matches `risky`, or is empty; a `see` text or any part of a menu path that matches `risky`; keys in `riskyKeys`. Guarded models also confirm on `guardedRisky`.
- **allow**: the rest. The helper checks again by itself and can still answer `needs_confirm` (Return in a message box, for example). Treat that as confirm.

Show the question in the bubble and send the same `act` with `confirmed: true` only after a Yes.
