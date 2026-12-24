// Esc 有两种含义：关掉眼前这一层，和停止正在跑的任务（写给 omp 的 Esc 在没有弹窗时就是中断）。手一抖连按两下，第一下关掉弹窗、
// 第二下就把任务停了（#46，用户撞了两次）；omp 忙的时候弹窗还没撤，第二下照样写给它，也是中断。
// 所以刚用掉一下 Esc 之后的一小段时间里，再来的 Esc 不停任务、不写给 omp。studio 自己的菜单、弹层不受影响，连按照常一层层关。
// 纯逻辑，时间由调用方给；渲染进程的接线在 renderer/src/ui/esc-guard.ts。

/** 用掉一下 Esc 之后多久以内的下一下算手抖。 */
export const ESC_ECHO_MS = 500;

export class EscGuard {
  /** 上一次真正起作用的 Esc（关了一层、写给了 omp）的时刻。 */
  #usedAt = Number.NEGATIVE_INFINITY;
  #last: { at: number; echo: boolean; consumed: () => boolean } | null = null;

  /** 按下一次 Esc，在别的处理之前调用。`consumed` 等这次事件派发完才有结果，所以留到下一次按下时再读。 */
  press(at: number, consumed: () => boolean): void {
    const last = this.#last;
    // 被当成手抖吞掉的那几下不顺延，否则一直按就一直停不下来。
    if (last !== null && !last.echo && last.consumed()) this.#usedAt = Math.max(this.#usedAt, last.at);
    this.#last = { at, echo: this.isEcho(at), consumed };
  }

  /** 现在来的 Esc 是不是手抖。 */
  isEcho(at: number): boolean {
    return at - this.#usedAt < ESC_ECHO_MS;
  }

  /** 要把一下 Esc 写给 omp：手抖的返回 false（不写），否则记下。按钮点两下也走这里。 */
  claim(at: number): boolean {
    if (this.isEcho(at)) return false;
    this.#usedAt = at;
    return true;
  }
}
