import { useCallback, useEffect, useId, useRef, useState } from "react";
import { api, message, type Profile } from "./api";
import { Button, Icon, Notice, type IconName } from "./components";
import { mcpGroups, type McpToolMode } from "./mcp-catalog";

const groupIcons: Record<string, IconName> = {
  profiles: "grid", jobs: "terminal", manual: "desktop",
  vision: "eye", sessions: "file", backups: "layers", updates: "refresh",
};
const modeLabels: Record<McpToolMode, string> = {
  runtime: "按实例能力", all: "通用", automation: "自动化模式", conditional: "按模式处理",
};
const toolCount = mcpGroups.reduce((count, group) => count + group.tools.length, 0);

type Notify = (text: string, error?: boolean) => void;

async function copyField(input: HTMLInputElement | null, label: string, notify: Notify) {
  if (!input?.value) return;
  const value = input.value;
  let copied = false;
  if (typeof navigator.clipboard?.writeText === "function") {
    try { await navigator.clipboard.writeText(value); copied = true; } catch { /* HTTP fallback below. */ }
  }
  if (!input.isConnected || input.value !== value) return;
  if (!copied) {
    input.focus();
    input.select();
    try { copied = document.execCommand("copy"); } catch { /* Keep the text selected for manual copying. */ }
  }
  notify(copied ? `${label}已复制。` : `${label}已选中，请手动复制。`, !copied);
}

function TokenField({ notify }: { notify: Notify }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const hide = useCallback(() => {
    generation.current++;
    setToken("");
    setBusy(false);
  }, []);
  useEffect(() => {
    const onVisibility = () => { if (document.hidden) hide(); };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", hide);
    return () => {
      generation.current++;
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", hide);
    };
  }, [hide]);
  useEffect(() => {
    if (!token) return;
    const timer = window.setTimeout(hide, 60_000);
    return () => window.clearTimeout(timer);
  }, [token, hide]);

  async function reveal() {
    const request = ++generation.current;
    setBusy(true);
    try {
      const result = await api<{ token: string }>("/session/token/reveal", "POST", {});
      if (generation.current === request && !document.hidden) setToken(result.token);
    } catch (error) {
      if (generation.current === request) notify(message(error), true);
    } finally {
      if (generation.current === request) setBusy(false);
    }
  }

  return <div className="mcp-endpoint-controls">
    <label htmlFor={id}>平台访问令牌</label>
    <input id={id} ref={input} type={token ? "text" : "password"} readOnly autoComplete="off"
      spellCheck={false} value={token} placeholder="••••••••••••••••" onFocus={event => event.currentTarget.select()} />
    <Button type="button" icon={token ? "eye-off" : "eye"} busy={busy}
      onClick={() => token ? hide() : void reveal()}>{token ? "隐藏令牌" : "显示令牌"}</Button>
    <Button type="button" icon="copy" disabled={!token}
      onClick={() => void copyField(input.current, "平台访问令牌", notify)}>复制令牌</Button>
  </div>;
}

