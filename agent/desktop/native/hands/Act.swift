// Doing things. Background work uses accessibility actions first, then events addressed to one process, so the pointer never moves.
// Full control posts real events. Every event carries MARK so the watcher can tell it from the user's own input.
import AppKit
import ApplicationServices
import Carbon

let MARK: Int64 = 0x48414E44

enum Keys {
  static let named: [String: CGKeyCode] = [
    "return": 36, "enter": 36, "tab": 48, "space": 49, "backspace": 51, "delete": 51, "forwarddelete": 117, "escape": 53, "esc": 53,
    "left": 123, "right": 124, "down": 125, "up": 126, "home": 115, "end": 119, "pageup": 116, "pagedown": 121,
    "f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96, "f6": 97, "f7": 98, "f8": 100, "f9": 101, "f10": 109, "f11": 103, "f12": 111,
    "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9, "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17,
    "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26, "-": 27, "8": 28, "0": 29, "]": 30, "o": 31, "u": 32, "[": 33,
    "i": 34, "p": 35, "l": 37, "j": 38, "'": 39, "k": 40, ";": 41, "\\": 42, ",": 43, "/": 44, "n": 45, "m": 46, ".": 47, "`": 50,
  ]
  static func parse(_ combo: String) throws -> (key: String, code: CGKeyCode, flags: CGEventFlags) {
    let parts = combo.lowercased().split(separator: "+").map { $0.trimmingCharacters(in: .whitespaces) }
    guard let key = parts.last, let code = named[key] else { throw HandsError("bad_request", "Unknown key \"\(combo)\".") }
    var f: CGEventFlags = []
    for m in parts.dropLast() {
      switch m {
      case "cmd", "command": f.insert(.maskCommand)
      case "shift": f.insert(.maskShift)
      case "alt", "option", "opt": f.insert(.maskAlternate)
      case "ctrl", "control": f.insert(.maskControl)
      default: throw HandsError("bad_request", "Unknown modifier \"\(m)\".")
      }
    }
    return (key, code, f)
  }
}

struct Act {
  let req: Json
  let mode: Mode
  let pid: pid_t
  var confirmed: Bool { req.flag("confirmed") }

  static func run(_ req: Json) throws -> Json {
    let mode = try RunState.shared.check(req.str("run"))
    try Ax.requireTrust()
    let pid = mode == .background ? RunState.shared.pid : (NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0)
    return try Act(req: req, mode: mode, pid: pid).go()
  }

  private func go() throws -> Json {
    let kind = req.str("kind") ?? ""
    if !mode.acts {
      if let p = try? spot("") { Overlay.point(p, req.str("text") ?? "") }
      return ["shown": true]
    }
    if kind == "open" { return try open() }
    let app = try Ax.requireApp(pid)
    switch kind {
    case "click", "double_click", "right_click": return try click(kind)
    case "choose": return try choose()
    case "type": return try type()
    case "press": return try press(app)
    case "menu": return try menu()
    case "scroll": return try scroll()
    case "drag": return try drag()
    default: throw HandsError("bad_request", "Unknown kind \"\(kind)\".")
    }
  }

  // ---- targets ----

  /// `key` is "" for ref/x/y and "to" for toRef/toX/toY.
  private func spot(_ key: String) throws -> CGPoint {
    if let r = req.str(key.isEmpty ? "ref" : "toRef") {
      guard let f = Ax.frame(try Refs.get(r)) else { throw HandsError("stale", "Control \(r) has no place on screen.") }
      return CGPoint(x: f.midX, y: f.midY)
    }
    guard let x = req.num(key.isEmpty ? "x" : "toX"), let y = req.num(key.isEmpty ? "y" : "toY") else { throw HandsError("bad_request", "A ref or x and y is needed.") }
    return CGPoint(x: x, y: y)
  }

  private func targetElement() throws -> AXUIElement? {
    if let r = req.str("ref") {
      let el = try Refs.get(r)
      if mode == .background, Ax.pid(of: el) != pid { throw HandsError("bad_request", "That control belongs to another app.") }
      return el
    }
    let p = try spot("")
    var el: AXUIElement?
    let root = mode == .background ? Ax.app(pid) : AXUIElementCreateSystemWide()
    guard AXUIElementCopyElementAtPosition(root, Float(p.x), Float(p.y), &el) == .success, let el else { return nil }
    let owner = Ax.pid(of: el)
    if owner != pid { _ = try Ax.requireApp(owner) }
    return el
  }

