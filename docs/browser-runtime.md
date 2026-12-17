# 普通 Chrome、会话传输与视觉操作

新建实例默认使用普通 Chrome（VNC）。在实例详情的「会话与备份」中可以查看签名扩展的连接状态和授权、传输 Cookie、提交视觉任务或创建完整快照。[对照表](#后端与任务)列出了需要自动化兼容模式的操作。

## 自动导出 Cookie

新版镜像随附 Chrome Fleet 签名扩展。普通 Chrome 默认允许全部站点的 Cookie 读写和标签页管理，无需安装第三方插件或逐站确认。扩展只访问本实例的普通配置，不访问无痕窗口。导出由请求触发，无需先打开站点、在 Chrome 中手动导出或调用模型。

1. 在普通 Chrome 桌面完成登录并确认账号。需要注册、验证码或二次验证时也在这里亲自操作。完成后选择「更多 → 结束人工接管」释放实例。
2. 在「会话与备份」确认运行中的扩展显示「已连接」。如果显示「当前镜像未接入扩展」，请按[单实例更新步骤](operations.md#浏览器运行组件发布)升级旧镜像。
3. 在「Cookies」卡片按需填写「导出域名」和「导出网址」。图中仅导出同时匹配 `example.test` 和 `https://example.test/shop` 的记录。点击「导出」，成功后该卡片显示「下载 JSON」。

[![普通 Chrome 的扩展连接、两项 Cookie 筛选条件和独立的完整快照入口](images/screenshots/session-transfer.png)](images/screenshots/session-transfer.png)

程序可直接调用 `POST /api/v1/profiles/{id}/cookies/export`、[MCP 工具 `cookies_export`](../README.md#自动导出-cookie) 或原有 SDK。以下示例假设已[创建 FleetClient](api.md#typescript-sdk)，`profileId` 来自已核对的目标实例。

```ts
const { jobId } = await client.exportCookies(profileId, {
  domains: ['example.test'],
  urls: ['https://example.test/shop']
})
const job = await client.waitForJob(jobId)
if (job.status !== 'succeeded') throw new Error(job.status)
const { artifactId } = job.result as { artifactId: string }
const file = await client.downloadArtifact(artifactId)
```

- 需要 `session:read` 和目标实例权限。读取任务需要 `read`。下载同时核验这两项和实例范围，通过后才解密。文件应按登录凭证保管。MCP 只给出任务和文件引用。
- `domains` 选择指定域及子域。可同时传 `urls`，两者取交集。URL 按旧接口匹配域后缀、路径前缀和 Secure 规则。没有筛选时省略两项。部分授权下请求整实例或超出授权范围会失败。
- 文件使用 `chrome-fleet.cookies` 第 1 版。保留主机与域的区别、HttpOnly、Secure、SameSite、路径、到期时间、分区站点和跨站祖先标志。会话 Cookie 的 `expires` 为 `-1`，持久 Cookie 使用 Unix 秒。
- 导入需要 `session:write`。同实例的导入文件通过 `POST /api/v1/artifacts` 上传，先传 `dryRun:true` 验证。默认 `merge`，`replace` 和 `replace_domains` 都要给非空 `domains`。按名称、域、路径和分区识别条目。失败检查 `error.details.results` 和 `rollbackSucceeded`，遇到 `outcome_unknown` 先人工核对，禁止自动重试。写入后需人工确认登录。
- 下载过期返回 HTTP 410。扩展断线为 `EXTENSION_UNAVAILABLE`，缺少授权为 `COOKIE_PERMISSION_DENIED`，旧 VNC 镜像为 `VNC_MODE_UNSUPPORTED`。只有实际读取成功且没有匹配记录才会返回空文件。

## 按实例配置

**默认的 Cookie 和标签页功能无需管理员额外授权。** 若要收紧范围，管理员在实例空闲时进入「会话与备份 → 实例授权」，修改「Cookie 站点」并点击「保存授权」。`*` 表示所有站点，输入逗号分隔的域名可缩小范围，清空则关闭。取消「允许导入 Cookie」可保留导出并禁止导入。标签页管理有单独开关。

`GET /api/v1/profiles/{id}` 返回 `capabilities`、`runtimeAccess` 和运行中的 `health.extension`。每个能力包含 `available` 及不可用时的 `reason`。停止时根据镜像标识估计能力，启动后检查实际连接与权限。老客户端可以忽略新字段。

管理员也可以在实例空闲时请求 `PUT /api/v1/profiles/{id}/runtime-access`。仅给出要修改的字段即可，未给出的沿用原设置。下表为新旧实例在新版 VNC 镜像上的默认值。

| 字段 | 默认值 | 含义 |
| --- | --- | --- |
| `cookieSites` | `"*"` | 全部站点。可改为 `["example.org"]` 限制范围，空数组停用 |
| `cookieWrite` | `true` | 允许授权调用者导入 Cookie |
| `tabs` | `true` | 允许有 `automate` 的调用者管理标签页 |
| `visionOrigins` | `[]` | 精确的网页来源，包含协议和非默认端口，例如 `https://example.org`，不带路径 |
| `visionInput` | `false` | 允许内网模型提出逐步操作 |
| `externalRead` | `false` | 允许外部客户端读取授权来源的画面 |
| `externalControl` | `false` | 配合 `externalRead` 允许外部逐步控制 |

实例设置限制 VNC 扩展操作，不会为任何令牌新增权限。收紧设置不删除已生成文件，需要禁止既有下载时应撤销相应调用凭证。旧自动化接口沿用原有会话权限。

## 后端与任务

| 能力 | 普通 Chrome（VNC） | 自动化兼容模式 |
| --- | --- | --- |
| 人工登录和验证 | 使用普通 Chrome 桌面 | 先走平台模式切换流程回到 VNC |
| Cookie 和标签页 | 扩展与 Native Messaging | Agent 私有 CDP 管道 |
| 定位器、iframe、网页截图、弹窗、文件上传下载、浏览器出口测试 | 需要自动化模式 | 支持原任务步骤 |
| `storage-state` | 需要自动化模式 | 兼容历史 localStorage、IndexedDB 和 Cookie 文件 |
| 内网视觉与外部观察 | 需要分别授权 | 不提供 |
| 完整快照 | 正常关机后备份 | 正常关机后备份 |

标签页沿用 `POST /api/v1/jobs` 的 `pages`、`newPage`、`switchPage`、`goto` 和 `closePage`。请传 `pages` 返回的 `pageId`，关闭时至少保留一页。重建后重新列出标签页。定位器、网络边界和待人工处理步骤继续使用现有任务契约。切换后端前排空队列，已执行部分步骤的任务不能换后端继续运行。

站点状态只导出本次运行已知的来源。导入前通过本地拦截的空文档读取目标原有状态，合并 localStorage 键。遇到同名但内容不同的 IndexedDB 时需明确按域替换。检测到 OPFS 或无法序列化的数据时停止操作。完整迁移、备份或回退请使用含密钥环的离线快照。

## 内网模型与外部控制

### 配置和测试 Ollama

在项目根目录的 `.env` 中填写以下六项，用控制服务实际能访问的地址替换示例域名。`LLM_URL` 可以是 Ollama 根地址或完整的 `/api/generate` 地址。留空时不启用内网模型。密钥和自定义请求头按需填写，只保存在部署环境中。

```dotenv
LLM_URL=http://ollama.example.test:11434/api/generate
LLM_MODEL=qwen4:latest
LLM_API_KEY=
LLM_HEADERS_JSON=
LLM_TIMEOUT_SECONDS=600
LLM_OLLAMA_NUM_CTX=131072
```

[模板](../.env.example)默认使用 `8192` 的上下文。上例使用[本次验收的另一组参数](browser-runtime-migration-plan.md#交付记录) `131072`。请根据模型支持和可用显存选择。单次请求默认超时 600 秒，同时受任务剩余时间限制。`BRIEF_LLM_MAX_INPUT_TOKENS` 不参与视觉请求。

`npm run dev` 和 `npm start` 在项目根目录读取 `.env`，已有环境变量优先。Compose 只向控制服务传入这些模型参数。修改配置后，在空闲时执行 `docker compose up -d --no-deps --force-recreate control-plane` 使新值生效。

管理员可在管理界面选择「测试模型」或调用 `POST /api/v1/vision/test`。控制服务检查模型的视觉能力并识别合成双色图片。运行 `npm run probe:vision` 可比较 8192 与配置的上下文及模型加载、评估耗时和显存占用，服务未返回的数据会略去。

### 从识别画面到执行任务

1. 打开「实例授权」，在「视觉任务允许的网站」填写目标网页的完整来源，例如 `https://catalog.example.test`。来源不带路径。如只需读取，可保持操作开关关闭。以下示例额外启用「允许内网模型操作桌面」，没有开启外部观察或控制。
2. 在普通 Chrome 中将已授权页面切到前台并结束人工接管。选择「识别画面」并填写问题和字段名，可先核对模型看到的内容。
3. 选择「执行视觉任务」，填写目标、验收条件及普通文本。示例仅允许点击和填写文本，最多 8 步。在「任务中心」查看进度和结果，并核实预览内容。

<p align="center">
  <a href="images/screenshots/runtime-access.png"><img src="images/screenshots/runtime-access.png" width="47%" alt="仅对示例商品目录开启内网视觉操作" /></a>
  <a href="images/screenshots/vision-task.png"><img src="images/screenshots/vision-task.png" width="47%" alt="将商品名称设为台灯，预览并检查筛选结果" /></a>
</p>

### 接口与权限

下表的路径都相对于 `/api/v1/profiles/{id}`，使用 POST。视觉任务返回 `202` 和 `jobId`。外部观察与逐步动作直接返回结果。

| 路径 | MCP | 输入 | 调用权限 |
| --- | --- | --- | --- |
| `/vision/read` | `vision_read` | `origins, prompt, fields, timeoutMs?` | `vision:read` |
| `/vision/run` | `vision_run` | `origins, goal, acceptance, allowedActions, inputs?, maxSteps?, timeoutMs?` | `vision:read` 和 `automate` |
| `/desktop/control/open` | `desktop_control_open` | `origins, allowedActions, inputs?, durationSeconds?` | `desktop:read` 和 `desktop:control` |
| `/desktop/observe` | `desktop_observe` | 只读用 `origins`，控制时只传 `controlId` | `desktop:read`，控制时还需 `desktop:control` |
| `/desktop/step` | `desktop_step` | `controlId, frameId, action` 及幂等键 | `desktop:read` 和 `desktop:control` |
| `/desktop/control/close` | `desktop_control_close` | `controlId` | `desktop:control` |

1. 先在已授权的普通 Chrome 标签页打开目标并使网页获得焦点。一次任务只有一个控制者。内网模型只看到网页可视区域和任务信息，输入通过名称引用。画面可能包含已经填入的文字，授权前请核对内容。只向可信模型或客户端开放测试过的站点。
2. 内网任务返回的字段或依据以 `verification: "visual"` 标明。使用 `read` 和 `vision:read` 查询结果。列表与 SSE 仅包含脱敏进度。默认最多 8 步，可设 1–30 步。模型不可用时暂停，不把画面发给其他模型。
3. 外部控制期为 10–600 秒，默认 120 秒。观察返回 PNG、宽高、到期时间和单次 `frameId`。MCP 通过图片内容块传图。以返回图左上角为原点使用整数像素。REST 逐步操作必须带 `Idempotency-Key` 或 `idempotencyKey`。同键重试不会再次操作。每步后重新观察，过期、窗口切换或画面变化返回 `FRAME_STALE`。
4. 动作仅支持 `click`、`scroll`、`input`、`key`。例如 `{"action":"click","x":120,"y":86}` 或 `{"action":"input","input":"text"}`，后者要求已提供 `inputs.text`。点击仅允许普通文本输入框与明确标为预览的非提交按钮。滚动用带正负号的 1–10 档 `delta`。按键仅支持 Tab、Escape 和方向键。
5. 识别到登录、验证、支付页面、含嵌入框或无法确认窗口时停止。敏感操作、外部提交和最终效果由人工核对。申请 VNC 会话可中止待处理推理并接管。恢复前关闭人工会话，使用 `jobs_resume` 重新观察。旧控制权、截图及迟到推理均不能继续操作。外部客户端应主动关闭会话，断线后控制权到期释放。
