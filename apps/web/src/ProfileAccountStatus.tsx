import { date, type Profile } from "./api";
import { Badge, Button, Icon } from "./components";
import { PlatformIcon } from "./PlatformIcon";
import { formatProxyAddress, formatProxyHost } from "./proxy-address";

const maxPlatformIcons = 4;

function CardProxy({ proxy }: { proxy: Profile["proxy"] }) {
  const endpoint = proxy?.enabled ? formatProxyAddress(proxy) : "";
  const pending = proxy?.version !== proxy?.appliedVersion;
  const label = `${endpoint || "直连"}${pending ? "，待重启生效" : ""}`;
  return (
    <span className="card-proxy" title={label}>
      {pending && <span className="card-proxy-pending" role="img" aria-label="待重启生效"><Icon name="clock" size={14} /></span>}
      {proxy && endpoint ? <>
        <span className="card-proxy-scheme">{proxy.scheme.toUpperCase()}</span>
        <span className="card-proxy-host">{formatProxyHost(proxy.host)}</span>
        <span>:{proxy.port}</span>
      </> : "直连"}
    </span>
  );
}

export function ProfileCardFooter({ profile, onOpen }: {
  profile: Profile;
  onOpen: () => void;
}) {
  const binding = profile.googleBinding;
  const platforms = [
    ...(binding ? [{ id: "google", platformName: "Google", accountUrl: "", enabled: true, confirmationState: binding.confirmationState }] : []),
    ...(profile.platformAccounts ?? []),
  ].map(({ id, platformName, accountUrl, enabled, confirmationState }) => {
    const pending = confirmationState === "unconfirmed";
    return {
      id, name: platformName, accountUrl,
      label: platformName + (!enabled ? "（已停用）" : pending ? "（待确认）" : ""),
      className: !enabled ? "platform-disabled" : pending ? "platform-pending" : undefined,
    };
  });
  const visible = platforms.length > maxPlatformIcons ? maxPlatformIcons - 1 : platforms.length;
  const labels = platforms.map(platform => platform.label);
  const description = labels.join("、") || "账号关联待完善";
  const icons = <>
    {!platforms.length && <Icon name="key" size={18} />}
    {platforms.slice(0, visible).map(platform => (
      <span key={platform.id} title={platform.label} className={platform.className}>
        <PlatformIcon name={platform.name} accountUrl={platform.accountUrl} />
      </span>
    ))}
    {platforms.length > visible && <span className="card-platform-count" title={labels.slice(visible).join("、")}>+{platforms.length - visible}</span>}
  </>;
  return (
    <footer className="profile-card-footer">
      {profile.archived ? <span className="card-account-entry" title={description}>{icons}</span> : (
        <button
          type="button"
          className="card-account-entry"
          data-confirmation={binding?.confirmationState ?? "unbound"}
          aria-label={`${profile.name}，查看账号状态，${description}`}
          title={`查看账号状态 · ${description}`}
          onClick={onOpen}
        >{icons}</button>
      )}
      <CardProxy proxy={profile.proxy} />
    </footer>
  );
}

export function ProfileConfirmationSummary({ profile, onOpenSettings }: {
  profile: Profile;
  onOpenSettings: () => void;
}) {
  const binding = profile.googleBinding;
  if (!binding) return null;
  const confirmed = binding.confirmationState === "confirmed";
  return (
    <section className="panel profile-confirmation-summary">
      <div className="panel-heading">
        <h2>人工登录确认</h2>
        <Badge value={confirmed ? "manually_confirmed" : "bound_unconfirmed"} label={confirmed ? "已人工确认登录" : "待人工确认登录"} />
      </div>
      <dl className="info-list">
        <div><dt>关联账号</dt><dd>{binding.email}</dd></div>
        {confirmed && binding.lastConfirmedAt && <div><dt>人工确认时间</dt><dd>{date(binding.lastConfirmedAt)}</dd></div>}
      </dl>
      <p className="muted small">{confirmed
        ? "已保存人工确认记录，请以此实例桌面中的实际登录情况为准。"
        : "尚未进行人工确认。请在此实例桌面完成登录后点击「确认已登录」。"}</p>
      {!confirmed && !profile.archived && <div className="heading-actions"><Button icon="settings" onClick={onOpenSettings}>前往实例设置</Button></div>}
    </section>
  );
}
