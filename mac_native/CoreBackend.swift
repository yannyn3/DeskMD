import Cocoa
import Darwin
import Foundation
import UniformTypeIdentifiers

let APP_VERSION = "2.9.0"
let GITHUB_REPO = "yannyn3/DeskMD"
let SERVER_PORT: UInt16 = 18421

let SKIP_DIRS: Set<String> = [
    ".git", "node_modules", "__pycache__", ".venv", "venv", "dist", "build",
    ".next", ".nuxt", ".idea", ".vscode", "synced_backup", "archived_removed", "desktop_window_profile"
]

let CODE_EXTS: Set<String> = [
    ".html", ".htm", ".css", ".js", ".ts", ".json", ".py", ".sh", ".yaml", ".yml", ".xml", ".svg"
]

let DEFAULT_SHORTCUTS: [String: String] = [
    "save": "Ctrl+S",
    "search": "Ctrl+K",
    "findReplace": "Ctrl+F",
    "quickOpen": "Ctrl+P",
    "nextTab": "Ctrl+Tab",
    "prevTab": "Ctrl+Shift+Tab",
    "cycleView": "Ctrl+E",
    "toggleSidebar": "Ctrl+\\",
    "toggleToc": "Ctrl+Shift+O",
    "toggleZen": "Ctrl+Shift+Z",
    "toggleTheme": "Ctrl+Shift+D",
    "copyWechat": "Ctrl+Shift+C",
    "newFile": "Ctrl+N",
    "openSettings": "Ctrl+,",
    "insertTable": "Ctrl+Shift+T",
    "formatClean": "Ctrl+Shift+F",
]

let DEFAULT_UI_SETTINGS: [String: Any] = [
    "enableWechatMode": true,
    "enableXhsSkin": true,
    "enableWechatCopyBtn": true,
    "enableExportMenu": true,
    "enableQuickPreviewBtn": true,
    "enableTocBtn": true,
    "enableWinLockBtn": true,
    "skipRemoveConfirm": false,
    "enableTxtFiles": true,
    "enableCodeFiles": true,
    "multiFileMode": "tabs",
    "enableSyncScroll": true,
    "enableLiveSpotlight": true,
    "enableAutoSave": true,
    "autoSaveIntervalSec": 2,
    "defaultSaveDir": "",
    "backupCopyDir": "",
    "enableStatusBar": true,
    "enableEditorToolbar": true,
    "enableTypewriter": false,
    "enableUnslopHelper": true,
    "enableSlashMenu": true,
    "enableSmartList": true,
    "enableEditorSyntax": true,
    "enableAutoPairs": true,
    "enableFocusMode": false,
    "applyFontToEditor": false,
    "quickOpenAsMini": true,
    "previewEngine": "deskmd",
    "enableSpacePreview": true,
    "lockWindowSize": false,
    "closeAction": "tray",
    "autoCheckUpdate": true,
    "autoUpdate": false,
    "defaultView": "split",
    "fontSize": 15.5,
    "lineHeight": 1.82,
    "fontFamily": "sans",
    "shortcuts": DEFAULT_SHORTCUTS,
]

let DEFAULT_SESSION_STATE: [String: Any] = [
    "theme": "light",
    "lastView": "split",
    "lastSkin": "business-blue",
    "lastCanvasWidth": "desktop",
    "lastWorkspacePath": "",
    "lastFilePath": "",
    "openTabs": [String](),
    "sidebarCollapsed": false,
    "tocCollapsed": false,
    "zenMode": false,
    "splitRatio": 0.48,
    "editorScrollTop": 0,
    "previewScrollTop": 0,
    "toolboxExpanded": false,
    "windowWidth": 1360,
    "windowHeight": 860,
]

final class DeskMDStore {
    static let shared = DeskMDStore()

    let fm = FileManager.default
    let bundleResDir: URL
    let webDir: URL
    let examplesDir: URL
    let dataDir: URL
    let defaultNotesDir: URL
    let configFile: URL

    private let configLock = NSRecursiveLock()
    private let queueLock = NSLock()
    private var pendingQueue: [[String: Any]] = []
    private let openEvent = DispatchSemaphore(value: 0)
    var onOpenRequest: ((String, String) -> Void)?

    private let updateLock = NSLock()
    private var updateState: [String: Any] = [
        "state": "idle",
        "percent": 0,
        "message": "",
        "file_path": "",
        "latest_version": "",
        "error": "",
    ]

    private init() {
        let exeURL = URL(fileURLWithPath: CommandLine.arguments[0]).resolvingSymlinksInPath()
        let macOSDir = exeURL.deletingLastPathComponent()
        let resCandidate = Bundle.main.resourceURL ?? macOSDir.deletingLastPathComponent().appendingPathComponent("Resources")
        if FileManager.default.fileExists(atPath: resCandidate.appendingPathComponent("web/index.html").path) {
            bundleResDir = resCandidate
        } else {
            let cwd = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
            bundleResDir = cwd
        }
        webDir = bundleResDir.appendingPathComponent("web")
        examplesDir = bundleResDir.appendingPathComponent("examples")

        let home = FileManager.default.homeDirectoryForCurrentUser
        dataDir = home.appendingPathComponent("Library/Application Support/DeskMD")
        defaultNotesDir = home.appendingPathComponent("Documents/DeskMD-Notes")
        try? FileManager.default.createDirectory(at: dataDir, withIntermediateDirectories: true)
        try? FileManager.default.createDirectory(at: defaultNotesDir, withIntermediateDirectories: true)
        configFile = dataDir.appendingPathComponent("config.json")
    }

    func publicDefaultWorkspaces() -> [[String: Any]] {
        var items: [[String: Any]] = [
            ["id": "notes", "name": "我的笔记", "subtitle": defaultNotesDir.lastPathComponent, "path": defaultNotesDir.standardizedFileURL.path, "badge": "默认"]
        ]
        if fm.fileExists(atPath: examplesDir.path) {
            items.append(["id": "examples", "name": "示例文档", "subtitle": "Examples", "path": examplesDir.standardizedFileURL.path, "badge": "演示"])
        }
        let docs = fm.homeDirectoryForCurrentUser.appendingPathComponent("Documents")
        if fm.fileExists(atPath: docs.path) {
            items.append(["id": "docs", "name": "本机文档", "subtitle": "Documents", "path": docs.standardizedFileURL.path, "badge": "本机"])
        }
        return items
    }

    func loadConfig() -> [String: Any] {
        configLock.lock()
        defer { configLock.unlock() }
        var cfg: [String: Any] = [:]
        if let data = try? Data(contentsOf: configFile),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            cfg = obj
        }
        if cfg["custom_workspaces"] == nil { cfg["custom_workspaces"] = [[String: Any]]() }
        if cfg["hidden_default_workspaces"] == nil { cfg["hidden_default_workspaces"] = [String]() }
        if cfg["recent_files"] == nil { cfg["recent_files"] = [String]() }
        if cfg["allowed_external_files"] == nil { cfg["allowed_external_files"] = [String]() }
        if cfg["use_public_defaults"] == nil { cfg["use_public_defaults"] = true }

        var ui = DEFAULT_UI_SETTINGS
        if let savedUi = cfg["ui_settings"] as? [String: Any] {
            for (k, v) in savedUi { ui[k] = v }
            var sc = DEFAULT_SHORTCUTS
            if let savedSc = savedUi["shortcuts"] as? [String: String] {
                for (k, v) in savedSc { sc[k] = v }
            }
            ui["shortcuts"] = sc
        }
        cfg["ui_settings"] = ui

