"""DeskMD 纯 Python 标准库 MCP Server（stdio JSON-RPC 2.0，零第三方依赖，支持 Antigravity / Claude / Cursor / Codex）。"""
from __future__ import annotations

import json
import os
import socket
import sys
from pathlib import Path
from typing import Any

if not getattr(sys, "frozen", False):
    _root = str(Path(__file__).resolve().parent.parent)
    if _root not in sys.path:
        sys.path.insert(0, _root)

from app import server as dserver

PROTOCOL_VERSION = "2024-11-05"
SERVER_INFO = {"name": "deskmd", "version": "2.8.0"}

TOOLS: list[dict[str, Any]] = [
    {
        "name": "list_workspaces",
        "description": "列出 DeskMD 当前已挂载的全部本地知识库工作区以及最近打开的笔记列表。",
        "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
    },
    {
        "name": "list_files",
        "description": "列出指定工作区目录中的 Markdown (.md) 与文本 (.txt) 文件树。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "workspace_path": {"type": "string", "description": "工作区绝对路径（可先调用 list_workspaces 获取）；留空则列出第一个可用工作区"},
                "max_depth": {"type": "integer", "description": "目录扫描最大深度，默认 4", "default": 4},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "search_notes",
        "description": "在 DeskMD 已挂载的工作区中全文搜索文件名或正文关键词，返回匹配文档与上下文片段。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "搜索关键词（支持空格分隔多词）"},
                "workspace_path": {"type": "string", "description": "可选，限定在某个工作区目录内搜索；留空则搜索全部已挂载工作区"},
                "limit": {"type": "integer", "description": "最多返回结果数，默认 20", "default": 20},
            },
            "required": ["query"],
            "additionalProperties": False,
        },
    },
    {
        "name": "read_note",
        "description": "读取 DeskMD 授权工作区内指定 .md 或 .txt 笔记的完整正文与元信息。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "path": {"type": "string", "description": "笔记文件的绝对路径"},
            },
            "required": ["path"],
            "additionalProperties": False,
        },
    },
    {
        "name": "create_note",
        "description": "在指定已挂载工作区内新建一篇 Markdown 或文本笔记。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "workspace_path": {"type": "string", "description": "目标工作区绝对路径"},
                "rel_path": {"type": "string", "description": "相对路径（如 2027-01-01_复盘.md，未写后缀默认补 .md）"},
                "content": {"type": "string", "description": "初始 Markdown 正文内容"},
                "open_in_app": {"type": "boolean", "description": "创建后是否立即在桌面 DeskMD 窗口中打开预览，默认 false", "default": False},
            },
            "required": ["workspace_path", "rel_path"],
            "additionalProperties": False,
        },
    },
    {
        "name": "write_note",
        "description": "安全更新或追加内容到 DeskMD 已授权的笔记文件（支持 overwrite 覆写或 append 追加，自动触发副本备份）。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "path": {"type": "string", "description": "目标笔记文件的绝对路径"},
                "content": {"type": "string", "description": "要写入或追加的 Markdown 文本"},
                "mode": {"type": "string", "enum": ["overwrite", "append"], "description": "写入模式：overwrite（覆写全文）或 append（文末追加）", "default": "overwrite"},
                "open_in_app": {"type": "boolean", "description": "写入后是否在桌面 DeskMD 窗口中打开展示，默认 false", "default": False},
            },
            "required": ["path", "content"],
            "additionalProperties": False,
        },
    },
    {
        "name": "open_in_deskmd",
        "description": "在正在运行的 DeskMD 桌面端窗口中毫秒级打开并聚焦展示指定文档（适合 Agent 写完报告后直接呈现给用户）。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "path": {"type": "string", "description": "要打开的 .md / .txt 文件绝对路径"},
                "mode": {"type": "string", "enum": ["full", "quick"], "description": "打开形态：full（完整工作台）或 quick（极速阅读小窗），默认 full", "default": "full"},
            },
            "required": ["path"],
            "additionalProperties": False,
        },
    },
]


def _notify_running_deskmd(file_path: str, mode: str = "full") -> bool:
    """向本机已运行的 DeskMD 实例发送打开请求（绕过代理、零阻塞）。"""
    try:
        sock = socket.create_connection(("127.0.0.1", 18421), timeout=0.35)
    except OSError:
        return False
    try:
        body = json.dumps({"file": file_path, "mode": mode}, ensure_ascii=False).encode("utf-8")
        req = (
            b"POST /api/open-request HTTP/1.1\r\n"
            b"Host: 127.0.0.1:18421\r\n"
            b"Content-Type: application/json\r\n"
            b"Connection: close\r\n"
            b"Content-Length: " + str(len(body)).encode("ascii") + b"\r\n\r\n" + body
        )
        sock.sendall(req)
        sock.settimeout(1.0)
        resp = sock.recv(128)
        return b"200 OK" in resp
    except Exception:
        return False
    finally:
        try:
            sock.close()
        except Exception:
            pass


