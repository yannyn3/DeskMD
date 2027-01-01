import Cocoa
import Foundation
import WebKit

// 原生 WKWebView 子类：acceptsFirstMouse 永远返回 true，彻底根治 Mac 上按钮要点两次才触发！
final class DeskMDWebView: WKWebView {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool {
        return true
    }
}

final class DeskMDAppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate {
    private let server = LocalHTTPServer()
    private let store = DeskMDStore.shared
    private var window: NSWindow!
    private var webView: DeskMDWebView!
    private var statusItem: NSStatusItem?
    private var initialFile: String?
    private var startMinimized: Bool = false

    init(initialFile: String?, startMinimized: Bool) {
        self.initialFile = initialFile
        self.startMinimized = startMinimized
        super.init()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        if !server.start() {
            forwardToRunningInstance(file: initialFile)
            NSApp.terminate(nil)
            return
        }

        setupMainMenu()
        setupStatusBarTray()
        setupLiquidGlassWindow()

        store.onOpenRequest = { [weak self] _, _ in
            DispatchQueue.main.async { self?.showMainWindow() }
        }

        if let f = initialFile, !f.isEmpty {
            _ = store.registerExternalFile(f)
        }
        loadAppURL()

        if startMinimized {
            window.orderOut(nil)
        } else {
            showMainWindow()
        }
    }

    private func forwardToRunningInstance(file: String?) {
        guard let url = URL(string: "http://127.0.0.1:\(SERVER_PORT)/api/open-request") else { return }
        var req = URLRequest(url: url, timeoutInterval: 1.5)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let payload: [String: Any] = ["file": file ?? "", "mode": (file?.isEmpty == false) ? "quick" : "focus"]
        req.httpBody = try? JSONSerialization.data(withJSONObject: payload)
        let sem = DispatchSemaphore(value: 0)
        URLSession.shared.dataTask(with: req) { _, _, _ in sem.signal() }.resume()
        _ = sem.wait(timeout: .now() + 1.8)
    }

