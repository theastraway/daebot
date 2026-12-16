// astra-hands: the shared Mac helper. See README.md for the contract.
import AppKit
import AVFoundation
import Speech

setvbuf(stdout, nil, _IONBF, 0)
signal(SIGPIPE, SIG_IGN)
guard CommandLine.arguments.dropFirst().first == "serve", let token = ProcessInfo.processInfo.environment["HANDS_TOKEN"], token.count >= 32 else {
  FileHandle.standardError.write(Data("astra-hands is started by Daebot or MIND. Usage: HANDS_TOKEN=<token> astra-hands serve\n".utf8))
  exit(2)
}
unsetenv("HANDS_TOKEN") // not inherited by screencapture

let work = DispatchQueue(label: "hands.work", qos: .userInteractive)
var greeted = false

func perms() -> Json { ["accessibility": AXIsProcessTrusted(), "screenRecording": CGPreflightScreenCaptureAccess(), "microphone": Listener.micOk, "speech": Listener.speechOk] }

func sameToken(_ a: String, _ b: String) -> Bool {
  let x = Array(a.utf8), y = Array(b.utf8)
  return x.count == y.count && zip(x, y).reduce(UInt8(0)) { $0 | ($1.0 ^ $1.1) } == 0
}

func handle(_ r: Json) throws -> Json {
  switch r.str("op") ?? "" {
  case "perms": return perms()
  case "perms.ask":
    switch r.str("which") ?? "" {
    case "accessibility": _ = AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary)
    case "screenRecording": _ = CGRequestScreenCaptureAccess()
    case "microphone": AVCaptureDevice.requestAccess(for: .audio) { _ in Wire.event("perms", perms()) }
    case "speech": SFSpeechRecognizer.requestAuthorization { _ in Wire.event("perms", perms()) }
    default: throw HandsError("bad_request", "Unknown permission.")
    }
    return perms()
  case "apps":
    return ["apps": NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular && !Rules.isTerminal($0) }.map { ["pid": Int($0.processIdentifier), "name": $0.localizedName ?? "", "bundle": $0.bundleIdentifier ?? "", "front": $0.isActive] as Json }]
  case "snapshot": return try Snapshot.take(r.num("pid").map { pid_t($0) }, max: min(600, Int(r.num("max") ?? 200)))
  case "run.begin":
    guard let id = r.str("run"), !id.isEmpty, let mode = Mode(rawValue: r.str("mode") ?? "") else { throw HandsError("bad_request", "A run and a mode are needed.") }
    let behind = r["pid"] == nil && r.flag("behind")
    let pid = r.num("pid").map { pid_t($0) } ?? (behind ? Ax.behindHost() : NSWorkspace.shared.frontmostApplication?.processIdentifier) ?? 0
    if r["pid"] != nil { _ = try Ax.requireApp(pid) }
    try RunState.shared.begin(id, mode, pid)
    if behind && mode == .full && pid > 0 { Ax.bringForward(pid) }
    try Watch.running(true, ignoring: r["ignoreKeys"] as? [String] ?? [])
    return ["pid": Int(pid)]
  case "run.target":
    let pid = pid_t(r.num("pid") ?? 0)
    _ = try Ax.requireApp(pid)
    try RunState.shared.target(r.str("run") ?? "", pid)
    return [:]
  case "run.resume": try RunState.shared.resume(r.str("run") ?? ""); return [:]
  case "run.end": RunState.shared.end(r.str("run") ?? ""); try Watch.running(false); Overlay.hidePointer(); return [:]
  case "act": return try Act.run(r)
  case "grab": return try Grab.take(pid_t(r.num("pid") ?? 0), min(2000, max(200, Int(r.num("maxWidth") ?? 1366))))
  case "point":
    if let ref = r.str("ref") {
      guard let f = Ax.frame(try Refs.get(ref)) else { throw HandsError("stale", "That control has no place on screen.") }
      Overlay.point(CGPoint(x: f.midX, y: f.midY), r.str("text") ?? "")
    } else if let x = r.num("x"), let y = r.num("y") { Overlay.point(CGPoint(x: x, y: y), r.str("text") ?? "") }
    else { throw HandsError("bad_request", "A ref or x and y is needed.") }
    return [:]
  case "watch": try Watch.setHold(r.str("hold")); return [:]
  case "listen.start": try Listener.shared.start(r.str("locale")); return [:]
  case "listen.stop": Listener.shared.finish(); return [:]
  default: throw HandsError("bad_request", "Unknown op.")
  }
}

func reply(_ id: Any, _ f: () throws -> Json) {
  do { Wire.send(["id": id, "ok": true, "result": try f()]) }
  catch let e as HandsError { Wire.send(["id": id, "ok": false, "code": e.code, "error": e.text]) }
  catch { Wire.send(["id": id, "ok": false, "code": "failed", "error": error.localizedDescription]) }
}

func receive(_ line: String) {
  guard let r = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? Json, let id = r["id"] as? NSNumber else { if !greeted { exit(3) }; return }
  let op = r.str("op") ?? ""
  if !greeted {
    guard op == "hello", r.num("v") == 1, sameToken(r.str("token") ?? "", token) else { exit(3) }
    greeted = true
    return reply(id) { ["v": 1, "version": "1.0.0", "perms": perms()] }
  }
  // These must not wait behind a slow call to another app.
  switch op {
  case "stop": reply(id) { Watch.stopNow("client"); return [:] }
  case "bubble": reply(id) { Overlay.show(r); return [:] }
  case "bubble.hide": reply(id) { Overlay.hideBubble(); return [:] }
  case "point.hide": reply(id) { Overlay.hidePointer(); return [:] }
  default: work.async { autoreleasepool { reply(id) { try handle(r) } } }
  }
}

Thread.detachNewThread {
  while let line = readLine(strippingNewline: true) { if !line.isEmpty { receive(line) } }
  exit(0) // stdin closed: the app that started us is gone
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
app.run()