  private func guardControl(_ el: AXUIElement) throws {
    let role = Ax.text(el, "AXRole"), label = Ax.label(of: el)
    if role == "AXTextArea", label.lowercased().hasPrefix("terminal") { throw HandsError("terminal", "Terminals are off limits.") }
    if ["AXTextField", "AXTextArea", "AXStaticText", "AXRow", "AXCell", "AXWebArea", "AXWindow"].contains(role) { return }
    if confirmed { return }
    if label.isEmpty, ["AXButton", "AXMenuButton", "AXLink"].contains(role) { throw HandsError("needs_confirm", "This button has no name, so it needs a yes from the user first.") }
    if Rules.isRisky(label) { throw Rules.needsYes(label) }
  }

  /// A pop-up menu is drawn above every window. In the background it would land on top of what the user is doing, so that needs a yes first.
  private func guardCover(_ el: AXUIElement) throws {
    guard mode == .background, !req.flag("cover"), ["AXPopUpButton", "AXMenuButton"].contains(Ax.text(el, "AXRole")), Ax.openMenu(el, pid) == nil,
      NSWorkspace.shared.frontmostApplication?.processIdentifier != pid else { return }
    throw HandsError("covers", "This opens a small menu on top of what you are doing for a moment.")
  }

  // ---- choose ----

  /// Sets a pop-up to one of its choices. The menu has to open: typing the first letters does not reach an app in the background.
  private func choose() throws -> Json {
    guard let want = req.str("text"), let el = try targetElement() else { throw HandsError("bad_request", "A ref and text are needed.") }
    guard ["AXPopUpButton", "AXMenuButton", "AXComboBox"].contains(Ax.text(el, "AXRole")) else { throw HandsError("unsupported", "That control has no list of choices.") }
    try guardControl(el)
    let plain = { (s: String) in s.lowercased().trimmingCharacters(in: .whitespacesAndNewlines) }
    let now = { () -> String in let v = Ax.text(el, "AXValue"); return plain(v.isEmpty ? Ax.text(el, "AXTitle") : v) }
    if now() == plain(want) { return ["done": true, "how": "already", "verified": true] }
    if let f = Ax.frame(el) { Overlay.point(CGPoint(x: f.midX, y: f.midY), "") }
    try guardCover(el)
    if Ax.openMenu(el, pid) == nil { _ = AXUIElementPerformAction(el, "AXPress" as CFString) }
    var end = Date().addingTimeInterval(0.8), list: AXUIElement?
    while list == nil, Date() < end { list = Ax.openMenu(el, pid); if list == nil { usleep(20_000) } }
    guard let list else { throw HandsError("failed", "The list of choices did not open.") }
    let choices = Ax.elements(list, "AXChildren")
    guard let hit = choices.first(where: { plain(Ax.text($0, "AXTitle")) == plain(want) }) else {
      _ = AXUIElementPerformAction(list, "AXCancel" as CFString)
      throw HandsError("not_found", "There is no choice \"\(want)\". The choices are: \(choices.map { Ax.text($0, "AXTitle") }.filter { !$0.isEmpty }.prefix(20).joined(separator: ", ")).")
    }
    _ = AXUIElementPerformAction(hit, "AXPress" as CFString)
    end = Date().addingTimeInterval(1)
    while Date() < end, Ax.openMenu(el, pid) != nil || now() != plain(want) { usleep(30_000) }
    return ["done": true, "how": "list", "verified": now() == plain(want)]
  }

  // ---- click ----