def _handle_tool_call(name: str, args: dict[str, Any]) -> dict[str, Any]:
    cfg = dserver.load_config()

    if name == "list_workspaces":
        recent = []
        for rf in cfg.get("recent_files", []):
            p = Path(rf)
            if p.exists() and p.is_file():
                recent.append({"name": p.name, "path": str(p), "parent": p.parent.name})
        return {"workspaces": dserver.all_workspaces(cfg), "recent_files": recent[:15]}

    if name == "list_files":
        ws_path = str(args.get("workspace_path") or "").strip()
        if not ws_path:
            all_ws = [w for w in dserver.all_workspaces(cfg) if w.get("exists")]
            if not all_ws:
                raise ValueError("当前没有可用的工作区目录")
            ws_path = all_ws[0]["path"]
        root = Path(ws_path).resolve()
        if not dserver.is_path_allowed(root, cfg):
            raise PermissionError(f"未授权访问该目录：{root}")
        max_depth = max(1, min(8, int(args.get("max_depth") or 4)))
        return {"root": str(root), "tree": dserver.build_tree(root, root, dserver.active_exts(cfg), max_depth=max_depth)}

    if name == "search_notes":
        q = str(args.get("query") or "").strip()
        if not q:
            raise ValueError("搜索关键词 query 不能为空")
        terms = [t.lower() for t in q.split() if t.strip()]
        limit = max(1, min(60, int(args.get("limit") or 20)))
        ws_arg = str(args.get("workspace_path") or "").strip()
        roots: list[Path] = []
        if ws_arg:
            r = Path(ws_arg).resolve()
            if not dserver.is_path_allowed(r, cfg):
                raise PermissionError(f"未授权访问该目录：{r}")
            roots = [r]
        else:
            roots = [Path(w["path"]).resolve() for w in dserver.all_workspaces(cfg) if w.get("exists")]

        exts = dserver.active_exts(cfg)
        results: list[dict[str, Any]] = []
        seen: set[str] = set()
        for root in roots:
            if not root.exists():
                continue
            for folder, dirs, names in os.walk(root):
                dirs[:] = [d for d in dirs if d not in dserver.SKIP_DIRS and not d.startswith(".")]
                for fname in names:
                    p = Path(folder) / fname
                    if p.suffix.lower() not in exts:
                        continue
                    norm = os.path.normcase(str(p.resolve()))
                    if norm in seen:
                        continue
                    seen.add(norm)
                    rel = p.relative_to(root).as_posix()
                    name_match = all(t in rel.lower() for t in terms)
                    snippets: list[dict[str, Any]] = []
                    try:
                        if p.stat().st_size <= 2_500_000:
                            text = p.read_text(encoding="utf-8-sig", errors="replace")
                            for idx, line in enumerate(text.splitlines(), 1):
                                low = line.lower()
                                if all(t in low for t in terms):
                                    pos = low.find(terms[0])
                                    snippets.append({"line": idx, "text": line[max(0, pos - 36): min(len(line), pos + 100)].strip()})
                                    if len(snippets) >= 3:
                                        break
                    except OSError:
                        continue
                    if name_match or snippets:
                        results.append({"name": fname, "path": str(p.resolve()), "rel": rel, "snippets": snippets})
                        if len(results) >= limit:
                            break
                if len(results) >= limit:
                    break
            if len(results) >= limit:
                break
        return {"query": q, "count": len(results), "results": results}

    if name == "read_note":
        target = Path(str(args.get("path") or "")).resolve()
        if not dserver.is_path_allowed(target, cfg):
            raise PermissionError(f"路径不在 DeskMD 已授权工作区内：{target}")
        if not target.exists() or not target.is_file():
            raise FileNotFoundError(f"文件不存在：{target}")
        content = target.read_text(encoding="utf-8-sig", errors="replace")
        st = target.stat()
        return {"path": str(target), "name": target.name, "size": st.st_size, "mtime": st.st_mtime, "content": content}

    if name == "create_note":
        root = Path(str(args.get("workspace_path") or "")).resolve()
        if not dserver.is_path_allowed(root, cfg):
            raise PermissionError(f"未授权的工作区：{root}")
        rel = str(args.get("rel_path") or "").strip().lstrip("/\\")
        if not rel:
            raise ValueError("rel_path 不能为空")
        if not rel.lower().endswith((".md", ".markdown", ".txt")):
            rel += ".md"
        target = (root / rel).resolve()
        if root not in target.parents:
            raise PermissionError("非法相对路径")
        if target.exists():
            raise FileExistsError(f"文件已存在：{target}")
        target.parent.mkdir(parents=True, exist_ok=True)
        content = str(args.get("content") or f"# {target.stem}\n\n")
        target.write_text(content, encoding="utf-8")
        dserver.add_recent_file(cfg, str(target))
        dserver.save_config(cfg)
        opened = _notify_running_deskmd(str(target), "full") if args.get("open_in_app") else False
        return {"ok": True, "path": str(target), "name": target.name, "opened_in_app": opened}

    if name == "write_note":
        target = Path(str(args.get("path") or "")).resolve()
        if not dserver.is_path_allowed(target, cfg):
            raise PermissionError(f"无权写入该路径：{target}")
        mode = str(args.get("mode") or "overwrite").lower()
        content = str(args.get("content") or "")
        if mode == "append" and target.exists():
            prev = target.read_text(encoding="utf-8-sig", errors="replace")
            sep = "" if (not prev or prev.endswith("\n")) else "\n"
            final_text = prev + sep + content
        else:
            final_text = content
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_suffix(target.suffix + ".deskmd_tmp")
        tmp.write_text(final_text, encoding="utf-8")
        tmp.replace(target)
        backup_path = dserver._mirror_backup(target, final_text, cfg)
        opened = _notify_running_deskmd(str(target), "full") if args.get("open_in_app") else False
        return {"ok": True, "path": str(target), "mode": mode, "backup_path": backup_path, "opened_in_app": opened}

    if name == "open_in_deskmd":
        target = Path(str(args.get("path") or "")).resolve()
        if not target.exists() or not target.is_file():
            raise FileNotFoundError(f"文件不存在：{target}")
        if not dserver.is_path_allowed(target, cfg):
            raise PermissionError(f"路径不在 DeskMD 已授权工作区内：{target}")
        mode = "quick" if str(args.get("mode") or "full").lower() == "quick" else "full"
        sent = _notify_running_deskmd(str(target), mode)
        return {
            "ok": sent,
            "path": str(target),
            "mode": mode,
            "note": "已在桌面端 DeskMD 打开" if sent else "未检测到正在运行的 DeskMD 桌面端实例（请先启动 DeskMD）",
        }

    raise ValueError(f"未知工具：{name}")