    private func setupLiquidGlassWindow() {
        let cfg = store.loadConfig()
        let sess = (cfg["session_state"] as? [String: Any]) ?? [:]
        let w = CGFloat(max(720, min(2200, (sess["windowWidth"] as? Int) ?? 1360)))
        let h = CGFloat(max(500, min(1400, (sess["windowHeight"] as? Int) ?? 860)))

        let style: NSWindow.StyleMask = [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView]
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: w, height: h), styleMask: style, backing: .buffered, defer: false)
        window.title = "DeskMD"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.isOpaque = false
        window.backgroundColor = .clear
        window.isMovableByWindowBackground = false
        window.minSize = NSSize(width: 660, height: 480)
        window.center()
        window.delegate = self

        // 苹果原生液态水滴毛玻璃底层容器 (NSVisualEffectView)
        let frameRect = NSRect(x: 0, y: 0, width: w, height: h)
        let effectView = NSVisualEffectView(frame: frameRect)
        effectView.autoresizingMask = [.width, .height]
        effectView.material = .sidebar
        effectView.blendingMode = .behindWindow
        effectView.state = .active

        let wkCfg = WKWebViewConfiguration()
        wkCfg.preferences.setValue(true, forKey: "developerExtrasEnabled")
        webView = DeskMDWebView(frame: frameRect, configuration: wkCfg)
        webView.autoresizingMask = [.width, .height]
        webView.navigationDelegate = self
        webView.setValue(false, forKey: "drawsBackground")

        effectView.addSubview(webView)
        window.contentView = effectView
    }

    private func loadAppURL() {
        var comps = URLComponents(string: "http://127.0.0.1:\(SERVER_PORT)/")!
        var items = [URLQueryItem(name: "os", value: "mac")]
        if let f = initialFile, !f.isEmpty {
            items.append(URLQueryItem(name: "file", value: f))
        }
        comps.queryItems = items
        if let url = comps.url {
            webView.load(URLRequest(url: url))
        }
    }

    private func setupStatusBarTray() {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        if let btn = item.button {
            let iconURL = store.webDir.appendingPathComponent("icon.png")
            if let img = NSImage(contentsOf: iconURL) {
                img.size = NSSize(width: 18, height: 18)
                btn.image = img
            } else {
                btn.title = "M↓"
            }
            btn.toolTip = "DeskMD 工作台"
        }
        let menu = NSMenu()
        menu.addItem(NSMenuItem(title: "打开 DeskMD 工作台", action: #selector(showMainWindow), keyEquivalent: ""))
        menu.addItem(NSMenuItem.separator())
        menu.addItem(NSMenuItem(title: "退出 DeskMD", action: #selector(quitCompletely), keyEquivalent: "q"))
        item.menu = menu
        statusItem = item
    }

    private func setupMainMenu() {
        let mainMenu = NSMenu()

        let appMenuItem = NSMenuItem()
        mainMenu.addItem(appMenuItem)
        let appMenu = NSMenu()
        appMenu.addItem(NSMenuItem(title: "关于 DeskMD", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: ""))
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(NSMenuItem(title: "隐藏 DeskMD", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h"))
        appMenu.addItem(NSMenuItem(title: "退出 DeskMD", action: #selector(quitCompletely), keyEquivalent: "q"))
        appMenuItem.submenu = appMenu

        // 必配原生 Edit 菜单：确保 Cmd+C / Cmd+V / Cmd+X / Cmd+A / Cmd+Z 在 WKWebView 100% 原生生效！
        let editMenuItem = NSMenuItem()
        mainMenu.addItem(editMenuItem)
        let editMenu = NSMenu(title: "编辑")
        editMenu.addItem(NSMenuItem(title: "撤销", action: Selector(("undo:")), keyEquivalent: "z"))
        editMenu.addItem(NSMenuItem(title: "重做", action: Selector(("redo:")), keyEquivalent: "Z"))
        editMenu.addItem(NSMenuItem.separator())
        editMenu.addItem(NSMenuItem(title: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x"))
        editMenu.addItem(NSMenuItem(title: "拷贝", action: #selector(NSText.copy(_:)), keyEquivalent: "c"))
        editMenu.addItem(NSMenuItem(title: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v"))
        editMenu.addItem(NSMenuItem(title: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a"))
        editMenuItem.submenu = editMenu

        NSApp.mainMenu = mainMenu
    }

    @objc func showMainWindow() {
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
    }

    @objc func quitCompletely() {
        NSApp.terminate(nil)
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        let cfg = store.loadConfig()
        let ui = (cfg["ui_settings"] as? [String: Any]) ?? [:]
        let closeAction = ((ui["closeAction"] as? String) ?? "tray").lowercased()
        if closeAction == "tray" {
            window.orderOut(nil)
            return false
        }
        NSApp.terminate(nil)
        return true
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        showMainWindow()
        return true
    }

    func application(_ sender: NSApplication, openFiles filenames: [String]) {
        for f in filenames {
            store.enqueueOpen(file: f, mode: "full")
        }
        showMainWindow()
        sender.reply(toOpenOrPrint: .success)
    }
}

// MARK: - Main Entry Point
let cliArgs = CommandLine.arguments
if cliArgs.contains("--mcp") {
    exit(runNativeMCPStdio())
}

if cliArgs.contains("--server-only") {
    let srv = LocalHTTPServer()
    if !srv.start() { exit(1) }
    dispatchMain()
}

let startMinimized = cliArgs.contains("--minimized")
var initialFile: String?
if let idx = cliArgs.firstIndex(of: "--quick"), idx + 1 < cliArgs.count {
    initialFile = cliArgs[idx + 1]
} else {
    for tok in cliArgs.dropFirst() {
        if tok.hasPrefix("-") { continue }
        if FileManager.default.fileExists(atPath: tok) {
            initialFile = tok
            break
        }
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = DeskMDAppDelegate(initialFile: initialFile, startMinimized: startMinimized)
app.delegate = delegate
app.run()
