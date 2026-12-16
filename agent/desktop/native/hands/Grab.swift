// One picture of one window. A short `screencapture` process does the capture, so its buffers are gone when it exits. A long-lived capture
// in the app once leaked IOSurfaces until WindowServer crashed; nothing here keeps a capture open.
import AppKit
import Carbon
import ImageIO

enum Grab {
  static func take(_ pid: pid_t, _ maxWidth: Int) throws -> Json {
    try Ax.requireTrust()
    let app = try Ax.requireApp(pid)
    guard CGPreflightScreenCaptureAccess() else { throw HandsError("no_permission", "Screen Recording is off for this app. Turn it on in System Settings, Privacy & Security, Screen Recording.") }
    guard let win = Ax.window(Ax.app(pid)), let frame = Ax.frame(win), let id = Ax.windowId(pid, frame) else { throw HandsError("not_found", "\(app.localizedName ?? "That app") has no window to look at.") }
    guard let before = Snapshot.secureFrames(win) else { throw HandsError("secure_field", "The window could not be checked for password fields, so no picture was taken.") }
    if before.isEmpty, IsSecureEventInputEnabled(), app.isActive { throw HandsError("secure_field", "A password is being entered, so no picture was taken.") }

    let dir = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("hands-" + UUID().uuidString)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
    defer { try? FileManager.default.removeItem(at: dir) }
    let file = dir.appendingPathComponent("w.png")
    let p = Process()
    p.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
    p.arguments = ["-x", "-o", "-t", "png", "-l", String(id), file.path]
    p.standardOutput = FileHandle.nullDevice; p.standardError = FileHandle.nullDevice
    let sem = DispatchSemaphore(value: 0)
    p.terminationHandler = { _ in sem.signal() }
    try p.run()
    if sem.wait(timeout: .now() + 5) != .success { p.terminate(); throw HandsError("failed", "The picture took too long.") }
    guard let src = CGImageSourceCreateWithURL(file as CFURL, nil), let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else { throw HandsError("failed", "The picture could not be taken.") }
    // The window may have moved or shown a new field while the picture was taken: check again and cover both.
    guard let after = Snapshot.secureFrames(win), let now = Ax.frame(win), now == frame else { throw HandsError("stale", "The window changed while the picture was taken.") }

    let w = min(maxWidth, img.width), h = max(1, Int((Double(img.height) * Double(w) / Double(img.width)).rounded()))
    let scale = Double(w) / Double(frame.width)
    guard let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { throw HandsError("failed", "The picture could not be prepared.") }
    ctx.interpolationQuality = .high
    ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
    ctx.setFillColor(CGColor(gray: 0.5, alpha: 1))
    for f in before + after {
      let r = CGRect(x: (f.minX - frame.minX) * scale, y: Double(h) - (f.maxY - frame.minY) * scale, width: f.width * scale, height: f.height * scale)
      ctx.fill(r.insetBy(dx: -4, dy: -4))
    }
    let out = NSMutableData()
    guard let small = ctx.makeImage(), let dst = CGImageDestinationCreateWithData(out, "public.jpeg" as CFString, 1, nil) else { throw HandsError("failed", "The picture could not be encoded.") }
    CGImageDestinationAddImage(dst, small, [kCGImageDestinationLossyCompressionQuality: 0.72] as CFDictionary)
    guard CGImageDestinationFinalize(dst) else { throw HandsError("failed", "The picture could not be encoded.") }
    return ["jpeg": (out as Data).base64EncodedString(), "width": w, "height": h, "x": Int(frame.minX), "y": Int(frame.minY), "scale": scale, "masked": after.count]
  }
}
