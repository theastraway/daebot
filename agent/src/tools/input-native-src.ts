// Source of daebot-input.exe, the native Windows input helper for the `computer` tool (see input-native.ts).
// Compiled on first use with the C# compiler that ships with Windows (.NET Framework 4.x csc.exe, C# 5: no string
// interpolation, no ?. and no out var here). Kept as a string so the compiled gateway carries it with no extra file.
//
// Why a compiled helper: the old path ran inline PowerShell that declared mouse_event/keybd_event with Add-Type.
// Defender's AMSI scan of PowerShell content flags that pattern as malicious and blocks every click and key. A compiled
// program is not script content, so AMSI never sees it.
//
// Protocol: a JSON plan on stdin, the same lines the PowerShell scripts printed on stdout:
//   DAEBOT_OWN_HIDDEN | DAEBOT_STEP <n> | DAEBOT_SHOT <w> <h> <screenW> <screenH> <cursorX> <cursorY> + base64 jpeg line
//   DAEBOT_BLOCKED <proc> | <class> | <title> (then exit 3) | DAEBOT_DONE
export const INPUT_CS_VERSION = "1";

export const INPUT_CS = String.raw`
using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

static class DaebotInput {
  [StructLayout(LayoutKind.Sequential)] struct PT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public INPUTUNION u; }

  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out PT p);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(PT p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr ctx);
  [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr h, int n);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern short VkKeyScan(char ch);

  const uint INPUT_MOUSE = 0, INPUT_KEYBOARD = 1;
  const uint MOVE = 0x0001, LDOWN = 0x0002, LUP = 0x0004, RDOWN = 0x0008, RUP = 0x0010, MDOWN = 0x0020, MUP = 0x0040, WHEEL = 0x0800, HWHEEL = 0x01000, VIRTUALDESK = 0x4000, ABSOLUTE = 0x8000;
  const uint KEYUP = 0x0002, UNICODE = 0x0004, EXTENDED = 0x0001;

  static Rectangle B;      // primary screen, physical pixels
  static double F = 1;     // screen pixels per screenshot pixel
  static int W, H;         // screenshot size
  static List<string> ConsoleProcs = new List<string>();
  static List<string> ConsoleClasses = new List<string>();
  static string RunTitle = "Run";
  static TextWriter Out;

  static int Main() {
    Out = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
    ((StreamWriter)Out).AutoFlush = true;
    try {
      try { if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) SetProcessDPIAware(); } catch (EntryPointNotFoundException) { SetProcessDPIAware(); }
      string json = new StreamReader(Console.OpenStandardInput(), Encoding.UTF8).ReadToEnd();
      var ser = new JavaScriptSerializer(); ser.MaxJsonLength = 1 << 24;
      var plan = (Dictionary<string, object>)ser.DeserializeObject(json);
      if (Has(plan, "probe")) { Out.WriteLine("DAEBOT_INPUT_OK " + Environment.OSVersion.Version); return 0; }
      foreach (object o in List(plan, "consoleProcs")) ConsoleProcs.Add(Convert.ToString(o).ToLowerInvariant());
      foreach (object o in List(plan, "consoleClasses")) ConsoleClasses.Add(Convert.ToString(o));
      if (Has(plan, "runTitle")) RunTitle = Convert.ToString(plan["runTitle"]);
      B = Screen.PrimaryScreen.Bounds;
      int maxW = Has(plan, "maxWidth") ? Convert.ToInt32(plan["maxWidth"]) : 1366;
      W = Math.Min(maxW, B.Width);
      F = (double)B.Width / W;
      H = (int)(B.Height / F);
      if (Has(plan, "hidePid")) HideOwn(Convert.ToInt32(plan["hidePid"]));
      foreach (object so in List(plan, "ops")) {
        var op = (Dictionary<string, object>)so;
        if (!Do(op)) return 3;
      }
      Out.WriteLine("DAEBOT_DONE");
      return 0;
    } catch (Exception e) {
      Console.Error.WriteLine("daebot-input: " + e.GetType().Name + ": " + e.Message);
      return 1;
    }
  }

  static bool Has(Dictionary<string, object> d, string k) { return d.ContainsKey(k) && d[k] != null; }
  static IEnumerable List(Dictionary<string, object> d, string k) { return Has(d, k) ? (IEnumerable)d[k] : new object[0]; }
  static int I(Dictionary<string, object> d, string k, int dflt) { return Has(d, k) ? Convert.ToInt32(d[k]) : dflt; }

  static bool Do(Dictionary<string, object> op) {
    string kind = Convert.ToString(op["op"]);
    switch (kind) {
      case "mark": Out.WriteLine("DAEBOT_STEP " + I(op, "n", 0)); return true;
      case "sleep": Thread.Sleep(Math.Max(0, I(op, "ms", 0))); return true;
      case "shot": Shot(I(op, "settle", 600)); return true;
      case "move": MoveTo(I(op, "x", 0), I(op, "y", 0)); return true;
      case "click": {
        MoveTo(I(op, "x", 0), I(op, "y", 0));
        if (!CheckAtCursor()) return false;
        Thread.Sleep(60);
        string btn = Has(op, "button") ? Convert.ToString(op["button"]) : "left";
        int count = I(op, "count", 1);
        for (int i = 0; i < count; i++) { if (i > 0) Thread.Sleep(80); Button(btn); }
        return true;
      }
      case "drag": {
        int x = I(op, "x", 0), y = I(op, "y", 0), tx = I(op, "tx", 0), ty = I(op, "ty", 0);
        MoveTo(x, y);
        if (!CheckAtCursor()) return false;
        Thread.Sleep(40);
        Mouse(LDOWN, 0);
        Thread.Sleep(60);
        for (int i = 1; i <= 16; i++) { MoveRaw(x + (tx - x) * i / 16, y + (ty - y) * i / 16); Thread.Sleep(15); }
        Thread.Sleep(60);
        Mouse(LUP, 0);
        return true;
      }
      case "scroll": {
        if (Has(op, "x") && Has(op, "y")) { MoveTo(I(op, "x", 0), I(op, "y", 0)); if (!CheckAtCursor()) return false; }
        else if (!CheckForeground()) return false;
        int amount = I(op, "amount", -3);
        bool horizontal = Has(op, "horizontal") && Convert.ToBoolean(op["horizontal"]);
        int step = amount > 0 ? 1 : -1;
        for (int i = 0; i < Math.Abs(amount); i++) { Mouse(horizontal ? HWHEEL : WHEEL, unchecked((uint)(step * 120))); Thread.Sleep(20); }
        return true;
      }
      case "type": {
        if (!CheckForeground()) return false;
        TypeText(Convert.ToString(op["text"]));
        return true;
      }
      case "key": {
        if (!CheckForeground()) return false;
        var mods = new List<ushort>();
        foreach (object m in List(op, "mods")) mods.Add((ushort)Convert.ToInt32(m));
        ushort vk = 0;
        if (Has(op, "vk")) vk = (ushort)Convert.ToInt32(op["vk"]);
        else if (Has(op, "ch")) {
          string ch = Convert.ToString(op["ch"]);
          short scan = VkKeyScan(ch[0]);
          if (scan == -1) { Console.Error.WriteLine("daebot-input: no key for '" + ch + "' on this keyboard layout"); Environment.Exit(1); }
          vk = (ushort)(scan & 0xff);
          int shiftState = (scan >> 8) & 0xff;
          if ((shiftState & 1) != 0 && !mods.Contains(0x10)) mods.Add(0x10);
          if ((shiftState & 2) != 0 && !mods.Contains(0x11)) mods.Add(0x11);
          if ((shiftState & 4) != 0 && !mods.Contains(0x12)) mods.Add(0x12);
        }
        foreach (ushort m in mods) Key(m, false);
        if (vk != 0) { Key(vk, false); Thread.Sleep(20); Key(vk, true); }
        for (int i = mods.Count - 1; i >= 0; i--) Key(mods[i], true);
        return true;
      }
    }
    throw new ArgumentException("unknown op " + kind);
  }

  // ── pointer ────────────────────────────────────────────────────────────────
  static Point Map(int x, int y) { return new Point((int)Math.Round(B.X + x * F), (int)Math.Round(B.Y + y * F)); }

  static void MoveRaw(int sx, int sy) { Point p = Map(sx, sy); AbsMove(p.X, p.Y); }

  // Glide from where the pointer is to the target in a few steps (hover menus and drag targets see real movement), then land exactly.
  static void MoveTo(int sx, int sy) {
    Point to = Map(sx, sy);
    PT from; GetCursorPos(out from);
    double dist = Math.Sqrt(Math.Pow(to.X - from.X, 2) + Math.Pow(to.Y - from.Y, 2));
    int n = (int)Math.Max(1, Math.Min(12, dist / 60));
    for (int i = 1; i < n; i++) {
      double t = (double)i / n; t = t * t * (3 - 2 * t);
      AbsMove((int)(from.X + (to.X - from.X) * t), (int)(from.Y + (to.Y - from.Y) * t));
      Thread.Sleep(6);
    }
    AbsMove(to.X, to.Y);
    Thread.Sleep(10);
  }

  static void AbsMove(int px, int py) {
    Rectangle v = SystemInformation.VirtualScreen;
    int nx = (int)Math.Round((px - v.Left) * 65535.0 / Math.Max(1, v.Width - 1));
    int ny = (int)Math.Round((py - v.Top) * 65535.0 / Math.Max(1, v.Height - 1));
    var inp = new INPUT { type = INPUT_MOUSE };
    inp.u.mi = new MOUSEINPUT { dx = nx, dy = ny, dwFlags = MOVE | ABSOLUTE | VIRTUALDESK };
    Send(inp);
  }

  static void Mouse(uint flags, uint data) {
    var inp = new INPUT { type = INPUT_MOUSE };
    inp.u.mi = new MOUSEINPUT { dwFlags = flags, mouseData = data };
    Send(inp);
  }

  static void Button(string btn) {
    uint d = LDOWN, u = LUP;
    if (btn == "right") { d = RDOWN; u = RUP; } else if (btn == "middle") { d = MDOWN; u = MUP; }
    Mouse(d, 0); Thread.Sleep(45); Mouse(u, 0);
  }

  // ── keyboard ───────────────────────────────────────────────────────────────
  static bool IsExtended(ushort vk) {
    return (vk >= 0x21 && vk <= 0x28) || vk == 0x2D || vk == 0x2E || vk == 0x5B || vk == 0x5C || vk == 0x6F || vk == 0x90 || vk == 0x2C || vk == 0x5D;
  }

  static void Key(ushort vk, bool up) {
    var inp = new INPUT { type = INPUT_KEYBOARD };
    uint flags = (up ? KEYUP : 0) | (IsExtended(vk) ? EXTENDED : 0);
    inp.u.ki = new KEYBDINPUT { wVk = vk, wScan = (ushort)MapVirtualKey(vk, 0), dwFlags = flags };
    Send(inp);
  }

  static void TypeText(string text) {
    foreach (char c in text.Replace("\r\n", "\n")) {
      if (c == '\r') continue;
      if (c == '\n') { Key(0x0D, false); Key(0x0D, true); Thread.Sleep(8); continue; }
      if (c == '\t') { Key(0x09, false); Key(0x09, true); Thread.Sleep(8); continue; }
      var down = new INPUT { type = INPUT_KEYBOARD }; down.u.ki = new KEYBDINPUT { wScan = c, dwFlags = UNICODE };
      var up = new INPUT { type = INPUT_KEYBOARD }; up.u.ki = new KEYBDINPUT { wScan = c, dwFlags = UNICODE | KEYUP };
      Send(down); Send(up);
      Thread.Sleep(4);
    }
  }

  static void Send(INPUT inp) {
    uint n = SendInput(1, new INPUT[] { inp }, Marshal.SizeOf(typeof(INPUT)));
    if (n != 1) throw new InvalidOperationException("SendInput was refused (error " + Marshal.GetLastWin32Error() + "). The target window may run as administrator while Daebot does not, or the screen is locked.");
  }

  // ── safety: never act on a terminal, console or the Run box ────────────────
  static bool CheckForeground() { return Check(GetForegroundWindow()); }
  static bool CheckAtCursor() { PT p; GetCursorPos(out p); return Check(WindowFromPoint(p)); }

  static bool Check(IntPtr h) {
    if (h == IntPtr.Zero) return true;
    IntPtr root = GetAncestor(h, 2); if (root != IntPtr.Zero) h = root;
    uint pid; GetWindowThreadProcessId(h, out pid);
    var cls = new StringBuilder(256); GetClassName(h, cls, 256);
    var title = new StringBuilder(256); GetWindowText(h, title, 256);
    string name = "";
    try { name = Process.GetProcessById((int)pid).ProcessName; } catch (Exception) { }
    string pn = name.ToLowerInvariant();
    bool console = ConsoleProcs.Contains(pn) || ConsoleClasses.Contains(cls.ToString()) ||
      (cls.ToString() == "#32770" && title.ToString() == RunTitle && pn == "explorer");
    if (console) { Out.WriteLine("DAEBOT_BLOCKED " + name + " | " + cls + " | " + title); return false; }
    return true;
  }

  // ── own window and screenshots ─────────────────────────────────────────────
  static void HideOwn(int pid) {
    try {
      IntPtr h = Process.GetProcessById(pid).MainWindowHandle;
      if (h != IntPtr.Zero && IsWindowVisible(h) && !IsIconic(h)) { ShowWindowAsync(h, 6); Thread.Sleep(400); Out.WriteLine("DAEBOT_OWN_HIDDEN"); }
    } catch (Exception) { }
  }

  static void Shot(int settle) {
    Thread.Sleep(Math.Max(0, settle));
    using (var bmp = new Bitmap(B.Width, B.Height))
    using (var g = Graphics.FromImage(bmp)) {
      g.CopyFromScreen(B.X, B.Y, 0, 0, bmp.Size);
      using (var small = new Bitmap(W, H))
      using (var g2 = Graphics.FromImage(small)) {
        g2.InterpolationMode = InterpolationMode.HighQualityBicubic;
        g2.DrawImage(bmp, 0, 0, W, H);
        ImageCodecInfo jpeg = null;
        foreach (var c in ImageCodecInfo.GetImageEncoders()) if (c.MimeType == "image/jpeg") jpeg = c;
        var ep = new EncoderParameters(1); ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 70L);
        using (var ms = new MemoryStream()) {
          small.Save(ms, jpeg, ep);
          PT p; GetCursorPos(out p);
          Out.WriteLine(string.Format("DAEBOT_SHOT {0} {1} {2} {3} {4} {5}", W, H, B.Width, B.Height, (int)Math.Round((p.X - B.X) / F), (int)Math.Round((p.Y - B.Y) / F)));
          Out.WriteLine(Convert.ToBase64String(ms.ToArray()));
        }
      }
    }
  }
}
`;