  private func click(_ kind: String) throws -> Json {
    let el = try targetElement()
    if let el { try guardControl(el); if kind == "click" { try guardCover(el) } }
    let p = try spot("")
    Overlay.point(p, "")
    if mode == .full { return try realClick(p, kind) }
    if let el, kind == "click" {
      let role = Ax.text(el, "AXRole")
      if ["AXTextField", "AXTextArea", "AXComboBox", "AXSecureTextField"].contains(role), Ax.set(el, "AXFocused", kCFBooleanTrue) { return ["done": true, "how": "focus", "verified": (Ax.attr(el, "AXFocused") as? NSNumber)?.boolValue ?? false] }
      let acts = Ax.actions(el)
      if acts.contains("AXPress") {
        let before = Ax.attr(el, "AXValue") as? NSNumber
        // Where a pop-up choice's menu hangs: the choice counts only once that menu has closed.
        let holder = role == "AXMenuItem" ? Ax.element(el, "AXParent").flatMap { Ax.element($0, "AXParent") } : nil
        // Pressing an open pop-up again would close it.
        if ["AXPopUpButton", "AXMenuButton"].contains(role), Ax.openMenu(el, pid) != nil { return ["done": true, "how": "open"] }
        let r = AXUIElementPerformAction(el, "AXPress" as CFString)
        // cannotComplete means the app got it and is busy, usually because a dialog opened.
        if r == .success || r == .cannotComplete {
          var out: Json = ["done": true, "how": "press"]
          if let holder, Ax.text(holder, "AXRole") != "AXMenuBarItem" {
            let end = Date().addingTimeInterval(1)
            while Date() < end, Ax.elements(holder, "AXChildren").contains(where: { Ax.text($0, "AXRole") == "AXMenu" }) { usleep(30_000) }
          }
          if role == "AXPopUpButton" || role == "AXMenuButton" { // its choices are controls once the menu is up
            let end = Date().addingTimeInterval(0.5)
            while Date() < end, Ax.openMenu(el, pid) == nil { usleep(30_000) }
          }
          if ["AXCheckBox", "AXRadioButton", "AXSwitch"].contains(role), let before { usleep(40_000); out["verified"] = (Ax.attr(el, "AXValue") as? NSNumber) != before || role == "AXRadioButton" && before == 1 }
          return out
        }
      }
      var row: AXUIElement? = el
      for _ in 0..<4 { if let r = row, Ax.text(r, "AXRole") != "AXRow" { row = Ax.element(r, "AXParent") } }
      if let row, Ax.text(row, "AXRole") == "AXRow", Ax.settable(row, "AXSelected"), Ax.set(row, "AXSelected", kCFBooleanTrue) { return ["done": true, "how": "select", "verified": (Ax.attr(row, "AXSelected") as? NSNumber)?.boolValue ?? false] }
    }
    if let el, kind == "right_click", Ax.actions(el).contains("AXShowMenu"), AXUIElementPerformAction(el, "AXShowMenu" as CFString) == .success { return ["done": true, "how": "menu"] }
    let right = kind == "right_click"
    for i in 1...(kind == "double_click" ? 2 : 1) {
      try mouse(right ? .rightMouseDown : .leftMouseDown, p, right, i)
      usleep(20_000)
      try mouse(right ? .rightMouseUp : .leftMouseUp, p, right, i)
    }
    return ["done": true, "how": "event"]
  }

  private func realClick(_ p: CGPoint, _ kind: String) throws -> Json {
    let right = kind == "right_click"
    try mouse(.mouseMoved, p, false, 0)
    usleep(40_000)
    for i in 1...(kind == "double_click" ? 2 : 1) {
      try mouse(right ? .rightMouseDown : .leftMouseDown, p, right, i)
      usleep(30_000)
      try mouse(right ? .rightMouseUp : .leftMouseUp, p, right, i)
    }
    return ["done": true, "how": "pointer"]
  }

