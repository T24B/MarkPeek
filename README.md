# MarkPeek

极简的 Windows 桌面 Markdown 编辑器：打开、编辑、实时预览、保存。

![icon](build/icon.png)

## 功能

- 左右分屏：左侧编辑（CodeMirror 6，Markdown 语法高亮），右侧实时预览
- CommonMark + GFM：表格、任务列表、删除线、引用、代码块语法高亮（highlight.js）
- 支持 ```` ```mermaid ```` 代码块渲染 Mermaid 流程图（随系统浅色 / 深色主题切换，语法错误时显示错误信息）
- 打开文件：菜单「文件 → 打开」（`Ctrl+O`）、工具栏按钮、把 `.md` 文件拖进窗口
- 保存文件：`Ctrl+S` 原地覆盖保存当前文件
- 未保存保护：有更改时标题显示 `●`、工具栏显示"未保存"徽标；关闭窗口或切换文件时弹出「保存 / 不保存 / 取消」
- 预览中相对路径的本地图片按当前文件所在目录解析；外部链接用系统浏览器打开
- 界面跟随系统浅色 / 深色主题，中文界面
- **文档翻译**：把当前文档整篇翻译成目标语言，在预览区「译文」tab 中流式展示（保留 Markdown 结构，代码块与链接地址不翻译），不改动源文件
- 安全设置：不渲染原始 HTML（防止脚本注入），渲染进程开启 `contextIsolation`、禁用 Node 集成

## 使用说明

| 操作 | 方式 |
| --- | --- |
| 打开文件 | 工具栏「打开」/ 菜单「文件 → 打开」/ `Ctrl+O` / 拖入窗口 |
| 保存 | 工具栏「保存」/ 菜单「文件 → 保存」/ `Ctrl+S` |
| 翻译文档 | 工具栏「翻译」按钮（生成中变为「停止」，可随时中断） |
| 切换原文 / 译文 | 预览区顶部 tab |
| 设置 | 工具栏「设置」按钮（接口类型、端点、API Key、模型） |
| 退出 | 菜单「文件 → 退出」 |

支持的文件类型：`.md` `.markdown` `.mdown` `.mkd` `.txt`（打开对话框也可选择"所有文件"）。

单窗口、单文件编辑；打开哪个文件就保存回哪个文件，不提供"新建"和"另存为"。

## 翻译

- **引擎**：默认使用本机 [Ollama](https://ollama.com/) 离线翻译（免费、不限量、不上传内容）；也可在「设置」中切换为 OpenAI 兼容 API（DeepSeek / OpenAI / 硅基流动等）
- **目标语言**：工具栏下拉框，默认「自动」——文档以中文为主译成英文，否则译成中文；也可手动选 中文 / English / 日本語 / 한국어 / Français / Deutsch / Español / Русский
- **译文展示**：右侧预览区「原文 / 译文」tab，流式生成并实时按 Markdown 渲染；译文只读，不改动源文件
- **过期提示**：翻译后若修改了原文，译文 tab 顶部会提示「原文已修改，译文可能过期」并给出「重新翻译」按钮
- **长文档**：超过约 1.2 万字符时自动按段落 / 标题边界分块顺序翻译再拼接

### 未安装 Ollama / 模型时

- 连不上 Ollama：弹窗提供「下载并安装 Ollama」（**点击确认后才开始**下载官方安装包并启动安装向导；官方源不可用时自动改用 ghproxy.net 镜像）和「我已装好，重试检测」
- Ollama 可用但没有模型：确认后通过 Ollama 拉取接口下载推荐小模型 `qwen2.5:1.5b`（约 1GB），带进度条
- 本机已有模型：在设置弹窗或首次翻译时从已装模型列表中选择

配置（端点、API Key、模型、目标语言）明文保存在用户数据目录的 `config.json` 中（Windows 一般为 `%APPDATA%\markpeek\config.json`）。API Key 只会发送到所配置的端点。

## 下载 / 打包产物

已打包的免安装版本位于 `release/MarkPeek-1.2.0-Portable.exe`，双击即用。

> 未配置代码签名，首次运行 Windows SmartScreen 可能提示，选择"仍要运行"即可。

## 开发

环境要求：Node.js 18+（本项目在 Node 22 / Windows 11 下开发）。

```bash
npm install          # 安装依赖
npm start            # 构建渲染包并启动开发模式
npm run smoke        # 端到端冒烟测试（自动打开示例文件并校验预览/编辑/保存）
npm run dist         # 打包免安装 exe → release/
npm run icon         # 重新生成应用图标 → build/icon.png
```

> 国内网络环境下，如 Electron 二进制或打包工具下载失败，可设置镜像：
>
> ```bash
> ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ node node_modules/electron/install.js
> ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ \
> ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/ \
> npm run dist
> ```

## 技术栈

- [Electron](https://www.electronjs.org/)：桌面壳与文件读写
- [CodeMirror 6](https://codemirror.net/)：编辑区
- [markdown-it](https://github.com/markdown-it/markdown-it) + [markdown-it-task-lists](https://github.com/revin/markdown-it-task-lists)：Markdown 渲染
- [highlight.js](https://highlightjs.org/)：代码块高亮
- [mermaid](https://mermaid.js.org/)：流程图等图表的渲染
- [esbuild](https://esbuild.github.io/)：渲染进程打包
- [electron-builder](https://www.electron.build/)：Windows 免安装 exe 打包

## 项目结构

```
MarkPeek/
├── build/
│   └── icon.png            # 应用图标（npm run icon 生成）
├── dist/                   # 渲染进程构建产物（npm run build:renderer 生成）
├── release/                # 打包产物（npm run dist 生成）
├── scripts/
│   ├── build.mjs           # esbuild 打包脚本
│   └── make-icon.js        # 纯 Node 生成 512x512 PNG 图标
└── src/
    ├── main.js             # 主进程：窗口、菜单、IPC、未保存拦截、冒烟测试
    ├── preload.js          # contextBridge 安全桥接
    └── renderer/
        ├── index.html      # 页面骨架与 CSP
        ├── index.js        # 编辑区、状态管理、打开/保存流程、拖放
        ├── translation.js  # 翻译 UI：原文/译文 tab、设置与引导弹窗、流式渲染
        ├── markdown.js     # markdown-it 渲染与本地图片路径解析
        ├── mermaid.js      # Mermaid 图表异步渲染与主题切换
        └── styles.css      # 界面、预览排版、代码高亮、深浅主题变量
```

## 实现要点

- 主进程负责所有文件 I/O、网络请求（翻译 / 模型拉取 / 安装包下载）与原生对话框，渲染进程通过 `preload.js` 暴露的最小 API 调用
- 渲染进程每次改动与磁盘已保存内容比对，判定"未保存"状态并同步给主进程，供关闭窗口时拦截
- 相对路径图片在渲染前把 token 的 `src` 解析为基于 md 文件目录的 `file://` URL
- 预览区不启用 HTML 直出（`markdown-it html: false`），链接点击一律阻止页面内导航
- 翻译流式协议：Ollama 走 `/api/chat` NDJSON（`think: false` 关闭思考模式），OpenAI 兼容走 `/chat/completions` SSE；译文增量由主进程通过 IPC 推给渲染进程累积渲染
