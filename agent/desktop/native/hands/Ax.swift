// Accessibility: find the window, list its usable controls with stable refs, and look one up again later.
import AppKit
import ApplicationServices
import Carbon

struct AxKey: Hashable {
  let el: AXUIElement
  static func == (a: AxKey, b: AxKey) -> Bool { CFEqual(a.el, b.el) }
  func hash(into h: inout Hasher) { h.combine(CFHash(el)) }
}

/// What one visit to an element reads, fetched in a single call to the other app.
struct Node {
  let el: AXUIElement
  let role: String, subrole: String
  let title: String, desc: String, placeholder: String, help: String
  let value: AnyObject?
  let frame: CGRect?
  let enabled: Bool, focused: Bool
  let children: [AXUIElement]
  var secure: Bool { subrole == "AXSecureTextField" || role == "AXSecureTextField" }
}

enum Ax {
  private static let names: [String] = ["AXRole", "AXSubrole", "AXTitle", "AXDescription", "AXPlaceholderValue", "AXHelp", "AXPosition", "AXSize", "AXEnabled", "AXFocused", "AXChildren"]

  static func attr(_ el: AXUIElement, _ name: String) -> AnyObject? {
    var v: AnyObject?
    return AXUIElementCopyAttributeValue(el, name as CFString, &v) == .success ? v : nil
  }
  static func text(_ el: AXUIElement, _ name: String) -> String { attr(el, name) as? String ?? "" }
  static func element(_ el: AXUIElement, _ name: String) -> AXUIElement? {
    guard let v = attr(el, name), CFGetTypeID(v) == AXUIElementGetTypeID() else { return nil }
    return (v as! AXUIElement)
  }
  static func elements(_ el: AXUIElement, _ name: String) -> [AXUIElement] { attr(el, name) as? [AXUIElement] ?? [] }
  static func set(_ el: AXUIElement, _ name: String, _ v: AnyObject) -> Bool { AXUIElementSetAttributeValue(el, name as CFString, v) == .success }
  static func settable(_ el: AXUIElement, _ name: String) -> Bool {
    var b: DarwinBoolean = false
    return AXUIElementIsAttributeSettable(el, name as CFString, &b) == .success && b.boolValue
  }
  static func actions(_ el: AXUIElement) -> [String] {
    var a: CFArray?
    return AXUIElementCopyActionNames(el, &a) == .success ? (a as? [String] ?? []) : []
  }
  static func point(_ v: AnyObject?) -> CGPoint? {
    guard let v, CFGetTypeID(v) == AXValueGetTypeID() else { return nil }
    var p = CGPoint.zero
    return AXValueGetValue(v as! AXValue, .cgPoint, &p) ? p : nil
  }
  static func size(_ v: AnyObject?) -> CGSize? {
    guard let v, CFGetTypeID(v) == AXValueGetTypeID() else { return nil }
    var s = CGSize.zero
    return AXValueGetValue(v as! AXValue, .cgSize, &s) ? s : nil
  }
  static func frame(_ el: AXUIElement) -> CGRect? {
    guard let p = point(attr(el, "AXPosition")), let s = size(attr(el, "AXSize")) else { return nil }
    return CGRect(origin: p, size: s)
  }
  static func isSecure(_ el: AXUIElement) -> Bool { text(el, "AXSubrole") == "AXSecureTextField" || text(el, "AXRole") == "AXSecureTextField" }
  static func pid(of el: AXUIElement) -> pid_t { var p: pid_t = 0; AXUIElementGetPid(el, &p); return p }

  /// Reads a node. The value is fetched separately, and never for a password field.
  static func node(_ el: AXUIElement) -> Node? {
    var out: CFArray?
    guard AXUIElementCopyMultipleAttributeValues(el, names as CFArray, AXCopyMultipleAttributeOptions(rawValue: 0), &out) == .success, let v = out as? [AnyObject], v.count == names.count else { return nil }
    let s = { (i: Int) -> String in v[i] as? String ?? "" }
    let role = s(0), sub = s(1)
    guard !role.isEmpty else { return nil }
    var frame: CGRect?
    if let p = point(v[6]), let z = size(v[7]) { frame = CGRect(origin: p, size: z) }
    let secure = sub == "AXSecureTextField" || role == "AXSecureTextField"
    let wantsValue = !secure && (valueRoles.contains(role) || role == "AXStaticText")
    return Node(el: el, role: role, subrole: sub, title: s(2), desc: s(3), placeholder: s(4), help: s(5), value: wantsValue ? attr(el, "AXValue") : nil,
                frame: frame, enabled: (v[8] as? NSNumber)?.boolValue ?? true, focused: (v[9] as? NSNumber)?.boolValue ?? false, children: v[10] as? [AXUIElement] ?? [])
  }

