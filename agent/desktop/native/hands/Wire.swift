// JSON lines in and out, errors, and the run state every input call is checked against.
import AppKit
import Foundation

typealias Json = [String: Any]

struct HandsError: Error {
  let code: String
  let text: String
  init(_ code: String, _ text: String) { self.code = code; self.text = text }
}

enum Wire {
  private static let lock = NSLock()

  static func send(_ obj: Json) {
    guard var data = try? JSONSerialization.data(withJSONObject: obj) else { return }
    data.append(0x0A)
    lock.lock(); defer { lock.unlock() }
    data.withUnsafeBytes { raw in
      var off = 0
      while off < raw.count {
        let n = write(1, raw.baseAddress! + off, raw.count - off)
        if n < 0 { if errno == EINTR { continue }; exit(0) } // the parent is gone
        off += n
      }
    }
  }

  static func event(_ name: String, _ more: Json = [:]) { send(more.merging(["ev": name]) { $1 }) }
}

enum Mode: String { case show, background, full, guide
  var acts: Bool { self == .background || self == .full }
}

/// The current run. Read and written from several threads; every input call goes through `check`.
final class RunState {
  static let shared = RunState()
  private let lock = NSLock()
  private var run: String?
  private var _mode: Mode = .show
  private var _pid: pid_t = 0
  private var stopped = false
  private var paused = false
  private var quietUntil = Date.distantPast
  private var lockFd: Int32 = -1

  private func sync<T>(_ f: () throws -> T) rethrows -> T { lock.lock(); defer { lock.unlock() }; return try f() }

  func begin(_ id: String, _ mode: Mode, _ pid: pid_t) throws { try sync { try claim(); run = id; _mode = mode; _pid = pid; stopped = false; paused = false } }
  /// Daebot and MIND can both be installed: one live run per Mac user. The kernel drops the lock if this process dies.
  private func claim() throws {
    if lockFd >= 0 { return }
    let dir = NSHomeDirectory() + "/Library/Caches/ai.astra.hands"
    try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
    let fd = Darwin.open(dir + "/run.lock", O_CREAT | O_RDWR | O_CLOEXEC, 0o600)
    guard fd >= 0 else { throw HandsError("failed", "Could not start a run.") }
    if flock(fd, LOCK_EX | LOCK_NB) != 0 { close(fd); throw HandsError("busy", "Another app is already doing something on screen.") }
    lockFd = fd
  }
  private func release() { if lockFd >= 0 { close(lockFd); lockFd = -1 } }
  /// The hand moving off a button must not pause the run again.
  func quiet() { sync { quietUntil = Date().addingTimeInterval(1) } }
  var isQuiet: Bool { sync { Date() < quietUntil } }
  func target(_ id: String, _ pid: pid_t) throws { try sync { guard run == id else { throw HandsError("no_run", "That run is not active.") }; _pid = pid } }
  func end(_ id: String) { sync { if run == id { run = nil; paused = false; release() } } }
  func resume(_ id: String) throws {
    try sync {
      guard run == id else { throw HandsError("no_run", "That run is not active.") }
      if stopped { throw HandsError("stopped", "This run was stopped.") }
      paused = false
      quietUntil = Date().addingTimeInterval(1)
    }
  }
  /// True when this call is what stopped it.
  func stop() -> Bool { sync { guard run != nil, !stopped else { return false }; stopped = true; release(); return true } }
  func pause() -> Bool { sync { guard run != nil, !stopped, !paused else { return false }; paused = true; return true } }

  var live: Bool { sync { run != nil && !stopped } }
  var mode: Mode { sync { _mode } }
  var pid: pid_t { sync { _pid } }

  @discardableResult
  func check(_ id: String?) throws -> Mode {
    try sync {
      guard let run else { throw HandsError("no_run", "No run is active. Send run.begin first.") }
      if let id, id != run { throw HandsError("no_run", "That run is not active.") }
      if stopped { throw HandsError("stopped", "The user stopped this run.") }
      if paused { throw HandsError("paused", "Paused because the user is using the mouse or keyboard.") }
      return _mode
    }
  }
}

extension Dictionary where Key == String, Value == Any {
  func str(_ k: String) -> String? { self[k] as? String }
  func num(_ k: String) -> Double? { (self[k] as? NSNumber)?.doubleValue }
  func flag(_ k: String) -> Bool { (self[k] as? NSNumber)?.boolValue ?? false }
}

// ---- rules that hold whatever the parent sends ----

enum Rules {
  static let terminalNames: Set<String> = ["terminal", "iterm", "iterm2", "warp", "ghostty", "kitty", "alacritty", "wezterm", "wezterm-gui", "hyper", "tabby", "rio", "termius"]
  static let terminalBundles = ["com.apple.terminal", "com.googlecode.iterm2", "dev.warp.", "com.mitchellh.ghostty", "net.kovidgoyal.kitty", "org.alacritty", "com.github.wez.wezterm", "co.zeit.hyper", "org.tabby", "com.raphaelamorim.rio", "com.termius"]

  static func isTerminal(_ app: NSRunningApplication?) -> Bool {
    guard let app else { return false }
    let b = (app.bundleIdentifier ?? "").lowercased()
    return isTerminalName(app.localizedName ?? "") || terminalBundles.contains { b.hasPrefix($0) }
  }
  static func isTerminalName(_ n: String) -> Bool {
    let s = n.lowercased().replacingOccurrences(of: ".app", with: "").trimmingCharacters(in: .whitespaces)
    return terminalNames.contains(s)
  }

  private static let risky = try! NSRegularExpression(
    pattern: #"\b(send|submit|post|publish|tweet|delete|remove|erase|trash|discard|pay|buy|purchase|checkout|check out|place order|order now|transfer|donate|subscribe|withdraw|authorize|approve|shut down|restart|log out|sign out|reset|uninstall|format|empty)\b"#,
    options: [.caseInsensitive])
  static func isRisky(_ label: String) -> Bool {
    guard !label.isEmpty, label.count <= 80 else { return false }
    return risky.firstMatch(in: label, range: NSRange(label.startIndex..., in: label)) != nil
  }
  static func needsYes(_ label: String) -> HandsError { HandsError("needs_confirm", "\"\(label)\" needs a yes from the user first.") }
}
