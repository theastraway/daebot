// Films only the windows of the given processes, never the desktop: one short screencapture per window per frame, then puts them together on a plain background.
//   film <seconds> <out folder> <main pid> <other pid>   Words for the caption are read from <out folder>/words.txt while it runs.
// Writes 00001.jpg... and frames.txt (for ffmpeg -f concat) with the real time of every frame.
import AppKit

let a = CommandLine.arguments, seconds = Double(a[1])!, out = URL(fileURLWithPath: a[2]), main = Int32(a[3])!, pids = [main, Int32(a[4])!]
struct Win { let id: Int, rect: CGRect, pid: Int32 }
func windows() -> [Win] { // front first
  (CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []).compactMap { w in
    guard let pid = (w[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value, pids.contains(pid), let id = w[kCGWindowNumber as String] as? Int,
      (w[kCGWindowAlpha as String] as? Double ?? 1) > 0.01, let b = w[kCGWindowBounds as String] as? NSDictionary, let r = CGRect(dictionaryRepresentation: b) else { return nil }
    return Win(id: id, rect: r, pid: pid)
  }
}
struct Shot { let t: Double, wins: [(Win, URL)], words: String }
var shots: [Shot] = [], last: [Int: URL] = [:], n = 0
let start = Date(), raw = out.appendingPathComponent("raw"); try? FileManager.default.createDirectory(at: raw, withIntermediateDirectories: true)
while Date().timeIntervalSince(start) < seconds {
  autoreleasepool {
    n += 1
    let list = windows()
    let jobs = list.map { w -> (Win, URL, Process) in
      let f = raw.appendingPathComponent("\(n)-\(w.id).png"), p = Process()
      p.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture"); p.arguments = ["-x", "-o", "-l\(w.id)", "-t", "png", f.path]; p.standardError = FileHandle.nullDevice
      try? p.run(); return (w, f, p)
    }
    for j in jobs { j.2.waitUntilExit() }
    // Time and words are read after the picture is taken, so the film can show an action late but never early.
    let t = Date().timeIntervalSince(start), words = (try? String(contentsOf: out.appendingPathComponent("words.txt"), encoding: .utf8)) ?? ""
    let got = jobs.compactMap { j -> (Win, URL)? in
      if FileManager.default.fileExists(atPath: j.1.path) { last[j.0.id] = j.1; return (j.0, j.1) }
      return last[j.0.id].map { (j.0, $0) } // this one failed: keep the picture before it
    }
    if got.contains(where: { $0.0.pid == main }) { shots.append(Shot(t: t, wins: got, words: words)) }
  }
}
// Layout: the main window at its own size on the left, the task bubble beside it, the words underneath.
guard let home = shots.lazy.flatMap({ $0.wins }).first(where: { $0.0.pid == main && $0.0.rect.width > 400 })?.0.rect else { print("the main window was never seen"); exit(1) }
let pad: CGFloat = 40, side: CGFloat = 400, size = CGSize(width: home.width + side + pad * 3, height: home.height + 170)
func label(_ s: String, _ p: CGPoint, _ width: CGFloat, _ px: CGFloat, _ c: NSColor, bold: Bool = false) {
  let y = p.y; NSAttributedString(string: s, attributes: [.font: NSFont.systemFont(ofSize: px, weight: bold ? .semibold : .regular), .foregroundColor: c]).draw(with: CGRect(x: p.x, y: y, width: width, height: 70), options: [.usesLineFragmentOrigin])
}
var concat = "ffconcat version 1.0\n"
for (i, s) in shots.enumerated() {
  autoreleasepool {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(size.width) * 2, pixelsHigh: Int(size.height) * 2, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    rep.size = size
    NSGraphicsContext.saveGraphicsState(); NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    NSColor(calibratedRed: 0.86, green: 0.87, blue: 0.85, alpha: 1).setFill(); NSRect(origin: .zero, size: size).fill()
    for (w, f) in s.wins.reversed() {
      guard let img = NSImage(contentsOf: f) else { continue }
      var r = CGRect(x: w.rect.minX - home.minX + pad, y: size.height - (w.rect.minY - home.minY + pad) - w.rect.height, width: w.rect.width, height: w.rect.height)
      if w.pid != main, w.rect.width > 250, r.height != r.width * img.size.height / img.size.width { r.size.height = r.width * img.size.height / img.size.width } // it grew while it was filmed
      if w.pid != main, w.rect.width > 250, !w.rect.intersects(home) || w.rect.minX > home.maxX - 60 { r.origin = CGPoint(x: home.width + pad * 2, y: size.height - pad - r.height) } // the task bubble sits in the screen corner; it is moved beside the window here
      if w.pid == main, abs(img.size.width / img.size.height - r.width / r.height) > 0.1 { r = CGRect(x: pad, y: size.height - pad - home.height, width: home.width, height: home.height) } // an open menu comes back drawn on its window
      img.draw(in: r)
    }
    label(s.words.isEmpty ? " " : "\u{201C}\(s.words)\u{201D}", CGPoint(x: pad, y: 36), size.width - pad * 2 - 110, 22, .black, bold: true)
    label("Words are fed in at speaking speed. Real time. The window never comes to the front.", CGPoint(x: pad, y: -32), size.width - pad * 2, 13, .darkGray)
    label(String(format: "%.1f s", s.t), CGPoint(x: size.width - pad - 80, y: 40), 80, 22, .darkGray)
    NSGraphicsContext.restoreGraphicsState()
    let name = String(format: "%05d.jpg", i + 1)
    try? rep.representation(using: .jpeg, properties: [.compressionFactor: 0.9])?.write(to: out.appendingPathComponent(name))
    concat += "file '\(name)'\nduration \(String(format: "%.3f", (i + 1 < shots.count ? shots[i + 1].t : seconds) - s.t))\n"
  }
}
try? concat.write(to: out.appendingPathComponent("frames.txt"), atomically: true, encoding: .utf8)
print("\(shots.count) frames, \(Int(size.width * 2))x\(Int(size.height * 2))")
