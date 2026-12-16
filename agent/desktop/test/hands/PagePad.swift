// Shows one web page with the system's WebKit, in a window that never comes to the front. For proving Hands on a web page.
import AppKit
import WebKit

final class Quiet: NSWindow { override func orderFrontRegardless() {} }
final class Host: NSObject, NSApplicationDelegate {
  var win: NSWindow!
  func applicationDidFinishLaunching(_ n: Notification) {
    win = Quiet(contentRect: NSRect(x: 60, y: 60, width: 820, height: 640), styleMask: [.titled, .closable], backing: .buffered, defer: false)
    let c = WKWebViewConfiguration(); c.websiteDataStore = .nonPersistent()
    let web = WKWebView(frame: win.contentView!.bounds, configuration: c); win.contentView = web
    win.title = "Harbor Street Garden Club"
    web.load(URLRequest(url: URL(string: CommandLine.arguments[1])!))
    win.orderBack(nil); win.makeMain()
  }
}
let app = NSApplication.shared, host = Host()
app.delegate = host
app.setActivationPolicy(.accessory)
app.run()
