<div align="center">
  <img src="docs/images/icon.png" width="96" height="96" alt="DeskMD Logo" />
  <h1>DeskMD</h1>
  <p><strong>轻量、高颜值、支持 MCP AI Agent 联动的跨平台离线 Markdown 桌面工作台（Windows &amp; macOS M1+）</strong></p>
  <p>
    <a href="https://yannyn3.github.io/DeskMD/"><strong>宣传官网 (GitHub Pages)</strong></a> ·
    <a href="https://github.com/yannyn3/DeskMD/releases/latest"><strong>直接下载 Windows / Mac M1 版</strong></a> ·
    <a href="docs/DEVELOPMENT.md"><strong>开发文档</strong></a>
  </p>
  <p>
    <img src="https://img.shields.io/badge/version-v2.8.0-2563eb?style=flat-square" alt="Version" />
    <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20M1+-06b6d4?style=flat-square" alt="Platform" />
    <img src="https://img.shields.io/badge/MCP-Stdio%20JSON--RPC%202.0-8b5cf6?style=flat-square" alt="MCP Ready" />
    <img src="https://img.shields.io/badge/backend-Zero--Dep%20Python%20Stdlib-16a34a?style=flat-square" alt="Zero Dep" />
    <img src="https://img.shields.io/badge/license-MIT-64748b?style=flat-square" alt="MIT License" />
  </p>
</div>

---

## 界面预览

### 浅色纸感模式（无边框单一顶栏 + 实时指向标注 + 小众玩法）
![DeskMD 浅色纸感工作台](docs/images/hero-light.png)

### 深邃夜读模式（全皮肤与徽章深色精调）
![DeskMD 深邃夜读模式](docs/images/hero-dark.png)

### 高度可自定义设置中心 & 12 组快捷键自由录键
<table>
  <tr>
    <td width="50%"><img src="docs/images/settings-features.png" alt="功能模块开关" /></td>
    <td width="50%"><img src="docs/images/settings-shortcuts-dark.png" alt="自定义快捷键" /></td>
  </tr>
  <tr>
    <td align="center"><b>11 项功能模块自由开关 + 指定自动保存与备份路径</b></td>
    <td align="center"><b>12 组高频快捷键点击录键自定义</b></td>
  </tr>
</table>

---

## 核心特性（v2.8.0）

- **后台托盘休眠 & 开机静默自启**：原生 Win32 系统托盘常驻，支持自由配置点 `×` 最小化到托盘或直接退出；隐藏托盘后自动挂起 WebView2 并回收工作集省内存，开机 `--minimized` 静默常驻，双击/空格预览毫秒直出。
- **内置零依赖 MCP 版（支持 AI Agent 调用）**：支持 `DeskMD.exe --mcp`（及 macOS `DeskMD --mcp`）标准 `stdio` JSON-RPC 2.0 协议，提供 7 个工具（`list_workspaces`、`list_files`、`search_notes`、`read_note`、`create_note`、`write_note`、`open_in_deskmd`），严格锁定已授权工作区白名单；设置中心内提供**一键复制给 Agent 自动安装**指令，直接粘贴发给 Antigravity / Claude / Cursor / Codex 即可自动配好。
- **段落感心流写作引擎**：
  - **自动折行紧、回车段距疏**：同一段落内自动折行保持紧凑连贯，按回车换行自动拉开呼吸段距，并采用增量 Diff 局部更新保证长文顺滑；
  - **行级轻语法层次 & 段聚焦**：写作区默认以克制配色区分标题/引用/已完成待办/分割线，底部状态栏一键开启「段聚焦」让当前段落清晰、上下文柔淡；
  - **中文免切输入法斜杠 & 智能配对**：中文输入法下敲 `／` 或 `、、` 直接呼出 38 项排版菜单；支持 `「」「」` `【】` `（）` `《》` `“”` `()` `` ` `` 自动配对、划词包裹、成对退格与列表 `Tab`/`Shift+Tab` 缩进；
  - **文档内查找替换 & 快捷切笔记**：内置 `Ctrl+F` / `Ctrl+H` 查找替换（支持 `Ctrl+Z` 撤回全部替换）、`Ctrl+P` 模糊秒切文件，以及可自定义的 `Ctrl+Tab` / `Ctrl+Shift+Tab` / `Ctrl+1~9` 多笔记切换快捷键。
- **5 分区双栏检索设置中心**：左侧清晰导航 + 顶部实时搜索框，零学习成本直达所有外观、写作、精简、快捷键与后台/MCP 配置。
- **极低内存、零臃肿依赖**：后端采用纯 Python 标准库 `ThreadingHTTPServer`（常驻约 28.5 MB），Mermaid、KaTeX、html2canvas 全部按需懒加载。
- **6 套昼夜莫兰迪护眼主题 & 6 款精选字体**：温润纸感、护眼羊皮纸、青岚护眼绿、深邃夜读、北欧冷灰、午夜紫罗兰联动换色，独立撞色选中与鼠标移开即消指向标注。
- **拖图/粘图自动存本地 `assets/` & 公众号一键富文本**：`Ctrl+V` 粘图或直接拖入本地图片自动存相对路径；内置 5 套公众号/小红书排版皮肤与全内联 CSS 富文本一键复制、HTML/PDF/2x 长图导出。
- **支持 `.md` 与 `.txt` 纯文本**：Windows 内置文件夹/桌面空格键直览、右键「用 DeskMD 极速预览」、默认打开方式管理与桌面/开始菜单快捷方式生成。

---

## 直接下载（免配置环境）

前往 **[GitHub Releases 最新版本](https://github.com/yannyn3/DeskMD/releases/latest)** 下载对应平台安装包：

| 平台 | 下载包 | 使用方式 |
| :--- | :--- | :--- |
| **Windows (x64)** | `DeskMD-v2.8.0-Windows-x64.zip` | 解压后双击 `DeskMD.exe` 即可运行（依赖系统自带 WebView2） |
| **macOS Apple Silicon (M1+)** | `DeskMD-v2.8.0-macOS-AppleSilicon-M1.dmg` | 打开 `.dmg` 将 `DeskMD.app` 拖入「应用程序」（若首次被系统拦截，双击镜像内附带的一键修复脚本即可） |

---

## 源码运行（开发者）

```bash
git clone https://github.com/yannyn3/DeskMD.git
cd DeskMD
pip install -r requirements.txt
python app/launcher.py
```

更多架构说明、API 规范与打包指南，请查看 **[开发文档 (docs/DEVELOPMENT.md)](docs/DEVELOPMENT.md)**。

---

## 开源协议

本项目基于 [MIT License](LICENSE) 开源，欢迎 Star、Issue 与 PR！
