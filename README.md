<div align="center">
  <img src="docs/images/icon.png" width="96" height="96" alt="DeskMD Logo" />
  <h1>DeskMD</h1>
  <p><strong>轻量、高颜值、跨平台的本地 Markdown 桌面工作台（Windows &amp; macOS）</strong></p>
  <p>
    <a href="https://yannyn3.github.io/DeskMD/"><strong>宣传官网 (GitHub Pages)</strong></a> ·
    <a href="https://github.com/yannyn3/DeskMD/releases/latest"><strong>直接下载 Windows / Mac 版</strong></a> ·
    <a href="docs/DEVELOPMENT.md"><strong>开发文档</strong></a>
  </p>
  <p>
    <img src="https://img.shields.io/badge/version-v2.5.0-2563eb?style=flat-square" alt="Version" />
    <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS-06b6d4?style=flat-square" alt="Platform" />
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

## 核心特性

- **极低内存、零臃肿依赖**：后端采用纯 Python 标准库 `ThreadingHTTPServer`（不依赖 FastAPI/Uvicorn），前端对 Mermaid（3.3MB）、KaTeX、html2canvas 实施**按需懒加载**，普通文档阅读/写作内存占用大幅下降。
- **无边框原生桌面窗口**：基于 `pywebview`（Windows WebView2 / macOS WKWebView），彻底消除双层系统标题栏，内置统一矢量 SVG 图标与极细滚动条。
- **像素级精准同步滚动 & 指向标注（Spotlight）**：基于 `marked.lexer` 精确行号映射 + 隐藏折行镜像层，鼠标指向或光标停在任意折行 Markdown 上，右侧预览精准高亮对应块；点预览反向跳回源行。
- **多工作区秒切 & 记忆上次状态**：内置工作区一键切换 + 系统原生目录/文件选择器 + 全局秒搜（`Ctrl+K`）+ 右侧 TOC 大纲；下次打开自动恢复上次主题、视图、工作区、打开文档、分屏比例与滚动位置。
- **智能自动保存（可指定路径与备份副本）**：支持自定义自动保存停顿间隔（1s / 2s / 5s）、指定默认草稿保存目录（空白写作自动建档不丢稿），并可选配置同步备份副本目录与原生「另存为」。
- **丰富编辑工具栏 & 小众玩法**：
  - **高频信息块**：4 色 Callout 提示卡片（`TIP` / `NOTE` / `WARNING` / `IMPORTANT`）、预览区可直接点击勾选回写原文的待办清单、YAML 文档头、时间戳、尾注、会议复盘模板、表格可视化增删行列编辑器。
  - **进阶小众玩法**：`==荧光高亮==`、折叠抽屉 `<details>`、立体快捷键 `<kbd>`、彩色状态徽章 `[[badge:green:已完成]]`、渐变进度条 `[[progress:88% 进度]]`、双栏对比卡、汉字注音 `<ruby>` 与上下标、5 种离线 Mermaid 图表 + KaTeX 数学公式。
- **公众号 / 自媒体一键排版（可在设置中一键关闭保持极简）**：内置 5 套排版皮肤（极简商务蓝、暖纸书卷、极客暗码、清新杂志、小红书卡片），支持全内联 CSS 富文本一键复制、独立 HTML、打印 PDF、2x 高清长图 PNG。
- **粘贴截图自动存本地相对路径**：编辑区 `Ctrl+V` 直接粘贴截图，自动保存至当前文档同级 `assets/` 目录并插入相对路径链接，迁移不丢图。
- **支持 `.md` 与 `.txt` 纯文本**：Windows 内置右键「用 DeskMD 极速预览」、默认打开方式管理与桌面/开始菜单快捷方式生成。

---

## 直接下载（免配置环境）

前往 **[GitHub Releases 最新版本](https://github.com/yannyn3/DeskMD/releases/latest)** 下载对应平台安装包：

| 平台 | 下载包 | 使用方式 |
| :--- | :--- | :--- |
| **Windows (x64)** | `DeskMD-v2.5.0-Windows-x64.zip` | 解压后双击 `DeskMD.exe` 即可运行（依赖系统自带 WebView2） |
| **macOS** | `DeskMD-v2.5.0-macOS.zip` | 解压后将 `DeskMD.app` 拖入「应用程序」文件夹双击打开 |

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
