import { rm } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { launchSettings, setLocaleTheme } from "./launch.ts";

test("Advanced keeps the final Voice row visible after the active subsection changes", async () => {
  const { launched, agentDir } = await launchSettings({}, { section: "advanced" });
  try {
    const { page } = launched;
    await setLocaleTheme(page, "ru", "light");
    await page.setViewportSize({ width: 1260, height: 752 });
    await page.evaluate(() => globalThis.studio.setFontSize(14));
    await page.getByTestId("advanced-toc-voice").click();
    const last = page.locator(".st-adv-rows .ui-row").last();
    await expect(last).toBeAttached();
    await page.evaluate(`new Promise(resolve=>setTimeout(resolve,450))`);
    const area = page.locator(".settings-scroll");
    // Leave only a short scroll range regardless of local fonts or schema changes.
    await page.evaluate(
      `(()=>{const el=document.querySelector(".settings-scroll");el.style.flex="none";el.style.width="100%";el.style.height=(el.scrollHeight-84)+"px";el.scrollTop=0;})()`,
    );
    await page.evaluate(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))`);
    const point = await area.boundingBox();
    if (!point) throw Error("Settings pane missing");
    await page.mouse.move(point.x + point.width * 0.68, point.y + 120);
    const settledGap = async () =>
      page.evaluate(
        `(async()=>{const el=document.querySelector(".settings-scroll");for(let i=0;i<10;i++)await new Promise(r=>requestAnimationFrame(r));return Math.abs(el.scrollHeight-el.clientHeight-el.scrollTop)})()`,
      );
    expect(await settledGap()).toBeGreaterThan(10);
    for (let i = 0; i < 2; i++) {
      await page.mouse.wheel(0, 1200);
      expect(await settledGap()).toBeLessThan(2);
    }
    await page.mouse.wheel(0, -1200);
    expect(await settledGap()).toBeGreaterThan(10);
  } finally {
    await launched.close();
    await rm(agentDir, { recursive: true, force: true });
  }
});

test("Advanced navigation accommodates multiline labels and keeps the count visible", async () => {
  const { launched, agentDir } = await launchSettings({}, { section: "advanced" });
  try {
    const { page } = launched;
    await setLocaleTheme(page, "ru", "light");
    await page.getByTestId("advanced-toc-voice").click();
    for (const selector of [".st-toc-group[aria-current=true]", ".st-toc-item[aria-current=true]"]) {
      const button = page.locator(selector).first();
      await expect(button).toBeVisible();
      const overflow = await page.evaluate(`(()=>{const el=document.querySelector('${selector}');
 const original=el.firstChild.textContent;
 try {
 el.firstChild.textContent="Длинное название раздела дополнительных настроек";
 const range=document.createRange();range.selectNodeContents(el.firstChild);
 const text=range.getBoundingClientRect(),box=el.getBoundingClientRect(),count=el.querySelector(".ui-count")?.getBoundingClientRect();
 return Math.max(box.top-text.top,text.bottom-box.bottom,text.right-(count?.left??box.right),(count?.right??box.right)-box.right);
 }finally{el.firstChild.textContent=original}
 })()`);
      expect(overflow).toBeLessThanOrEqual(1);
    }
  } finally {
    await launched.close();
    await rm(agentDir, { recursive: true, force: true });
  }
});
