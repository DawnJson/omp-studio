// 关于 → 版本的一格，omp-studio 和 omp 共用（#39）：第一行是名称（标签）+ 版本 + 状态，以及跟着这个产品走的徽标、按钮
// （omp 的来源、"改由 omp-studio 管理"）；第二行是检查更新这类动作（omp 的"升级"跟在旁边），进度条、出错说明接在动作后面另起一行。
// 两格并排时第二行上下对齐（settings.css 的 .st-pair，subgrid）。两格只用这一个组件，排法不会再各写一套。
import type { ReactNode } from "react";
import { Row } from "../../ui/controls.tsx";

export function VersionRow({
  label,
  info,
  testId,
  head,
  actions,
}: {
  label: ReactNode;
  info?: ReactNode | undefined;
  testId?: string | undefined;
  /** 第一行标签后面：版本、状态、徽标。 */
  head?: ReactNode;
  /** 第二行：按钮，以及整行宽的进度条、说明。 */
  actions?: ReactNode;
}) {
  return (
    <Row label={label} info={info} testId={testId}>
      {() => (
        <>
          <span className="st-version-head">{head}</span>
          <span className="st-version-actions">{actions}</span>
        </>
      )}
    </Row>
  );
}
