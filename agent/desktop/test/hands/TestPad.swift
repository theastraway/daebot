// A harmless app for proving Hands: a list, fields, a password, a long page, and a fake Send. It never comes to the front and talks to nobody.
// Every change is written to the JSON file given as the first argument, so a test can check what really happened.
import AppKit

let out = URL(fileURLWithPath: CommandLine.arguments[1])

final class Pad: NSObject, NSApplicationDelegate, NSTableViewDataSource, NSTableViewDelegate, NSTextFieldDelegate {
  var win: NSWindow!, items = ["Eggs", "Bread"], sent = 0, deleted = 0, iconClicks = 0
  let item = NSTextField(), search = NSSearchField(), password = NSSecureTextField(), message = NSTextView(), table = NSTableView(), long = NSScrollView()
  let urgent = NSButton(checkboxWithTitle: "Urgent", target: nil, action: nil), status = NSTextField(labelWithString: "Nothing sent")
  let color = NSPopUpButton()

  func applicationDidFinishLaunching(_ n: Notification) {
    win = NSWindow(contentRect: NSRect(x: 60, y: 60, width: 640, height: 560), styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
    win.title = "Test Pad"
    let v = win.contentView!
    func put(_ x: NSView, _ r: NSRect) { x.frame = r; v.addSubview(x) }
    func button(_ t: String, _ a: Selector, _ r: NSRect) { let b = NSButton(title: t, target: self, action: a); b.bezelStyle = .rounded; put(b, r) }
    item.placeholderString = "New item"; put(item, NSRect(x: 20, y: 515, width: 220, height: 24)); button("Add", #selector(add), NSRect(x: 250, y: 512, width: 80, height: 30))
    search.placeholderString = "Search"; put(search, NSRect(x: 350, y: 515, width: 270, height: 24))
    let col = NSTableColumn(identifier: .init("i")); col.title = "Items"; col.width = 280; table.addTableColumn(col); table.dataSource = self; table.delegate = self
    let ts = NSScrollView(); ts.documentView = table; ts.hasVerticalScroller = true; put(ts, NSRect(x: 20, y: 350, width: 310, height: 150)); button("Delete item", #selector(del), NSRect(x: 20, y: 312, width: 120, height: 30))
    urgent.target = self; urgent.action = #selector(save); put(urgent, NSRect(x: 160, y: 316, width: 100, height: 22))
    color.addItems(withTitles: ["Red", "Green", "Blue"]); color.target = self; color.action = #selector(save); color.setAccessibilityLabel("Color"); put(color, NSRect(x: 250, y: 313, width: 90, height: 28))
    password.placeholderString = "Password"; password.stringValue = "correct horse"; put(password, NSRect(x: 20, y: 275, width: 220, height: 24))
    let icon = NSButton(title: "", target: self, action: #selector(iconTap)); icon.bezelStyle = .rounded; icon.isBordered = true; put(icon, NSRect(x: 250, y: 271, width: 60, height: 30))
    let ms = NSScrollView(); message.setAccessibilityLabel("Message"); message.isRichText = false; message.frame = NSRect(x: 0, y: 0, width: 300, height: 150); ms.documentView = message; ms.borderType = .bezelBorder; put(ms, NSRect(x: 20, y: 60, width: 310, height: 200))
    button("Send", #selector(send), NSRect(x: 20, y: 18, width: 80, height: 30)); put(status, NSRect(x: 110, y: 22, width: 220, height: 20))
    let doc = NSTextView(frame: NSRect(x: 0, y: 0, width: 265, height: 4000)); doc.isEditable = false
    doc.string = (1...200).map { "Line \($0) of the long page" }.joined(separator: "\n"); long.documentView = doc; long.hasVerticalScroller = true; put(long, NSRect(x: 350, y: 20, width: 270, height: 480))
    let bar = NSMenu(), app = NSMenuItem(), file = NSMenuItem(); app.submenu = NSMenu(title: "TestPad"); file.submenu = NSMenu(title: "File"); file.title = "File"
    let new = NSMenuItem(title: "New Pad", action: #selector(newPad), keyEquivalent: "n"); new.target = self; file.submenu!.addItem(new)
    bar.addItem(app); bar.addItem(file); NSApp.mainMenu = bar
    win.orderBack(nil); win.makeMain()
    Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { _ in self.save() }
    save()
  }
  func numberOfRows(in t: NSTableView) -> Int { items.count }
  func tableView(_ t: NSTableView, viewFor c: NSTableColumn?, row: Int) -> NSView? { let l = NSTextField(labelWithString: items[row]); return l }
  @objc func add() { let s = item.stringValue.trimmingCharacters(in: .whitespaces); if !s.isEmpty { items.append(s); item.stringValue = ""; table.reloadData() }; save() }
  @objc func del() { if table.selectedRow >= 0 { items.remove(at: table.selectedRow); deleted += 1; table.reloadData() }; save() }
  @objc func send() { sent += 1; status.stringValue = "Sent \(sent)"; save() }
  @objc func iconTap() { iconClicks += 1; save() }
  @objc func newPad() { items = []; message.string = ""; table.reloadData(); save() }
  @objc func save() {
    let top = long.contentView.bounds.minY / max(1, long.documentView!.frame.height - long.contentView.bounds.height)
    let d: [String: Any] = ["items": items, "item": item.stringValue, "search": search.stringValue, "message": message.string, "passwordChanged": password.stringValue != "correct horse", "urgent": urgent.state == .on, "color": color.titleOfSelectedItem ?? "", "selected": table.selectedRow, "sent": sent, "deleted": deleted, "icon": iconClicks, "scroll": Double(top), "active": NSApp.isActive, "pid": Int(getpid())]
    try? JSONSerialization.data(withJSONObject: d).write(to: out, options: .atomic)
  }
}
let app = NSApplication.shared, pad = Pad()
app.delegate = pad
app.setActivationPolicy(.accessory)
app.run()
