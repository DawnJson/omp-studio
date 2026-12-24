// `tabs`：一排标签，当前的下划线；`variant: "segmented"`（omp 声明了 button 后 /git 的 File/Split/Inline/Hunks 等）画成 ui 的分段控件。
// omp 19.8 的作业弹窗另给每项图标（颜色跟 tone）、时长和"取消作业"的按钮（画成停止方块：× 会被当成关页签）：它发 `action close-tab`，value 是标签 id，不切过去。
// 当前项归 omp：点击发 `select`（item 是标签自己的 id，不是节点 id），收到新的 `active` 才变。
// `actions.click: "activate"`（模型 / 代理中心的 chip 条）时发 `activate`，按规范 actions 的约定。
import { useEffect, useRef } from "react";
import type { TspTabsProps } from "../../../../../shared/tsp/tsp.generated.ts";
import { isRecord } from "../../../../../shared/type-guards.ts";
import { TspIcon } from "../icons.tsx";
import { nodeDomProps } from "../node-dom.ts";
import type { NodeProps } from "../node-props.ts";
import { TspSpans } from "../spans.tsx";

export function Tabs(props: NodeProps) {
  const { node, ctx } = props;
  const p = node.p as unknown as TspTabsProps;
  const actions = node.p.actions;
  const ev = isRecord(actions) && actions.click === "activate" ? "activate" : "select";
  const segmented = p.variant === "segmented";
  const dom = nodeDomProps(props, segmented ? "ui-seg" : "ui-tabs", { pointer: false });
  // 页签多到要横着滚时，选中的那个滚进来（打开弹窗直接选到后面的作业、omp 用方向键切换）。
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    strip.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [p.active]);
  return (
    <div {...dom} ref={strip} data-size={segmented ? "sm" : undefined} role="tablist">
      {(p.items ?? [])
        .filter((tab) => typeof tab.id === "string")
        .map((tab) => {
          const button = (
            <button
              type="button"
              key={tab.id}
              role="tab"
              data-tab={tab.id}
              aria-selected={tab.id === p.active}
              aria-label={tab.aria}
              title={tab.title}
              className={segmented ? undefined : "ui-tab"}
              onClick={() => ctx.send({ ev, sf: ctx.sf, id: node.id, item: tab.id })}
            >
              {tab.icon === undefined ? null : (
                <span className="tspi-tab-icon" data-tone={tab.tone} aria-hidden="true">
                  <TspIcon name={tab.icon} size={14} />
                </span>
              )}
              <span className="tspi-tab-label">
                <TspSpans text={tab.label} />
              </span>
              {tab.badge === undefined ? null : <span className="tspi-tab-badge">{tab.badge}</span>}
            </button>
          );
          if (tab.close === undefined) return button;
          return (
            <span className="tspi-tab-closable" role="presentation" key={tab.id}>
              {button}
              <button
                type="button"
                className="tspi-tab-close"
                aria-label={tab.close}
                title={tab.close}
                onClick={() => ctx.send({ ev: "action", sf: ctx.sf, id: node.id, act: "close-tab", value: tab.id })}
              >
                <TspIcon name="stop" size={14} />
              </button>
            </span>
          );
        })}
    </div>
  );
}