        var sess = DEFAULT_SESSION_STATE
        if let savedSess = cfg["session_state"] as? [String: Any] {
            for (k, v) in savedSess { sess[k] = v }
        }
        cfg["session_state"] = sess
        return cfg
    }

    func saveConfig(_ cfg: [String: Any]) {
        configLock.lock()
        defer { configLock.unlock() }
        if let data = try? JSONSerialization.data(withJSONObject: cfg, options: [.prettyPrinted]) {
            let tmp = dataDir.appendingPathComponent("config.\(UUID().uuidString).tmp")
            try? data.write(to: tmp)
            _ = try? fm.replaceItemAt(configFile, withItemAt: tmp)
        }
    }

    func norm(_ path: String) -> String {
        URL(fileURLWithPath: path).standardizedFileURL.resolvingSymlinksInPath().path
    }

    func allWorkspaces(_ cfg: [String: Any]) -> [[String: Any]] {
        let customsRaw = (cfg["custom_workspaces"] as? [[String: Any]]) ?? []
        let customs: [[String: Any]] = customsRaw.map { c in
            var m = c; m["removable"] = true; m["is_custom"] = true; return m
        }
        let hidden = Set(((cfg["hidden_default_workspaces"] as? [String]) ?? []).map { norm($0) })
        let defaults: [[String: Any]] = publicDefaultWorkspaces().compactMap { d in
            guard let p = d["path"] as? String, !hidden.contains(norm(p)) else { return nil }
            var m = d; m["removable"] = true; m["is_custom"] = false; return m
        }
        let usePub = (cfg["use_public_defaults"] as? Bool) ?? true
        let base = (!customs.isEmpty && !usePub) ? customs : (customs + defaults)
        var out: [[String: Any]] = []
        var seen = Set<String>()
        for ws in base {
            guard let p = ws["path"] as? String, !p.isEmpty else { continue }
            let k = norm(p)
            if seen.contains(k) { continue }
            seen.insert(k)
            var item = ws
            item["exists"] = fm.fileExists(atPath: k)
            out.append(item)
        }
        return out
    }

    func activeExts(_ cfg: [String: Any]) -> Set<String> {
        var exts: Set<String> = [".md", ".markdown", ".mdown"]
        let ui = (cfg["ui_settings"] as? [String: Any]) ?? [:]
        if (ui["enableTxtFiles"] as? Bool) ?? true { exts.insert(".txt") }
        if (ui["enableCodeFiles"] as? Bool) ?? true { exts.formUnion(CODE_EXTS) }
        return exts
    }

    func isPathAllowed(_ path: String, cfg: [String: Any]) -> Bool {
        let resolved = norm(path)
        let ui = (cfg["ui_settings"] as? [String: Any]) ?? [:]
        for key in ["defaultSaveDir", "backupCopyDir"] {
            if let dir = ui[key] as? String, !dir.isEmpty {
                let d = norm(dir)
                if resolved == d || resolved.hasPrefix(d + "/") { return true }
            }
        }
        for builtin in [examplesDir.path, defaultNotesDir.path] {
            let d = norm(builtin)
            if resolved == d || resolved.hasPrefix(d + "/") { return true }
        }
        for ws in allWorkspaces(cfg) {
            if let wp = ws["path"] as? String {
                let d = norm(wp)
                if resolved == d || resolved.hasPrefix(d + "/") { return true }
            }
        }
        for ext in (cfg["allowed_external_files"] as? [String]) ?? [] {
            let ep = norm(ext)
            let parent = URL(fileURLWithPath: ep).deletingLastPathComponent().path
            if resolved == ep || resolved.hasPrefix(parent + "/") { return true }
        }
        return false
    }

    func addRecentFile(_ cfg: inout [String: Any], path: String) {
        let k = norm(path)
        var rec = ((cfg["recent_files"] as? [String]) ?? []).filter { norm($0) != k }
        rec.insert(k, at: 0)
        cfg["recent_files"] = Array(rec.prefix(25))
    }

    @discardableResult
    func registerExternalFile(_ path: String) -> String {
        let k = norm(path)
        var cfg = loadConfig()
        var allowed = (cfg["allowed_external_files"] as? [String]) ?? []
        if !allowed.contains(where: { norm($0) == k }) {
            allowed.insert(k, at: 0)
            cfg["allowed_external_files"] = Array(allowed.prefix(100))
        }
        addRecentFile(&cfg, path: k)
        saveConfig(cfg)
        return k
    }

    func enqueueOpen(file: String, mode: String) {
        var resolved = file
        if !file.isEmpty && fm.fileExists(atPath: file) {
            resolved = registerExternalFile(file)
        }
        queueLock.lock()
        pendingQueue.append(["file": resolved, "mode": mode, "ts": Date().timeIntervalSince1970])
        if pendingQueue.count > 20 { pendingQueue = Array(pendingQueue.suffix(20)) }
        queueLock.unlock()
        openEvent.signal()
        onOpenRequest?(resolved, mode)
    }

    func drainOpenQueue(waitSeconds: Double = 0) -> [[String: Any]] {
        queueLock.lock()
        let empty = pendingQueue.isEmpty
        queueLock.unlock()
        if empty && waitSeconds > 0 {
            _ = openEvent.wait(timeout: .now() + waitSeconds)
        }
        queueLock.lock()
        let items = pendingQueue
        pendingQueue.removeAll()
        queueLock.unlock()
        return items
    }

    func buildTree(root: URL, base: URL, exts: Set<String>, depth: Int = 0, maxDepth: Int = 6) -> [[String: Any]] {
        if depth > maxDepth { return [] }
        guard let entries = try? fm.contentsOfDirectory(at: root, includingPropertiesForKeys: [.isDirectoryKey, .fileSizeKey, .contentModificationDateKey], options: []) else {
            return []
        }
        let sorted = entries.sorted { a, b in
            let ad = (try? a.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) ?? false
            let bd = (try? b.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) ?? false
            if ad != bd { return ad }
            return a.lastPathComponent.lowercased() < b.lastPathComponent.lowercased()
        }
        var nodes: [[String: Any]] = []
        let basePrefix = base.standardizedFileURL.path.hasSuffix("/") ? base.standardizedFileURL.path : base.standardizedFileURL.path + "/"
        for entry in sorted {
            let name = entry.lastPathComponent
            if name.hasPrefix(".") && name != ".github" { continue }
            let vals = try? entry.resourceValues(forKeys: [.isDirectoryKey, .fileSizeKey, .contentModificationDateKey])
            let isDir = vals?.isDirectory ?? false
            let fullPath = entry.standardizedFileURL.path
            let rel = fullPath.hasPrefix(basePrefix) ? String(fullPath.dropFirst(basePrefix.count)) : name
            if isDir {
                if SKIP_DIRS.contains(name) { continue }
                let children = buildTree(root: entry, base: base, exts: exts, depth: depth + 1, maxDepth: maxDepth)
                var isEmptyDir = false
                if children.isEmpty && !["assets", "images", "img", "static", "media"].contains(name.lowercased()) {
                    let sub = (try? fm.contentsOfDirectory(atPath: fullPath)) ?? []
                    isEmptyDir = sub.isEmpty
                }
                if !children.isEmpty || isEmptyDir {
                    nodes.append([
                        "type": "dir",
                        "name": name,
                        "path": fullPath,
                        "rel": rel,
                        "children": children,
                        "empty": isEmptyDir,
                    ])
                }
            } else {
                let ext = "." + entry.pathExtension.lowercased()
                if exts.contains(ext) {
                    nodes.append([
                        "type": "file",
                        "name": name,
                        "path": fullPath,
                        "rel": rel,
                        "ext": ext,
                        "mtime": vals?.contentModificationDate?.timeIntervalSince1970 ?? 0,
                        "size": vals?.fileSize ?? 0,
                    ])
                }
            }
        }
        return nodes
    }

    func mirrorBackup(target: URL, content: String, cfg: [String: Any]) -> String? {
        let ui = (cfg["ui_settings"] as? [String: Any]) ?? [:]
        guard let bdirStr = ui["backupCopyDir"] as? String, !bdirStr.trimmingCharacters(in: .whitespaces).isEmpty else {
            return nil
        }
        let bdir = URL(fileURLWithPath: bdirStr).standardizedFileURL
        try? fm.createDirectory(at: bdir, withIntermediateDirectories: true)
        let dest = bdir.appendingPathComponent(target.lastPathComponent)
        if norm(dest.path) == norm(target.path) { return nil }
        try? content.write(to: dest, atomically: true, encoding: .utf8)
        return dest.path
    }

    // MARK: - macOS System Integration (Autostart LaunchAgent + Native Default App + MCP Info)
    func launchAgentPlistURL() -> URL {
        fm.homeDirectoryForCurrentUser.appendingPathComponent("Library/LaunchAgents/com.yannyn3.deskmd.plist")
    }

    func getAutostartStatus() -> Bool {
        fm.fileExists(atPath: launchAgentPlistURL().path)
    }

    func setAutostart(_ enable: Bool) -> [String: Any] {
        let plist = launchAgentPlistURL()
        try? fm.createDirectory(at: plist.deletingLastPathComponent(), withIntermediateDirectories: true)
        if enable {
            let exe = URL(fileURLWithPath: CommandLine.arguments[0]).resolvingSymlinksInPath().path
            let xml = """
            <?xml version="1.0" encoding="UTF-8"?>
            <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
            <plist version="1.0">
            <dict>
              <key>Label</key><string>com.yannyn3.deskmd</string>
              <key>ProgramArguments</key><array><string>\(exe)</string><string>--minimized</string></array>
              <key>RunAtLoad</key><true/>
            </dict>
            </plist>
            """
            try? xml.write(to: plist, atomically: true, encoding: .utf8)
            return ["ok": true, "enabled": true, "message": "已开启 macOS 开机静默自启", "status": getIntegrationStatus()]
        } else {
            try? fm.removeItem(at: plist)
            return ["ok": true, "enabled": false, "message": "已关闭 macOS 开机自启", "status": getIntegrationStatus()]
        }
    }

    func isDefaultAppFor(ext: String) -> Bool {
        let clean = ext.trimmingCharacters(in: CharacterSet(charactersIn: "."))
        guard let ut = UTType(filenameExtension: clean) else { return false }
        guard let appURL = NSWorkspace.shared.urlForApplication(toOpen: ut) else { return false }
        return appURL.lastPathComponent.lowercased().contains("deskmd")
    }

    func setDefaultAppFor(ext: String) -> [String: Any] {
        let clean = ext.trimmingCharacters(in: CharacterSet(charactersIn: "."))
        guard let ut = UTType(filenameExtension: clean) else {
            return ["ok": false, "message": "不支持的扩展名：\(ext)", "status": getIntegrationStatus()]
        }
        let appURL = Bundle.main.bundleURL
        let sem = DispatchSemaphore(value: 0)
        var errMsg: String?
        NSWorkspace.shared.setDefaultApplication(at: appURL, toOpen: ut) { error in
            if let e = error { errMsg = e.localizedDescription }
            sem.signal()
        }
        _ = sem.wait(timeout: .now() + 5.0)
        if let e = errMsg {
            return ["ok": false, "message": "设置失败（请在访达→显示简介→打开方式手动确认）：\(e)", "status": getIntegrationStatus()]
        }
        return ["ok": true, "message": "已将 DeskMD 设为 .\(clean) 默认打开软件", "status": getIntegrationStatus()]
    }

    func getIntegrationStatus() -> [String: Any] {
        return [
            "platform": "darwin",
            "is_windows": false,
            "is_native_swift": true,
            "autostart_enabled": getAutostartStatus(),
            "context_menu_md": false,
            "context_menu_txt": false,
            "explorer_preview_md": false,
            "default_md_progid": isDefaultAppFor(ext: "md"),
            "default_txt_progid": isDefaultAppFor(ext: "txt"),
            "desktop_shortcut": false,
            "start_menu_shortcut": false,
            "quicklook_installed": false,
        ]
    }

    func getMcpConfigInfo() -> [String: Any] {
        let exe = URL(fileURLWithPath: CommandLine.arguments[0]).resolvingSymlinksInPath().path
        let cmd = fm.fileExists(atPath: "/Applications/DeskMD.app/Contents/MacOS/DeskMD")
            ? "/Applications/DeskMD.app/Contents/MacOS/DeskMD"
            : exe
        let snippet: [String: Any] = [
            "mcpServers": [
                "deskmd": [
                    "command": cmd,
                    "args": ["--mcp"],
                ]
            ]
        ]
        var snippetStr = "{}"
        if let d = try? JSONSerialization.data(withJSONObject: snippet, options: [.prettyPrinted]),
           let s = String(data: d, encoding: .utf8) {
            snippetStr = s
        }
        let prompt = """
        请帮我安装并配置本地 DeskMD MCP Server（原生零依赖 stdio 协议），让我可以直接通过你读写和检索本地 Markdown 笔记，并在 DeskMD 窗口中唤起预览。

        【执行步骤】
        1. 自动识别你当前所处的客户端/环境（Antigravity、Claude Code、Claude Desktop、Cursor、Codex、Windsurf 或 Alma 等），找到对应的 MCP 配置文件。
        2. 将下面的 `deskmd` 配置安全合并进 `mcpServers`（保留我原有的其他 MCP 配置，不要覆盖删除）。
        3. 如果支持命令行或重载检测，帮我验证 `deskmd` 是否能正常启动并响应 `list_workspaces`；完成后简明汇报配置文件路径与状态。

        【DeskMD MCP 配置（可直接合并）】
        ```json
        \(snippetStr)
        ```

        【可用工具与安全边界】
        - 7 个内置工具：list_workspaces、list_files、search_notes、read_note、create_note、write_note、open_in_deskmd
        - 安全说明：仅允许读写 DeskMD 已挂载授权的工作区目录，禁止访问系统其他敏感路径。
        """
        return [
            "command": cmd,
            "args": ["--mcp"],
            "config_json": snippet,
            "agent_install_prompt": prompt,
            "security_note": "安全边界：仅允许访问 DeskMD 已挂载的工作区目录",
            "tools": ["list_workspaces", "list_files", "search_notes", "read_note", "create_note", "write_note", "open_in_deskmd"],
        ]
    }

    // MARK: - Native URLSession Auto-Updater (Zero SSL Certificate Errors!)
    func parseVer(_ s: String) -> [Int] {
        s.split { !$0.isNumber }.compactMap { Int($0) }
    }

    func isNewer(_ latest: String, than cur: String) -> Bool {
        var l = parseVer(latest)
        var c = parseVer(cur)
        let n = max(l.count, c.count)
        while l.count < n { l.append(0) }
        while c.count < n { c.append(0) }
        for i in 0..<n {
            if l[i] != c[i] { return l[i] > c[i] }
        }
        return false
    }

    func checkUpdates() -> [String: Any] {
        guard let url = URL(string: "https://api.github.com/repos/\(GITHUB_REPO)/releases/latest") else {
            return ["ok": false, "message": "无效更新地址"]
        }
        var req = URLRequest(url: url, timeoutInterval: 12)
        req.setValue("DeskMD/\(APP_VERSION)", forHTTPHeaderField: "User-Agent")
        req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        let sem = DispatchSemaphore(value: 0)
        var resultData: Data?
        var resultErr: Error?
        URLSession.shared.dataTask(with: req) { d, _, e in
            resultData = d; resultErr = e; sem.signal()
        }.resume()
        _ = sem.wait(timeout: .now() + 14)
        if let e = resultErr {
            return [
                "ok": false,
                "current_version": APP_VERSION,
                "latest_version": APP_VERSION,
                "has_update": false,
                "release_url": "https://github.com/\(GITHUB_REPO)/releases/latest",
                "message": "检查更新失败：\(e.localizedDescription)",
            ]
        }
        guard let d = resultData,
              let json = try? JSONSerialization.jsonObject(with: d) as? [String: Any] else {
            return ["ok": false, "current_version": APP_VERSION, "latest_version": APP_VERSION, "has_update": false, "message": "解析更新响应失败"]
        }
        let tag = (json["tag_name"] as? String) ?? ""
        let latest = tag.trimmingCharacters(in: CharacterSet(charactersIn: "vV"))
        let assets = (json["assets"] as? [[String: Any]]) ?? []
        let picked = assets.first { (($0["name"] as? String) ?? "").lowercased().hasSuffix(".dmg") }
            ?? assets.first { (($0["name"] as? String) ?? "").lowercased().contains("mac") }
            ?? assets.first
        let hasUpd = isNewer(latest, than: APP_VERSION)
        return [
            "ok": true,
            "current_version": APP_VERSION,
            "latest_version": latest.isEmpty ? APP_VERSION : latest,
            "tag_name": tag,
            "has_update": hasUpd,
            "release_url": (json["html_url"] as? String) ?? "https://github.com/\(GITHUB_REPO)/releases/latest",
            "asset_name": (picked?["name"] as? String) ?? "",
            "download_url": (picked?["browser_download_url"] as? String) ?? "",
            "asset_size": (picked?["size"] as? Int) ?? 0,
            "message": hasUpd ? "发现新版本 v\(latest)" : "当前已是最新版本 (v\(APP_VERSION))",
        ]
    }

    func getUpdateStatus() -> [String: Any] {
        updateLock.lock(); defer { updateLock.unlock() }
        return updateState
    }

    private func setUpdateState(_ patch: [String: Any]) {
        updateLock.lock(); defer { updateLock.unlock() }
        for (k, v) in patch { updateState[k] = v }
    }

    func startUpdateInstall(downloadURL: String, assetName: String, latestVersion: String) -> [String: Any] {
        var dlUrlStr = downloadURL
        var name = assetName
        var ver = latestVersion
        if dlUrlStr.isEmpty {
            let chk = checkUpdates()
            dlUrlStr = (chk["download_url"] as? String) ?? ""
            name = (chk["asset_name"] as? String) ?? "DeskMD-macOS.dmg"
            ver = (chk["latest_version"] as? String) ?? APP_VERSION
        }
        guard let url = URL(string: dlUrlStr) else {
            return ["ok": false, "message": "未找到可用的 macOS 安装包链接"]
        }
        let safeName = URL(fileURLWithPath: name.isEmpty ? "DeskMD-v\(ver).dmg" : name).lastPathComponent
        setUpdateState(["state": "downloading", "percent": 5, "message": "正在下载 DeskMD v\(ver)...", "latest_version": ver, "error": ""])

        DispatchQueue.global(qos: .userInitiated).async {
            let task = URLSession.shared.downloadTask(with: url) { tmpURL, _, err in
                if let e = err {
                    self.setUpdateState(["state": "error", "percent": 0, "error": e.localizedDescription, "message": "下载失败：\(e.localizedDescription)"])
                    return
                }
                guard let tmp = tmpURL else {
                    self.setUpdateState(["state": "error", "percent": 0, "message": "下载文件为空"])
                    return
                }
                let dlDir = self.fm.homeDirectoryForCurrentUser.appendingPathComponent("Downloads")
                try? self.fm.createDirectory(at: dlDir, withIntermediateDirectories: true)
                let dest = dlDir.appendingPathComponent(safeName)
                try? self.fm.removeItem(at: dest)
                do {
                    try self.fm.moveItem(at: tmp, to: dest)
                    let proc = Process()
                    proc.executableURL = URL(fileURLWithPath: "/usr/bin/xattr")
                    proc.arguments = ["-d", "com.apple.quarantine", dest.path]
                    try? proc.run()
                    proc.waitUntilExit()
                    DispatchQueue.main.async { NSWorkspace.shared.open(dest) }
                    self.setUpdateState([
                        "state": "downloaded",
                        "percent": 100,
                        "file_path": dest.path,
                        "message": "已下载并自动打开 \(safeName)，拖入「应用程序」即完成升级！",
                    ])
                } catch {
                    self.setUpdateState(["state": "error", "percent": 0, "error": error.localizedDescription, "message": "保存失败：\(error.localizedDescription)"])
                }
            }
            task.resume()
        }
        return ["ok": true, "status": getUpdateStatus()]
    }
}