export default function McpPage({ origin, canRevealToken, notify, profiles }: {
  profiles: Profile[];
  origin: string;
  canRevealToken: boolean;
  notify: Notify;
}) {
  const [profileId,setProfileId]=useState("");
  const current=profiles.find(p=>p.id===profileId);
  const modeLabel=(name:string,mode:McpToolMode)=>{
    if(!current || mode!=="runtime")return modeLabels[mode];
    const caps=current.capabilities;
    if(!caps)return current.browserMode==="vnc"?"需要新版镜像":"按模式处理";
    const value=name==="vision_read"?caps.visionRead:name==="vision_run"?caps.visionWrite:
      name==="desktop_observe"?caps.desktopRead:name.startsWith("desktop_")?caps.desktopControl:
      name==="cookies_export"?caps.cookiesRead:name==="cookies_import"?caps.cookiesWrite:caps.tabs;
    return value?.available?"可用":"不可用";
  };
  const [search, setSearch] = useState("");
  const endpointId = useId();
  const endpointInput = useRef<HTMLInputElement>(null);
  const endpoint = new URL("/mcp", origin).href;
  const query = search.trim().toLowerCase();
  const groups = mcpGroups.map((group) => ({ ...group, tools: group.tools.filter((tool) =>
    [group.title, group.description, tool.name, tool.description, tool.scope].join(" ").toLowerCase().includes(query),
  ) })).filter((group) => group.tools.length > 0);
  const matchingCount = groups.reduce((count, group) => count + group.tools.length, 0);
  const columns = [0, 1].map((column) => groups.filter((_, index) => index % 2 === column))
    .filter((column) => column.length > 0);

  return <div className="mcp-page">
    <div className="page-heading">
      <div>
        <div className="eyebrow">MODEL CONTEXT PROTOCOL</div>
        <h1>MCP <span className="heading-pill">{toolCount} 个工具</span></h1>
        <p>让 AI 客户端管理 Chrome 实例、查询任务，并在自动化模式下操作网页。</p>
      </div>
      <span className="mcp-heading-icon"><Icon name="mcp" size={26} /></span>
    </div>

    <section className="panel mcp-connection" aria-labelledby="mcp-connection-title">
      <div className="panel-heading">
        <h2 id="mcp-connection-title">连接 MCP 服务</h2>
        <span className="tag verified">Streamable HTTP</span>
      </div>
      <p className="mcp-connection-description">本机和局域网访问 MCP 都需要令牌。请在客户端填写服务地址和令牌。</p>
      <div className="mcp-endpoint-controls">
        <label htmlFor={endpointId}>MCP 服务地址</label>
        <input id={endpointId} ref={endpointInput} aria-label="MCP 服务地址" type="url" readOnly spellCheck={false} value={endpoint} onFocus={(event) => event.currentTarget.select()} />
        <Button type="button" icon="copy" onClick={() => void copyField(endpointInput.current, "MCP 服务地址", notify)}>复制地址</Button>
      </div>
      {canRevealToken && <TokenField notify={notify} />}
      <div className="mcp-auth-info">
        <span>认证方式 <strong>Bearer Token</strong></span>
        <code>Authorization: Bearer &lt;平台访问令牌&gt;</code>
      </div>
      <p className="mcp-connection-hint">{canRevealToken
        ? "此令牌拥有管理员权限。显示 60 秒或切换标签页后自动隐藏。建议为 MCP 客户端单独签发受限令牌。"
        : "请使用签发时保存的独立令牌。可访问的功能和实例由令牌权限决定。"}</p>
    </section>

    <Notice>新建实例默认为 VNC。签名扩展就绪后可自动导出 Cookie 和管理标签页。定位器与站点状态需要自动化模式。Google 账号绑定与人工登录确认仍在管理界面完成。</Notice>

    <div className="mcp-catalog-toolbar">
      <div><h2>功能一览</h2><span>{query ? `找到 ${matchingCount} 个工具` : `${mcpGroups.length} 类功能 · ${toolCount} 个工具`}</span></div>
      <select aria-label="查看实例能力" style={{maxWidth:220}} value={profileId} onChange={e=>setProfileId(e.target.value)}>
        <option value="">查看实例能力</option>
        {profiles.filter(p=>!p.archived).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      <label className="mcp-search"><Icon name="search" size={17} /><input aria-label="搜索 MCP 功能" type="search" placeholder="搜索功能或工具名称…" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
    </div>
    {groups.length ? <div className="mcp-catalog-grid">
      {columns.map((column, index) => <div className="mcp-catalog-column" key={index}>
        {column.map((group) => <section className="panel mcp-tool-group" key={group.id} aria-labelledby={`mcp-group-${group.id}`}>
          <div className="panel-heading">
            <div><h2 id={`mcp-group-${group.id}`}><Icon name={groupIcons[group.id]} size={18} />{group.title}<span className="mcp-group-count">{group.tools.length}</span></h2><p>{group.description}</p></div>
          </div>
          <ul className="mcp-tool-list">
            {group.tools.map((tool) => <li key={tool.name} data-mcp-tool={tool.name}>
              <div className="mcp-tool-title"><code>{tool.name}</code><span className={`mcp-tool-mode ${tool.mode}`}>{modeLabel(tool.name,tool.mode)}</span></div>
              <p>{tool.description}</p>
              <span className="mcp-tool-scope">所需权限 <code>{tool.scope}</code></span>
            </li>)}
          </ul>
        </section>)}
      </div>)}
    </div> : <div className="panel mcp-empty" role="status"><Icon name="search" /><p>没有匹配的功能，请尝试其他关键词。</p><Button type="button" onClick={() => setSearch("")}>清空搜索</Button></div>}

    <section className="panel mcp-usage" aria-labelledby="mcp-usage-title">
      <div className="panel-heading"><h2 id="mcp-usage-title">调用与结果</h2><Icon name="terminal" size={18} /></div>
      <p>启动、网页操作、备份和更新等操作会返回 <code>jobId</code>。使用 <code>jobs_get</code> 查询进度和结果；断开 MCP 连接不会取消已经提交的任务。</p>
      <p>任务进入 <code>waiting_for_human</code> 后，通过 <code>manual_session_open</code> 打开人工桌面处理验证，结束人工会话后再按任务状态继续。工具清单展示全部功能，执行时会检查权限、实例范围和浏览器模式。</p>
    </section>
  </div>;
}
