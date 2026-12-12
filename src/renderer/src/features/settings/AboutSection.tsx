// 设置 → 关于：版本（omp-studio、omp 各一行：各自的检查更新、下载进度、重启并安装，下面是 omp 的路径；OmpSection），
// 更新日志（omp-studio、omp 各自最新一版），问题排查。两个"检查更新"各管各的。更新源和只有安装版才生效的规则见 src/main/update/instance.ts。
import { useState } from "react";
import { useT } from "../../i18n/use-t.ts";
import { GithubMark } from "../../icons.tsx";
import { useAppInfo, useUpdateState } from "../../store/index.ts";
import { describeError, reportError } from "../../ui/errors.ts";
import { Button, IconButton, Row, SectionHead } from "../../ui/controls.tsx";
import { Changelog } from "./Changelog.tsx";
import { OmpSection } from "./OmpSection.tsx";
import { TroubleshootCard } from "./TroubleshootCard.tsx";
import { updateStatusText } from "./update-status.ts";
import { useAsyncAction } from "./use-async-action.ts";
import { useInstallUpdate } from "./use-install-update.tsx";

/** 项目主页（GitHub 仓库）：标签右边的图标按钮用系统浏览器打开。 */
const repoUrl = "https://github.com/DawnJson/omp-studio";

export function AboutSection() {
  const t = useT();
  return (
    <>
      <SectionHead title={t("settings.about.versions")} />
      <OmpSection studio={<StudioUpdate />} />
      <Changelog />
      <SectionHead title={t("settings.about.troubleshoot")} />
      <TroubleshootCard />
    </>
  );
}

/** omp-studio 的版本那一行（放进 OmpSection 的版本块）。 */
function StudioUpdate() {
  const t = useT();
  const info = useAppInfo();
  const state = useUpdateState();
  const [note, setNote] = useState<string | null>(null);
  const { busy, run } = useAsyncAction((error) => setNote(describeError(t, error)));
  const installing = useInstallUpdate();

  const check = () =>
    run(async () => {
      setNote(null);
      await window.studio.checkForUpdate();
    });

  const label = (
    <span className="st-about-name">
      omp-studio
      <IconButton
        label={t("settings.about.repo")}
        testId="about-repo"
        onClick={() => void window.studio.openExternal(repoUrl).catch((error: unknown) => reportError(t, error))}
      >
        <GithubMark />
      </IconButton>
    </span>
  );

  if (info === null || state === null) return <Row label={label}>{() => null}</Row>;

  const canCheck =
    state.phase !== "downloaded" &&
    state.phase !== "downloading" &&
    state.phase !== "checking" &&
    state.phase !== "disabled";
  const downloading = state.phase === "downloading";
  const status = updateStatusText(state, t);
  // 不检查更新的原因（开发版、免安装版……）是按钮为什么灰着，放进按钮的悬停提示，不在行里另写一句（2026-10-29 审计 SET-16）
  const disabledWhy = state.phase === "disabled" ? status : undefined;

  return (
    <Row label={label} testId="about-info">
      {() => (
        <>
          {/* 版本、状态、按钮一行：放不下时状态省略（全文在悬停提示里），按钮不被挤到下一行 */}
          <span className="st-about-line">
            <span className="st-mono" data-testid="app-version">
              {info.version}
            </span>
            {disabledWhy === undefined && status !== "" && (
              <span className="st-muted st-update-status" title={status} data-testid="update-status">
                {status}
              </span>
            )}
            {state.phase === "downloaded" ? (
              <Button
                variant="primary"
                size="sm"
                loading={installing.busy}
                onClick={installing.requestInstall}
                testId="update-install"
              >
                {t("settings.about.install")}
              </Button>
            ) : (
              <Button
                size="sm"
                loading={busy || state.phase === "checking"}
                disabled={!canCheck}
                title={disabledWhy}
                onClick={() => void check()}
                testId="update-check"
              >
                {t("settings.about.check")}
              </Button>
            )}
          </span>
          {downloading && (
            <div
              className="st-update-bar"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={state.percent}
              data-testid="update-progress"
            >
              <div className="st-update-bar-fill" style={{ transform: `scaleX(${state.percent / 100})` }} />
            </div>
          )}
          {note !== null && (
            <span className="cfg-note cfg-error" role="status">
              {note}
            </span>
          )}
          {installing.dialog}
        </>
      )}
    </Row>
  );
}