def _send_message(msg: dict[str, Any], use_content_length: bool) -> None:
    raw = json.dumps(msg, ensure_ascii=False).encode("utf-8")
    out = sys.stdout.buffer
    if use_content_length:
        header = f"Content-Length: {len(raw)}\r\n\r\n".encode("ascii")
        out.write(header + raw)
    else:
        out.write(raw + b"\n")
    out.flush()


def _read_message() -> tuple[dict[str, Any] | None, bool]:
    inp = sys.stdin.buffer
    while True:
        line = inp.readline()
        if not line:
            return None, False
        stripped = line.strip()
        if not stripped:
            continue
        if stripped.startswith(b"{"):
            return json.loads(stripped.decode("utf-8")), False
        # 兼容 LSP 风格 Content-Length 帧头
        headers: dict[str, str] = {}
        cur = line
        while cur and cur.strip():
            if b":" in cur:
                k, v = cur.decode("ascii", errors="ignore").split(":", 1)
                headers[k.strip().lower()] = v.strip()
            cur = inp.readline()
        length = int(headers.get("content-length", "0") or 0)
        if length <= 0:
            continue
        payload = inp.read(length)
        if not payload:
            return None, True
        return json.loads(payload.decode("utf-8")), True


def run_mcp_stdio() -> int:
    while True:
        try:
            msg, framed = _read_message()
        except Exception:
            continue
        if msg is None:
            return 0

        req_id = msg.get("id")
        method = str(msg.get("method") or "")
        params = msg.get("params") or {}

        # Notification 无需响应
        if req_id is None and method.startswith("notifications/"):
            continue

        try:
            if method == "initialize":
                res = {
                    "protocolVersion": PROTOCOL_VERSION,
                    "capabilities": {"tools": {}},
                    "serverInfo": SERVER_INFO,
                }
            elif method == "ping":
                res = {}
            elif method == "tools/list":
                res = {"tools": TOOLS}
            elif method == "tools/call":
                tname = str(params.get("name") or "")
                targs = params.get("arguments") or {}
                try:
                    data = _handle_tool_call(tname, targs)
                    res = {
                        "content": [{"type": "text", "text": json.dumps(data, ensure_ascii=False, indent=2)}],
                        "isError": False,
                    }
                except Exception as exc:
                    res = {
                        "content": [{"type": "text", "text": f"调用失败：{exc}"}],
                        "isError": True,
                    }
            else:
                _send_message({"jsonrpc": "2.0", "id": req_id, "error": {"code": -32601, "message": f"Method not found: {method}"}}, framed)
                continue

            _send_message({"jsonrpc": "2.0", "id": req_id, "result": res}, framed)
        except Exception as exc:
            _send_message({"jsonrpc": "2.0", "id": req_id, "error": {"code": -32603, "message": str(exc)}}, framed)


if __name__ == "__main__":
    raise SystemExit(run_mcp_stdio())
