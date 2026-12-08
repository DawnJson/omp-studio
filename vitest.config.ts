import { configDefaults, defineConfig } from "vitest/config";

// 从 omp agent 的 shell 里跑时，omp 经 NODE_OPTIONS 往每个 node 进程注入一个写文件追踪（PI_TOUCH_SOCK 指向它的端点）：
// 写之前先让 omp 打开目标做快照。node-pty 写 ConPTY 的输入管道（`\\.\pipe\conpty-…-in`，只有一个实例）时，omp 抢先连上，
// 测试里每个伪终端都 EBUSY 起不来，用到假 omp 的单测一直等到超时（omp 19.4.9 实测，发版 0.13.4 时卡住）。
// 追踪只在进程启动时看这个变量：这里删掉，之后 fork 出来的 worker 就不装它。
delete process.env["PI_TOUCH_SOCK"];

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // 不少单测会起真实子进程（git、假 omp、node-pty）。默认 worker 数 = 核数 - 1，32 线程的机器上同时起几十个进程，
    // 加上机器本身的负载，5 秒的默认超时会随机超（每次挂的测试都不一样，单独跑都过）。
    maxWorkers: "50%",
    testTimeout: 20_000,
    // 发版脚本用 `--changed <上一个 tag>` 只跑受改动影响的单测，影响靠 import 关系算。录制和假 omp 是读文件、起子进程用的，
    // 不在 import 关系里：它们一改就跑全量。
    forceRerunTriggers: [...configDefaults.forceRerunTriggers, "**/fixtures/**", "**/test/fake-omp/**"],
    // Vitest 5 默认把转换结果缓存在 node_modules/.vitest-cache，按模块自己的内容做键。`import.meta.glob` 收的目录里加了文件，
    // 模块本身没变，就拿旧的文件表跑，单测说"找不到这个文件"（src/main/client-accounts/deploy.ts）。关掉，每次现转。
    fsModuleCache: false,
  },
});