  static let valueRoles: Set<String> = ["AXTextField", "AXTextArea", "AXComboBox", "AXCheckBox", "AXRadioButton", "AXPopUpButton", "AXSlider", "AXSwitch", "AXIncrementor"]
  static let controlRoles: Set<String> = valueRoles.union(["AXSecureTextField", "AXButton", "AXLink", "AXMenuButton", "AXMenuItem", "AXRow", "AXCell", "AXTab", "AXDisclosureTriangle", "AXColorWell", "AXSegmentedControl"])

  static func clean(_ s: String, _ max: Int) -> String {
    let t = s.split(whereSeparator: { $0.isWhitespace || $0.isNewline }).joined(separator: " ")
    return t.count > max ? String(t.prefix(max - 3)) + "..." : t
  }

  static func label(_ n: Node) -> String {
    for s in [n.title, n.desc, n.placeholder] where !s.isEmpty { return clean(s, 80) }
    if n.role == "AXStaticText", let v = n.value as? String { return clean(v, 80) }
    if let t = element(n.el, "AXTitleUIElement") { let s = text(t, "AXValue").isEmpty ? text(t, "AXTitle") : text(t, "AXValue"); if !s.isEmpty { return clean(s, 80) } }
    if !n.help.isEmpty { return clean(n.help, 80) }
    if !valueRoles.contains(n.role) && !n.secure { return clean(innerText(n, 3).joined(separator: " "), 80) }
    return ""
  }
  private static func innerText(_ n: Node, _ depth: Int) -> [String] {
    var out: [String] = []
    for c in n.children.prefix(12) {
      guard let k = node(c), !k.secure else { continue }
      if k.role == "AXStaticText" { out.append(k.value as? String ?? k.title) }
      else if !k.title.isEmpty { out.append(k.title) }
      else if !k.desc.isEmpty { out.append(k.desc) }
      else if depth > 1 { out += innerText(k, depth - 1) }
      if out.count >= 4 { break }
    }
    return out.filter { !$0.isEmpty }
  }
  static func label(of el: AXUIElement) -> String { node(el).map(label) ?? "" }

  // ---- apps and windows ----

  private static var prepared = Set<pid_t>(), lazy = Set<pid_t>()
  static func app(_ pid: pid_t) -> AXUIElement {
    let a = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(a, 0.6)
    if prepared.insert(pid).inserted { // Electron and Chromium build their tree only when asked
      if AXUIElementSetAttributeValue(a, "AXManualAccessibility" as CFString, kCFBooleanTrue) == .success { lazy.insert(pid) }
    }
    return a
  }
  /// An open menu that belongs to this pop-up button. Web pages put it near the top of the window instead of under the button.
  static func openMenu(_ button: AXUIElement, _ pid: pid_t) -> AXUIElement? {
    let isMenu = { (e: AXUIElement) in text(e, "AXRole") == "AXMenu" }
    if let m = elements(button, "AXChildren").first(where: isMenu) { return m }
    guard let win = window(app(pid)) else { return nil }
    for k in elements(win, "AXChildren").prefix(30) { if isMenu(k) { return k }; if let m = elements(k, "AXChildren").prefix(30).first(where: isMenu) { return m } }
    return nil
  }
  /// The first web page in a window, if it has one.
  static func webArea(_ win: AXUIElement) -> AXUIElement? {
    var queue = [win], i = 0
    while i < queue.count, i < 400 {
      let el = queue[i]; i += 1
      if text(el, "AXRole") == "AXWebArea" { return el }
      queue += elements(el, "AXChildren").prefix(40)
    }
    return nil
  }
  /// A web page's controls appear a moment after they are first asked for. Waits for them once per app, two seconds at most.
  static func waitForPage(_ pid: pid_t, _ win: AXUIElement) {
    guard lazy.remove(pid) != nil || webArea(win) != nil else { return }
    let end = Date().addingTimeInterval(2)
    while Date() < end { if let w = webArea(win), !elements(w, "AXChildren").isEmpty { return }; usleep(60_000) }
  }
  static func window(_ a: AXUIElement) -> AXUIElement? { element(a, "AXFocusedWindow") ?? element(a, "AXMainWindow") ?? elements(a, "AXWindows").first }
  static func focused(_ pid: pid_t) -> AXUIElement? { element(app(pid), "AXFocusedUIElement") }

