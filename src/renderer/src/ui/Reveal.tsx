// 折叠区域：展开时高度从 0 长到内容高、收起时缩回 0 再卸载（不是瞬间出现/消失）。
// 用 grid-template-rows 0fr <-> 1fr 的动画（motion.css 的 .reveal），不用量高度；
// 只在动画进行中裁剪溢出，平时不裁，里面的焦点环和弹层照常显示。
// 展开状态（data-phase="enter"，带 overflow: hidden）按结束的是哪个动画来收，不按"现在是不是在收起"：
// 展开动画放完的同一帧里收起又展开时，结束事件被当成收起的结束吃掉，样式计算只看到同名的 reveal-in，不重放也不再发 animationend，
// 裁剪一直留着，里面的待办浮层被裁得只剩阴影（#43）。另有兜底计时器：动画没跑起来（被取消、元素不显示）时到点也收掉。
import { useEffect, useState, type ReactNode } from "react";
import { animationFallbackMs, usePresence } from "./presence.ts";

interface RevealProps {
  open: boolean;
  children: ReactNode;
  className?: string | undefined;
  /** 透传给外层，测试和 aria-controls 用。 */
  id?: string | undefined;
  testId?: string | undefined;
}

export function Reveal({ open, children, className, id, testId }: RevealProps) {
  const presence = usePresence(open);
  // 首次渲染就是展开的（启动时、切任务时）不放展开动画，只有用户展开才放。
  const [entering, setEntering] = useState(!open);
  const phase = presence.closing ? "exit" : entering && presence.mounted ? "enter" : undefined;
  useEffect(() => {
    if (phase !== "enter") return;
    const timer = setTimeout(() => setEntering(false), animationFallbackMs);
    return () => clearTimeout(timer);
  }, [phase]);
  if (!presence.mounted) {
    if (!entering) setEntering(true);
    return null;
  }
  return (
    <div
      id={id}
      data-testid={testId}
      className={className ? `reveal ${className}` : "reveal"}
      data-phase={phase}
      onAnimationEnd={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.animationName === "reveal-in") setEntering(false);
        else presence.exitProps.onAnimationEnd(event);
      }}
    >
      <div className="reveal-inner">{children}</div>
    </div>
  );
}
