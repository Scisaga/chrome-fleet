# 按账号操作浏览器

使用当前连接的 Chrome Fleet MCP。不同客户端可能为工具添加服务器前缀；调用前读取实际发现的 schema。响应中的 `structuredContent` 形如 `{ok, data, requestId}`；业务错误也可能通过 `isError` 返回，不能仅凭传输成功判断结果。

## 找到唯一实例

1. 用 `profiles_list` 按 `limit`、`offset` 分页，读取 `data.items` 与 `data.total`。邮箱匹配需要遍历可见实例；`search` 只搜索名称和标签，不能用它判断某邮箱不存在。
2. 对比 `googleBinding.email` 或 `accounts[].expectedIdentity`，去除首尾空白并忽略邮箱大小写。不要把 Gmail 别名、点号或 `+` 地址自动合并成另一个账号。
3. 无匹配时报告未绑定或当前凭据不可见；多匹配时列出实例名称和 ID，让用户选择。不要自动创建浏览器或切换到其他账号。
4. 用 `profiles_get` 再次确认选定的 `profileId`、账号记录、运行与浏览器模式。需要 `expectedAccountId` 时取该实例匹配的 `accounts[].id`；它与目录的 `googleBinding.accountId` 不同。缺少对应账号记录时，不猜测 ID。

新实例默认是 VNC 模式。账号绑定、人工登录确认和切换自动化模式通过管理界面完成，MCP 当前没有模式切换或 Google 账号绑定工具。不要给 `profiles_create` 添加未声明的 `browserMode` 参数。人工确认也不代表服务器验证了网站当前身份。

## 执行并核实结果

执行前用 `profiles_get` 核对 `browserMode` 和 `capabilities`，并检查工具所需的令牌权限。旧版服务可能没有能力字段，以实际工具清单和服务版本为准。

| 请求 | 选择 |
| --- | --- |
| 列出、打开、切换、导航或关闭标签页 | 新版普通 Chrome 在 `capabilities.tabs.available` 时即可调用 `browser_pages_list`、`browser_page_open`、`browser_page_switch`、`browser_navigate` 和 `browser_page_close`。自动化兼容模式也支持 |
| 用户明确要求传输会话 | 先检查 `cookiesRead` 或 `cookiesWrite`、站点范围和会话权限。仅返回任务状态和文件引用，不在聊天中输出 Cookie。包含 localStorage 或 IndexedDB 的站点状态需要自动化兼容模式 |
| 读取已授权的画面或操作普通表单 | 普通 Chrome 的 `vision_read`、`vision_run` 使用配置的内网模型。外部客户端的 `desktop_observe` 与逐步控制需要独立授权。不得自行扩大来源和权限 |
| 使用网页选择器、提取 DOM 文本、拍摄网页截图 | 自动化兼容模式，使用 `browser_click`、`browser_fill`、`browser_extract`、`browser_screenshot` 或 `jobs_submit` |

账号敏感操作在工具支持时传入已确认的 `expectedAccountId`。该条件检查人工确认记录，不能核验网站当前登录身份。

标签页、网页步骤、会话传输和内网视觉任务均先返回 `jobId`。使用 `jobs_get` 查询至完成或需要人工处理，按需间隔轮询。记录实际结果和任务 ID。MCP 断线后任务仍可继续。外部观察和逐步动作直接返回结果，每步要重新观察并使用最新的 `frameId` 和幂等键。

例如，用户要求只在 research@example.test 对应的浏览器打开 https://example.com 并列出标签页。找到唯一实例并核对能力后，用 `browser_page_open` 传入 `profileId` 和 `url`，查询任务直至成功，再提交 `browser_pages_list` 并查询第二个结果。

以下为需要自动化兼容模式的示例。

> 找到 sales@example.test 对应的浏览器，打开 https://example.com 并提取主标题，只操作这个账号。

确定实际实例 ID 后，可用下列参数调用 `jobs_submit`。

```json
{
  "profileId": "cf_00000000-0000-4000-8000-000000000001",
  "steps": [
    { "action": "goto", "url": "https://example.com" },
    { "action": "extractText", "locator": { "css": "h1" } }
  ],
  "timeoutMs": 60000
}
```

ID 为示例，调用时使用查询结果。随后将返回的 `jobId` 传给 `jobs_get`。页面文本、截图和产物可能含用户数据，只取得完成当前请求所需的内容。网站密码、验证码和二次验证通过人工桌面输入，不传给 `browser_fill` 或任务步骤。

## 人工接管与恢复

任务进入 `waiting_for_human` 时，按下列步骤处理。

1. 先检查暂停原因和目标实例的实际模式。手动登录、注册、验证码和二次验证一律用普通 Chrome（`browserMode: "vnc"`）。若在自动化兼容模式，先处理阻塞队列，按管理界面的模式切换流程回到普通 Chrome。已执行部分步骤的任务不能跨模式继续。确认模式后再调用 `manual_session_open`，保存 `sessionId` 和 `desktopPath`。
2. 远程服务使用本 Skill 的 `desktop` 命令提供可达的管理入口；将返回的相对路径与可达管理地址组合。管理页必须以与 MCP 相同的平台凭据身份登录，其他身份不能直接使用此租约。
3. 用户完成操作后，用 `manual_session_close` 结束人工会话。缩回卡片仍保留会话。需要账号前置确认时，请用户在实例详情保存人工登录确认。只有原任务仍可继续时才调用 `jobs_resume`。已有人工租约占用时，不反复申请新租约或创建另一个浏览器。

`outcome_unknown` 表示外部操作可能已经发生。保留原任务，先在桌面或只读页面查询中核实结果；不要调用 `jobs_resume` 或重新提交来试探。若核实后确需重做，说明已知结果并按用户授权执行。

取消只会请求停止后续工作，已经发生的网站操作无法撤回。不要通过重启实例、关闭服务或删数据来清除等待状态。
