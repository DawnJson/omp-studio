// 服务进程的启动方式：一个可用模型都没有时（新装、没登录、没有 key），omp 的 rpc-ui 握手前就以 1 退出，要带 `--model <占位>` 才活得下来答
// 登录、列表这些请求。omp 19.8 退出前还会先联网找一遍模型（实测 19.8.12：2–9 秒），设置页和登录列表都得等它，
// 所以上次没读到过模型时直接用占位模型起（约 0.5 秒就绪）。占位进程的 get_available_models 会等联网找完才答（同版本实测），答空就是真没有；
// 答得出模型说明猜错了（刚登录、终端里登录过、本地服务），换成正常启动再读默认模型。
// 不依赖 electron：测试直接用假 omp。
import type { SessionState } from "../../shared/omp-wire/rpc-wire.generated.ts";
import type { OmpLaunch } from "../omp/omp-connection.ts";
import { IdleOmp, type IdleOmpOptions } from "./idle-omp.ts";

/** 内置目录里有的模型（omp 18.12.6、19.8.12 实测：没凭据也能起来；目录里没有的模型照样退出）。只占位，不会用它发请求。 */
const PLACEHOLDER_MODEL = "anthropic/claude-sonnet-4-5";
/** omp 因为没有任何可用模型而退出时写的 stderr（omp `main.ts`）。 */
const NO_MODEL_EXIT = /No default model selected|No models available/;

export interface ServiceProcessOptions extends Omit<IdleOmpOptions, "launch" | "relaunch"> {
  buildLaunch: (cwd: string, model: string | undefined) => Promise<OmpLaunch>;
  /** 上次读到过可用模型（启动缓存）。 */
  hadModels: () => boolean;
}

export class ServiceProcess {
  readonly omp: IdleOmp;
  /** 当前进程是用占位模型起的：它的 get_state 模型不是用户的默认模型。 */
  #placeholder = false;
  /** 占位进程列出了模型：缓存还没跟上，接下来照正常方式起。 */
  #foundModels = false;

  constructor({ buildLaunch, hadModels, ...rest }: ServiceProcessOptions) {
    this.omp = new IdleOmp({
      ...rest,
      launch: (cwd) => {
        this.#placeholder = !this.#foundModels && !hadModels();
        return buildLaunch(cwd, this.#placeholder ? PLACEHOLDER_MODEL : undefined);
      },
      relaunch: async (cwd, exit) => {
        if (this.#placeholder || !NO_MODEL_EXIT.test(exit.stderrTail)) return null;
        this.#placeholder = true;
        this.#foundModels = false;
        return await buildLaunch(cwd, PLACEHOLDER_MODEL);
      },
    });
  }

  /** 服务进程的 get_state（模型是用户的默认模型）；一个可用模型都没有时为 null。 */
  async state(): Promise<SessionState | null> {
    const read = () =>
      this.omp.use(async (connection) => {
        if (!this.#placeholder) return await connection.request("get_state");
        return (await connection.request("get_available_models")).models.length > 0 ? "has-models" : null;
      });
    const first = await read();
    if (first !== "has-models") return first;
    this.#foundModels = true;
    // 等手上的操作（多半是登录）做完再换，不打断。
    await this.omp.retire();
    const second = await read();
    return second === "has-models" ? null : second;
  }
}
