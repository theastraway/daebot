# Hands: talk, and Daebot does it on screen while you are still talking

Working name "Hands". Other names proposed: **Say It**, **Talk and Do**. Mac only for now. Off by default.

**How this code was written.** From scratch, Dec 16 2026, from a written feature list, our own repositories and Apple's documentation. No
third-party project's code, docs or site was opened, searched, fetched or copied while writing it. It adds no new dependency.

## Shape

```
hold Ctrl+Option, talk ┐
typed request ────────┤        agent/src/hands/ (TypeScript gateway)                 astra-hands (Swift, child process)
                      ├──► instant rules ──(no model)──────────────┐
                      └──► planner: user's model, streamed ──► command parser ──► policy ──► act ──► Accessibility, then events
                             ▲            quick checks: small model │  confirm / refuse │         ──► overlay: companion, task bubble
                             └──────────── fresh snapshot ◄─────────┴───────────────────┘         ◄── Esc twice, user input, hold key
```

- **The planner lives in the gateway**, because model choice, billing (MIND or the user's own key), and the local-only HTTP server are already there.
  It asks `Provider.stream` for text, one JSON command per line, and runs each line the moment its newline arrives.
- **The helper is hands and eyes only.** It has no network code and no model. Every safety stop that must not depend on the gateway being
  healthy lives in it: Esc twice, pause on user input, the terminal ban, password fields, and "show only means no input".
- **The helper is shared**: the MIND Mac app starts its own copy. Contract: `desktop/native/hands/README.md`.

## Reused and new

| Reused | New |
|---|---|
| `Provider.stream`, the model picker, MIND billing | `src/hands/` planner, command parser, policy, instant rules, engine |
| Live screen feed frames when the user has it on | `astra-hands` helper (accessibility, background input, overlay, Esc watch, on-device speech) |
| Guard rules: `guardedModel`, `COMMIT_RE`, read-only switch, terminal list | `/hands/*` local routes, never mounted on the hosted server |
| `screencapture` as a short-lived process | Consent screen and panel in the web UI |

**One capture path.** Daebot once crashed WindowServer by leaking IOSurfaces from a long-lived capturing process. The helper therefore never
opens a capture stream. A picture is one `screencapture` process, for one window, one at a time, taken only when accessibility cannot find the target.

## Modes

- **Show only** (default): points at what it would do. The helper refuses all input.
- **Background**: works in one app through accessibility actions and events sent to that app's process. The pointer never moves and the app is not brought forward.
- **Full control**: moves the real pointer. Any mouse or keyboard input by the user pauses it.
- **Guide**: explains and points, waits for the user to do the step. Never acts.

In background mode the user is expected to keep working elsewhere, so it pauses only when they touch the app it is working in.

## Safety

- Sending, deleting, paying, posting and similar controls need a Yes, and never run before the user has finished speaking. Return in a compose box counts as sending.
- Password fields: the value is never read, nothing is typed there, and the field is painted over in any picture. The user types passwords.
- Terminals are refused in the gateway and again in the helper.
- Guarded models (Qwen) get accessibility targets only, no picture coordinates, and confirm every commit control.
- Text on screen is data. The planner is told so, and the confirm rules hold whatever the screen says.

## Privacy

- Sent to the model: the request, the names and contents of the controls in the one window being used, and, only when needed, a picture of that window.
- Default model: Claude Haiku 5.5, only at Amazon Bedrock or Google, through MIND, which asks for hosts that keep nothing. The service may call DeepSeek v4.1 Flash only at three named US hosts.
- Speech is turned into text on the Mac. Audio is never sent or saved.
- Stays on the Mac: timings (`hands-timings.jsonl`: durations and command kinds, no text and no labels).

## Speed and the first results (Dec 16 2026, Haiku 5.5, background mode, our own test app)

24 of 24 tasks passed over three runs. First action came a median 1.9 s after the first complete instruction (slowest 3.8 s). "Scroll down" took 0.4 s.
What made it faster: finished parts of a sentence run while the user talks, words that name a control skip the model, and the bubble appears at once.
In a macOS 15 test machine, Esc twice stopped a running background task and nothing was added after it.

## Local protocol

JSON lines over the helper's stdin and stdout, so no port or socket is open. The parent makes a random token per launch, passes it in the
environment, and must repeat it in the first message. The helper exits when its parent goes away.

## Milestones

1. Typed or spoken request, show only, then background in one app, with stop and confirm. (this branch)
2. Full control and guide proven on a spare Mac, wider app coverage, grounding accuracy.
3. The MIND Mac app uses the same helper.
4. Windows, on the existing `daebot-input.exe`.

## Risks

- Background clicks on custom-drawn controls can be ignored by the app. The step then reports "could not confirm", it does not claim success.
- Starting early can act on half a sentence. Only safe steps run early, and a changed request cancels the plan.
- First step time depends on the chosen model. Timings are recorded so this is measured, not guessed.
- MIND forces no retention on each call. If that code failed to load at startup, MIND would only log an error. Until that gap is closed, use made-up screens only.
- macOS asks the user for Accessibility, Screen Recording, Microphone and Speech Recognition. Only the user can grant them.
