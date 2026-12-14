// 系统的区域格式（时钟、数字写法），和界面语言分开：俄语界面可以配英文区域格式，反过来也行（#35）。
import { app } from "electron";
import { localeTag } from "../../shared/i18n/index.ts";

/**
 * 系统区域格式的时钟是不是 12 小时制，hello 回复里告诉 omp（它按这个画时间）。
 * 按 `app.getSystemLocale()` 算，不用 Intl 的默认语言：那是 Chromium 的界面语言，系统语言没打包语言包时是 en-US（12 小时制）。
 */
export function systemHour12(): boolean {
  return (
    new Intl.DateTimeFormat(localeTag(app.getSystemLocale()), { hour: "numeric" }).resolvedOptions().hour12 === true
  );
}
