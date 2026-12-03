// 节点 `actions.menu` 的右键菜单（TspView 里常驻）和大图查看器（App 里常驻一个：对话里的图、输入框里的附件图都用它）。
import { useEffect, useMemo } from "react";
import { useT } from "../../i18n/use-t.ts";
import { Close } from "../../icons.tsx";
import { Menu, type MenuAnchor, type MenuEntry } from "../../ui/Menu.tsx";
import { useTitleBarDim } from "../../ui/title-bar-dim.ts";
import { TspIcon } from "./icons.tsx";
import { hideTspMenu, useTspMenu } from "./menu-store.ts";
import { labelFromId } from "./nodes/menu-model.ts";
import { useReducedMotion } from "./use-clock.ts";
import { closeZoom, stepZoom, useZoom } from "./zoom-store.ts";

/** 右键菜单用公共的 Menu（spec §4.23）：贴边时翻到右键点另一侧、夹在窗口里、太高自己滚；Esc / 点外面关，焦点回到原处。 */
export function TspMenuHost() {
  const t = useT();
  const menu = useTspMenu();
  // 每次右键是一个新锚点（Menu 按锚点变没变决定要不要重新打开）；关闭后焦点回到右键前的元素。
  const anchor = useMemo<MenuAnchor | null>(
    () =>
      menu && {
        x: menu.x,
        y: menu.y,
        returnFocus: document.activeElement instanceof HTMLElement ? document.activeElement : null,
      },
    [menu],
  );
  useEffect(() => {
    if (!menu) return;
    window.addEventListener("blur", hideTspMenu);
    return () => window.removeEventListener("blur", hideTspMenu);
  }, [menu]);
  if (!menu || !anchor) return null;
  return (
    <Menu
      anchor={anchor}
      label={t("tsp.nodeMenu")}
      onClose={hideTspMenu}
      testId="tsp-menu"
      items={menu.items.map((item, index): MenuEntry => {
        const id = String(index);
        if (item.kind === "separator") return { kind: "separator", id };
        if (item.kind === "header") return { kind: "label", id, label: item.label };
        // 行的 detail 是第二行小字；不可用的原因也写在那里（Menu 的 disabledReason）。
        return {
          id,
          label: item.label ?? (item.act === "copy" ? t("common.copy") : labelFromId(item.act)),
          icon: item.icon === undefined ? undefined : <TspIcon name={item.icon} size={16} />,
          note: item.detail,
          disabledReason: typeof item.disabled === "string" ? item.disabled : undefined,
          disabled: item.disabled === true,
          tone: item.danger === true ? "danger" : undefined,
          onSelect: item.run,
        };
      })}
    />
  );
}

/** 大图查看器。App 层只挂一个：草稿页没有 TspView，输入框附件图也要能放大。 */
export function ZoomHost() {
  const t = useT();
  const zoom = useZoom();
  const reduced = useReducedMotion();
  // 放大图的遮罩盖住整个窗口（含顶栏），系统三键也要一起调暗；遮罩随整窗交叉淡入出现、消失（zoom-store.ts），渐变按它的时长。
  useTitleBarDim(zoom !== null, "zoom");
  useEffect(() => {
    if (!zoom) return;
    // 捕获阶段先拿到并消耗掉：焦点可能在输入框里，Esc 不能再被"停止任务"、菜单收起拿去，←/→ 不能挪光标、不转发给 omp。
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") closeZoom(reduced);
      else if (event.key === "ArrowLeft") stepZoom(-1);
      else if (event.key === "ArrowRight") stepZoom(1);
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [zoom, reduced]);
  if (!zoom) return null;
  const item = zoom.items[zoom.index];
  if (!item) return null;
  return (
    <div
      className="tsp-zoom"
      data-testid="tsp-zoom"
      role="dialog"
      aria-label={item.alt}
      onClick={() => closeZoom(reduced)}
    >
      <img data-testid="tsp-zoom-image" src={item.src} alt={item.alt} onClick={(event) => event.stopPropagation()} />
      <button
        type="button"
        className="tsp-zoom-close"
        aria-label={t("common.close")}
        onClick={() => closeZoom(reduced)}
      >
        <Close size={16} />
      </button>
    </div>
  );
}
