// 设置 → 关于 → 版本：omp-studio 一格（由 AboutSection 传进来）、omp 一格，下面是 omp 的路径，
// 以及对应来源的更新方式（spec §4.19、§4.21）。两格并排，排法都是 VersionRow（第一行版本和状态，第二行按钮），路径等整行排在下面。
//   自管：检查更新（omp-studio 自己请求构建服务）、加入用户 PATH；
//   用户自装（拒绝了接管）：升级 = 对它执行 omp update；
//   别人管理（如 Tern）：提示去管理者那里更新；
//   后两种都能改由 omp-studio 管理（确认后后台下载，和首次同意接管一样放到用户 PATH 最前）。
import { describeError, explainError } from "../../ui/errors.ts";
import { useState, type ReactNode } from "react";
import type { TFunction } from "../../../../shared/i18n/index.ts";
import type { OmpSource, OmpStatus, OmpUpgradeResult } from "../../../../shared/ipc.ts";
import { MIN_OMP_VERSION } from "../../../../shared/omp-version.ts";
import { useT } from "../../i18n/use-t.ts";
import { useAppInfo, useOmpStatus } from "../../store/index.ts";
import { Badge, Button, Notice, Row } from "../../ui/controls.tsx";
import { ConfirmDialog } from "../../ui/Dialog.tsx";
import { VersionRow } from "./VersionRow.tsx";

type Ready = Extract<OmpStatus, { state: "ready" }>;

function sourceLabel(source: OmpSource, t: TFunction): string {
  switch (source.kind) {
    case "managed_by_other":
      return t("omp.source.other", { name: source.managerName });
    case "studio_managed":
      return t("omp.source.studio");
    case "user_installed":
      return t("omp.source.user");
  }
}

/** 输出的最后 3 行（spec §4.21）。 */
function tail(output: string): string {
  return output
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "")
    .slice(-3)
    .join("\n");
}

