// 点发送键左边的费用弹出的用量对话框（ui/Dialog lg，居中，盖一层遮罩；高度跟内容走，没有额度账号时下面不留空）：标题"用量与额度"，标题行右边依次是
// "同步中…"（额度或热力图在读时）、"N 分钟前更新"（omp 取得额度的时间，omp 有约 5 分钟缓存，可能比打开对话框早）、↻ 和 ×，三者和标题首行竖直居中；下面一页内容，没有页签：
// 先是汇总条（最紧的额度、过去一年、最近 30 天、最忙的一天），再是各订阅账号的额度（当前 provider 排最前，每个账号一张卡，没用过的账号也画整张卡，每个窗口一格；
// 套餐、Daybreak、重置券徽章，这个任务正在用的账号挂"使用中"；取不到用量的账号一行说明），
// 最后是最近一年的每日用量热力图（不带小标题），格子按花费着色，悬停给金额和请求数，点一格只看那天；
// 热力图下面是按模型的花费（时段默认今天，花费多的在前）。
// 放不下时只有中间的账号额度自己滚（OverlayScrollbar），汇总条、热力图和按模型一节不动（2026-11-10 仓库所有者定）；读取失败的提示钉在滚动区上面。
// 数据在 usage-store（omp usage --json / stats.db）：打开时额度读 omp 的缓存，热力图还没有数据时才读；点 ↻ 先让 omp 清掉额度缓存（omp usage invalidate）再重读，热力图也重读。
import { useEffect, useRef, useState } from "react";
import type { TFunction } from "../../../../shared/i18n/index.ts";
import { periodRange, type UsagePeriod } from "../../../../shared/ui/usage-models.ts";
import { quotaFetchedAt } from "../../../../shared/ui/usage-summary.ts";
import { Restart } from "../../icons.tsx";
import { useT } from "../../i18n/use-t.ts";
import { Button, IconButton, Notice } from "../../ui/controls.tsx";
import { Dialog } from "../../ui/Dialog.tsx";
import { OverlayScrollbar } from "../../ui/OverlayScrollbar.tsx";
import { explainError } from "../../ui/errors.ts";
import { useOpenKey, usePresence } from "../../ui/presence.ts";
import { useNow } from "../conversation/use-now.ts";
import { loadHeatmap, loadQuota, useUsageHeatmap, useUsageQuota } from "./usage-store.ts";
import { HeatmapView, ModelUsageView, QuotaBlock, SummaryStrip, UnavailableRow } from "./usage-views.tsx";

/** "7 秒前更新"：额度最近一次读成功距今多久。 */
function updatedText(t: TFunction, at: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - at) / 1000));
  if (seconds < 5) return t("usage.updated.now");
  if (seconds < 60) return t("usage.updated.seconds", { n: seconds });
  if (seconds < 3600) return t("usage.updated.minutes", { n: Math.floor(seconds / 60) });
  return t("usage.updated.hours", { n: Math.floor(seconds / 3600) });
}

/** 每秒刷新的只有这一小段文字（叶子组件），对话框其余部分不跟着重渲染。 */
function UpdatedText({ at }: { at: number }) {
  const t = useT();
  const now = useNow(true);
  return <span data-testid="usage-checked">{updatedText(t, at, now)}</span>;
}

function Summary() {
  const quota = useUsageQuota();
  const heatmap = useUsageHeatmap();
  const database = heatmap.data?.hasDatabase ? heatmap.data : null;
  if (quota.data === null && database === null) return null;
  return (
    <section className="qm-panel">
      <SummaryStrip quota={quota.data} heatmap={database} />
    </section>
  );
}

/** 热力图 + 按模型一节：时段默认"今天"（所有者定，2026-12-05），点热力图某天就只看那天；打开对话框（重新挂载）时回到默认。 */
function DailyUsage() {
  const t = useT();
  const heatmap = useUsageHeatmap();
  const [period, setPeriod] = useState<UsagePeriod>("today");
  const [day, setDay] = useState<string | null>(null);
  const data = heatmap.data?.hasDatabase ? heatmap.data : null;
  // 7 天 / 30 天时热力图上范围外的格子变淡；今天、一年、点了某天时不变淡（今天只有一格亮，整张图就灰了）。
  const dim =
    data !== null && day === null && (period === "week" || period === "month") ? periodRange(data, period) : null;
  return (
    <>
      <section className="qm-panel" data-testid="heatmap-section">
        {heatmap.error !== null && (
          <Notice
            tone="error"
            testId="usage-heatmap-error"
            action={
              <Button size="sm" disabled={heatmap.busy} onClick={() => void loadHeatmap()}>
                {t("common.retry")}
              </Button>
            }
          >
            {t("usage.heatmap.failed", { message: explainError(t, heatmap.error) })}
          </Notice>
        )}
        {data !== null && (
          <HeatmapView
            heatmap={data}
            selected={day}
            dim={dim}
            onSelectDay={(date) => setDay((current) => (current === date ? null : date))}
          />
        )}
        {heatmap.data && !heatmap.data.hasDatabase && !heatmap.busy && (
          <p className="ctx-note">{t("usage.heatmap.noDatabase")}</p>
        )}
      </section>
      {data !== null && (
        <ModelUsageView
          heatmap={data}
          period={period}
          day={day}
          onPeriod={(next) => {
            setPeriod(next);
            setDay(null);
          }}
          onClearDay={() => setDay(null)}
        />
      )}
    </>
  );
}

