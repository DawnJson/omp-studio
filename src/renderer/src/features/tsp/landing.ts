// 对话区里"跳到某处"之后保持落点（对话线跳到消息、对话内查找跳到匹配）。

/** 落点保持多久（也是对话线落点高亮淡掉的时长）：提示动画，不走 --dur-* 档（那些在减少动效下归零）。 */
export const LANDING_MS = 900;

/** 用户在滚动区里自己动了（滚轮、按下、按键）：落点不再保持。 */
const USER_SCROLL_EVENTS = ["wheel", "pointerdown", "keydown"] as const;

/** 跳过去以后的一小段时间里，对话列尺寸一变就把落点放回原处：离屏的消息块是 content-visibility: auto（tsp.css），
 *  按估计高度排，滚到附近才换成实际高度，落点上方的块变高变矮会把目标推走。返回停止函数。 */
export function holdLanding(scroller: HTMLElement, place: () => void): () => void {
  const column = scroller.firstElementChild;
  if (column === null) return () => {};
  const observer = new ResizeObserver(place);
  observer.observe(column);
  const stop = () => {
    observer.disconnect();
    clearTimeout(timer);
    for (const type of USER_SCROLL_EVENTS) scroller.removeEventListener(type, stop, true);
  };
  const timer = setTimeout(stop, LANDING_MS);
  for (const type of USER_SCROLL_EVENTS) scroller.addEventListener(type, stop, { capture: true, passive: true });
  return stop;
}
