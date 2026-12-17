<p align="center">
  <strong>简体中文</strong> · <a href="README.en.md">English</a>
</p>

<p align="center">
  <img src="docs/images/brand/hero.svg" alt="Chrome Fleet · 独立账号浏览器、Skill 部署接入与 MCP 自动化，支持 Codex 和 Claude Code" width="100%" />
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache_2.0-8B5CF6?style=flat-square&amp;logo=apache&amp;logoColor=white" alt="License: Apache 2.0" /></a>
  <a href="package.json"><img src="https://img.shields.io/badge/Node.js-24_LTS-5FA04E?style=flat-square&amp;logo=nodedotjs&amp;logoColor=white" alt="Node.js 24 LTS" /></a>
  <a href="package.json"><img src="https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&amp;logo=typescript&amp;logoColor=white" alt="TypeScript 5.9" /></a>
  <a href="apps/web/package.json"><img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&amp;logo=react&amp;logoColor=white" alt="React 19" /></a>
  <br />
  <a href="docs/browser-runtime.md"><img src="https://img.shields.io/badge/Chrome-MV3%20%2B%20CDP-2EAD33?style=flat-square" alt="Chrome MV3 + CDP" /></a>
  <a href="compose.yaml"><img src="https://img.shields.io/badge/Docker-Compose-2496ED?style=flat-square&amp;logo=docker&amp;logoColor=white" alt="Docker Compose" /></a>
  <a href="docs/mcp.md"><img src="https://img.shields.io/badge/MCP-Streamable_HTTP-8B5CF6?style=flat-square&amp;logo=modelcontextprotocol&amp;logoColor=white" alt="MCP Streamable HTTP" /></a>
  <a href="#安装-chrome-fleet-skill"><img src="https://img.shields.io/badge/Skill-Codex_%7C_Claude_Code-7160D3?style=flat-square" alt="Skill: Codex / Claude Code" /></a>
  <a href="#部署与快速开始"><img src="https://img.shields.io/badge/Linux-x86__64-FCC624?style=flat-square&amp;logo=linux&amp;logoColor=black" alt="Linux x86_64" /></a>
</p>

<p align="center">
  <a href="#产品概览">产品概览</a> ·
  <a href="#界面预览">界面预览</a> ·
  <a href="#部署与快速开始">部署与快速开始</a> ·
  <a href="#安装-chrome-fleet-skill">Skill 接入</a> ·
  <a href="#通过-mcp-让-ai-操作浏览器">MCP 用法</a> ·
  <a href="#技术栈与架构">技术栈</a> ·
  <a href="#更多文档">更多文档</a> ·
  <a href="#许可证与第三方声明">License</a>
</p>

**Chrome Fleet 是一个自托管的浏览器工作台。** 每个账号有独立的 Chrome 用户目录、代理和远程桌面。你可以在桌面上亲自登录，再让 **Codex 或 Claude Code** 通过 MCP 操作指定实例，也可以从自己的程序调用 REST 或 TypeScript SDK。

新实例默认使用**普通 Chrome（VNC）**。内置签名扩展可以管理标签页、按需导出和导入 Cookie。登录后可以一直留在普通模式，无需安装第三方插件或手动导出文件。

## 产品概览

[![实例卡片展示桌面预览、账号确认状态、接管倒计时以及 CPU 和内存用量](docs/images/screenshots/browser-workspace.png)](docs/images/screenshots/browser-workspace.png)

点击预览图进入桌面，点击实例名称进入详情。卡片附有采样时间，停止的实例仍可能显示上一次画面。

