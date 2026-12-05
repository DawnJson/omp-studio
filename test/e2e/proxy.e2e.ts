// 设置 -> 通用 -> 网络 -> 代理（issue #30）：填了地址，主进程的 defaultSession 和 electron-updater 的 session 都走它；
// 地址不对就地报错、不存；清空回到跟随系统代理。代理是测试里起的一个本机 http 服务，记下经过它的请求。
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { launchApp } from "./launch.ts";

/** 最小的 http 正向代理：不转发，记下请求行里的完整地址，回一句固定的话。 */
async function startRecordingProxy(): Promise<{ server: Server; port: number; seen: string[] }> {
  const seen: string[] = [];
  const server = createServer((request, response) => {
    seen.push(request.url ?? "");
    response.end("via-proxy");
  });
  const listening = Promise.withResolvers<void>();
  server.listen(0, "127.0.0.1", listening.resolve);
  await listening.promise;
  return { server, port: (server.address() as AddressInfo).port, seen };
}

test("代理：格式不对就地报错不存；填好后主进程联网和更新检查走它，清空后回到系统代理", async () => {
  const proxy = await startRecordingProxy();
  const launched = await launchApp();
  try {
    const { app, page } = launched;
    const resolve = () =>
      app.evaluate(async ({ session }) => ({
        main: await session.defaultSession.resolveProxy("https://github.com"),
        updater: await session.fromPartition("electron-updater", { cache: false }).resolveProxy("https://github.com"),
      }));
    const system = await resolve();

    await page.setViewportSize({ width: 1200, height: 800 });
    await page.keyboard.press("Control+,");
    await expect(page.getByTestId("settings")).toBeVisible();
    await page.getByTestId("settings-nav-general").click();
    const field = page.getByTestId("setting-proxy");

    // 没写协议：报错，不存。
    await field.fill(`127.0.0.1:${proxy.port}`);
    await field.press("Enter");
    await expect(page.getByTestId("setting-proxy-error")).toBeVisible();
    expect(await page.evaluate(() => globalThis.studio.getSettings().then((settings) => settings.proxy))).toBeNull();

    // 合法地址：存规范写法（去掉末尾 /），两个 session 都改走它。
    await field.fill(`http://127.0.0.1:${proxy.port}/`);
    await expect(page.getByTestId("setting-proxy-error")).toHaveCount(0);
    await field.press("Enter");
    const saved = `http://127.0.0.1:${proxy.port}`;
    await expect
      .poll(() => page.evaluate(() => globalThis.studio.getSettings().then((settings) => settings.proxy)))
      .toBe(saved);
    await expect(field).toHaveValue(saved);
    await expect
      .poll(resolve)
      .toEqual({ main: `PROXY 127.0.0.1:${proxy.port}`, updater: `PROXY 127.0.0.1:${proxy.port}` });
    const body = await app.evaluate(async ({ net }) =>
      (await net.fetch("http://omp-studio-proxy.invalid/ping")).text(),
    );
    expect(body).toBe("via-proxy");
    expect(proxy.seen).toContain("http://omp-studio-proxy.invalid/ping");

    // 清空：回到跟随系统代理。
    await field.fill("");
    await field.blur();
    await expect
      .poll(() => page.evaluate(() => globalThis.studio.getSettings().then((settings) => settings.proxy)))
      .toBeNull();
    await expect.poll(resolve).toEqual(system);
  } finally {
    await launched.close();
    proxy.server.close();
  }
});
