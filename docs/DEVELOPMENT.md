# DeskMD 开发文档（Architecture & Contributor Guide）

本文档面向希望二次开发、扩展皮肤/语法或自行打包 Windows / macOS 发行版的开发者。

---

## 一、总体架构设计

DeskMD 采用 **「极简零依赖本地 HTTP 引擎 + 原生系统 WebView 容器 + 纯前端懒加载渲染」** 架构，兼顾原生桌面软件的精致交互与极低内存开销：

```mermaid
flowchart LR
  A[launcher.py<br/>pywebview 无边框窗口] --> B[server.py<br/>纯标准库 ThreadingHTTPServer]
  A --> C[WebView2 / WKWebView]
  C --> D[app.js + styles.css<br/>marked + highlight.js]
  D -. 按需懒加载 .-> E[mermaid.min.js / katex / html2canvas]
  B --> F[本地文件系统<br/>.md / .txt / assets/]
  B --> G[data/config.json<br/>设置 + 会话状态]
  B --> H[win_integration.py<br/>右键 / 默认打开 / 快捷方式]
```

### 为什么去掉 FastAPI / Uvicorn？
- 早期版本使用 FastAPI + Uvicorn + Pydantic，仅 Python 服务端常驻即消耗 40–50MB 内存，且打包体积极大。
- V2.5 重构为 Python 3 标准库 `http.server.ThreadingHTTPServer`，实现：
  - **零第三方服务端依赖**，冷启动 < 0.2s；
  - Python 后端常驻内存大幅降低至 ~15MB 级；
  - 结合前端对 `mermaid.min.js`（3.3MB）、`katex.min.js`、`html2canvas.min.js` 的按需懒加载，显著降低 WebView 内存占用。

---

## 二、目录结构

```text
DeskMD/
├── app/
│   ├── launcher.py          # 桌面入口：启动本地服务 + 拉起 pywebview 无边框窗口（带 Edge/Chrome 降级）
│   ├── server.py            # 纯标准库本地 API 与静态资源服务器
│   ├── win_integration.py   # Windows 当前用户级右键菜单、默认关联、快捷方式管理
│   └── generate_icon.py     # Pillow 矢量绘制多尺寸 icon.ico / icon.png / icon.svg
├── web/
│   ├── index.html           # 融合顶栏、三栏工作台、4 标签设置中心、弹窗模板
│   ├── styles.css           # 浅色纸感 + 深邃夜读双主题、5 套排版皮肤、小众组件样式
│   ├── app.js               # 工作区、秒搜、精准同步滚动/高亮、自定义快捷键、自动保存、富文本复制
│   └── vendor/              # 离线渲染库（marked / highlight.js / katex / mermaid / html2canvas）
├── examples/                # 开箱即用演示 Markdown 文档
├── docs/                    # GitHub Pages 宣传官网（index.html）与开发文档
├── mac/                     # macOS 快捷启动与原生 .app 生成脚本
├── tests/
│   ├── test_smoke.py        # 自动化端到端 HTTP 接口与安全边界测试
│   └── visual_qa.py         # Edge Headless 视觉回归截图脚本
├── DeskMD.spec              # PyInstaller 跨平台打包配置（Windows .exe / macOS .app）
└── .github/workflows/
    └── release.yml          # GitHub Actions 自动双端编译与 Release 发布流水线
```

---

## 三、关键技术实现说明

### 1. 像素级精确指向标注 & 行锚定同步滚动
- **块行号映射**：直接调用 `marked.lexer(md)` 遍历顶层 token，通过 `token.raw` 中的换行数精确累加 `[startLine, endLine]`，为 `#md-preview` 的每个顶层块打上 `data-line-start` / `data-line-end`。
- **折行镜像测量层（Mirror Div）**：textarea 内部长中文段落会自动折行，单纯按 `scrollTop / lineHeight` 计算会产生严重偏移。DeskMD 维护一个与编辑器同宽、同字体、同内边距的隐藏镜像层，缓存每条逻辑行的真实 `[offsetTop, offsetBottom]`，通过二分查找把鼠标 `Y` 坐标 100% 精确映射回逻辑行号，再驱动预览块高亮与行锚定滚动。

### 2. 安全边界与隐私隔离
- 所有文件读写与本地图片接口均经由 `is_path_allowed()` 白名单校验（仅允许已挂载工作区、默认保存/备份目录及用户显式打开的外部文件），未授权系统路径统一返回 `403`。
- 个人工作区列表、最近文件与会话状态均存在本地 `data/config.json`（已加入 `.gitignore`），开源仓库中不含任何私有路径。

### 3. 本地 API 清单

| 方法 | 路径 | 说明 |
| :--- | :--- | :--- |
| `GET` | `/api/health` | 健康检查与版本号 |
| `GET` | `/api/workspaces` | 获取工作区列表与最近打开文件 |
| `GET` | `/api/tree?workspace_path=...` | 递归扫描工作区 `.md` / `.txt` 文件树 |
| `GET` | `/api/search?workspace_path=...&q=...` | 文件名 + 全文关键词检索与上下文摘要 |
| `GET / POST` | `/api/file` | 读取 / 原子保存文件（支持同步写入备份副本目录） |
| `POST` | `/api/file/create` | 新建 Markdown / TXT 文件 |
| `POST` | `/api/file/save-as` | 调系统原生保存框另存为 |
| `POST` | `/api/file/autosave-draft` | 未命名草稿自动保存至指定默认目录 |
| `POST` | `/api/upload-image` | 保存粘贴截图至当前文档同级 `assets/` 并返回相对路径 |
| `GET` | `/api/asset?md_path=...&rel=...` | 安全回显文档引用的本地相对路径图片 |
| `GET / POST` | `/api/settings` | 读取 / 保存界面开关、字体字号、快捷键与自动保存路径 |
| `POST` | `/api/session` | 保存上次会话状态（主题、视图、工作区、文件、滚动位置、分屏比） |

---

## 四、本地开发、测试与打包

### 1. 运行自动化验收测试
```bash
python -X utf8 tests/test_smoke.py
```

### 2. 本地打包 Windows 独立程序
```bash
pip install pywebview pyinstaller pillow
pyinstaller DeskMD.spec --noconfirm
# 产物位于 dist/DeskMD/DeskMD.exe
```

### 3. 本地打包 macOS 原生应用
```bash
pip3 install pywebview pyinstaller pillow pyobjc-framework-Cocoa pyobjc-framework-WebKit
bash mac/制作_Mac桌面App.sh   # 轻量化生成 ~/Applications/DeskMD.app
# 或通过 PyInstaller 构建免 Python 独立包：
pyinstaller DeskMD.spec --noconfirm
```

### 4. 发布新版本（自动触发 Windows + macOS 发行包）
```bash
git tag v2.5.0
git push origin v2.5.0
```
GitHub Actions 将自动在 `windows-latest` 与 `macos-latest` 并行构建可执行程序并发布到 GitHub Releases。
