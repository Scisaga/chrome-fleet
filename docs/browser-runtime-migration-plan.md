# Chrome Fleet 浏览器接口与视觉能力修改计划

**决策**　普通 Chrome 是新能力的运行基础。标签页和 Cookie 通过 Chrome 扩展处理，内网 Ollama 负责需要看图判断的任务，外部智能体可另行获得看图和逐步控制权限。传统定位器和站点状态迁移由自动化兼容后端承接。REST、MCP 和管理界面复用同一套服务、权限和任务队列。

**首批验收**　普通 Chrome（VNC）实例经授权后，现有 Cookie 导出接口必须返回可下载、符合原格式的 JSON。Cookie 导出与导入、旧调用兼容和所有现有生产功能的替换均通过后，再移除生产镜像中的 Playwright。界面测试可继续使用 Playwright。

## 交付记录

2026 年 12 月 18 日，六个阶段均已完成。控制服务和 Runner 已发布，两个普通 Chrome（VNC）实例已逐一升级。两个实例均报告 Chrome `159.0.8154.107`、签名扩展 `1.1.1` 已连接，密钥环已解锁。详见[发布验证](validation.md#浏览器运行组件发布与实例升级)和[逐实例更新步骤](operations.md#浏览器运行组件发布)。

[运行指南](browser-runtime.md)列出当前默认值、实例授权和操作方法。[界面预览](../README.md#界面预览)使用合成数据。交付记录之后的章节保留立项时的范围和验收设计。

| 阶段 | 本次交付与验证 |
| --- | --- |
| 1. 契约与镜像 | 实例能力、签名扩展、Native Messaging 和临时实例验证。Chrome 159 实测首次安装、升级与容器重建 |
| 2. 自动导出 | VNC 默认全部站点，REST、迁移前 SDK、MCP 和管理页下载一致。覆盖权限、筛选、空结果、过期和超过 1 MiB 的分块传输 |
| 3. 兼容迁移 | 标签页、三种导入模式、14 步模板和新旧后端双向文件测试。验证 IndexedDB 索引、二进制值、沙箱、密钥环、代理和旧镜像读回 |
| 4. 内网视觉 | 实际 `qwen4:latest` 测试两种上下文及普通 Chrome 合成表单。点击、引用输入、预览和另一次独立识别均通过 |
| 5. 外部观察与控制 | MCP 图片、单次动作、幂等、互斥、撤权、迟到响应和人工接管测试。外部读取和控制仍需单独授权 |
| 6. 生产依赖 | 兼容模式改用私有 CDP 管道，Playwright 仅保留在开发依赖中。生产安装目录检查同时禁止 Puppeteer 及两类 core 包 |

最终版本通过构建、类型检查、242 项单元和集成测试、28 项主机脚本测试及[管理界面回归](../tests/e2e/web.mjs)。Chrome `159.0.8154.107` 的[跨后端测试](../tests/e2e/browser-runtime.ts)通过 15 组检查。另见[权限和视觉测试](../tests/integration/runtime.test.ts)、[Cookie 回滚测试](../apps/browser-agent/src/cookie-transfer.test.ts)与[构建检查](../.github/workflows/runtime.yml)。验收采用合成数据，未验证真实账号是否仍获第三方站点接受。人工登录始终使用普通 Chrome 桌面。

同一张双色合成图分别测试了内网 `qwen4:latest` 的两种上下文。下表记录每种配置的一次请求，模型服务未单独报告排队时间。加载状态、缓存和并发会影响结果，不能据此判定哪种配置更快。

| 实际上下文 | 客户端耗时 | 模型加载 | 输入处理 | 生成 | 模型服务报告的显存占用 |
| --- | --- | --- | --- | --- | --- |
| 8192 | 5953 ms | 4383 ms | 1405 ms | 115 ms | 22,221,516,962 字节 |
| 131072 | 4244 ms | 3827 ms | 276 ms | 114 ms | 22,433,601,943 字节 |

## 1. 迁移前现状与范围

- 当前 `/api/v1/profiles/{id}/cookies/export` 和 MCP `cookies_export` 已有，控制服务会为 VNC 实例拒绝这类任务。当前部署的两个实例均为普通 Chrome（VNC）。
- 网页步骤、Cookie 和站点状态传输、浏览器代理验证、镜像兼容性验证仍有 Playwright 依赖。替换工作覆盖这些入口和现有行为。人工桌面、实例启停、用户目录和密钥环的完整快照继续使用已有实现。
- 现有卡片预览是允许短期缓存的缩略图，MCP `browser_screenshot` 返回任务和文件引用。新增桌面观察接口使用可用于定位的实时画面。
- 立项时仅在隔离环境验证了 Chrome 扩展读取合成 Cookie 和 Ollama 识别测试图的基础能力。完整接口、签名扩展及跨后端往返的验收结果见上方交付记录。

相关现状见 [架构](architecture.md)、[REST API](api.md)、[MCP](mcp.md) 和 [账号登录与会话恢复](session-recovery.md)。

## 2. 接入架构

```mermaid
flowchart LR
    UI[管理界面] --> Fleet[控制服务与任务队列]
    Client[外部智能体] --> MCP[MCP]
    MCP --> Fleet
    Fleet --> Agent[实例内 Browser Agent]
    Fleet <-->|当前画面和候选动作| Ollama[内网 Ollama]
    Agent <-->|Native Messaging| Ext[Chrome 扩展]
    Agent --> Desktop[实时截图与 X11 键鼠]
    Ext --> Chrome[普通 Chrome]
    Desktop --> Chrome
    Human[VNC 人工桌面] --> Chrome
    Fleet --> Vault[授权下载与加密存储]
    Chrome --> Profile[实例用户目录及密钥环]
```

1. **保留公开接口。** 旧 REST 路径、MCP 工具名、SDK 方法、输入参数和任务返回结构继续可用。MCP HTTP 与可选 stdio 均经过现有 REST 业务层。需要新行为时增加独立工具或可选字段。排队、权限、SSE、幂等键和文件使用现有机制。
2. **按能力选择执行方式。** 在实例详情添加可选的 `capabilities`，分别报告 Cookie 读写、站点状态、标签页、视觉读写的可用性与不可用原因。控制服务结合实例实际健康状态和配置决定后端。会话页和工具目录读取该信息。发布期间兼容缺少能力字段的历史实例和镜像，按原有模式处理。
3. **独占桌面操作。** 人工、内网模型和外部控制共用同一实例租约。同一视觉任务只有一个决策方。实例重启、任务取消或人工接管会让旧画面和操作令牌失效。现有 Playwright 任务沿用原来的执行语义，迁移期间按能力逐项切换。
4. **扩展与容器通信。** 采用 Manifest V3 和 Chrome Native Messaging。宿主程序允许固定的签名扩展 ID，通过实例内 Unix socket 和 Browser Agent 交换受限消息。协议只接受定义好的操作和有界数据，校验实例、任务、租约和协议版本。分块传输遵守 Native Messaging 消息大小限制。扩展重连后重新握手，重复请求复用已记录的结果。
5. **扩展交付。** 使用 Chrome 支持的扩展安装流程和可验证的签名包，在目标 Linux 镜像验证首次安装、升级、容器重建和撤权。部署配置固定扩展 ID。容器内浏览器继续走现有网络限制。开发者模式加载仅用于隔离验证。

参考 [Chrome Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)、[Chrome 扩展发行](https://developer.chrome.com/docs/extensions/how-to/distribute)、[Chrome 标签页 API](https://developer.chrome.com/docs/extensions/reference/api/tabs)。

## 3. Cookie 导出的兼容要求

| 环节 | 沿用的接口或行为 |
| --- | --- |
| REST 提交 | `POST /api/v1/profiles/{id}/cookies/export`。支持 `domains`、`urls`、两种筛选条件叠加和原有整实例导出 |
| MCP 提交 | `cookies_export`。保留 `profileId`、`domains` 和幂等键。维持现有异步任务行为 |
| 权限与实例范围 | 提交检查 `session:read` 和实例范围。执行前复核授权有效性。下载先确认 `read`、`session:read` 和实例范围，再读取及解密文件 |
| 任务结果 | 提交返回 `jobId`，完成后通过 `jobs_get` 或 `GET /api/v1/jobs/{jobId}` 读取 `result.artifactId`、数量、范围、加密状态和到期时间 |
| 文件下载 | `GET /api/v1/artifacts/{artifactId}/download`。复用加密存储、到期管理和逐次授权，下载返回兼容 JSON |
| 管理界面 | 从实例详情的「会话与备份」提交导出，任务完成后可下载。显示站点授权、扩展就绪和文件到期状态 |
| 文件格式 | `chrome-fleet.cookies`，`version: 1`。保留现有 `exportedAt`、浏览器版本、范围和 Cookie 条目 |

### 3.1 权限和读取流程

1. 新版普通 Chrome 随镜像自动安装签名扩展。默认授权全部站点的 Cookie 读写及标签页管理，无需人工点击授权。管理员可在「会话与备份 → 实例授权」中缩小范围或关闭。按域授权支持对应的筛选导出。启用整实例导出需要授予覆盖原接口整实例范围的访问权限。授权在撤销前可复用。
2. 控制服务接收原有导出任务，校验调用者和实例。Browser Agent 查询扩展状态、实际授予的权限和普通配置的 Cookie store。读取安排在现有实例租约下，沿用实例启动策略。导出直接读浏览器 Cookie store，不需要打开网站或切换浏览器模式。
3. 扩展先核验请求范围。申请了整实例范围而当前只有部分站点权限时，明确返回权限不足。控制服务区分站点授权缺失、扩展不可用、文件过期和有效范围内确实没有 Cookie。原 VNC 镜像未接入扩展时仍使用现有的模式错误。
4. 扩展使用 [Chrome Cookies API](https://developer.chrome.com/docs/extensions/reference/api/cookies) 枚举普通配置内的未分区和分区 Cookie。适配器按旧接口的域名、URL、路径和 Secure 筛选方式转换成统一格式。字段转换与旧格式验证由服务器侧测试覆盖。
5. 将结果写入平台的加密导出文件。MCP 查询只返回文件标识和摘要。Ollama 的输入、视觉结果、日志和审计记录均排除 Cookie 内容。运维诊断使用数量、状态码和请求标识。浏览器侧权限申请可使用 [Chrome 可选权限机制](https://developer.chrome.com/docs/extensions/reference/api/permissions)。

### 3.2 格式、筛选和往返验收

- 保留 `name`、`value`、`domain`、`path`、`expires`、`httpOnly`、`secure`、`sameSite`、`partitionKey` 和 `_crHasCrossSiteAncestor` 的旧格式。会话使用 `expires: -1`，持久 Cookie 使用 Unix 秒，保留仅限当前主机与域 Cookie 的区别。
- 对照现有 Playwright 导出固定 `domains` 和 `urls` 的筛选行为。覆盖精确域、子域、路径、HTTP/HTTPS、无筛选以及两种筛选条件叠加。区分同名但路径、分区或站点不同的条目。保持原格式中的 SameSite 默认值及向后兼容性。
- 考察整实例完整性、普通与无痕 store 隔离、大文件分块、凭证到期或撤销以及实例间隔离。遇到权限不足或不能完整读取时，任务失败并给出原因。完整范围内零条结果可以成功。
- 保留 `cookies_import` 和 REST 导入端点的 `merge`、`replace`、`replace_domains` 和 REST `dryRun`，保留范围校验、明细、回滚结果和 `outcome_unknown`。写入后按旧规则处理账号状态，实际登录仍由用户确认。分别用旧导出文件导入新后端、新导出文件导入旧后端测试。
- 验收依次发起 REST、MCP 和管理页导出，在同一空白测试实例对比文件内容、范围与任务结果。旧版本 SDK 在测试中直接调用两类后端。比较时忽略导出时间和文件标识等自然变化字段。

### 3.3 本次实测

在断网的 Chrome `159.0.8154.107` 临时容器中加载测试扩展。测试使用普通 Chrome 启动，并通过 Native Messaging 返回数据。4 条合成 Cookie 覆盖 HttpOnly、Secure、仅限当前主机、域 Cookie、会话期限和两种跨站祖先标记，转换后均通过现有 Cookie 格式解析。测试还通过扩展创建、查询和关闭了一个标签页。

普通 `getAll()` 只返回了两条未分区记录。传入空的 `partitionKey` 对象后，在该 Chrome 版本读到了全部四条。未经许可的站点读取返回了空数组，直接检查站点授权才能区分这两种情况。把这两个行为纳入新镜像的回归验证。后续完整权限链路、整实例导出与两个后端的往返结果见上方交付记录。

## 4. 现有能力的迁移清单

| 能力 | 实施方法 | 切换条件 |
| --- | --- | --- |
| 实例启停、重启、归档、代理配置、VNC、人工确认、加密快照 | 复用控制服务、Runner、实例内代理、用户目录和密钥环 | 验证历史实例打开桌面、重建后的配置和登录数据及代理版本保持可用 |
| 标签页列表、打开、导航、切换、关闭 | 扩展 `tabs` 接口。复用 `browser_pages_list`、`browser_navigate` 和现有任务步骤。补齐明确的标签页打开、关闭操作 | 页 ID 与实例及浏览器生命周期绑定，保留页面选择、URL 校验、跳转、超时和错误反馈。多个窗口时验证目标明确 |
| Cookie 传输 | 扩展读取或写入，复用 REST/MCP 和文件存储 | 第 3 节用例全部通过 |
| 站点状态 | 使用兼容后端实现获准来源的 Cookie、localStorage、IndexedDB 适配和旧 `storage-state` 文件读写。保留完整快照用于全实例恢复 | 验证 IndexedDB 结构、二进制等受支持值、未访问来源限制、合并和替换语义、失败回滚及 OPFS 等兼容性保护。双向往返通过前继续交由 Playwright 后端 |
| 定位器与网页步骤 | 保留已有 CSS、角色、标签、文本、iframe 定位及 `click`、`fill`、`press`、`select`、`waitFor`、`extractText`、`assertText`、`requireHuman`。逐项迁移到兼容后端 | 使用同一模板集对照现有任务的定位、等待、副作用和错误语义。视觉操作作为独立工作流，旧的定位器仍按原参数执行 |
| 网页截图、弹窗、上传、下载 | 保留网页截图和 `fullPage` 语义、弹窗关联、授权文件、下载追踪和清理。新增的 X11 截图用于桌面观察 | 网页截图与桌面图分别验收，覆盖完整页面、弹窗关联、失败取消和大文件阈值。尚未对等实现的步骤继续使用兼容后端 |
| 代理出口测试 | 在受控浏览器标签页使用实例现有代理，保留 HTTP/HTTPS 出口、失败原因和耗时 | 对照直连、代理认证、代理失效和网络限制情形，确认结果来自浏览器实际出口 |
| 镜像验证、升级和回滚 | 迁移 Runner 的隔离自检，复用版本固定、测试临时实例、更新任务和恢复点 | 验证 Chrome 沙箱、Keyring、Cookie 和 IndexedDB 持久性、容器重建和旧镜像回滚。兼容性检查通过后启用新镜像 |

### 4.1 移除 Playwright 的技术路径

保留 `browserMode: "automation"` 的旧入口。在该模式下，由 Browser Agent 通过 Chrome 私有进程管道接入 Chrome DevTools Protocol（CDP），承接需要精确控制页面的历史操作。使用实例原有专用用户目录与密钥环。管道仅供同容器 Agent 调用预定义命令，权限边界仍是原任务步骤和实例范围。普通 Chrome 的 Cookie 导出和视觉流程使用本计划的扩展与 X11 接口。

- 定位和等待以授权页面的 DOM、可访问性和生命周期事件为依据。键鼠、填表、上传和下载使用 Chrome 对应的指令。测试覆盖 iframe、焦点操作、弹窗和无头运行。
- 网页截图使用页面捕获能力。站点状态按授权来源读取浏览器存储，通过固定脚本恢复旧格式，沿用原有保留及回滚规则。
- 尚未对等实现的步骤继续使用旧后端。任务开始时确定执行后端，运行中保持同一选择。涉及未知结果的写入任务先核实实际效果，再由用户决定是否继续。

参考 [Chrome DevTools Protocol](https://chromedevtools.github.io/devtools-protocol/) 和 [Chrome 私有调试连接要求](https://developer.chrome.com/blog/remote-debugging-port)。

## 5. 内网 Ollama 视觉任务

| MCP 工具 | 建议输入 | 返回与权限 |
| --- | --- | --- |
| `vision_read` | `profileId`、要识别的内容、输出字段、超时 | 返回 `jobId`。只给模型提供画面读取能力。新增视觉读取权限，按实例授权 |
| `vision_run` | `profileId`、`goal`、可用输入、允许的操作、验收条件、最大步数和超时 | 返回 `jobId`。在现有 `automate` 基础上检查该实例允许视觉输入。执行仍受任务范围和权限限制 |
| `jobs_get`、`jobs_cancel`、`jobs_resume` | 复用现有任务标识 | 进度通过任务中心和 SSE 展示。读取视觉结果另核验授权，取消和恢复采用同一实例控制权 |

通过 `POST /api/v1/profiles/{id}/vision/read` 和 `POST /api/v1/profiles/{id}/vision/run` 提交，返回 `202` 与 `jobId`。现有任务列表和事件流继续提供脱敏进度。视觉识别正文仅向有权访问该实例和任务结果的调用者提供。

### 5.1 模型配置

- 在控制服务配置 `LLM_URL`、`LLM_MODEL`、`LLM_API_KEY`、`LLM_HEADERS_JSON`、`LLM_TIMEOUT_SECONDS` 和 `LLM_OLLAMA_NUM_CTX`。模型初始使用现有内网 `qwen4:latest`。配置由管理员管理，任务参数不可改写模型地址。日志和前端响应不回传密钥与自定义鉴权头。
- 用 Ollama `/api/show` 检查视觉能力，以合成图验证识别。`/api/generate` 传 `images`、`stream: false`、`format` 的 JSON Schema 和实际配置的 `options.num_ctx`。用 8192 作为首轮视觉性能基准，配置 131072 时另测内存、排队与推理耗时。`BRIEF_LLM_MAX_INPUT_TOKENS` 与当前视觉任务配置无关。
- 600 秒可作为模型请求的上限。单次推理受任务剩余时间约束，点击有效性另外检查当前画面。模型出错、任务取消或达到上限时丢弃迟到结果。浏览器容器沿用现有隔离规则，由控制服务连接 Ollama。

参考 [Ollama Generate API](https://docs.ollama.com/api/generate) 和 [结构化输出](https://docs.ollama.com/capabilities/structured-outputs)。

### 5.2 任务如何运行

1. 收到任务后检查实例、允许的网站或应用、可用输入和验收条件。取得实例控制权，在用户授权范围读取实时桌面。Chrome 活跃窗口与当前标签页来源由可信本地状态确认。
2. 根据任务上下文和当前截图，请模型只提出一步。候选包括定位及点击、滚动、有限按键、引用已授权的输入、完成或请求人工。模型输出需要通过 Schema、任务类型和操作权限校验。
3. 实例内执行器检查窗口、画面尺寸、焦点和目标区域。绑定单次画面标识与租约版本，观察变化时重新定位。执行前持久化任务进度。下一张图用于复查结果，再判断继续、暂停或结束。
4. 结果附上验证依据。能够由平台直接验证的状态优先通过确定性接口核对。仅能根据画面判断的结果标记为画面观察。登录、验证码、二次验证和无法安全判断效果的操作进入人工接管。发帖、付款及其他外部提交须由获得相应授权的人确认。
5. 用户在 VNC 请求接管时，取消待处理推理，作废未使用的画面，阻止后续输入。等待已经发送的动作结束或将结果标为 `outcome_unknown`，随后转交实例控制权。恢复时重新观察当前状态。浏览器页面和截图中的文字按任务数据处理，不能扩大授权范围。

## 6. 外部智能体的逐步操作

这一阶段默认关闭，由实例和调用者分别授权。读取截图与控制桌面使用独立权限。外部任务由外部智能体决定下一步，Chrome Fleet 的执行器负责权限、窗口、画面和动作检查。

| 新增 MCP 工具 | 行为 |
| --- | --- |
| `desktop_control_open` | 申请实例的限时控制权，按调用者和任务绑定。人工租约已生效时返回忙碌 |
| `desktop_observe` | 返回实时截图及 `frameId`、尺寸和到期时间。授权客户端可只看可共享画面。允许控制时，该画面额外绑定其控制权 |
| `desktop_step` | 携带 `frameId` 和幂等键提交一步白名单动作。校验控制权、实际窗口和最新画面。每张画面最多执行一步 |
| `desktop_control_close` | 释放控制权并作废剩余画面。断线后的控制权有时限 |

按 MCP 图片内容格式发送图片，尺寸和画面标识仍使用结构化结果。应用画面在服务端按任务权限提供，默认不生成可长期访问的链接或日志附件。登录与验证期间暂停采样。内网模式失败时交给人工，截图不会经自动切换发送到其他模型。管理端与 MCP 共用同一视觉执行和恢复机制。参考 [MCP 图片内容规范](https://modelcontextprotocol.io/specification/2025-11-25/server/tools#image-content)。

将控制会话的开关、观察和执行绑定到实例范围的 REST 资源。MCP 仅在 `desktop_observe` 授权通过后构造图片内容块，原有 `browser_screenshot` 的文件引用与通用脱敏处理照常使用。

真实第三方平台的操作遵循该平台规则。X 的非 API 自动化受官方规则限制，内网视觉和外部逐步操作都适用。开发和验收使用隔离测试站点。参考 [X 自动化规则](https://help.x.com/en/rules-and-policies/x-automation)。

## 7. 分阶段实施

| 阶段 | 实施内容 | 可交付结果 |
| --- | --- | --- |
| 1. 锁定现有契约 | 固定 REST、SDK、MCP、文件格式和模板测试基准。添加按实例和镜像报告实际能力。校验签名扩展及 Native Messaging 在候选镜像的安装和重建流程 | 兼容矩阵及可重复运行的测试用例。老镜像仍可使用原入口 |
| 2. 交付 Cookie 导出 | 实现扩展、通信宿主程序、普通 Chrome 导出和权限检查。在旧 API/MCP/SDK 接线，调整会话页。通过带权限、空结果、加密存储和下载的端到端验证 | 普通 Chrome 实例可下载同格式 Cookie 文件，无须切换模式 |
| 3. 交付确定性操作 | 新增标签页管理、Cookie 导入，完成跨后端往返。实现其余旧步骤、站点状态、代理和更新自检的兼容迁移 | 任务能力矩阵逐项由测试确认。旧客户端持续可用 |
| 4. 交付 Ollama 视觉 | 先开放合成图连接测试和 `vision_read`，再实现有限 `vision_run`。固化人工接管、刷新画面、等待与结果核验 | 管理页和 MCP 可从同一入口提交内网视觉任务。适用范围内的失败可恢复 |
| 5. 交付外部逐步控制 | 单独授权实时图片及逐步动作，完成互斥、超时和重放验证 | 有权限的外部视觉智能体通过 MCP 完成实时观察和受控操作 |
| 6. 移除生产 Playwright | 会话、所有旧步骤、代理、更新、恢复等验收完成后，停止发新任务到旧后端。处理旧队列和旧镜像兼容。将生产依赖移出运行镜像，测试保留开发依赖 | 生产镜像验证不再包含 Playwright。旧版本任务、文件、API 和 SDK 仍有相同可用行为 |

第 2 阶段是首次可用交付。第 3 阶段的兼容迁移和第 4 阶段的内网视觉可分别推进，共用第 1 阶段的能力和任务接口。

## 8. 改动位置

| 位置 | 主要改动 |
| --- | --- |
| 新的 Chrome 扩展与 Native Messaging 宿主程序 | Manifest V3、签名发布、站点授权、标签页和 Cookie 接口、固定实例内通信协议 |
| [Browser Agent](../apps/browser-agent/src/index.ts)、[普通 Chrome Agent](../apps/browser-agent/src/manual-agent.ts)、[Cookie 格式](../apps/browser-agent/src/model.ts) | 协议接线和能力声明、共享会话格式、受控的实时截图和桌面输入 |
| [控制服务](../apps/control-plane/src/service.ts)、[API 路由](../apps/control-plane/src/app.ts)、[配置](../apps/control-plane/src/config.ts) | 后端选择、权限与租约、Ollama 适配、持久队列、授权下载、任务取消及恢复 |
| [公共契约](../packages/contracts/src/index.ts)、[SDK](../packages/sdk/src/index.ts) | 兼容现有调用，增加能力和新任务的类型。统一模式、状态与错误码说明 |
| [MCP Bridge](../apps/mcp-bridge/src/index.ts)、[工具目录](../apps/web/src/mcp-catalog.ts) | 保留旧工具及其文件引用。增加视觉工具、显式图片响应和实际权限校验。更新工具目录的模式与能力提示 |
| [管理界面](../apps/web/src/App.tsx) | 复用「会话与备份」、实例设置、任务中心和 VNC 工作区，展示扩展权限及模型连接、任务进展、暂停原因和接管入口 |
| [浏览器镜像](../docker/browser/Dockerfile)、[Runner](../apps/runner/src/index.ts) | 固定扩展与宿主程序版本，验证新镜像和密钥环，渐进迁移生产依赖 |
| [集成测试](../tests/integration)、[端到端测试](../tests/e2e) | 合成数据对照两类后端，覆盖旧客户端、授权、互斥、恢复和容器重建 |

发布时同步更新 [REST 文档](api.md)、[MCP 文档](mcp.md)、[会话恢复](session-recovery.md) 和 [部署文档](operations.md)。功能开关及新的能力字段采用兼容的默认值，保留现有实例目录、数据库和加密文件。

## 9. 验收、上线和回滚

| 验收项 | 通过标准 |
| --- | --- |
| Cookie 首批交付 | 普通 Chrome 在 REST、MCP、管理界面导出成功，内容与旧格式匹配。无需改模式、调用模型或导航网站。无权限、空结果、文件过期可区分 |
| 旧接口和数据 | 老 MCP 客户端和 SDK 用原参数完成任务，历史文件可导入。目标 Chrome 稳定版的扩展安装、升级和重建可重复验证 |
| 权限与隐私 | 缺少 `session:read`、越实例范围或撤销后的下载都被拒绝。不同任务和不同实例的权限与数据隔离。模型、MCP 任务正文及日志中看不到 Cookie 值。外部图像权限单独验证 |
| 视觉闭环 | 测试表单完成定位、填写、预览和结果核验。测试画面变化、并发接管、迟到模型响应、重复动作、模型故障与外部客户端断线 |
| 镜像与恢复 | 容器重建后检查用户目录、Keyring 和持久登录测试数据。新旧镜像可按验证过的版本和快照流程有序切换。生产镜像移除 Playwright 前完成全部迁移清单 |

验证时运行 `npm run build`、`npm run check` 和 `npm test`，再以隔离 Chrome 镜像运行跨后端端到端用例。重点测试 Cookie 文件的格式和权限、旧任务模板、代理出口、快照恢复和镜像升级。用 CI 的镜像包清单确认 Playwright 仅存在于开发和测试环境。

上线先使用新建测试实例验证。之后按实例启用已验收能力，复核活跃人工桌面和任务，再安排需要替换镜像的操作。故障时关闭受影响的新能力并保留已加密的导出文件。仍有兼容后端时，让后续获准任务按原方式运行。先核实已发出的操作，再处理在途任务。仅在确认需要恢复历史状态时使用升级前快照，避免覆盖恢复点之后产生的会话数据。