  private func mouse(_ t: CGEventType, _ p: CGPoint, _ right: Bool, _ count: Int) throws {
    try RunState.shared.check(nil)
    guard let e = CGEvent(mouseEventSource: CGEventSource(stateID: .privateState), mouseType: t, mouseCursorPosition: p, mouseButton: right ? .right : .left) else { throw HandsError("failed", "Could not make the mouse event.") }
    if count > 0 { e.setIntegerValueField(.mouseEventClickState, value: Int64(count)) }
    if mode == .background, let w = Ax.window(Ax.app(pid)), let f = Ax.frame(w), let id = Ax.windowId(pid, f) {
      e.setIntegerValueField(.mouseEventWindowUnderMousePointer, value: Int64(id))
      e.setIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent, value: Int64(id))
    }
    post(e)
  }

  private func post(_ e: CGEvent) {
    e.setIntegerValueField(.eventSourceUserData, value: MARK)
    if mode == .background { e.postToPid(pid) } else { e.post(tap: .cghidEventTap) }
  }

  private func key(_ code: CGKeyCode, _ flags: CGEventFlags) throws {
    try RunState.shared.check(nil)
    for down in [true, false] {
      guard let e = CGEvent(keyboardEventSource: CGEventSource(stateID: .privateState), virtualKey: code, keyDown: down) else { throw HandsError("failed", "Could not make the key event.") }
      e.flags = flags
      post(e)
      usleep(8_000)
    }
  }

  // ---- type ----

  private func type() throws -> Json {
    guard let text = req.str("text"), !text.isEmpty, text.count <= 4000 else { throw HandsError("bad_request", "Text of 1 to 4000 characters is needed.") }
    let el = req.str("ref") != nil ? try targetElement() : Ax.focused(pid)
    if let el {
      if Ax.isSecure(el) { throw HandsError("secure_field", "That is a password field. The user types it.") }
      try guardControl(el)
      if let f = Ax.frame(el) { Overlay.point(CGPoint(x: f.midX, y: f.midY), "") }
    }
    if mode == .full, IsSecureEventInputEnabled() { throw HandsError("secure_field", "A password is being entered. The user types it.") }
    let replace = req.flag("replace")
    if let el {
      if req.str("ref") != nil { _ = Ax.set(el, "AXFocused", kCFBooleanTrue) }
      let before = Ax.text(el, "AXValue")
      let attr = replace ? "AXValue" : "AXSelectedText"
      if Ax.settable(el, attr), Ax.set(el, attr, text as CFString) {
        usleep(30_000)
        let now = Ax.text(el, "AXValue")
        if now != before, now.contains(text) { return ["done": true, "how": "value", "verified": true] }
        if now != before { return ["done": true, "how": "value", "verified": false] }
        if replace, now == text { return ["done": true, "how": "value", "verified": true] }
      }
    }
    if text.contains("\n"), !confirmed { throw HandsError("needs_confirm", "Typing this presses Return, which may send it.") }
    if replace { try key(0, .maskCommand); usleep(30_000) }
    for (i, line) in text.components(separatedBy: "\n").enumerated() {
      if i > 0 { try key(36, []) }
      var rest = Array(line.utf16)[...]
      while !rest.isEmpty {
        var n = min(16, rest.count)
        if n < rest.count, UTF16.isLeadSurrogate(rest[rest.startIndex + n - 1]) { n -= 1 }
        let chunk = Array(rest.prefix(n)); rest = rest.dropFirst(n)
        try RunState.shared.check(nil)
        for down in [true, false] {
          guard let e = CGEvent(keyboardEventSource: CGEventSource(stateID: .privateState), virtualKey: 0, keyDown: down) else { continue }
          e.flags = []
          chunk.withUnsafeBufferPointer { e.keyboardSetUnicodeString(stringLength: $0.count, unicodeString: $0.baseAddress) }
          post(e)
        }
        usleep(12_000)
      }
    }
    var out: Json = ["done": true, "how": "keys"]
    if let el { usleep(80_000); out["verified"] = Ax.text(el, "AXValue").contains(text) }
    return out
  }

  // ---- keys and menus ----

  private static let editors: Set<String> = ["com.apple.TextEdit", "com.apple.Notes", "com.apple.iWork.Pages", "com.microsoft.Word", "com.apple.dt.Xcode", "com.microsoft.VSCode"]

  /// Return and Delete can send or destroy. Plain cases pass; the rest need a yes.
  private func guardKey(_ k: String, _ f: CGEventFlags, _ app: NSRunningApplication) throws {
    if confirmed { return }
    let el = Ax.focused(pid)
    let role = el.map { Ax.text($0, "AXRole") } ?? ""
    if let el, Ax.isSecure(el), k != "tab", k != "escape", k != "esc" { throw HandsError("secure_field", "That is a password field. The user types it.") }
    if k == "return" || k == "enter" {
      if f.isEmpty || f == .maskShift {
        if role == "AXTextArea", Act.editors.contains(app.bundleIdentifier ?? "") { return }
        let name = el.map { (Ax.label(of: $0) + " " + Ax.text($0, "AXSubrole")).lowercased() } ?? ""
        if role == "AXTextField" || role == "AXComboBox" || role == "AXTextArea", ["search", "address", "url", "find", "filter"].contains(where: name.contains) { return }
      }
      throw HandsError("needs_confirm", "Pressing Return here may send or submit.")
    }
    if k == "backspace" || k == "delete" || k == "forwarddelete" {
      if !f.contains(.maskCommand), ["AXTextField", "AXTextArea", "AXComboBox"].contains(role) { return }
      throw HandsError("needs_confirm", "Pressing Delete here may delete something.")
    }
    if k == "q", f.contains(.maskCommand) { throw HandsError("needs_confirm", "This quits the app.") }
  }

  private func press(_ app: NSRunningApplication) throws -> Json {
    let (k, code, flags) = try Keys.parse(req.str("keys") ?? "")
    try guardKey(k, flags, app)
    if flags.contains(.maskCommand), let item = menuItem(k, flags) {
      let title = Ax.text(item, "AXTitle")
      if !confirmed, Rules.isRisky(title) { throw Rules.needsYes(title) }
      if (Ax.attr(item, "AXEnabled") as? NSNumber)?.boolValue == false { throw HandsError("unsupported", "\"\(title)\" is not available right now.") }
      if mode == .background {
        let r = AXUIElementPerformAction(item, "AXPress" as CFString)
        if r == .success || r == .cannotComplete { return ["done": true, "how": "menu", "item": title] }
      }
    }
    try key(code, flags)
    return ["done": true, "how": "keys"]
  }

  /// The menu item with this shortcut. Apple documents AXMenuItemCmdModifiers as 1 shift, 2 option, 4 control, 8 no command.
  private func menuItem(_ k: String, _ f: CGEventFlags) -> AXUIElement? {
    guard k.count == 1, let bar = Ax.element(Ax.app(pid), "AXMenuBar") else { return nil }
    var want = 0
    if f.contains(.maskShift) { want |= 1 }
    if f.contains(.maskAlternate) { want |= 2 }
    if f.contains(.maskControl) { want |= 4 }
    let deadline = Date().addingTimeInterval(0.8)
    var queue = Ax.elements(bar, "AXChildren").dropFirst().map { ($0, 0) }
    var i = 0
    while i < queue.count, Date() < deadline {
      let (el, depth) = queue[i]; i += 1
      if Ax.text(el, "AXMenuItemCmdChar").lowercased() == k, (Ax.attr(el, "AXMenuItemCmdModifiers") as? NSNumber)?.intValue == want { return el }
      if depth < 4 { queue += Ax.elements(el, "AXChildren").map { ($0, depth + 1) } }
    }
    return nil
  }

  private func menu() throws -> Json {
    guard let path = req["path"] as? [String], path.count >= 2, let bar = Ax.element(Ax.app(pid), "AXMenuBar") else { throw HandsError("bad_request", "A menu path such as [\"File\", \"New\"] is needed.") }
    var at = bar
    for (i, name) in path.enumerated() {
      var kids = Ax.elements(at, "AXChildren")
      if i > 0, let m = kids.first(where: { Ax.text($0, "AXRole") == "AXMenu" }) { kids = Ax.elements(m, "AXChildren") }
      let norm = { (s: String) in s.lowercased().replacingOccurrences(of: "…", with: "").replacingOccurrences(of: "...", with: "").trimmingCharacters(in: .whitespaces) }
      guard let hit = kids.first(where: { norm(Ax.text($0, "AXTitle")) == norm(name) }) else { throw HandsError("not_found", "There is no menu item \"\(name)\".") }
      at = hit
    }
    let title = Ax.text(at, "AXTitle")
    if !confirmed, Rules.isRisky(title) { throw Rules.needsYes(title) }
    if (Ax.attr(at, "AXEnabled") as? NSNumber)?.boolValue == false { throw HandsError("unsupported", "\"\(title)\" is not available right now.") }
    let r = AXUIElementPerformAction(at, "AXPress" as CFString)
    guard r == .success || r == .cannotComplete else { throw HandsError("failed", "The menu item did not respond.") }
    return ["done": true, "how": "menu", "item": title]
  }

  // ---- scroll and drag ----

  private func scrollArea() throws -> AXUIElement? {
    if req.str("ref") != nil, var el = try targetElement() {
      for _ in 0..<20 { if Ax.text(el, "AXRole") == "AXScrollArea" { return el }; guard let p = Ax.element(el, "AXParent") else { break }; el = p }
    }
    guard let win = Ax.window(Ax.app(pid)) else { return nil }
    var best: AXUIElement?, size: CGFloat = 0, queue = [win], i = 0
    let end = Date().addingTimeInterval(0.8) // an app that is busy answers each question slowly; never wait for all of them
    while i < queue.count, i < 1500, Date() < end {
      let el = queue[i]; i += 1
      if Ax.text(el, "AXRole") == "AXScrollArea", let f = Ax.frame(el), f.width * f.height > size { best = el; size = f.width * f.height }
      queue += Ax.elements(el, "AXChildren").prefix(60)
    }
    return best
  }

  private func scroll() throws -> Json {
    let dir = req.str("dir") ?? "down", pages = min(20, max(0.1, req.num("amount") ?? 0.8))
    guard ["up", "down", "left", "right", "top", "bottom"].contains(dir) else { throw HandsError("bad_request", "Unknown direction.") }
    let side = dir == "left" || dir == "right", back = dir == "up" || dir == "left" || dir == "top"
    let area = try scrollArea()
    if mode == .background, let area, let bar = Ax.element(area, side ? "AXHorizontalScrollBar" : "AXVerticalScrollBar"), let was = (Ax.attr(bar, "AXValue") as? NSNumber)?.doubleValue {
      var to = back ? 0.0 : 1.0
      if dir != "top", dir != "bottom" {
        var step = 0.1
        if let v = Ax.frame(area), let doc = Ax.elements(area, "AXChildren").compactMap({ Ax.text($0, "AXRole") == "AXScrollBar" ? nil : Ax.frame($0) }).max(by: { $0.height * $0.width < $1.height * $1.width }) {
          let seen = side ? v.width : v.height, all = side ? doc.width : doc.height
          if all > seen { step = Double(seen / (all - seen)) } else { step = 1 }
        }
        to = min(1, max(0, was + (back ? -1 : 1) * step * pages))
      }
      if was == to { return ["done": true, "how": "scrollbar", "verified": true, "atEnd": true] }
      if Ax.set(bar, "AXValue", NSNumber(value: to)) {
        usleep(40_000)
        let now = (Ax.attr(bar, "AXValue") as? NSNumber)?.doubleValue ?? was
        if abs(now - was) > 0.0005 { return ["done": true, "how": "scrollbar", "verified": true, "atEnd": back ? now <= 0.001 : now >= 0.999] }
      }
    }
    // A web page without a scroll bar of its own: bring the furthest item within the distance asked for into view.
    let page = Ax.window(Ax.app(pid)).flatMap(Ax.webArea)
    let marker = page.flatMap { items($0).first?.el }, from = marker.flatMap(Ax.frame)
    if mode == .background, !side, let page, let win = Ax.window(Ax.app(pid)), let v = Ax.frame(win), let from {
      let reach = dir == "top" || dir == "bottom" ? .infinity : v.height * pages
      let next = items(page).filter { back ? $0.f.minY < v.minY && $0.f.minY >= v.minY - reach : $0.f.maxY > v.maxY && $0.f.minY <= v.maxY + reach }
      if let to = back ? next.min(by: { $0.f.minY < $1.f.minY }) : next.max(by: { $0.f.maxY < $1.f.maxY }) {
        try RunState.shared.check(nil)
        _ = AXUIElementPerformAction(to.el, "AXScrollToVisible" as CFString)
        usleep(120_000)
        if let m = marker, let now = Ax.frame(m), abs(now.minY - from.minY) > 2 { return ["done": true, "how": "reveal", "verified": true] }
      }
    }
    let f = area.flatMap(Ax.frame) ?? Ax.window(Ax.app(pid)).flatMap(Ax.frame) ?? .zero
    let p = CGPoint(x: f.midX, y: f.midY)
    let far = dir == "top" || dir == "bottom"
    var left = Double(side ? f.width : f.height) * (far ? 60 : pages)
    while left > 0 {
      try RunState.shared.check(nil)
      let d = Int32(min(left, far ? 2000 : 120)) * (back ? 1 : -1)
      left -= abs(Double(d))
      guard let e = CGEvent(scrollWheelEvent2Source: CGEventSource(stateID: .privateState), units: .pixel, wheelCount: 2, wheel1: side ? 0 : d, wheel2: side ? d : 0, wheel3: 0) else { break }
      e.location = p
      post(e)
      usleep(8_000)
    }
    if let m = marker, let from { usleep(150_000); return ["done": true, "how": "wheel", "verified": Ax.frame(m).map { abs($0.minY - from.minY) > 2 || abs($0.minX - from.minX) > 2 } ?? false] }
    return ["done": true, "how": "wheel"]
  }
  /// What is on a web page, with places, for scrolling.
  private func items(_ page: AXUIElement) -> [(el: AXUIElement, f: CGRect)] {
    var out: [(el: AXUIElement, f: CGRect)] = [], queue = Ax.elements(page, "AXChildren"), i = 0
    let end = Date().addingTimeInterval(0.8)
    while i < queue.count, i < 800, Date() < end {
      let el = queue[i]; i += 1
      if let f = Ax.frame(el), f.height > 0 { out.append((el, f)) }
      queue += Ax.elements(el, "AXChildren").prefix(80)
    }
    return out
  }

  private func drag() throws -> Json {
    if let el = try targetElement() { try guardControl(el) }
    let a = try spot(""), b = try spot("to")
    Overlay.point(a, "")
    if mode == .full { try mouse(.mouseMoved, a, false, 0); usleep(40_000) }
    try mouse(.leftMouseDown, a, false, 1)
    // The button must come up again even when the user stops in the middle.
    defer { if let up = CGEvent(mouseEventSource: CGEventSource(stateID: .privateState), mouseType: .leftMouseUp, mouseCursorPosition: b, mouseButton: .left) { post(up) } }
    for i in 1...12 {
      let t = CGFloat(i) / 12
      try mouse(.leftMouseDragged, CGPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t), false, 1)
      usleep(18_000)
    }
    return ["done": true, "how": mode == .full ? "pointer" : "event"]
  }

  // ---- open ----

  private func open() throws -> Json {
    let conf = NSWorkspace.OpenConfiguration()
    conf.activates = mode == .full
    var result: NSRunningApplication?, failed: String?
    let sem = DispatchSemaphore(value: 0)
    let done: (NSRunningApplication?, Error?) -> Void = { a, e in result = a; failed = e?.localizedDescription; sem.signal() }
    if let s = req.str("url") {
      guard let u = URL(string: s), ["http", "https"].contains(u.scheme?.lowercased() ?? ""), u.host != nil else { throw HandsError("bad_request", "Only http and https addresses can be opened.") }
      NSWorkspace.shared.open(u, configuration: conf, completionHandler: done)
    } else {
      let name = req.str("app") ?? ""
      if Rules.isTerminalName(name) { throw HandsError("terminal", "Terminals are off limits.") }
      guard let url = Act.findApp(name) else { throw HandsError("not_found", "There is no app called \"\(name)\".") }
      let bundle = (Bundle(url: url)?.bundleIdentifier ?? "").lowercased()
      if Rules.terminalBundles.contains(where: { bundle.hasPrefix($0) }) { throw HandsError("terminal", "Terminals are off limits.") }
      NSWorkspace.shared.openApplication(at: url, configuration: conf, completionHandler: done)
    }
    guard sem.wait(timeout: .now() + 12) == .success else { throw HandsError("failed", "It did not open in time.") }
    guard let app = result else { throw HandsError("failed", failed ?? "It did not open.") }
    // A window makes the next snapshot useful. Give a cold start a moment.
    let end = Date().addingTimeInterval(4)
    while Date() < end, Ax.window(Ax.app(app.processIdentifier)) == nil { usleep(60_000) }
    if mode == .background, let run = req.str("run") { try RunState.shared.target(run, app.processIdentifier) }
    return ["done": true, "how": "open", "pid": Int(app.processIdentifier), "app": app.localizedName ?? "", "verified": true]
  }

  static func findApp(_ raw: String) -> URL? {
    let name = raw.lowercased().replacingOccurrences(of: ".app", with: "").trimmingCharacters(in: .whitespaces)
    if name.isEmpty { return nil }
    if let r = NSWorkspace.shared.runningApplications.first(where: { $0.activationPolicy == .regular && $0.localizedName?.lowercased() == name }) { return r.bundleURL }
    let dirs = ["/Applications", "/System/Applications", "/System/Applications/Utilities", "/Applications/Utilities", NSHomeDirectory() + "/Applications", "/System/Library/CoreServices"]
    var loose: URL?
    for d in dirs {
      for f in (try? FileManager.default.contentsOfDirectory(atPath: d)) ?? [] where f.hasSuffix(".app") {
        let n = f.dropLast(4).lowercased()
        if n == name { return URL(fileURLWithPath: d + "/" + f) }
        if loose == nil, n.split(separator: " ").contains(Substring(name)) { loose = URL(fileURLWithPath: d + "/" + f) } // "chrome" for Google Chrome
      }
    }
    return loose
  }
}
