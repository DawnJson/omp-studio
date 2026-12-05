// 应用自己联网用的代理地址（设置 -> 通用 -> 网络，issue #30）。主进程存设置前校验，设置页边输边校验，同一个规则。
// 只认 http / https / socks5：Chromium 的 proxyRules 直接收这种写法；不收账号密码（Chromium 的 socks5 不支持认证），不收路径和参数。

const proxySchemes: ReadonlySet<string> = new Set(["http:", "https:", "socks5:"]);

/** 合法时返回规范写法（`scheme://host[:port]`，交给 session.setProxy 的 proxyRules），否则 null。首尾空白不算。 */
export function normalizeProxyUrl(text: string): string | null {
  const trimmed = text.trim();
  if (!URL.canParse(trimmed)) return null;
  const url = new URL(trimmed);
  if (!proxySchemes.has(url.protocol)) return null;
  if (url.hostname === "" || url.username !== "" || url.password !== "") return null;
  if ((url.pathname !== "" && url.pathname !== "/") || url.search !== "" || url.hash !== "") return null;
  return `${url.protocol}//${url.host}`;
}
