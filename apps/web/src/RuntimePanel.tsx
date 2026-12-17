import { useEffect, useState, type FormEvent } from "react";
import type { RuntimeAccess } from "@chrome-fleet/contracts";
import { api, date, message, type Job, type Profile } from "./api";
import { Badge, Button, Field, Modal } from "./components";
import "./runtime.css";

type Notify = (text: string, error?: boolean) => void;
export function splitScope(text: string) {
  return text
    .split(/[,，\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function ExportStatus({ jobId }: { jobId: string }) {
  const [job, setJob] = useState<Job>();
  const [error, setError] = useState("");
  useEffect(() => {
    let stopped = false;
    let timer: number;
    const update = async () => {
      try {
        const current = await api<Job>(`/jobs/${jobId}`);
        if (stopped) return;
        setJob(current);
        if (current.status === "running" || current.status === "queued")
          timer = window.setTimeout(update, 1200);
        else if (current.result?.expiresAt && Date.parse(current.result.expiresAt) > Date.now())
          timer = window.setTimeout(
            update,
            Math.min(3600000, Date.parse(current.result.expiresAt) - Date.now() + 100),
          );
      } catch (e) {
        if (!stopped) setError(message(e));
      }
    };
    void update();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [jobId]);
  const result = job?.result;
  return (
    <div className="runtime-result" aria-live="polite">
      <Badge value={job?.status || "queued"} />
      {error || job?.error?.message}
      {result?.artifactId && (
        <>
          <span>
            {result.count !== undefined && `${result.count} 条 · `}已加密 · {date(result.expiresAt)} 到期
          </span>
          {Date.parse(result.expiresAt) > Date.now() ? (
            <a
              className="button"
              href={`/api/v1/artifacts/${encodeURIComponent(result.artifactId)}/download`}
              download
            >
              下载 JSON
            </a>
          ) : (
            <span>文件已过期，请重新导出</span>
          )}
        </>
      )}
    </div>
  );
}

export function RuntimePanel({
  profile,
  notify,
  onChange,
}: {
  profile: Profile;
  notify: Notify;
  onChange: (p: Profile) => void;
}) {
  const [busy, setBusy] = useState("");
  const [dialog, setDialog] = useState<"settings" | "read" | "run">();
  const [probe, setProbe] = useState("");
  const policy = profile.runtimeAccess;
  const ext = profile.health?.extension;
  const caps = profile.capabilities;
  if (!policy || !caps) return null;
  const sites = policy.cookieSites === "*" ? "全部站点" : policy.cookieSites.join("、") || "已关闭";
  const toggles = [
    ["cookieWrite", "允许导入 Cookie"],
    ["tabs", "允许管理标签页"],
    ["visionInput", "允许内网模型操作桌面"],
    ["externalRead", "允许外部客户端观察画面"],
    ["externalControl", "允许外部客户端逐步操作"],
  ] as const;
  async function test() {
    setBusy("probe");
    try {
      const r = await api("/vision/test", "POST", {});
      setProbe(`${r.model} · 合成图识别通过 · ${r.elapsedMs} ms`);
    } catch (e) {
      setProbe(message(e));
    } finally {
      setBusy("");
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const value = (field: string) => String(data.get(field) || "").trim();
    const base = `/profiles/${profile.id}`;
    setBusy("save");
    try {
      if (dialog === "settings") {
        const settings = {
          cookieSites: value("sites") === "*" ? "*" : splitScope(value("sites")),
          visionOrigins: splitScope(value("origins")),
          ...Object.fromEntries(toggles.map(([key]) => [key, data.has(key)])),
        } as RuntimeAccess;
        onChange(await api(base + "/runtime-access", "PUT", settings));
        notify("实例权限已保存");
      } else {
        const task =
          dialog === "read"
            ? { prompt: value("goal"), fields: splitScope(value("fields")) }
            : {
                goal: value("goal"),
                acceptance: value("acceptance"),
                maxSteps: Number(value("maxSteps")),
                inputs: value("input") ? { text: value("input") } : {},
                allowedActions: data.getAll("actions"),
              };
        const { jobId } = await api(base + "/vision/" + dialog, "POST", {
          ...task,
          origins: [value("origin")],
        });
        notify(`视觉任务已提交，可在任务中心查看进度 · ${jobId}`);
      }
      setDialog(undefined);
    } catch (e) {
      notify(message(e), true);
    } finally {
      setBusy("");
    }
  }
  return (
    <section className="panel runtime-panel">
      <div className="panel-heading">
        <div>
          <h2>普通 Chrome 扩展</h2>
          <p>
            {profile.state !== "running"
              ? "启动时检查连接"
              : ext?.ready
                ? `已连接 · v${ext.version}`
                : ext
                  ? "扩展未就绪"
                  : "当前镜像未接入扩展"}{" "}
            · Cookie 授权范围为{sites}
          </p>
        </div>
        <Button onClick={() => setDialog("settings")}>实例授权</Button>
      </div>
      <div className="runtime-options">
        <span>内网视觉</span>
        <Button disabled={!caps.visionRead.available} onClick={() => setDialog("read")}>
          识别画面
        </Button>
        <Button disabled={!caps.visionWrite.available} onClick={() => setDialog("run")}>
          执行视觉任务
        </Button>
        <Button variant="ghost" busy={busy === "probe"} onClick={test}>
          测试模型
        </Button>
        <small role="status">
          {probe ||
            (!policy.visionOrigins.length
              ? "请先配置允许观察的网站"
              : caps.visionRead.reason === "LLM_NOT_CONFIGURED"
                ? "尚未配置模型"
                : "")}
        </small>
      </div>
      {dialog && (
        <Modal
          title={dialog === "settings" ? "实例授权" : dialog === "read" ? "识别画面" : "执行视觉任务"}
          onClose={() => setDialog(undefined)}
        >
          <form onSubmit={submit}>
            {dialog === "settings" ? (
              <>
                <Field
                  label="Cookie 站点"
                  hint="默认 * 覆盖全部站点。填写逗号分隔的域名可限制范围，留空关闭。保存需要管理员权限。"
                >
                  <input
                    name="sites"
                    defaultValue={policy.cookieSites === "*" ? "*" : policy.cookieSites.join(", ")}
                  />
                </Field>
                <Field label="视觉任务允许的网站" hint="填写完整来源，用逗号分隔。留空禁止读取画面。">
                  <input
                    name="origins"
                    placeholder="https://example.com"
                    defaultValue={policy.visionOrigins.join(", ")}
                  />
                </Field>
                {toggles.map(([key, label]) => (
                  <label className="runtime-check" key={key}>
                    <input type="checkbox" name={key} defaultChecked={policy[key]} />
                    {label}
                  </label>
                ))}
              </>
            ) : (
              <>
                <Field label="当前标签页来源">
                  <select name="origin" required>
                    {policy.visionOrigins.map((site) => (
                      <option key={site}>{site}</option>
                    ))}
                  </select>
                </Field>
                <Field label={dialog === "read" ? "要识别的内容" : "任务目标"}>
                  <input name="goal" required maxLength={2000} />
                </Field>
                {dialog === "read" ? (
                  <Field label="返回字段，用逗号分隔">
                    <input name="fields" required defaultValue="摘要" />
                  </Field>
                ) : (
                  <>
                    <Field label="验收条件">
                      <input name="acceptance" required />
                    </Field>
                    <Field label="可用文本（输入名为 text）" hint="仅用于普通表单，请勿填写密码或验证码。">
                      <input name="input" maxLength={4096} />
                    </Field>
                    <Field label="最多操作步数">
                      <input type="number" required name="maxSteps" min={1} max={30} defaultValue={8} />
                    </Field>
                    <div className="runtime-options">
                      {Object.entries({
                        click: "点击",
                        scroll: "滚动",
                        input: "填写文本",
                        key: "有限按键",
                      }).map(([key, label]) => (
                        <label key={key} className="runtime-check">
                          <input
                            type="checkbox"
                            name="actions"
                            value={key}
                            defaultChecked={key === "click"}
                          />
                          {label}
                        </label>
                      ))}
                    </div>
                  </>
                )}
              </>
            )}
            <div className="modal-actions">
              <Button type="button" onClick={() => setDialog(undefined)}>
                取消
              </Button>
              <Button type="submit" busy={busy === "save"} variant="primary">
                {dialog === "settings" ? "保存授权" : "提交任务"}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </section>
  );
}
