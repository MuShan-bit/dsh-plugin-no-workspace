<img src="icon.svg" width="56" height="56" alt="">

# dsh-plugin-no-workspace

**DSH 插件：新会话默认「无工作区」，每个会话自动获得一个按日期编号的独立工作目录。**

[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![DSH](https://img.shields.io/badge/DSH-%E2%89%A50.2.2--rc.5-blue.svg)](package.json)

简体中文 | [English](#english)

---

## 功能

- 点侧栏「**+**」、按 `Cmd/Ctrl+N`、或从空白会话页发起新会话时，**不再要求先选择工作区**。
- 每个新会话自动获得 `<基础目录>/<年-月-日>/<001>` 工作目录，目录不存在时自动创建，编号在同一天内从 `001` 起自增。
- 这些会话统一归入侧栏中一个名为「**无工作区**」的分组；会话仍可正常输入、使用文件与终端，模型上下文里的当前工作目录就是这个日期目录。
- 显式选择工作区的操作（工作区行的「+」、会话页的工作区选择器、SDK/CLI 指定的 `cwd`）保持 DSH 原有行为。
- 已有会话、已有工作区与文件不会被移动或改写。

默认目录结构：

```text
~/Documents/dsh-default-workspace/
└── 2026-12-07/
    ├── 001/
    ├── 002/
    └── 003/
```

## 安装

要求 **DSH ≥ 0.2.2-rc.5**（`engines.dsh`）。

### 桌面端（推荐）

1. 打开侧栏 **插件（Plugins）**；
2. 点 **添加插件（Add plugin）**，输入 `github:MuShan-bit/dsh-plugin-no-workspace`（固定版本可写 `...#v1.0.1`），安装并启用；
3. 安装完成后刷新一次页面（前端半在页面启动时载入）。

也可以在 **添加插件** 中输入本仓库在本机的绝对路径来安装开发版。本地路径使用 `link:` 安装，不会替链接目录安装依赖；添加前请先在仓库根目录执行 `npm install`，否则插件会因找不到 `@deepseek-ai/schemastery` 而无法激活。

### CLI profile

```bash
dsh plugin --profile <profile> add github:MuShan-bit/dsh-plugin-no-workspace
```

固定版本：`github:MuShan-bit/dsh-plugin-no-workspace#v1.0.1`。

> 桌面端使用的 `desktop` profile 由 Electron 应用独占管理，请使用上面的插件页安装。

## 使用

安装并启用后无需其他配置：

- 点侧栏「+」或按 `Cmd/Ctrl+N` → 进入一个新的「无工作区」会话，其工作目录已切到当天的编号目录；
- 在同一分组里重复新建会复用尚未开始的空白会话，避免占用多余编号；
- 需要针对某个真实项目工作时，照常从对应工作区的「+」新建，或在新会话页选择工作区。

## 设置

侧栏 **插件 → 已安装插件 → `dsh-plugin-no-workspace` → `no-workspace` 行 → 配置**：

| 字段 | 默认值 | 说明 |
|---|---|---|
| 基础目录（Base directory） | `~/Documents/dsh-default-workspace` | 新会话目录的根；`~` 展开为家目录，相对路径按家目录解析。 |
| 工作区名称（Workspace title） | `无工作区` | 承载这些会话的侧栏分组名称。仅在首次创建分组时生效，之后可直接在侧栏重命名。 |

两个字段都是 schemastery 的 `volatile` 字段，保存后立即生效，无需重启。修改基础目录只影响之后创建的会话与分组。

## 工作原理

- **Host 半**（`index.js`）接管 `ctx.sessionController.create`：请求既没有 `workspaceId` 也没有 `cwd` 时，先确保基础目录与「无工作区」工作区存在，把会话建在该工作区，然后通过 `ctx.workingDirectory.set()` 把会话的有效工作目录切换到新建的 `<日期>/<编号>` 目录（同时写入 `working-directory/change` 事件与模型可见的目录上下文）。目录分配在 Host 内串行化，并发创建不会拿到相同编号。
- **Client 半**（`client.js`）接管未指定工作区的 `ctx.uiWorkspace.startSession`，通过 `ctx.sessions.create()` 交给 Host 解析目录；同时在插件页注册本插件的配置页。显式工作区路径不受影响。
- 会话仍属于「无工作区」这一个工作区，因此空白会话页、输入框、文件侧栏等 DSH 原生界面都可直接使用；只有「有效工作目录」是每个会话自己的日期目录。

## 兼容性与限制

- 依赖 DSH `0.2.2-rc.5` 及以上的 `sessionController`、`workspaceRegistry`、`workingDirectory`、`agents` 服务；缺少任一服务时插件保持未激活。
- 实现依赖对 `sessionController.create` 和 `uiWorkspace.startSession` 的运行时接管。DSH 没有等价官方扩展点，DSH 大版本升级后请回归验证。
- 工作目录切换发生在会话创建后；创建瞬间已启动的外部进程（例如已开的终端）不会跟随，重新打开终端即可。
- 子代理会话不分配日期目录；显式 `cwd` 创建的会话保持原目录。
- 自动目录只作为有效工作目录与会话上下文出现，不写入会话标题或消息正文。

## 开发与测试

```bash
npm install
npm test
```

- `test/allocate.test.mjs`：目录命名、`~` 展开、日期与自增规则；
- `test/client.test.mjs`：前端插件装载、新建会话接管、配置页按钮主题令牌的回归测试；
- `test/host.test.mjs`：Host 接管、编号分配、并发、工作区隔离、子代理跳过、卸载恢复等。

Host 测试需要 `@deepseek-ai/schemastery`：优先使用 `npm install` 安装的本地依赖，否则回退到 `DSH_PROFILE_DIR` 指向的运行中 profile。

## 贡献

欢迎通过 [Issues](https://github.com/MuShan-bit/dsh-plugin-no-workspace/issues) 反馈问题或提出改进，提交 PR 前请先跑通 `npm test`。

## 许可证

[MIT](LICENSE)

---

## English

**A DeepSeek Harness plugin that makes new sessions default to "no workspace" and gives each one its own dated, auto-numbered directory.**

- The sidebar `+`, `Cmd/Ctrl+N`, and the blank-session hero no longer require a Workspace.
- Each new session gets `<base>/<yyyy-mm-dd>/<001>` as its working directory (created on demand, numbered per day).
- All such sessions are grouped under one sidebar section titled "无工作区" (configurable).
- Explicit Workspace choices (a Workspace row's `+`, the hero picker, or a `cwd` from the SDK/CLI) keep their shipped behavior; existing sessions and directories are untouched.

Install from **Plugins → Add plugin** with `github:MuShan-bit/dsh-plugin-no-workspace` (`#v1.0.1` pins the release), or for a CLI profile:

```bash
dsh plugin --profile <profile> add github:MuShan-bit/dsh-plugin-no-workspace
```

Settings live on the plugin's `no-workspace` row: the base directory (default `~/Documents/dsh-default-workspace`) and the group title (default `无工作区`). Both are live `volatile` fields.

Requires DSH ≥ 0.2.2-rc.5. The Host half takes over `ctx.sessionController.create`; the Client half takes over the unscoped `ctx.uiWorkspace.startSession`. Re-verify after a DSH major upgrade. Run tests with `npm install && npm test`. For a local checkout, run `npm install` in the repository before adding its absolute path as a plugin: a `link:` install does not install the linked package's npm dependencies, so the Host half otherwise fails to import `@deepseek-ai/schemastery`.

Licensed under [MIT](LICENSE).
