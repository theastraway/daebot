// What the user sees: a small companion where Daebot is about to act, and a task bubble with the steps and a Stop button.
import AppKit

private let ink = NSColor(calibratedWhite: 0.09, alpha: 0.96)

/// Screen points with a top left origin (what accessibility uses) to AppKit's bottom left origin.
func flip(_ p: CGPoint) -> CGPoint { CGPoint(x: p.x, y: (NSScreen.screens.first?.frame.height ?? 0) - p.y) }

private func panel(_ frame: NSRect, clicks: Bool) -> NSPanel {
  let p = NSPanel(contentRect: frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
  p.level = .statusBar
  p.isOpaque = false
  p.backgroundColor = .clear
  p.hasShadow = clicks
  p.ignoresMouseEvents = !clicks
  p.hidesOnDeactivate = false
  p.isReleasedWhenClosed = false
  p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
  return p
}

private final class CompanionView: NSView {
  var text = ""
  override func draw(_ r: NSRect) {
    let top = bounds.height
    let a = NSBezierPath() // an arrow whose tip is the top left corner
    a.move(to: NSPoint(x: 2, y: top - 2))
    a.line(to: NSPoint(x: 8, y: top - 23))
    a.line(to: NSPoint(x: 12.5, y: top - 13.5))
    a.line(to: NSPoint(x: 22, y: top - 9))
    a.close()
    a.lineJoinStyle = .round
    NSColor.white.setStroke(); a.lineWidth = 4; a.stroke()
    ink.setFill(); a.fill()
    guard !text.isEmpty else { return }
    let s = label
    let box = NSRect(x: 18, y: top - 24 - s.size().height - 8, width: ceil(s.size().width) + 16, height: s.size().height + 8)
    ink.setFill(); NSBezierPath(roundedRect: box, xRadius: 5, yRadius: 5).fill()
    s.draw(at: NSPoint(x: box.minX + 8, y: box.minY + 4))
  }
  var label: NSAttributedString { NSAttributedString(string: text, attributes: [.font: NSFont.systemFont(ofSize: 12, weight: .medium), .foregroundColor: NSColor.white]) }
}

enum Overlay {
  private static var pointer: NSPanel?
  private static let view = CompanionView()
  private static var bubble: NSPanel?
  private static let target = Buttons()
  private static var shownAsk: String?

  static func point(_ p: CGPoint, _ text: String) {
    DispatchQueue.main.async {
      view.text = String(text.prefix(70))
      let s = NSSize(width: max(30, view.text.isEmpty ? 30 : ceil(view.label.size().width) + 40), height: view.text.isEmpty ? 30 : 56)
      let w = pointer ?? panel(NSRect(origin: .zero, size: s), clicks: false)
      let fresh = !w.isVisible
      pointer = w
      w.contentView = view
      let o = flip(p)
      let f = NSRect(x: o.x, y: o.y - s.height, width: s.width, height: s.height)
      if fresh { w.setFrame(f, display: true); w.orderFrontRegardless() }
      else {
        NSAnimationContext.runAnimationGroup { c in c.duration = 0.16; w.animator().setFrame(f, display: true) }
      }
      view.needsDisplay = true
    }
  }
  static func hidePointer() { DispatchQueue.main.async { pointer?.orderOut(nil) } }
  static func hideBubble() { DispatchQueue.main.async { bubble?.orderOut(nil); shownAsk = nil } }

  static func show(_ r: Json) {
    let title = r.str("title") ?? "Daebot", steps = (r["steps"] as? [Json] ?? []).suffix(6), ask = r["ask"] as? Json, state = r.str("state") ?? "working"
    DispatchQueue.main.async {
      let wide: CGFloat = 300
      let stack = NSStackView()
      stack.orientation = .vertical; stack.alignment = .leading; stack.spacing = 5
      stack.edgeInsets = NSEdgeInsets(top: 12, left: 14, bottom: 12, right: 14)
      func line(_ s: String, _ size: CGFloat, _ w: NSFont.Weight, _ c: NSColor) {
        let t = NSTextField(wrappingLabelWithString: s)
        t.font = .systemFont(ofSize: size, weight: w); t.textColor = c; t.preferredMaxLayoutWidth = wide - 28; t.isSelectable = false
        stack.addArrangedSubview(t)
      }
      line(title.count > 200 ? "\u{2026}" + title.suffix(190) : title, 13, .semibold, .white)
      for s in steps {
        let st = s.str("state") ?? "", mark = st == "done" ? "✓" : st == "failed" ? "×" : st == "unsure" ? "?" : "·"
        line("\(mark)  \((s.str("text") ?? "").prefix(90))", 12, .regular, NSColor(calibratedWhite: 1, alpha: st == "done" ? 0.62 : 0.92))
      }
      if let ask { line(String((ask.str("text") ?? "").prefix(240)), 12.5, .medium, .white) }
      let row = NSStackView(); row.spacing = 8
      func button(_ s: String, _ a: Selector) {
        let b = NSButton(title: s, target: target, action: a); b.bezelStyle = .rounded; b.controlSize = .small
        row.addArrangedSubview(b)
      }
      if ask != nil { button("Yes", #selector(Buttons.yes)); button("No", #selector(Buttons.no)) }
      if state == "paused" { button("Resume", #selector(Buttons.resume)) }
      if state != "finished" { button("Stop", #selector(Buttons.stop)) }
      if !row.arrangedSubviews.isEmpty { stack.setCustomSpacing(10, after: stack.arrangedSubviews.last!); stack.addArrangedSubview(row) }
      shownAsk = ask?.str("id")

      let back = NSView(); back.wantsLayer = true
      back.layer?.backgroundColor = ink.cgColor; back.layer?.cornerRadius = 9
      back.appearance = NSAppearance(named: .darkAqua)
      stack.translatesAutoresizingMaskIntoConstraints = false
      back.addSubview(stack)
      NSLayoutConstraint.activate([stack.topAnchor.constraint(equalTo: back.topAnchor), stack.leadingAnchor.constraint(equalTo: back.leadingAnchor), stack.trailingAnchor.constraint(equalTo: back.trailingAnchor), stack.bottomAnchor.constraint(equalTo: back.bottomAnchor), back.widthAnchor.constraint(equalToConstant: wide)])
      back.layoutSubtreeIfNeeded()
      let size = NSSize(width: wide, height: back.fittingSize.height)
      let w = bubble ?? panel(NSRect(origin: .zero, size: size), clicks: true)
      let area = (NSScreen.main ?? NSScreen.screens[0]).visibleFrame
      w.contentView = back
      w.setFrame(NSRect(x: area.maxX - wide - 14, y: area.maxY - size.height - 12, width: wide, height: size.height), display: true)
      w.orderFrontRegardless()
      bubble = w
    }
  }

  final class Buttons: NSObject {
    @objc func yes() { answer("yes") }
    @objc func no() { answer("no") }
    private func answer(_ a: String) { RunState.shared.quiet(); if let id = shownAsk { Wire.event("bubble", ["action": a, "ask": id]) } }
    @objc func resume() { Wire.event("bubble", ["action": "resume"]) }
    @objc func stop() { Watch.stopNow("button") }
  }
}