export function OmpSection({ studio }: { studio: ReactNode }) {
  const t = useT();
  const status = useOmpStatus();
  const platform = useAppInfo()?.platform;
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState<"check" | "upgrade" | "path" | "takeover" | null>(null);
  const [upgrade, setUpgrade] = useState<OmpUpgradeResult | null>(null);
  const [confirmTakeover, setConfirmTakeover] = useState(false);
  /** 上一次手动检查的结果（没有新版本时）：和 omp-studio 那一格一样写在版本后面；存版本号不存文字，切语言跟着变。 */
  const [checked, setChecked] = useState<{ installedVersion: string | null } | null>(null);

  if (status?.state !== "ready")
    return (
      <div className="st-cells st-pair">
        {studio}
        <VersionRow label={t("settings.about.omp")} head={<span className="st-muted">{t("omp.finding")}</span>} />
      </div>
    );
  const ready: Ready = status;

  const run = async (kind: "check" | "upgrade" | "path" | "takeover", job: () => Promise<void>) => {
    setBusy(kind);
    setNote(null);
    setChecked(null);
    try {
      await job();
    } catch (error) {
      const message = describeError(t, error);
      setNote({
        text:
          kind === "check"
            ? t("omp.checkFailed", { message })
            : kind === "path"
              ? t("omp.addPath.failed", { message })
              : explainError(t, error),
        error: true,
      });
    } finally {
      setBusy(null);
    }
  };

  const checkUpdate = () =>
    run("check", async () => {
      const { installedVersion, availableVersion } = await window.studio.checkOmpUpdate();
      // 有新版本时不写：那一句（omp-available）常驻显示在同一个位置。
      if (!availableVersion) setChecked({ installedVersion });
    });
  const upgradeOmp = () =>
    run("upgrade", async () => {
      setUpgrade(await window.studio.upgradePathOmp());
    });

  const source = ready.source;
  return (
    <>
      {ready.belowMinimum && (
        <Notice tone="error">{t("omp.outdated", { current: ready.version, min: MIN_OMP_VERSION })}</Notice>
      )}
      <div className="st-cells st-pair">
        {studio}
        <VersionRow
          label={t("settings.about.omp")}
          testId="omp-info"
          info={
            source.kind === "studio_managed"
              ? undefined
              : source.kind === "managed_by_other"
                ? `${t("omp.updateByManager", { name: source.managerName })} ${t("omp.autoUpdate.noteOther")}`
                : t("omp.autoUpdate.noteOther")
          }
          head={
            <>
              <span className="st-mono" data-testid="omp-version">
                {ready.version}
              </span>
              <Badge testId="omp-source">{sourceLabel(source, t)}</Badge>
              {ready.availableVersion ? (
                <span data-testid="omp-available">{t("omp.newVersion", { version: ready.availableVersion })}</span>
              ) : (
                checked !== null && (
                  <span className="st-muted" data-testid="omp-update-status">
                    {checked.installedVersion
                      ? t("omp.updatedTo", { version: checked.installedVersion })
                      : t("omp.upToDate")}
                  </span>
                )
              )}
              {source.kind !== "studio_managed" && (
                <Button
                  size="sm"
                  loading={busy === "takeover"}
                  disabled={busy !== null}
                  onClick={() => setConfirmTakeover(true)}
                  testId="omp-take-over"
                >
                  {t("omp.takeover.switch")}
                </Button>
              )}
            </>
          }
          actions={
            <>
              <Button
                size="sm"
                loading={busy === "check"}
                disabled={busy !== null}
                onClick={() => void checkUpdate()}
                testId="omp-check-update"
              >
                {t("omp.checkUpdate")}
              </Button>
              {source.kind === "user_installed" && (
                <Button
                  size="sm"
                  loading={busy === "upgrade"}
                  disabled={busy !== null}
                  onClick={() => void upgradeOmp()}
                  testId="omp-upgrade"
                >
                  {busy === "upgrade" ? t("omp.upgrading") : t("omp.upgrade")}
                </Button>
              )}
            </>
          }
        />
      </div>
      <div className="st-rows">
        <Row label={t("omp.path")}>
          {() => (
            <span className="st-mono st-path" title={ready.path} data-testid="omp-path">
              {ready.path}
            </span>
          )}
        </Row>
        {/* 只有 Windows 有"用户 PATH"可改（主进程 userPath 在 mac / Linux 上为 null），别处按钮点了只会报错，所以不显示。 */}
        {source.kind === "studio_managed" && !source.onUserPath && platform === "win32" && (
          <Row label={t("omp.addPath")} info={t("omp.addPath.note")}>
            {() => (
              <Button
                size="sm"
                loading={busy === "path"}
                disabled={busy !== null}
                onClick={() => void run("path", () => window.studio.addManagedOmpToPath())}
                testId="omp-add-path"
              >
                {t("omp.addPath.yes")}
              </Button>
            )}
          </Row>
        )}
      </div>
      {(note !== null || upgrade !== null) && (
        <div className="st-result" role="status">
          {note && <div className={note.error ? "st-error-text" : undefined}>{note.text}</div>}
          {upgrade && (
            <>
              <div className={upgrade.exitCode === 0 ? undefined : "st-error-text"}>
                {upgrade.exitCode === 0
                  ? t("omp.upgradeDone")
                  : t("omp.upgradeFailed", { code: upgrade.exitCode ?? "?" })}
              </div>
              <pre className="st-mono st-output">{tail(upgrade.output)}</pre>
            </>
          )}
        </div>
      )}
      {confirmTakeover && source.kind !== "studio_managed" && (
        <ConfirmDialog
          testId="omp-take-over-confirm"
          title={t("omp.takeover.confirmTitle")}
          body={
            source.kind === "managed_by_other"
              ? t(platform === "win32" ? "omp.takeover.otherBody" : "omp.takeover.otherBodyStudioOnly", {
                  name: source.managerName,
                })
              : t(platform === "win32" ? "omp.takeover.exeBody" : "omp.takeover.exeBodyStudioOnly")
          }
          confirmLabel={t("omp.takeover.yes")}
          onConfirm={() => {
            setConfirmTakeover(false);
            void run("takeover", () => window.studio.takeOverOmp());
          }}
          onCancel={() => setConfirmTakeover(false)}
        />
      )}
    </>
  );
}