// MARK: - Lightweight POSIX Local HTTP/1.1 Server (127.0.0.1:18421, Zero Deps)
final class LocalHTTPServer {
    private var listenFD: Int32 = -1
    private let store = DeskMDStore.shared

    func start() -> Bool {
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        if fd < 0 { return false }
        var yes: Int32 = 1
        setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &yes, socklen_t(MemoryLayout<Int32>.size))

        var addr = sockaddr_in()
        addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = SERVER_PORT.bigEndian
        addr.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))

        let bound = withUnsafePointer(to: &addr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        if bound < 0 { close(fd); return false }
        if listen(fd, 64) < 0 { close(fd); return false }
        listenFD = fd

        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            while let self = self, self.listenFD >= 0 {
                var caddr = sockaddr_in()
                var clen = socklen_t(MemoryLayout<sockaddr_in>.size)
                let cfd = withUnsafeMutablePointer(to: &caddr) {
                    $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                        accept(self.listenFD, $0, &clen)
                    }
                }
                if cfd < 0 { continue }
                DispatchQueue.global(qos: .userInitiated).async {
                    self.handleClient(cfd)
                }
            }
        }
        return true
    }

    private func readAllRequest(_ fd: Int32) -> (String, String, [String: String], Data)? {
        var buf = Data()
        var chunk = [UInt8](repeating: 0, count: 8192)
        var headerEnd: Range<Data.Index>?
        let sep = Data("\r\n\r\n".utf8)
        while headerEnd == nil {
            let n = recv(fd, &chunk, chunk.count, 0)
            if n <= 0 { return nil }
            buf.append(contentsOf: chunk[0..<n])
            headerEnd = buf.range(of: sep)
            if buf.count > 256_000 { return nil }
        }
        guard let hRange = headerEnd,
              let headStr = String(data: buf[..<hRange.lowerBound], encoding: .utf8) else { return nil }
        let lines = headStr.components(separatedBy: "\r\n")
        guard let first = lines.first else { return nil }
        let parts = first.split(separator: " ")
        guard parts.count >= 2 else { return nil }
        let method = String(parts[0])
        let target = String(parts[1])
        var headers: [String: String] = [:]
        for ln in lines.dropFirst() {
            if let idx = ln.firstIndex(of: ":") {
                let k = ln[..<idx].trimmingCharacters(in: .whitespaces).lowercased()
                let v = ln[ln.index(after: idx)...].trimmingCharacters(in: .whitespaces)
                headers[k] = v
            }
        }
        let clen = Int(headers["content-length"] ?? "0") ?? 0
        var body = Data(buf[hRange.upperBound...])
        while body.count < clen {
            let n = recv(fd, &chunk, min(chunk.count, clen - body.count), 0)
            if n <= 0 { break }
            body.append(contentsOf: chunk[0..<n])
        }
        return (method, target, headers, body)
    }

    private func sendResp(_ fd: Int32, status: Int, contentType: String, body: Data, cache: String = "no-store") {
        let reason: String
        switch status {
        case 200: reason = "OK"
        case 400: reason = "Bad Request"
        case 403: reason = "Forbidden"
        case 404: reason = "Not Found"
        case 409: reason = "Conflict"
        default: reason = "Error"
        }
        let header = "HTTP/1.1 \(status) \(reason)\r\nContent-Type: \(contentType)\r\nContent-Length: \(body.count)\r\nCache-Control: \(cache)\r\nConnection: close\r\n\r\n"
        var out = Data(header.utf8)
        out.append(body)
        out.withUnsafeBytes { raw in
            guard let base = raw.baseAddress else { return }
            var sent = 0
            while sent < out.count {
                let n = send(fd, base.advanced(by: sent), out.count - sent, 0)
                if n <= 0 { break }
                sent += n
            }
        }
    }

    private func sendJSON(_ fd: Int32, _ obj: Any, status: Int = 200) {
        let data = (try? JSONSerialization.data(withJSONObject: obj, options: [])) ?? Data("{}".utf8)
        sendResp(fd, status: status, contentType: "application/json; charset=utf-8", body: data)
    }

    private func sendFile(_ fd: Int32, url: URL, cache: Bool = false) {
        guard let data = try? Data(contentsOf: url) else {
            sendJSON(fd, ["detail": "资源不存在"], status: 404)
            return
        }
        let ext = url.pathExtension.lowercased()
        let mime: String
        switch ext {
        case "html", "htm": mime = "text/html; charset=utf-8"
        case "css": mime = "text/css; charset=utf-8"
        case "js": mime = "application/javascript; charset=utf-8"
        case "png": mime = "image/png"
        case "jpg", "jpeg": mime = "image/jpeg"
        case "gif": mime = "image/gif"
        case "webp": mime = "image/webp"
        case "svg": mime = "image/svg+xml"
        case "ico": mime = "image/x-icon"
        case "woff2": mime = "font/woff2"
        case "woff": mime = "font/woff"
        case "ttf": mime = "font/ttf"
        default: mime = "application/octet-stream"
        }
        sendResp(fd, status: 200, contentType: mime, body: data, cache: cache ? "public, max-age=86400" : "no-cache")
    }

    private func parseQuery(_ target: String) -> (String, [String: String]) {
        guard let comps = URLComponents(string: "http://localhost" + target) else { return (target, [:]) }
        var q: [String: String] = [:]
        for item in comps.queryItems ?? [] { q[item.name] = item.value ?? "" }
        return (comps.path, q)
    }

    private func handleClient(_ fd: Int32) {
        defer { close(fd) }
        guard let (method, target, _, bodyData) = readAllRequest(fd) else { return }
        let (route, qs) = parseQuery(target)

        if method == "GET" {
            handleGET(fd, route: route, qs: qs)
        } else if method == "POST" {
            let body = (try? JSONSerialization.jsonObject(with: bodyData) as? [String: Any]) ?? [:]
            handlePOST(fd, route: route, body: body)
        } else {
            sendJSON(fd, ["detail": "Method Not Allowed"], status: 405)
        }
    }

    private func handleGET(_ fd: Int32, route: String, qs: [String: String]) {
        if route == "/" || route == "/index.html" {
            sendFile(fd, url: store.webDir.appendingPathComponent("index.html"))
            return
        }
        if route.hasPrefix("/static/") {
            let rel = String(route.dropFirst("/static/".count)).removingPercentEncoding ?? ""
            let target = store.webDir.appendingPathComponent(rel).standardizedFileURL
            if !target.path.hasPrefix(store.webDir.standardizedFileURL.path) {
                sendJSON(fd, ["detail": "非法静态路径"], status: 403)
                return
            }
            sendFile(fd, url: target, cache: route.contains("/vendor/"))
            return
        }
        switch route {
        case "/api/health":
            sendJSON(fd, ["status": "ok", "app": "DeskMD", "version": APP_VERSION, "runtime": "swift-native", "time": Date().timeIntervalSince1970])
        case "/api/mcp-info":
            sendJSON(fd, store.getMcpConfigInfo())
        case "/api/update/check":
            sendJSON(fd, store.checkUpdates())
        case "/api/update/status":
            sendJSON(fd, store.getUpdateStatus())
        case "/api/workspaces":
            let cfg = store.loadConfig()
            let recRaw = (cfg["recent_files"] as? [String]) ?? []
            var recent: [[String: Any]] = []
            for rf in recRaw {
                var isDir: ObjCBool = false
                if store.fm.fileExists(atPath: rf, isDirectory: &isDir), !isDir.boolValue {
                    let u = URL(fileURLWithPath: rf)
                    recent.append(["name": u.lastPathComponent, "path": rf, "parent": u.deletingLastPathComponent().lastPathComponent])
                }
            }
            sendJSON(fd, ["workspaces": store.allWorkspaces(cfg), "recent_files": Array(recent.prefix(12))])
        case "/api/tree":
            let wsPath = qs["workspace_path"] ?? ""
            let cfg = store.loadConfig()
            if !store.isPathAllowed(wsPath, cfg: cfg) { sendJSON(fd, ["detail": "未授权访问"], status: 403); return }
            let root = URL(fileURLWithPath: wsPath).standardizedFileURL
            sendJSON(fd, ["root": root.path, "tree": store.buildTree(root: root, base: root, exts: store.activeExts(cfg))])
        case "/api/search":
            let wsPath = qs["workspace_path"] ?? ""
            let q = (qs["q"] ?? "").trimmingCharacters(in: .whitespaces)
            let limit = min(120, max(1, Int(qs["limit"] ?? "40") ?? 40))
            let cfg = store.loadConfig()
            if !store.isPathAllowed(wsPath, cfg: cfg) { sendJSON(fd, ["detail": "未授权访问"], status: 403); return }
            let terms = q.split(whereSeparator: { $0.isWhitespace }).map { $0.lowercased() }
            if terms.isEmpty { sendJSON(fd, ["query": q, "count": 0, "results": []]); return }
            let exts = store.activeExts(cfg)
            let root = URL(fileURLWithPath: wsPath).standardizedFileURL
            let basePrefix = root.path.hasSuffix("/") ? root.path : root.path + "/"
            var results: [[String: Any]] = []
            if let enumerator = store.fm.enumerator(at: root, includingPropertiesForKeys: [.isDirectoryKey, .fileSizeKey], options: [.skipsHiddenFiles]) {
                for case let fileURL as URL in enumerator {
                    let name = fileURL.lastPathComponent
                    if SKIP_DIRS.contains(name) { enumerator.skipDescendants(); continue }
                    let ext = "." + fileURL.pathExtension.lowercased()
                    if !exts.contains(ext) { continue }
                    let full = fileURL.standardizedFileURL.path
                    let rel = full.hasPrefix(basePrefix) ? String(full.dropFirst(basePrefix.count)) : name
                    let nameMatch = terms.allSatisfy { rel.lowercased().contains($0) }
                    var snippets: [[String: Any]] = []
                    if let sz = try? fileURL.resourceValues(forKeys: [.fileSizeKey]).fileSize, sz <= 2_500_000,
                       let text = try? String(contentsOf: fileURL, encoding: .utf8) {
                        for (idx, line) in text.components(separatedBy: .newlines).enumerated() {
                            let low = line.lowercased()
                            if terms.allSatisfy({ low.contains($0) }) {
                                snippets.append(["line": idx + 1, "text": String(line.trimmingCharacters(in: .whitespaces).prefix(140))])
                                if snippets.count >= 3 { break }
                            }
                        }
                    }
                    if nameMatch || !snippets.isEmpty {
                        results.append(["name": name, "path": full, "rel": rel, "name_match": nameMatch, "snippets": snippets])
                        if results.count >= limit { break }
                    }
                }
            }
            sendJSON(fd, ["query": q, "count": results.count, "results": results])
        case "/api/file":
            let fpath = qs["path"] ?? ""
            let reg = (qs["register"] ?? "false").lowercased() == "true"
            let target = URL(fileURLWithPath: fpath).standardizedFileURL
            if reg && store.fm.fileExists(atPath: target.path) {
                _ = store.registerExternalFile(target.path)
            }
            var cfg = store.loadConfig()
            if !store.isPathAllowed(target.path, cfg: cfg) { sendJSON(fd, ["detail": "路径未授权"], status: 403); return }
            guard let content = try? String(contentsOf: target, encoding: .utf8) else {
                sendJSON(fd, ["detail": "无法读取文件"], status: 404); return
            }
            store.addRecentFile(&cfg, path: target.path)
            store.saveConfig(cfg)
            let attrs = try? store.fm.attributesOfItem(atPath: target.path)
            sendJSON(fd, [
                "path": target.path,
                "name": target.lastPathComponent,
                "dir": target.deletingLastPathComponent().path,
                "content": content,
                "size": (attrs?[.size] as? Int) ?? content.utf8.count,
                "mtime": (attrs?[.modificationDate] as? Date)?.timeIntervalSince1970 ?? 0,
            ])
        case "/api/asset":
            let mdPath = qs["md_path"] ?? ""
            let rel = (qs["rel"] ?? "").removingPercentEncoding ?? ""
            let cfg = store.loadConfig()
            if !store.isPathAllowed(mdPath, cfg: cfg) { sendJSON(fd, ["detail": "未授权"], status: 403); return }
            let asset = URL(fileURLWithPath: mdPath).deletingLastPathComponent().appendingPathComponent(rel).standardizedFileURL
            if !store.isPathAllowed(asset.path, cfg: cfg) { sendJSON(fd, ["detail": "路径越权"], status: 403); return }
            sendFile(fd, url: asset)
        case "/api/open-poll":
            sendJSON(fd, ["requests": store.drainOpenQueue(waitSeconds: 0)])
        case "/api/open-wait":
            sendJSON(fd, ["requests": store.drainOpenQueue(waitSeconds: 20)])
        case "/api/settings":
            let cfg = store.loadConfig()
            sendJSON(fd, [
                "ui_settings": cfg["ui_settings"] ?? DEFAULT_UI_SETTINGS,
                "session_state": cfg["session_state"] ?? DEFAULT_SESSION_STATE,
                "system": store.getIntegrationStatus(),
            ])
        default:
            sendJSON(fd, ["detail": "未知接口: \(route)"], status: 404)
        }
    }

    private func handlePOST(_ fd: Int32, route: String, body: [String: Any]) {
        switch route {
        case "/api/open-request":
            let f = (body["file"] as? String) ?? ""
            let m = (body["mode"] as? String) ?? (f.isEmpty ? "focus" : "quick")
            store.enqueueOpen(file: f, mode: m)
            sendJSON(fd, ["ok": true])
        case "/api/workspaces":
            let raw = (body["path"] as? String) ?? ""
            let p = store.norm(raw)
            var isDir: ObjCBool = false
            guard store.fm.fileExists(atPath: p, isDirectory: &isDir), isDir.boolValue else {
                sendJSON(fd, ["detail": "目录不存在"], status: 400); return
            }
            var cfg = store.loadConfig()
            let u = URL(fileURLWithPath: p)
            let name = ((body["name"] as? String) ?? u.lastPathComponent).trimmingCharacters(in: .whitespaces)
            let entry: [String: Any] = ["id": "custom_\(Int(Date().timeIntervalSince1970))", "name": name.isEmpty ? u.lastPathComponent : name, "subtitle": u.lastPathComponent, "path": p, "badge": "自选"]
            var customs = ((cfg["custom_workspaces"] as? [[String: Any]]) ?? []).filter { store.norm(($0["path"] as? String) ?? "") != p }
            customs.append(entry)
            cfg["custom_workspaces"] = customs
            cfg["hidden_default_workspaces"] = ((cfg["hidden_default_workspaces"] as? [String]) ?? []).filter { store.norm($0) != p }
            store.saveConfig(cfg)
            var wsOut = entry; wsOut["exists"] = true; wsOut["removable"] = true; wsOut["is_custom"] = true
            sendJSON(fd, ["workspace": wsOut, "workspaces": store.allWorkspaces(cfg)])
        case "/api/workspaces/remove":
            let raw = (body["path"] as? String) ?? ""
            let k = store.norm(raw)
            var cfg = store.loadConfig()
            cfg["custom_workspaces"] = ((cfg["custom_workspaces"] as? [[String: Any]]) ?? []).filter { store.norm(($0["path"] as? String) ?? "") != k }
            let defKeys = Set(store.publicDefaultWorkspaces().compactMap { ($0["path"] as? String).map { store.norm($0) } })
            if defKeys.contains(k) {
                var hid = (cfg["hidden_default_workspaces"] as? [String]) ?? []
                if !hid.contains(where: { store.norm($0) == k }) { hid.append(k) }
                cfg["hidden_default_workspaces"] = hid
            }
            store.saveConfig(cfg)
            sendJSON(fd, ["ok": true, "workspaces": store.allWorkspaces(cfg)])
        case "/api/recent/remove":
            var cfg = store.loadConfig()
            if (body["clear_all"] as? Bool) == true {
                cfg["recent_files"] = [String]()
            } else if let rp = body["path"] as? String {
                let k = store.norm(rp)
                cfg["recent_files"] = ((cfg["recent_files"] as? [String]) ?? []).filter { store.norm($0) != k }
            }
            store.saveConfig(cfg)
            var recent: [[String: Any]] = []
            for rf in (cfg["recent_files"] as? [String]) ?? [] {
                if store.fm.fileExists(atPath: rf) {
                    let u = URL(fileURLWithPath: rf)
                    recent.append(["name": u.lastPathComponent, "path": rf, "parent": u.deletingLastPathComponent().lastPathComponent])
                }
            }
            sendJSON(fd, ["ok": true, "recent_files": Array(recent.prefix(12))])
        case "/api/pick-folder", "/api/pick-save-dir":
            let title = (body["title"] as? String) ?? "选择文件夹"
            var chosen: String?
            DispatchQueue.main.sync {
                let panel = NSOpenPanel()
                panel.title = title
                panel.canChooseDirectories = true
                panel.canChooseFiles = false
                panel.allowsMultipleSelection = false
                if panel.runModal() == .OK { chosen = panel.url?.path }
            }
            guard let folder = chosen else { sendJSON(fd, ["cancelled": true]); return }
            if route == "/api/pick-save-dir" {
                sendJSON(fd, ["cancelled": false, "path": folder])
                return
            }
            let u = URL(fileURLWithPath: folder).standardizedFileURL
            var cfg = store.loadConfig()
            let entry: [String: Any] = ["id": "custom_\(Int(Date().timeIntervalSince1970))", "name": u.lastPathComponent, "subtitle": u.lastPathComponent, "path": u.path, "badge": "自选"]
            var customs = ((cfg["custom_workspaces"] as? [[String: Any]]) ?? []).filter { store.norm(($0["path"] as? String) ?? "") != store.norm(u.path) }
            customs.append(entry)
            cfg["custom_workspaces"] = customs
            store.saveConfig(cfg)
            var wsOut = entry; wsOut["exists"] = true
            sendJSON(fd, ["cancelled": false, "workspace": wsOut, "workspaces": store.allWorkspaces(cfg)])
        case "/api/pick-file":
            var chosen: String?
            DispatchQueue.main.sync {
                let panel = NSOpenPanel()
                panel.title = "选择要打开的 Markdown / 文本 / 代码文件"
                panel.canChooseDirectories = false
                panel.canChooseFiles = true
                if panel.runModal() == .OK { chosen = panel.url?.path }
            }
            guard let fp = chosen else { sendJSON(fd, ["cancelled": true]); return }
            sendJSON(fd, ["cancelled": false, "path": store.registerExternalFile(fp)])
        case "/api/file":
            let raw = (body["path"] as? String) ?? ""
            let content = (body["content"] as? String) ?? ""
            let cfg = store.loadConfig()
            if !store.isPathAllowed(raw, cfg: cfg) { sendJSON(fd, ["detail": "无权写入"], status: 403); return }
            let target = URL(fileURLWithPath: raw).standardizedFileURL
            try? store.fm.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
            do {
                try content.write(to: target, atomically: true, encoding: .utf8)
                let backup = store.mirrorBackup(target: target, content: content, cfg: cfg) ?? ""
                sendJSON(fd, ["ok": true, "path": target.path, "size": content.utf8.count, "backup_path": backup])
            } catch {
                sendJSON(fd, ["detail": error.localizedDescription], status: 500)
            }
        case "/api/file/create":
            var cfg = store.loadConfig()
            let baseRaw = ((body["parent_dir"] as? String) ?? (body["workspace_path"] as? String) ?? "").trimmingCharacters(in: .whitespaces)
            if !store.isPathAllowed(baseRaw, cfg: cfg) { sendJSON(fd, ["detail": "未授权目标目录"], status: 403); return }
            let root = URL(fileURLWithPath: baseRaw).standardizedFileURL
            var rel = ((body["rel_path"] as? String) ?? "").trimmingCharacters(in: CharacterSet(charactersIn: "/\\ "))
            if rel.isEmpty { sendJSON(fd, ["detail": "文件名不能为空"], status: 400); return }
            if !rel.contains(".") { rel += ".md" }
            let target = root.appendingPathComponent(rel).standardizedFileURL
            if !target.path.hasPrefix(root.path + "/") { sendJSON(fd, ["detail": "非法路径"], status: 403); return }
            if store.fm.fileExists(atPath: target.path) { sendJSON(fd, ["detail": "文件已存在"], status: 409); return }
            try? store.fm.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
            var initial = (body["content"] as? String) ?? ""
            if initial.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                initial = "# \(target.deletingPathExtension().lastPathComponent)\n\n"
            }
            try? initial.write(to: target, atomically: true, encoding: .utf8)
            store.addRecentFile(&cfg, path: target.path)
            store.saveConfig(cfg)
            sendJSON(fd, ["ok": true, "path": target.path, "name": target.lastPathComponent])
        case "/api/folder/create":
            let cfg = store.loadConfig()
            let baseRaw = ((body["parent_dir"] as? String) ?? (body["workspace_path"] as? String) ?? "").trimmingCharacters(in: .whitespaces)
            if !store.isPathAllowed(baseRaw, cfg: cfg) { sendJSON(fd, ["detail": "未授权目标目录"], status: 403); return }
            let root = URL(fileURLWithPath: baseRaw).standardizedFileURL
            let rel = ((body["rel_path"] as? String) ?? "").trimmingCharacters(in: CharacterSet(charactersIn: "/\\ "))
            if rel.isEmpty { sendJSON(fd, ["detail": "文件夹名不能为空"], status: 400); return }
            let target = root.appendingPathComponent(rel).standardizedFileURL
            if !target.path.hasPrefix(root.path + "/") { sendJSON(fd, ["detail": "非法子文件夹路径"], status: 403); return }
            if store.fm.fileExists(atPath: target.path) { sendJSON(fd, ["detail": "同名文件夹已存在"], status: 409); return }
            do {
                try store.fm.createDirectory(at: target, withIntermediateDirectories: true)
                sendJSON(fd, ["ok": true, "path": target.path, "name": target.lastPathComponent, "rel": rel])
            } catch {
                sendJSON(fd, ["detail": error.localizedDescription], status: 500)
            }
        case "/api/file/save-as":
            let content = (body["content"] as? String) ?? ""
            let initName = (body["initial_name"] as? String) ?? "未命名文档.md"
            var destURL: URL?
            DispatchQueue.main.sync {
                let panel = NSSavePanel()
                panel.nameFieldStringValue = initName
                if panel.runModal() == .OK { destURL = panel.url }
            }
            guard let target = destURL else { sendJSON(fd, ["cancelled": true]); return }
            try? content.write(to: target, atomically: true, encoding: .utf8)
            let reg = store.registerExternalFile(target.path)
            sendJSON(fd, ["cancelled": false, "path": reg, "name": target.lastPathComponent])
        case "/api/file/autosave-draft":
            let cfg = store.loadConfig()
            let content = (body["content"] as? String) ?? ""
            let ui = (cfg["ui_settings"] as? [String: Any]) ?? [:]
            let dirStr = ((ui["defaultSaveDir"] as? String) ?? "").trimmingCharacters(in: .whitespaces)
            let saveDir = dirStr.isEmpty ? store.defaultNotesDir : URL(fileURLWithPath: dirStr)
            try? store.fm.createDirectory(at: saveDir, withIntermediateDirectories: true)
            let fmt = DateFormatter(); fmt.dateFormat = "yyyyMMdd_HHmmss"
            let target = saveDir.appendingPathComponent("草稿_\(fmt.string(from: Date())).md")
            try? content.write(to: target, atomically: true, encoding: .utf8)
            let reg = store.registerExternalFile(target.path)
            sendJSON(fd, ["ok": true, "path": reg, "name": target.lastPathComponent])
        case "/api/upload-image":
            let mdPath = (body["md_path"] as? String) ?? ""
            let dataUrl = (body["data_url"] as? String) ?? ""
            let cfg = store.loadConfig()
            if !store.isPathAllowed(mdPath, cfg: cfg) { sendJSON(fd, ["detail": "无权写入"], status: 403); return }
            guard let comma = dataUrl.firstIndex(of: ",") else { sendJSON(fd, ["detail": "无效图片"], status: 400); return }
            let header = String(dataUrl[..<comma]).lowercased()
            let b64 = String(dataUrl[dataUrl.index(after: comma)...])
            guard let imgData = Data(base64Encoded: b64) else { sendJSON(fd, ["detail": "图片解码失败"], status: 400); return }
            let ext = header.contains("jpeg") ? "jpg" : (header.contains("webp") ? "webp" : (header.contains("gif") ? "gif" : "png"))
            let assets = URL(fileURLWithPath: mdPath).deletingLastPathComponent().appendingPathComponent("assets")
            try? store.fm.createDirectory(at: assets, withIntermediateDirectories: true)
            let fname = "img_\(Int(Date().timeIntervalSince1970 * 1000)).\(ext)"
            let dest = assets.appendingPathComponent(fname)
            try? imgData.write(to: dest)
            sendJSON(fd, ["ok": true, "rel_path": "assets/\(fname)", "abs_path": dest.path])
        case "/api/reveal":
            let p = (body["path"] as? String) ?? ""
            let cfg = store.loadConfig()
            if !store.isPathAllowed(p, cfg: cfg) { sendJSON(fd, ["detail": "路径无效"], status: 404); return }
            DispatchQueue.main.async { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: p)]) }
            sendJSON(fd, ["ok": true])
        case "/api/open-external-url":
            if let s = body["url"] as? String, let u = URL(string: s), ["http", "https", "mailto"].contains(u.scheme?.lowercased() ?? "") {
                DispatchQueue.main.async { NSWorkspace.shared.open(u) }
                sendJSON(fd, ["ok": true])
            } else {
                sendJSON(fd, ["detail": "无效链接"], status: 400)
            }
        case "/api/resolve-link":
            let mdPath = (body["md_path"] as? String) ?? ""
            let href = ((body["href"] as? String) ?? "").components(separatedBy: "#").first?.removingPercentEncoding ?? ""
            let target = URL(fileURLWithPath: mdPath).deletingLastPathComponent().appendingPathComponent(href).standardizedFileURL
            let cfg = store.loadConfig()
            if !store.isPathAllowed(target.path, cfg: cfg) { sendJSON(fd, ["detail": "路径越权"], status: 403); return }
            var isDir: ObjCBool = false
            if !store.fm.fileExists(atPath: target.path, isDirectory: &isDir) { sendJSON(fd, ["detail": "目标不存在"], status: 404); return }
            sendJSON(fd, ["ok": true, "path": target.path, "is_dir": isDir.boolValue])
        case "/api/export/html":
            let title = (body["title"] as? String) ?? "DeskMD导出文档"
            let html = (body["html"] as? String) ?? ""
            var dest: URL?
            DispatchQueue.main.sync {
                let p = NSSavePanel(); p.nameFieldStringValue = "\(title).html"
                if p.runModal() == .OK { dest = p.url }
            }
            guard let u = dest else { sendJSON(fd, ["cancelled": true]); return }
            try? html.write(to: u, atomically: true, encoding: .utf8)
            sendJSON(fd, ["cancelled": false, "path": u.path])
        case "/api/export/png":
            let title = (body["title"] as? String) ?? "DeskMD长图"
            let durl = (body["data_url"] as? String) ?? ""
            guard let comma = durl.firstIndex(of: ","), let raw = Data(base64Encoded: String(durl[durl.index(after: comma)...])) else {
                sendJSON(fd, ["detail": "无效长图数据"], status: 400); return
            }
            var dest: URL?
            DispatchQueue.main.sync {
                let p = NSSavePanel(); p.nameFieldStringValue = "\(title).png"
                if p.runModal() == .OK { dest = p.url }
            }
            guard let u = dest else { sendJSON(fd, ["cancelled": true]); return }
            try? raw.write(to: u)
            sendJSON(fd, ["cancelled": false, "path": u.path])
        case "/api/settings":
            var cfg = store.loadConfig()
            var ui = (cfg["ui_settings"] as? [String: Any]) ?? DEFAULT_UI_SETTINGS
            for (k, v) in body { ui[k] = v }
            cfg["ui_settings"] = ui
            store.saveConfig(cfg)
            sendJSON(fd, ["ok": true, "ui_settings": ui])
        case "/api/settings/reset":
            var cfg = store.loadConfig()
            cfg["ui_settings"] = DEFAULT_UI_SETTINGS
            cfg["hidden_default_workspaces"] = [String]()
            store.saveConfig(cfg)
            sendJSON(fd, ["ok": true, "ui_settings": DEFAULT_UI_SETTINGS, "workspaces": store.allWorkspaces(cfg)])
        case "/api/session":
            var cfg = store.loadConfig()
            var sess = (cfg["session_state"] as? [String: Any]) ?? DEFAULT_SESSION_STATE
            for (k, v) in body { sess[k] = v }
            cfg["session_state"] = sess
            store.saveConfig(cfg)
            sendJSON(fd, ["ok": true, "session_state": sess])
        case "/api/system/autostart":
            let en = (body["enable"] as? Bool) ?? true
            sendJSON(fd, store.setAutostart(en))
        case "/api/system/default-ext":
            let ext = (body["ext"] as? String) ?? ".md"
            sendJSON(fd, store.setDefaultAppFor(ext: ext))
        case "/api/system/quit":
            sendJSON(fd, ["ok": true])
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { NSApp.terminate(nil) }
        case "/api/update/install":
            let dl = (body["download_url"] as? String) ?? ""
            let an = (body["asset_name"] as? String) ?? ""
            let lv = (body["latest_version"] as? String) ?? ""
            sendJSON(fd, store.startUpdateInstall(downloadURL: dl, assetName: an, latestVersion: lv))
        default:
            sendJSON(fd, ["detail": "未知接口: \(route)"], status: 404)
        }
    }
}