| 你想做什么 | 在哪里操作 | 需要什么 |
| --- | --- | --- |
| 登录、注册或完成验证 | 账号管理 → 创建或绑定实例 → 打开桌面 | 普通 Chrome，由你在桌面完成 |
| 打开、切换和关闭标签页 | MCP 或 REST 任务 | 两种模式都支持，普通模式默认允许 |
| 导出或恢复 Cookie | 会话与备份、MCP 或 REST | 普通模式默认允许全部站点，调用者仍需相应会话权限 |
| 识别画面、按目标操作表单 | 会话与备份 → 内网视觉 | 普通 Chrome，配置 Ollama 并授权指定网站 |
| 让外部客户端看图或逐步操作 | MCP 或 REST 桌面接口 | 普通 Chrome，读取与控制分别授权，默认关闭 |
| 用选择器点击、提取正文、网页截图或迁移站点存储 | 实例设置 → 浏览器模式 | 自动化兼容模式 |
| 完整备份或回退 | 会话与备份、浏览器更新 | 两种模式都支持，正常停机后制作加密快照 |

### 让智能体帮你安装

在 Codex 或 Claude Code 中粘贴下面的请求。只安装 Skill 时，用前两段即可。远程部署前，将 `fleet-host` 替换为已配置的 SSH 主机别名。本机 Linux 部署可改为「当前主机」。

```text
请从 https://github.com/Scisaga/chrome-fleet 安装 skills/chrome-fleet。
先阅读该目录的 SKILL.md 和 references/setup.md，检查 Python 3.10+ 和当前客户端 CLI。

用随附的 scripts/fleet_skill.py install 安装到当前用户。后续使用已安装的副本，
告诉我安装位置和连接 MCP 所需的信息。

请在 SSH 主机 fleet-host 上复用已有服务。若是首次部署，按当前仓库 README
的「部署与快速开始」部署新版服务。用已安装的 Skill 注册 MCP，验证连接，
告诉我管理地址、是否需要重载客户端，以及目标实例支持哪些操作。
```

