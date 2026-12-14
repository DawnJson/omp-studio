// omp 的回话（shared/tsp/command-reply.ts）：omp 19.6.1 录制 fixtures/tsp/status-replies-19.jsonl 里每条命令之后新出现的回话。
// 18.x 的 toast（复用同一个节点换文字）在 test/session-toggles.test.ts 的 status-toggles 回放里。
import { describe, expect, it } from "vitest";
import { freshReplies, replyMark, type CommandReply } from "../src/shared/tsp/command-reply.ts";
import { applyMessage, createDocument, type TspDocMessage } from "../src/shared/tsp/document.ts";
import { loadTspFixture } from "./tsp-fixtures.ts";

/** 按录制顺序回放；每条 `send` 之后到下一条 `send` 之前新出现的回话（tone + 文字）。 */
function repliesPerCommand(name: string): [string, Pick<CommandReply, "tone" | "text">[]][] {
  const doc = createDocument();
  const result: [string, Pick<CommandReply, "tone" | "text">[]][] = [];
  let mark: ReadonlySet<string> = new Set();
  const close = () => {
    const last = result.at(-1);
    if (last) last[1] = freshReplies(doc, mark).map(({ tone, text }) => ({ tone, text }));
  };
  for (const line of loadTspFixture(name)) {
    if (line.dir === "out" && (line.verb === "o" || line.verb === "f" || line.verb === "x")) {
      applyMessage(doc, { verb: line.verb, body: line.body } as TspDocMessage);
      continue;
    }
    const body = line.body as { ev?: string; text?: string };
    if (line.dir !== "in" || body.ev !== "send") continue;
    close();
    mark = replyMark(doc);
    result.push([body.text ?? "", []]);
  }
  close();
  return result;
}

describe("omp 19.6.1：状态句是 main 里的 notice 行", () => {
  it("每条命令只认它之后新出现的回话；成功时不说话的命令没有回话", () => {
    expect(repliesPerCommand("status-replies-19")).toEqual([
      ["/skillful off", [{ tone: "info", text: "Skill listing disabled for this session." }]],
      ["/extended-context on", [{ tone: "info", text: "Extended context enabled." }]],
      ["/advisor on", [{ tone: "info", text: "Advisor enabled." }]],
      ["/advisor off", [{ tone: "info", text: "Advisor disabled." }]],
      ["/browser headless", [{ tone: "info", text: "Browser mode: headless" }]],
      ['/todo append "Alpha" "First task"', []],
      ["/todo start zzz", [{ tone: "error", text: 'No task matched "zzz". Use /todo to list current tasks.' }]],
      ["/todo start First", []],
      ["/jobs kill bg_9", [{ tone: "info", text: 'No running background job with id "bg_9".' }]],
      ["/goal ship it", []],
      ["/goal pause", []],
    ]);
  });
});
