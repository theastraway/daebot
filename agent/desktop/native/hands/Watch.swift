// Watches for Esc twice, the hold-to-talk key, and the user taking over. Looks at key codes only and keeps nothing.
import AppKit

enum Watch {
  private static var holdMonitor: Any?
  private static var runMonitor: Any?
  private static var hold: (code: UInt16?, flag: NSEvent.ModifierFlags)?
  private static var holding = false
  private static var lastEsc = Date.distantPast
  private static var start: CGPoint?
  private static var ignore: [(code: CGKeyCode, flags: CGEventFlags)] = []
  private static var stepTimer: DispatchWorkItem?

  static func stopNow(_ reason: String) {
    if RunState.shared.stop() { Wire.event("stopped", ["reason": reason]) }
    Overlay.hidePointer()
  }

  private static func ours(_ e: NSEvent) -> Bool { e.cgEvent?.getIntegerValueField(.eventSourceUserData) == MARK }

  static func setHold(_ name: String?) throws {
    let keys: [String: (UInt16?, NSEvent.ModifierFlags)] = ["ctrl_option": (nil, [.control, .option]), "right_option": (61, .option), "right_command": (54, .command), "fn": (63, .function)]
    if let name, keys[name] == nil { throw HandsError("bad_request", "The hold key must be ctrl_option, right_option, right_command or fn.") }
    DispatchQueue.main.async {
      if let m = holdMonitor { NSEvent.removeMonitor(m); holdMonitor = nil }
      holding = false
      guard let name, let k = keys[name] else { hold = nil; return }
      hold = (k.0, k.1)
      // Listening for keys without Accessibility makes macOS ask for it at once. Only perms.ask may do that. Send `watch` again once it is on.
      guard AXIsProcessTrusted() else { return }
      holdMonitor = NSEvent.addGlobalMonitorForEvents(matching: [.flagsChanged, .keyDown]) { e in
        guard !ours(e), let h = hold else { return }
        if e.type == .keyDown { if holding { holding = false; Wire.event("hold", ["down": false, "cancelled": true]) }; return } // it was a shortcut, not talking
        let held = e.modifierFlags.intersection([.control, .option, .command, .shift, .function])
        if let c = h.code, e.keyCode != c { return }
        let down = h.code == nil ? held == h.flag : e.modifierFlags.contains(h.flag)
        if down != holding { holding = down; Wire.event("hold", ["down": down]) }
      }
    }
  }

  /// On only while a run is live.
  static func running(_ on: Bool, ignoring: [String] = []) throws {
    let keys = try ignoring.map { k -> (code: CGKeyCode, flags: CGEventFlags) in let p = try Keys.parse(k); return (p.code, p.flags) }
    DispatchQueue.main.async {
      if let m = runMonitor { NSEvent.removeMonitor(m); runMonitor = nil }
      start = nil; ignore = keys; stepTimer?.cancel(); stepTimer = nil
      guard on else { return }
      runMonitor = NSEvent.addGlobalMonitorForEvents(matching: [.keyDown, .leftMouseDown, .rightMouseDown, .mouseMoved, .leftMouseDragged, .scrollWheel]) { e in
        guard !ours(e), RunState.shared.live else { return }
        if e.type == .keyDown, e.keyCode == 53 {
          if Date().timeIntervalSince(lastEsc) < 0.5 { lastEsc = .distantPast; stopNow("esc"); return }
          lastEsc = Date()
        }
        userInput(e)
      }
    }
  }

  private static func userInput(_ e: NSEvent) {
    let s = RunState.shared, keyboard = e.type == .keyDown
    if keyboard {
      let held = (e.cgEvent?.flags ?? []).intersection([.maskCommand, .maskShift, .maskAlternate, .maskControl])
      if ignore.contains(where: { $0.code == e.keyCode && $0.flags == held }) { return }
    }
    if e.type == .mouseMoved, s.isQuiet { start = nil; return }
    switch s.mode {
    case .show: return
    case .guide: // tell the planner the user did something in the app being explained
      guard keyboard || e.type == .leftMouseDown else { return }
      let here = keyboard ? NSWorkspace.shared.frontmostApplication?.processIdentifier : Ax.topPid(at: flip(NSEvent.mouseLocation))
      guard here == s.pid else { return }
      stepTimer?.cancel()
      let t = DispatchWorkItem { if RunState.shared.live { Wire.event("user_step") } }
      stepTimer = t
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.6, execute: t)
      return
    case .full:
      if e.type == .mouseMoved { // ignore a nudge of the desk
        let p = NSEvent.mouseLocation
        guard let a = start else { start = p; return }
        if hypot(p.x - a.x, p.y - a.y) < 12 { return }
      }
    case .background:
      if keyboard { if NSWorkspace.shared.frontmostApplication?.processIdentifier != s.pid { return } }
      else if e.type == .mouseMoved { return }
      else {
        let p = NSEvent.mouseLocation
        if Ax.topPid(at: flip(p)) != s.pid { return }
      }
    }
    start = nil
    if s.pause() { Wire.event("paused", ["reason": keyboard ? "keyboard" : "mouse"]) }
  }
}