  /// The window server's id for an accessibility window: same process, same bounds.
  static func windowId(_ pid: pid_t, _ frame: CGRect) -> CGWindowID? {
    let list = CGWindowListCopyWindowInfo([.optionAll, .excludeDesktopElements], kCGNullWindowID) as? [Json] ?? []
    for w in list where (w[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value == pid {
      guard let b = w[kCGWindowBounds as String] as? NSDictionary, let r = CGRect(dictionaryRepresentation: b) else { continue }
      if abs(r.minX - frame.minX) < 3, abs(r.minY - frame.minY) < 3, abs(r.width - frame.width) < 3, abs(r.height - frame.height) < 3 { return (w[kCGWindowNumber as String] as? NSNumber)?.uint32Value }
    }
    return nil
  }
  static func topPid(at p: CGPoint) -> pid_t? {
    let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [Json] ?? []
    for w in list where (w[kCGWindowLayer as String] as? NSNumber)?.intValue == 0 {
      if let b = w[kCGWindowBounds as String] as? NSDictionary, let r = CGRect(dictionaryRepresentation: b), r.contains(p) { return (w[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value }
    }
    return nil
  }

  /// The app that started this helper, when it has windows.
  static let host: pid_t? = {
    var p = getppid()
    for _ in 0..<8 where p > 1 {
      if let a = NSRunningApplication(processIdentifier: p), a.activationPolicy == .regular { return p }
      var info = kinfo_proc(), size = MemoryLayout<kinfo_proc>.stride, mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, p]
      guard sysctl(&mib, 4, &info, &size, nil, 0) == 0, size > 0 else { return nil }
      p = info.kp_eproc.e_ppid
    }
    return nil
  }()

  /// The app the user was in before typing in our own window: the next window down.
  static func behindHost() -> pid_t? {
    guard let front = NSWorkspace.shared.frontmostApplication?.processIdentifier, front == host else { return NSWorkspace.shared.frontmostApplication?.processIdentifier }
    let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [Json] ?? []
    for w in list where (w[kCGWindowLayer as String] as? NSNumber)?.intValue == 0 {
      guard let p = (w[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value, p != front, let a = NSRunningApplication(processIdentifier: p), a.activationPolicy == .regular, !Rules.isTerminal(a) else { continue }
      return p
    }
    return nil
  }

  static func bringForward(_ pid: pid_t) {
    guard NSWorkspace.shared.frontmostApplication?.processIdentifier != pid else { return }
    AXUIElementSetAttributeValue(app(pid), "AXFrontmost" as CFString, kCFBooleanTrue)
    for _ in 0..<25 { if NSWorkspace.shared.frontmostApplication?.processIdentifier == pid { return }; usleep(20_000) }
  }

  static func requireTrust() throws { if !AXIsProcessTrusted() { throw HandsError("no_permission", "Accessibility is off for this app. Turn it on in System Settings, Privacy & Security, Accessibility.") } }
  static func requireApp(_ pid: pid_t) throws -> NSRunningApplication {
    guard let a = NSRunningApplication(processIdentifier: pid), !a.isTerminated else { throw HandsError("not_found", "That app is not running.") }
    if Rules.isTerminal(a) { throw HandsError("terminal", "Terminals are off limits.") }
    return a
  }
}

/// Refs like "e12" stay the same for the same control across snapshots, so a plan made on one snapshot still works on the next.
enum Refs {
  private static var byRef: [String: AXUIElement] = [:]
  private static var byEl: [AxKey: String] = [:]
  private static var next = 1

  static func ref(_ el: AXUIElement) -> String {
    let k = AxKey(el: el)
    if let r = byEl[k] { return r }
    if byRef.count > 5000 { byRef.removeAll(); byEl.removeAll() }
    let r = "e\(next)"; next += 1
    byRef[r] = el; byEl[k] = r
    return r
  }
  static func get(_ r: String) throws -> AXUIElement {
    guard let el = byRef[r] else { throw HandsError("not_found", "There is no control \(r).") }
    guard !Ax.text(el, "AXRole").isEmpty else { throw HandsError("stale", "Control \(r) is no longer on screen.") }
    return el
  }
}

enum Snapshot {
  private static let maxNodes = 6000, maxDepth = 120

  static func take(_ wanted: pid_t?, max: Int) throws -> Json {
    try Ax.requireTrust()
    guard let pid = wanted ?? NSWorkspace.shared.frontmostApplication?.processIdentifier else { throw HandsError("not_found", "No app is in front.") }
    let running = try Ax.requireApp(pid)
    let app = Ax.app(pid)
    var out: Json = ["pid": Int(pid), "app": running.localizedName ?? "", "bundle": running.bundleIdentifier ?? ""]
    if let bar = Ax.element(app, "AXMenuBar") { out["menus"] = Ax.elements(bar, "AXChildren").map { Ax.text($0, "AXTitle") }.filter { !$0.isEmpty && $0 != "Apple" } }
    guard let win = Ax.window(app) else { return out.merging(["window": "", "elements": [], "truncated": false]) { $1 } }
    Ax.waitForPage(pid, win)
    let frame = Ax.frame(win) ?? .infinite
    out["window"] = Ax.clean(Ax.text(win, "AXTitle"), 120)
    if let id = Ax.windowId(pid, frame) { out["windowId"] = Int(id) }

    var els: [Json] = [], truncated = false, seen = 0
    let deadline = Date().addingTimeInterval(1.2)
    // Depth first, in reading order, without recursion: some apps hand back a tree that loops (a pop-up menu pointing at its own ancestors).
    var visited = Set<AxKey>()
    var stack: [(el: AXUIElement, depth: Int, clip: CGRect, named: String, parent: String)] = [(win, 0, frame, "", "")]
    while let (el, depth, clip, named, parent) = stack.popLast() {
      if els.count >= max || seen >= maxNodes || Date() > deadline { truncated = true; break }
      if !visited.insert(AxKey(el: el)).inserted { continue }
      seen += 1
      guard let n = Ax.node(el) else { continue }
      var box = clip
      if n.role == "AXMenu" { // an open pop-up menu may reach outside its window
        if parent == "AXMenuBarItem" { continue } // web pages hang theirs on the window, not on the button
        box = .infinite
      } else if let f = n.frame, f.width > 0, f.height > 0 {
        if !f.intersects(clip) { continue } // scrolled out of view
        if n.role == "AXScrollArea" || n.role == "AXWebArea" { box = clip.intersection(f) }
      }
      var label = ""
      let control = Ax.controlRoles.contains(n.role) || n.secure
      if control || n.role == "AXStaticText" || n.role == "AXHeading" || n.role == "AXImage" { label = Ax.label(n) }
      if n.role == "AXWebArea", out["url"] == nil, let u = Ax.attr(el, "AXURL") as? URL { out["url"] = Ax.clean(u.absoluteString, 200) }
      let worth = control ? (!label.isEmpty || n.role == "AXButton" || Ax.valueRoles.contains(n.role) || n.secure) : (!label.isEmpty && label != named && n.role != "AXImage")
      if worth, depth > 0, let f = n.frame, f.width > 1, f.height > 1 {
        let vis = clip.isInfinite ? f : f.intersection(clip)
        var e: Json = ["ref": Refs.ref(el), "role": String(n.role.dropFirst(2)), "label": label, "x": Int(vis.midX), "y": Int(vis.midY), "w": Int(f.width), "h": Int(f.height)]
        if !n.enabled { e["enabled"] = false }
        if n.focused { e["focused"] = true }
        if n.secure { e["secure"] = true }
        else if n.role != "AXStaticText" {
          if let v = n.value as? String { if !v.isEmpty { e["value"] = Ax.clean(v, 200) } } else if let v = n.value as? NSNumber { e["value"] = v }
        }
        els.append(e)
      }
      if n.role == "AXStaticText" || n.role == "AXButton" && !label.isEmpty { continue }
      var kids = n.children
      if n.role == "AXTable" || n.role == "AXOutline" { let rows = Ax.elements(el, "AXVisibleRows"); if !rows.isEmpty { kids = rows } }
      if depth >= maxDepth { if !kids.isEmpty { truncated = true }; continue }
      for c in kids.reversed() { stack.append((c, depth + 1, box, control ? label : named, n.role)) }
    }
    out["elements"] = els
    out["truncated"] = truncated
    return out
  }

  /// Frames of every password field in a window. nil when the walk could not finish, so the caller can refuse.
  static func secureFrames(_ win: AXUIElement) -> [CGRect]? {
    var out: [CGRect] = [], stack = [win], seen = 0, visited = Set<AxKey>()
    let deadline = Date().addingTimeInterval(2)
    while let el = stack.popLast() {
      if !visited.insert(AxKey(el: el)).inserted { continue }
      seen += 1
      if seen > 12000 || Date() > deadline { return nil }
      var v: CFArray?
      guard AXUIElementCopyMultipleAttributeValues(el, ["AXRole", "AXSubrole", "AXChildren"] as CFArray, AXCopyMultipleAttributeOptions(rawValue: 0), &v) == .success, let a = v as? [AnyObject], a.count == 3 else { continue }
      if a[1] as? String == "AXSecureTextField" || a[0] as? String == "AXSecureTextField" {
        guard let f = Ax.frame(el) else { return nil }
        out.append(f)
      }
      stack += a[2] as? [AXUIElement] ?? []
    }
    return out
  }
}