[Skill 的安装与连接命令](#安装-chrome-fleet-skill)适用于已有服务。单独运行 `setup` 从零部署时，脚本固定使用迁移前的 `7f0d207`。需要本文的扩展和视觉功能时，请先[从当前源码部署](#部署与快速开始)。已有服务请参考[逐实例更新步骤](docs/operations.md#浏览器运行组件发布)。

## 界面预览

截图来自当前管理界面。账号、网站、任务和桌面内容均为演示数据，密码保持遮挡。点击图片可看原图。

### 页内多桌面与卡片预览

在顶部页签间切换桌面，可使用全屏和双向剪贴板。最近三个桌面保持连接，其他页签在切回时重连。**缩回卡片会保留人工接管**。需要让队列继续时，在桌面工具栏选择「更多 → 结束人工接管」。

[![两个打开的桌面页签及当前桌面的剪贴板、缩回卡片和全屏按钮](docs/images/screenshots/desktop-workspace.png)](docs/images/screenshots/desktop-workspace.png)

### 会话与备份

打开实例的「会话与备份」，先核对「普通 Chrome 扩展」的连接状态、版本和授权范围。图中用域名和 URL 筛选导出的 Cookie，两个条件取交集。「站点状态」包含更多网站存储数据，普通模式下该卡片不可用。完整快照单独操作。

[![已连接的签名扩展、Cookie 导出筛选、不可用的站点状态和完整快照](docs/images/screenshots/session-transfer.png)](docs/images/screenshots/session-transfer.png)

### 实例授权与视觉任务

新镜像默认允许全部站点的 Cookie 读写和标签页管理。管理员可在实例空闲时打开「实例授权」，将 `*` 改为逗号分隔的域名来限制 Cookie 范围，留空可停用。下图额外允许内网模型在 `https://catalog.example.test` 筛选商品并预览结果，外部客户端仍无权查看或操作。视觉任务可限制动作、输入和步数，结束后按验收条件核对结果。

<p align="center">
  <a href="docs/images/screenshots/runtime-access.png"><img src="docs/images/screenshots/runtime-access.png" width="47%" alt="实例授权示例，允许内网模型操作指定网站，外部权限关闭" /></a>
  <a href="docs/images/screenshots/vision-task.png"><img src="docs/images/screenshots/vision-task.png" width="47%" alt="视觉任务示例，输入台灯，限制为点击和填写文本，最多八步" /></a>
</p>

<details>
<summary>展开账号管理、平台关联和登录确认</summary>

### 账号管理

账号目录可以新增账号、查看绑定、展开关联平台，并从未绑定的账号创建 Chrome 实例。新增账号不会触发网站登录。

[![账号目录中的已绑定账号、待确认账号和待创建实例的账号](docs/images/screenshots/account-directory.png)](docs/images/screenshots/account-directory.png)

### 平台管理

为关联平台维护首页、账号设置页和登录入口。在实例的「账号状态」登记该平台的账号 ID 和昵称。

[![Google、GitHub、Bilibili 和 X 的示例平台地址及启用状态](docs/images/screenshots/platforms.png)](docs/images/screenshots/platforms.png)

### 账号绑定和登录确认

在普通 Chrome 桌面登录并核对实际账号后，点击「确认已登录」。这个操作只保存人工确认记录，保留浏览器模式和桌面会话。

[![Google 账号绑定、人工确认入口和关联平台的独立确认记录](docs/images/screenshots/account-login.png)](docs/images/screenshots/account-login.png)

</details>

<details>
<summary>展开实例设置、任务中心和受控更新</summary>

### 实例设置

在此调整启动策略、VNC 密码、实例代理和浏览器模式。空闲自动关闭仅适用于自动化兼容模式，普通 Chrome 需手动停止。切换模式会正常关闭 Chrome、创建加密恢复点，再以同一用户目录重启。

[![普通 Chrome 模式、启动策略、桌面密码和实例代理](docs/images/screenshots/instance-settings.png)](docs/images/screenshots/instance-settings.png)

### 任务中心

按日期和实例查看任务分布，打开记录核对执行结果或等待人工处理的原因。结果未知时先检查实际页面，避免重复提交。

[![一周的分时任务分布、正在识别画面的任务和等待人工处理的记录](docs/images/screenshots/task-center.png)](docs/images/screenshots/task-center.png)

### 浏览器受控更新

平台页展示更新策略和已验证版本。全量更新跳过普通 Chrome（VNC），需进入目标实例的「浏览器更新」单独升级。回退时使用配套旧镜像和升级前快照。

[![维护时段、已验证版本和更新恢复入口](docs/images/screenshots/browser-updates.png)](docs/images/screenshots/browser-updates.png)

</details>

## 部署与快速开始

需要 **Linux x86_64、Docker Engine（非 rootless）、Docker Compose 和 Python 3**。先启动 Docker，并确保当前用户有 Docker 访问权限。宿主需提供 `iptables`、`iptables-restore`、`flock` 和 `DOCKER-USER` 链。

```bash
git clone https://github.com/Scisaga/chrome-fleet.git
cd chrome-fleet
sudo ./scripts/fleet init
```

首次 `init` 会创建 `.env` 和独立的数据目录。请在首次构建前检查根目录的 `.env`。如果 Google 软件源不再提供模板中的 `CHROME_VERSION`，请按[浏览器镜像说明](docker/browser/README.md)选择可用的确切版本。内网视觉可选，按[模型配置和自检](docs/browser-runtime.md#内网模型与外部控制)填写 `LLM_URL` 等参数。留空仍可管理标签页和传输 Cookie。

需要从其他设备访问时，在初始化后、启动服务前调整 `.env` 中的 `FLEET_BIND_ADDRESS`、`FLEET_PUBLIC_URL` 和 `FLEET_ALLOWED_ORIGINS`。完整配置、HTTPS、重启后的防火墙恢复与排错见[部署与运维](docs/operations.md)。

```bash
sudo ./scripts/fleet firewall
docker compose --profile build build
docker compose up -d
sudo ./scripts/fleet doctor
```

默认管理地址是 **http://127.0.0.1:8080**，数据目录是 `/var/lib/chrome-fleet`。

首次登录需要**平台令牌**。初始化命令会显示令牌文件的位置，默认是 `/var/lib/chrome-fleet/secrets/admin-token`。在服务器本地读取该文件，将令牌填入登录页面。如果修改了 `FLEET_DATA_ROOT`，令牌路径随数据目录变化。

### 从第一个账号开始

1. 在「账号管理」添加已有账号的邮箱、密码和选填的辅助邮箱，从该行创建 Chrome 实例或绑定已有实例。
2. 确认实例正在使用「VNC · 普通 Chrome」。旧实例若在自动化兼容模式，先在「实例设置 → 浏览器模式」切回普通 Chrome，再打开登录桌面。
3. 在桌面上亲自完成登录、验证码和二次验证，核对邮箱后回到「账号状态」点击「确认已登录」。这只记录人工确认时间，网站仍可能要求重新验证。
4. 在桌面工具栏选择「更多 → 结束人工接管」。打开「会话与备份」检查扩展连接，即可通过 MCP 管理标签页或[自动导出 Cookie](#自动导出-cookie)。如需使用选择器，再单独切到自动化兼容模式。

同一个 Google 账号关联其他平台时，先在「平台管理」维护地址，再到实例的「账号状态」登记并分别确认。参见[账号登录与会话恢复](docs/session-recovery.md#google-人工登录与实例绑定)和[关联平台示例](docs/session-recovery.md#google-关联平台与人工确认)。

## 通过 MCP 让 AI 操作浏览器

控制服务内置 MCP。直接连接时使用 **Streamable HTTP**，服务地址为 `http://127.0.0.1:8080/mcp` 或实际管理地址加 `/mcp`。本机和局域网都需要 `Authorization: Bearer <平台访问令牌>`。建议为客户端签发只覆盖目标实例和所需操作的令牌。使用初始管理员令牌登录的用户可在「MCP」页临时显示并复制令牌。

左侧「MCP」页可复制地址，并可搜索 **7 类 43 个工具**。在「查看实例能力」选择实例，核对各工具的模式和权限要求。[Skill](#安装-chrome-fleet-skill) 也可通过 stdio 桥接同一服务，SSH 接入时令牌留在服务端。

[![MCP 服务地址、已遮挡的令牌、实例选择和工具目录](docs/images/screenshots/mcp-integration.png)](docs/images/screenshots/mcp-integration.png)

### 按账号选择浏览器

> 找到 research@example.test 对应的 Chrome，在新标签页打开 https://example.com，等任务完成后列出该实例的标签页。只操作这个账号。

1. 用 `profiles_list` 分页比对 `googleBinding.email` 或 `accounts[].expectedIdentity`。只有唯一匹配时才继续。
2. 用 `profiles_get` 检查 `profileId`、`browserMode` 和 `capabilities.tabs`。新版普通 Chrome 可以直接执行。
3. 调用 `browser_page_open`，用返回的 `jobId` 调用 `jobs_get` 等待成功。再提交 `browser_pages_list`，查询第二个任务的结果。标签页操作需要 `automate`，读取任务需要 `read`。

### 自动导出 Cookie

授权客户端可直接提交导出任务，浏览器无需打开目标网站。下面是 MCP `tools/call` 的 `params` 示例。请替换示例实例 ID 及筛选条件，仅选择业务所需的站点。

```json
{
  "name": "cookies_export",
  "arguments": {
    "profileId": "cf_00000000-0000-4000-8000-000000000001",
    "domains": ["example.test"],
    "urls": ["https://example.test/shop"]
  }
}
```

提交需要 `session:read`。用 `jobs_get` 查询返回的 `jobId`，成功后从 `result.artifactId` 取得文件编号。通过 `GET /api/v1/artifacts/{artifactId}/download` 下载 JSON 时，还需 `read` 和目标实例权限。MCP 不返回 Cookie 正文。服务端加密保存文件，下载后应按登录凭证保管。[运行指南](docs/browser-runtime.md#自动导出-cookie)包含 SDK 示例、授权范围和导入预检。

<details>
<summary>自动化兼容模式示例 · 打开网页并提取主标题</summary>

下面的 `jobs_submit` 示例使用 CSS 选择器，须先确认 `browserMode` 为 `automation`。将示例 ID 替换为实际查询值。

```json
{
  "name": "jobs_submit",
  "arguments": {
    "profileId": "cf_00000000-0000-4000-8000-000000000001",
    "steps": [
      { "action": "goto", "url": "https://example.com" },
      { "action": "extractText", "locator": { "css": "h1" } }
    ],
    "timeoutMs": 60000
  }
}
```

用返回的 `jobId` 查询进度和结果。

```json
{
  "name": "jobs_get",
  "arguments": {
    "jobId": "job_00000000-0000-4000-8000-000000000002"
  }
}
```

需要检查人工确认记录时，在支持该字段的工具上指定 `expectedAccountId`，值取实例的 `accounts[].id`。目录的 `googleBinding.accountId` 不能代替它。缺少确认时任务会等待人工处理，服务不会访问网站核实当前身份。

</details>

### 常用操作

| 需求 | MCP 工具 |
| --- | --- |
| 查看或启停实例 | `profiles_list`、`profiles_get`、`profiles_start`、`profiles_stop` |
| 管理标签页 | `browser_pages_list`、`browser_page_open`、`browser_navigate`、`browser_page_switch`、`browser_page_close` |
| 导入会话或完整备份 | `cookies_import`、`storage_state_import`、`profiles_backup` |
| 内网模型识别和操作 | `vision_read`、`vision_run` |
| 外部客户端观察和逐步操作 | `desktop_observe`、`desktop_control_open`、`desktop_step`、`desktop_control_close` |
| 使用定位器或网页截图 | `browser_click`、`browser_fill`、`browser_extract`、`browser_screenshot` |
| 提交多步任务、查询或恢复 | `jobs_submit`、`jobs_get`、`jobs_resume` |
| 开始或结束人工接管 | `manual_session_open`、`manual_session_close` |

MCP 断线后已提交的任务仍可执行。遇到 `outcome_unknown` 先核对页面，避免重复操作。当前 Bearer 接入适用于本机及明确授权的局域网或 WireGuard 客户端，尚未提供完整公网 OAuth。详见 [MCP 权限和客户端示例](docs/mcp.md)。

## 安装 Chrome Fleet Skill

[`chrome-fleet` Skill](skills/chrome-fleet/SKILL.md) 将首次部署、MCP 配置和日常账号浏览器操作放在同一工作流中。支持 **Codex 与 Claude Code**，客户端可运行在 Linux、macOS、WSL 或原生 Windows。macOS、Windows 通过 SSH 连接 Linux 服务。

客户端先准备 **Python 3.10+**、对应 AI 客户端 CLI。远程使用还需 OpenSSH、已配置的 SSH 密钥和已核实的主机记录。无需在客户端安装 Node.js。

在源码目录里运行安装命令。`--client` 可以选 `codex`、`claude` 或 `both`。

```bash
python3 skills/chrome-fleet/scripts/fleet_skill.py install --client codex
```

随后用**已安装副本**接入，避免 MCP 配置依赖源码目录。以下命令让本机 Linux 上的 Codex 接入已部署的服务。

```bash
python3 ~/.agents/skills/chrome-fleet/scripts/fleet_skill.py setup --client codex --target local
```

通过 Claude Code 接入远端服务时，将 `fleet-host` 替换为你的 SSH 主机别名。

```bash
python3 skills/chrome-fleet/scripts/fleet_skill.py install --client claude
python3 ~/.claude/skills/chrome-fleet/scripts/fleet_skill.py setup --client claude --target ssh --ssh-host fleet-host
```

在原生 Windows 的 PowerShell 中，用 `py -3` 安装并运行已安装的副本。

```powershell
py -3 .\skills\chrome-fleet\scripts\fleet_skill.py install --client codex
py -3 "$HOME\.agents\skills\chrome-fleet\scripts\fleet_skill.py" setup --client codex --target ssh --ssh-host fleet-host
```

`setup` 先识别并复用已有服务。新部署支持 Ubuntu 22.04/24.04/26.04 LTS、Debian 12/13 amd64，要求 systemd、rootful Docker 和 root 或免交互 sudo。脚本会补齐缺失依赖，使用固定服务提交，并通过临时空白 Chrome 完成运行验收。已有服务不会被初始化、升级或重启。

配置自动注册到当前用户，保留其他 MCP 配置。按输出提示重新加载客户端会话后使用。Windows 与 WSL 需分别注册。连接元数据位于 `~/.chrome-fleet/skill/`，不保存 Token。SSH 接入使用服务端现有凭据，默认与管理页相同的管理员身份。

重新加载客户端后，可以用[按账号选择浏览器的示例](#按账号选择浏览器)验证新版服务。

需要手动登录或验证时，先确认该实例处于普通 Chrome（VNC）模式。管理页与 MCP 使用同一平台凭据才能共用人工会话。以下命令可诊断连接或打开管理入口。

```bash
python3 ~/.agents/skills/chrome-fleet/scripts/fleet_skill.py doctor --name chrome-fleet
python3 ~/.agents/skills/chrome-fleet/scripts/fleet_skill.py desktop --name chrome-fleet
```

`desktop` 为 SSH 目标维持前台转发。Ctrl+C 只关闭本次转发。`doctor` 默认只诊断，显式添加 `--runtime` 才创建空白验收浏览器。详细参数、人工接管与故障处理见 [Skill 安装接入](skills/chrome-fleet/references/setup.md)、[按账号操作](skills/chrome-fleet/references/usage.md)、[排错指南](skills/chrome-fleet/references/troubleshooting.md)。

## 技术栈与架构

面向 Linux 单机自托管，管理界面、REST 和 MCP 共用账号权限与持久任务队列。

| 层 | 技术 | 职责 |
| --- | --- | --- |
| 管理界面 | React 19 · Vite 7 · TypeScript 5.9 | 账号、实例、远程桌面和任务管理 |
| 控制服务 | Node.js 24 LTS · Fastify 5 | 身份认证、实例授权、任务编排与更新调度 |
| AI 接入 | MCP SDK 1.32 · Streamable HTTP / stdio | 向 AI 提供 43 个工具，复用 REST 的权限和队列 |
| 浏览器与桌面 | Chrome · MV3 · Native Messaging · noVNC | 普通 Chrome 桌面、Cookie 与标签页，自动化兼容模式使用私有 CDP 管道 |
| 视觉任务 | X11 · Ollama | 按已授权的网页来源观察画面和执行受限操作 |
| 持久化 | SQLite WAL · AES-256-GCM | 保存任务状态、账号目录及加密凭据与备份 |
| 运行与隔离 | Docker Compose · Linux x86_64 | 实例生命周期、独立用户目录与网络规则 |

```mermaid
flowchart LR
  UI[Web / REST] --> Control[Control Plane]
  AI[AI / MCP] --> Control
  Control --> Runner --> Docker[Docker Engine]
  Control <--> Agent[Browser Agent]
  Agent <-->|Native Messaging| Extension[签名 MV3 扩展]
  Agent <-->|私有 CDP 管道| Automation[自动化兼容模式]
  Agent <-->|X11| Desktop[实例桌面]
  Control <-->|内网视觉| Model[Ollama]
```

生产镜像不包含 Playwright、Puppeteer 或对应的 core 包。Playwright 仅用于开发、测试和生成文档截图。组件关系、固定依赖版本与数据布局见[架构与版本](docs/architecture.md)。

## 更多文档

| 文档 | 内容 |
| --- | --- |
| [部署与运维](docs/operations.md) | 安装、远程访问、HTTPS、代理网络、桌面剪贴板与排错 |
| [MCP 使用文档](docs/mcp.md) | HTTP 连接、认证、工具权限、客户端代码与 stdio |
| [Chrome Fleet Skill](skills/chrome-fleet/SKILL.md) | Codex / Claude Code 安装、自动部署接入、指定账号操作与人工接管 |
| [REST API 与 TypeScript SDK](docs/api.md) | 接口、异步任务、幂等与代码示例 |
| [浏览器运行方式与视觉任务](docs/browser-runtime.md) | 自动导出、扩展权限、内网模型与外部桌面控制 |
| [账号登录与会话恢复](docs/session-recovery.md) | 人工登录、账号确认、Cookie、网站存储及完整快照 |
| [架构与版本](docs/architecture.md) | 组件、数据目录、固定依赖版本及运行机制 |
| [浏览器迁移与发布记录](docs/browser-runtime-migration-plan.md#交付记录) | 六阶段验收、模型实测与依赖清理 |
| [验证记录](docs/validation.md) / [界面验证](docs/validation-ui.md) | 已覆盖的检查、验收记录与现有限制 |
| [项目 Logo](docs/images/brand/logo.svg) / [产品横幅](docs/images/brand/hero.svg) | 与管理界面一致的 SVG 品牌素材 |

<details>
<summary>本地开发与文档维护</summary>

本地开发使用 Node.js 24，具体依赖版本见锁文件与架构文档。

```bash
npm ci
npm run build
npm run check
npm test
```

`npm run dev` 启动控制服务。需要先初始化运行数据并准备 Runner 与浏览器镜像。前端开发可运行 `npm run dev -w @chrome-fleet/web`。

Skill 使用 Python 标准库，可单独运行隔离测试，无需启动 Docker、连接真实账号或安装 AI 客户端。

```bash
python3 -W error::ResourceWarning -m unittest discover -s skills/chrome-fleet/tests -v
```

GitHub Actions 在 Linux、macOS、Windows 上运行客户端辅助脚本检查。真实服务部署与 Chrome 运行时验收需另在专用 Ubuntu/Debian 主机执行，不能用这些隔离测试代替。

用以下命令重新生成 12 个场景的中英文截图。脚本使用本地构建和只读演示数据，无需连接运行中的服务。

```bash
npm run build -w @chrome-fleet/web
node scripts/capture-readme-screenshots.mjs
```

截图脚本需要 Chromium、浏览器系统依赖和中文字体。可运行 `npx playwright install chromium` 安装测试浏览器，或用 `FLEET_QA_CHROME` 指向本地 Chrome。

脚本同时生成中文截图和英文标签的文档预览，分别位于 `docs/images/screenshots/` 和其中的 `en/` 目录。当前产品管理界面仍为中文。脚本校验示例邮箱、空密码、工具数量及中英文标签后写入 24 张图片，检查报告位于 `.tools/readme-screenshots-report.json`。

原始需求见 [BUILD_PROMPT.md](BUILD_PROMPT.md)。

</details>

## 许可证与第三方声明

本项目采用 [Apache License 2.0](LICENSE)，版权声明见 [NOTICE](NOTICE)。允许商业使用、修改与分发，并包含明确的专利授权条款。再分发时需保留许可证及适用声明，并标注修改。

第三方依赖和素材保留各自的许可证及版权声明。

- [MCP Logo 的 MIT 许可及来源](apps/web/public/notices/mcp-logo.txt)。
- [DejaVu Sans Mono 字体的 Bitstream Vera / DejaVu 许可](apps/web/public/fonts/dejavu-sans-mono.LICENSE.txt)。

Google Chrome、noVNC 和其他第三方组件的许可由各自项目提供。