// MARK: - Native Swift MCP Stdio JSON-RPC 2.0 Server (Zero Deps)
func runNativeMCPStdio() -> Int32 {
    let store = DeskMDStore.shared
    let tools: [[String: Any]] = [
        ["name": "list_workspaces", "description": "列出 DeskMD 已挂载的全部本地工作区与最近笔记", "inputSchema": ["type": "object", "properties": [String: Any]()]],
        ["name": "list_files", "description": "列出指定工作区目录中的 Markdown/文本文件树", "inputSchema": ["type": "object", "properties": ["workspace_path": ["type": "string"]]]],
        ["name": "search_notes", "description": "全文检索笔记文件名或正文关键词", "inputSchema": ["type": "object", "properties": ["query": ["type": "string"], "workspace_path": ["type": "string"]], "required": ["query"]]],
        ["name": "read_note", "description": "读取授权工作区内的指定笔记全文", "inputSchema": ["type": "object", "properties": ["path": ["type": "string"]], "required": ["path"]]],
        ["name": "create_note", "description": "在指定工作区内新建一篇笔记", "inputSchema": ["type": "object", "properties": ["workspace_path": ["type": "string"], "rel_path": ["type": "string"], "content": ["type": "string"]], "required": ["workspace_path", "rel_path"]]],
        ["name": "write_note", "description": "覆写或追加内容到授权笔记", "inputSchema": ["type": "object", "properties": ["path": ["type": "string"], "content": ["type": "string"], "mode": ["type": "string"]], "required": ["path", "content"]]],
        ["name": "open_in_deskmd", "description": "在 DeskMD 桌面端毫秒唤起并预览指定笔记", "inputSchema": ["type": "object", "properties": ["path": ["type": "string"], "mode": ["type": "string"]], "required": ["path"]]],
    ]

    func writeResp(_ obj: [String: Any]) {
        if let d = try? JSONSerialization.data(withJSONObject: obj, options: []),
           let s = String(data: d, encoding: .utf8) {
            FileHandle.standardOutput.write(Data((s + "\n").utf8))
        }
    }

    func toolResult(_ payload: Any, isError: Bool = false) -> [String: Any] {
        let text: String
        if let s = payload as? String { text = s }
        else if let d = try? JSONSerialization.data(withJSONObject: payload, options: [.prettyPrinted]),
                let s = String(data: d, encoding: .utf8) { text = s }
        else { text = "{}" }
        return ["content": [["type": "text", "text": text]], "isError": isError]
    }

    while let line = readLine(strippingNewline: true) {
        let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty || trimmed.lowercased().hasPrefix("content-length:") { continue }
        guard let data = trimmed.data(using: .utf8),
              let req = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let method = req["method"] as? String else { continue }
        let reqId = req["id"]
        if reqId == nil { continue }
        let params = (req["params"] as? [String: Any]) ?? [:]

        switch method {
        case "initialize":
            writeResp(["jsonrpc": "2.0", "id": reqId!, "result": ["protocolVersion": "2024-11-05", "capabilities": ["tools": [String: Any]()], "serverInfo": ["name": "deskmd", "version": APP_VERSION]]])
        case "tools/list":
            writeResp(["jsonrpc": "2.0", "id": reqId!, "result": ["tools": tools]])
        case "tools/call":
            let name = (params["name"] as? String) ?? ""
            let args = (params["arguments"] as? [String: Any]) ?? [:]
            let cfg = store.loadConfig()
            var res: [String: Any]
            switch name {
            case "list_workspaces":
                res = toolResult(["workspaces": store.allWorkspaces(cfg)])
            case "list_files":
                let wp = ((args["workspace_path"] as? String) ?? "").isEmpty ? ((store.allWorkspaces(cfg).first?["path"] as? String) ?? "") : (args["workspace_path"] as! String)
                if !store.isPathAllowed(wp, cfg: cfg) { res = toolResult("未授权工作区", isError: true) }
                else {
                    let u = URL(fileURLWithPath: wp).standardizedFileURL
                    res = toolResult(["root": u.path, "tree": store.buildTree(root: u, base: u, exts: store.activeExts(cfg), maxDepth: 4)])
                }
            case "read_note":
                let p = (args["path"] as? String) ?? ""
                if !store.isPathAllowed(p, cfg: cfg) { res = toolResult("路径不在授权工作区内", isError: true) }
                else if let txt = try? String(contentsOfFile: p, encoding: .utf8) { res = toolResult(["path": p, "content": txt]) }
                else { res = toolResult("文件不存在或无法读取", isError: true) }
            case "create_note":
                let wp = (args["workspace_path"] as? String) ?? ""
                var rel = ((args["rel_path"] as? String) ?? "").trimmingCharacters(in: CharacterSet(charactersIn: "/\\ "))
                let content = (args["content"] as? String) ?? ""
                if !store.isPathAllowed(wp, cfg: cfg) || rel.isEmpty { res = toolResult("无效工作区或文件名", isError: true) }
                else {
                    if !rel.contains(".") { rel += ".md" }
                    let root = URL(fileURLWithPath: wp).standardizedFileURL
                    let target = root.appendingPathComponent(rel).standardizedFileURL
                    if !target.path.hasPrefix(root.path + "/") { res = toolResult("非法路径", isError: true) }
                    else {
                        try? store.fm.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
                        try? content.write(to: target, atomically: true, encoding: .utf8)
                        res = toolResult(["ok": true, "path": target.path])
                    }
                }
            case "write_note":
                let p = (args["path"] as? String) ?? ""
                let content = (args["content"] as? String) ?? ""
                let mode = (args["mode"] as? String) ?? "overwrite"
                if !store.isPathAllowed(p, cfg: cfg) { res = toolResult("路径未授权", isError: true) }
                else {
                    var finalTxt = content
                    if mode == "append", let old = try? String(contentsOfFile: p, encoding: .utf8) {
                        finalTxt = old.hasSuffix("\n") ? (old + content) : (old + "\n" + content)
                    }
                    try? finalTxt.write(toFile: p, atomically: true, encoding: .utf8)
                    res = toolResult(["ok": true, "path": p])
                }
            case "search_notes":
                let q = ((args["query"] as? String) ?? "").lowercased()
                let workspaces = store.allWorkspaces(cfg)
                var hits: [[String: Any]] = []
                for ws in workspaces {
                    guard let wp = ws["path"] as? String else { continue }
                    let root = URL(fileURLWithPath: wp).standardizedFileURL
                    if let en = store.fm.enumerator(at: root, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles]) {
                        for case let u as URL in en {
                            if !store.activeExts(cfg).contains("." + u.pathExtension.lowercased()) { continue }
                            if let txt = try? String(contentsOf: u, encoding: .utf8), (u.lastPathComponent.lowercased().contains(q) || txt.lowercased().contains(q)) {
                                hits.append(["name": u.lastPathComponent, "path": u.path])
                                if hits.count >= 20 { break }
                            }
                        }
                    }
                }
                res = toolResult(["count": hits.count, "results": hits])
            case "open_in_deskmd":
                let p = (args["path"] as? String) ?? ""
                let m = (args["mode"] as? String) ?? "full"
                if !store.isPathAllowed(p, cfg: cfg) { res = toolResult("路径未授权", isError: true) }
                else {
                    if let url = URL(string: "http://127.0.0.1:\(SERVER_PORT)/api/open-request") {
                        var r = URLRequest(url: url, timeoutInterval: 2)
                        r.httpMethod = "POST"
                        r.setValue("application/json", forHTTPHeaderField: "Content-Type")
                        r.httpBody = try? JSONSerialization.data(withJSONObject: ["file": p, "mode": m])
                        let sem = DispatchSemaphore(value: 0)
                        URLSession.shared.dataTask(with: r) { _, _, _ in sem.signal() }.resume()
                        _ = sem.wait(timeout: .now() + 2)
                    }
                    res = toolResult(["ok": true, "path": p, "mode": m])
                }
            default:
                res = toolResult("未知工具: \(name)", isError: true)
            }
            writeResp(["jsonrpc": "2.0", "id": reqId!, "result": res])
        default:
            writeResp(["jsonrpc": "2.0", "id": reqId!, "error": ["code": -32601, "message": "Method not found"]])
        }
    }
    return 0
}
