import type { Profile } from "./api";

export type BrowserMode = "vnc" | "automation";
export function browserMode(profile?: Pick<Profile, "browserMode">): BrowserMode {
  return profile?.browserMode === "vnc" ? "vnc" : "automation";
}
export const browserModeLabel = (profile?: Pick<Profile, "browserMode">) =>
  browserMode(profile) === "vnc" ? "VNC · 普通 Chrome" : "自动化模式";
export const vncModeDescription = "VNC 模式使用普通 Chrome。登录和验证由你在桌面完成。扩展支持标签页与 Cookie 管理，视觉任务须另行授权。";