function Quota({
  provider,
  credentialPins,
}: {
  provider: string | null;
  credentialPins: Readonly<Record<string, string>>;
}) {
  const t = useT();
  const quota = useUsageQuota();
  const scroller = useRef<HTMLDivElement>(null);
  const accounts = [...(quota.data?.accounts ?? [])].sort(
    (a, b) => Number(b.provider === provider) - Number(a.provider === provider),
  );
  const unavailable = quota.data?.unavailable ?? [];
  return (
    <section className="qm-panel qm-quota" data-testid="quota-section">
      {quota.error !== null && (
        <Notice
          tone="error"
          testId="usage-quota-error"
          action={
            <Button size="sm" disabled={quota.busy} onClick={() => void loadQuota(true)}>
              {t("common.retry")}
            </Button>
          }
        >
          {t("usage.quota.failed", { message: explainError(t, quota.error) })}
        </Notice>
      )}
      {quota.data === null && quota.busy && <p className="ctx-note">{t("usage.loading")}</p>}
      {quota.data !== null && accounts.length === 0 && (
        <p className="ctx-note" data-testid="usage-quota-empty">
          {t("usage.quota.empty")}
        </p>
      )}
      {accounts.length + unavailable.length > 0 && (
        <div className="qm-quota-host">
          {/* 可滚动区能用键盘滚：tabIndex 0 + 读屏名 */}
          <div
            ref={scroller}
            className="qm-quota-scroll"
            tabIndex={0}
            role="region"
            aria-label={t("usage.quota.accounts")}
            data-testid="quota-scroll"
          >
            <div className="qm-quota-list">
              {accounts.map((account) => (
                <QuotaBlock
                  key={`${account.provider}/${account.account ?? ""}`}
                  account={account}
                  inUse={account.identityHash !== null && credentialPins[account.provider] === account.identityHash}
                />
              ))}
              {unavailable.map((item) => (
                <UnavailableRow key={`${item.provider}/${item.label}`} item={item} />
              ))}
            </div>
          </div>
          <OverlayScrollbar target={scroller} />
        </div>
      )}
    </section>
  );
}

/** 对话框本体：打开（挂载）时读一次数据；退出动画由 Dialog 放，放完由外层卸载。 */
function UsageDialogBody({
  provider,
  credentialPins,
  open,
  onClose,
}: {
  provider: string | null;
  credentialPins: Readonly<Record<string, string>>;
  open: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const heatmap = useUsageHeatmap();
  const quota = useUsageQuota();
  useEffect(() => {
    void loadQuota();
    if (heatmap.data === null && !heatmap.busy) void loadHeatmap();
    // 只在打开（挂载）时读一次。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const fetchedAt = quotaFetchedAt(quota.data?.accounts ?? []) ?? quota.at;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      className="usage-dialog"
      testId="usage-dialog"
      title={t("composer.usage.overview")}
      headAction={
        <>
          {(quota.busy || heatmap.busy || fetchedAt !== null) && (
            <span className="usage-updated">
              {(quota.busy || heatmap.busy) && <span data-testid="usage-syncing">{t("usage.heatmap.syncing")}</span>}
              {fetchedAt !== null && <UpdatedText at={fetchedAt} />}
            </span>
          )}
          <IconButton
            label={t("usage.refresh")}
            tip={t("usage.refresh")}
            disabled={quota.busy || heatmap.busy}
            testId="usage-refresh"
            onClick={() => {
              void loadQuota(true);
              void loadHeatmap();
            }}
          >
            <Restart size={14} />
          </IconButton>
        </>
      }
    >
      <div className="qm">
        <Summary />
        <Quota provider={provider} credentialPins={credentialPins} />
        <DailyUsage />
      </div>
    </Dialog>
  );
}

/** provider：当前模型的 provider（草稿里是默认模型的），它的账号排在最前；credentialPins：任务在用的账号（TaskState.credentialPins）。 */
export function UsageDialog(props: {
  provider: string | null;
  credentialPins: Readonly<Record<string, string>>;
  open: boolean;
  onClose: () => void;
}) {
  const presence = usePresence(props.open);
  const key = useOpenKey(props.open);
  if (!presence.mounted) return null;
  return <UsageDialogBody key={key} {...props} />;
}
