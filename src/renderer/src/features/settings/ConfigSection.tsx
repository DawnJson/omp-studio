// omp 设置的展示：各节页面上的常用项（小标题 + 格子）、"高级"（页内目录 + 选中大类的全部项平铺）、搜索结果（格子，同各节页面）。
// 高级：左侧目录 = 大类（带个数）+ 当前大类的小节（shared/ui/config-sections.ts）；右侧是选中大类的项，没有折叠，小节做小标题。
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { OmpConfigItem } from "../../../../shared/ipc.ts";
import { useLocale, useT } from "../../i18n/use-t.ts";
import { SectionHead } from "../../ui/controls.tsx";
import { Reveal } from "../../ui/Reveal.tsx";
import { createStore, useStoreValue } from "../../store/create-store.ts";
import { placeConfigItems } from "../../../../shared/ui/config-sections.ts";
import { Cells, Group, Groups } from "./Cells.tsx";
import { fitsCell } from "./ConfigControls.tsx";
import { ConfigRow } from "./ConfigRow.tsx";
import { advancedCategories, categoryTitle, commonBlocks, sectionTitle, type CommonBlockId } from "./config-meta.ts";

/**
 * 一组设置的格子（spec §4.19 格子排法，Cells.tsx）。
 * 各节页面上：控件窄的在前，文本框、标签输入、JSON 排在后面（它们占两列以上）；
 * `allCells`（高级页）：保持 omp 的顺序。
 */
function ConfigGrid({ items, allCells = false }: { items: readonly OmpConfigItem[]; allCells?: boolean }) {
  const ordered = allCells ? items : [...items.filter(fitsCell), ...items.filter((item) => !fitsCell(item))];
  if (ordered.length === 0) return null;
  return (
    <Cells>
      {ordered.map((item) => (
        <ConfigRow key={item.key} item={item} />
      ))}
    </Cells>
  );
}

/** 页面标题已经说明的小块不再写小标题（Subagent 页只有这一块，目标块只有一行）。 */
function hasBlockTitle(id: CommonBlockId): id is Exclude<CommonBlockId, "subagents" | "goal"> {
  return id !== "subagents" && id !== "goal";
}

const noLeads: Partial<Record<CommonBlockId, ReactNode>> = {};

/**
 * 一节页面上的常用项：按小块排（config-meta 的 commonBlocks），每块一个小标题 + ConfigGrid。
 * `leads`：页面自己的内容，整宽放在那一块的最前面（模型页的角色表）；常用项还没读到时也显示。
 */
export function CommonConfig({
  items,
  leads = noLeads,
}: {
  items: readonly OmpConfigItem[];
  leads?: Partial<Record<CommonBlockId, ReactNode>>;
}) {
  const t = useT();
  return (
    <Groups>
      {commonBlocks(items, Object.keys(leads) as CommonBlockId[]).map((block) => {
        const lead = block.id === "" ? undefined : leads[block.id];
        return (
          <Group key={block.id} packable={lead === undefined}>
            {block.id !== "" && hasBlockTitle(block.id) && <SectionHead title={t(`settings.block.${block.id}`)} />}
            {lead}
            <ConfigGrid items={block.items} />
          </Group>
        );
      })}
    </Groups>
  );
}

// 目录选中的大类和小节记在模块里（不随 AdvancedConfig 卸载）：换节再回来保持原样。
const pickedStore = createStore<{ category: string | null; section: string | null }>({ category: null, section: null });

const anchorId = (category: string, section: string) => `cfg-sub-${category}-${section === "" ? "other" : section}`;

/** 高级：左侧目录 + 选中大类的全部行（按小节分段）。 */
export function AdvancedConfig({ items }: { items: readonly OmpConfigItem[] }) {
  const t = useT();
  const locale = useLocale();
  const categories = useMemo(() => advancedCategories(items), [items]);
  const picked = useStoreValue(pickedStore, (state) => state);
  const current = categories.find((category) => category.category === picked.category) ?? categories[0];
  // 目录跟着滚动：滚到哪个小组，目录就选中哪个（2026-10-29 审计 SET-05：原来只记最后点的那个）。
  const [spied, setSpied] = useState<string | null>(null);
  const rowsRef = useRef<HTMLDivElement>(null);
  const clickedRef = useRef(false);
  const sectionKey = current === undefined ? "" : current.category;
  useEffect(() => {
    const rows = rowsRef.current;
    const root = rows?.closest<HTMLElement>(".settings-scroll");
    // 用户自己滚动的信号在宿主上听：覆盖式滚动条（OverlayScrollbar）是滚动区的兄弟，拖滑块、点轨道的按下到不了滚动区（PR #40 评论）。
    const host = root?.parentElement;
    if (rows === null || rows === undefined || root === null || root === undefined || !host) return;
    const sections = [...rows.querySelectorAll<HTMLElement>(".st-adv-sub")];
    const first = sections[0];
    if (first === undefined) return;
    const margin = Number.parseFloat(getComputedStyle(first).scrollMarginTop) || 0;
    let frame = 0;
    const update = () => {
      frame = 0;
      const top = root.getBoundingClientRect().top + margin + 1;
      const atBottom = root.scrollTop + root.clientHeight >= root.scrollHeight - 1;
      // 滚到底时最后几个小组顶不到目录的高度：没点过目录就选最后一个看得见的小组
      const reached = sections.filter((section) => section.getBoundingClientRect().top <= top);
      const hit =
        atBottom && !clickedRef.current
          ? sections.findLast((section) => section.getBoundingClientRect().top < root.getBoundingClientRect().bottom)
          : reached.at(-1);
      setSpied((hit ?? first).dataset["section"] ?? "");
    };
    const onScroll = () => {
      if (frame === 0) frame = requestAnimationFrame(update);
    };
    // 点了目录之后的那次滚动按点的算；用户自己再滚就重新跟着滚动走
    const release = () => {
      clickedRef.current = false;
    };
    update();
    root.addEventListener("scroll", onScroll, { passive: true });
    host.addEventListener("wheel", release, { passive: true, capture: true });
    host.addEventListener("pointerdown", release, true);
    host.addEventListener("keydown", release, true);
    return () => {
      cancelAnimationFrame(frame);
      root.removeEventListener("scroll", onScroll);
      host.removeEventListener("wheel", release, true);
      host.removeEventListener("pointerdown", release, true);
      host.removeEventListener("keydown", release, true);
    };
  }, [sectionKey]);
  if (current === undefined) return null;
  const activeSection = spied ?? picked.section ?? current.sections[0]?.section ?? "";
  const title = (section: string) =>
    section === "" ? t("settings.cfg.other") : sectionTitle(locale, current.category, section);

  return (
    <div className="st-adv">
      <nav className="st-toc" aria-label={t("settings.advanced.toc")} data-testid="advanced-toc">
        {categories.map((category) => {
          const open = category.category === current.category;
          return (
            <div key={category.category} className="st-toc-block">
              <button
                type="button"
                className="st-toc-group"
                aria-current={open ? "true" : undefined}
                onClick={(event) => {
                  pickedStore.set({ category: category.category, section: null });
                  event.currentTarget.closest(".settings-scroll")?.scrollTo({ top: 0 });
                }}
                data-testid={`advanced-toc-${category.category}`}
              >
                {categoryTitle(locale, category.category)}
                <span className="ui-count">{category.count}</span>
              </button>
              <Reveal open={open}>
                {category.sections.map(({ section }) => (
                  <button
                    key={section}
                    type="button"
                    className="st-toc-item"
                    aria-current={section === activeSection ? "true" : undefined}
                    onClick={() => {
                      clickedRef.current = true;
                      setSpied(section);
                      pickedStore.set({ category: category.category, section });
                      document.getElementById(anchorId(category.category, section))?.scrollIntoView({ block: "start" });
                    }}
                    data-testid={`advanced-toc-${category.category}-${section || "other"}`}
                  >
                    {title(section)}
                  </button>
                ))}
              </Reveal>
            </div>
          );
        })}
      </nav>
      <div className="st-adv-rows st-groups" ref={rowsRef} data-testid={`cfg-advanced-${current.category}`}>
        {current.sections.map(({ section, items: bucket, modified }) => (
          <Group
            key={section}
            id={anchorId(current.category, section)}
            className="st-adv-sub"
            data-section={section}
            data-testid={`cfg-group-${current.category}-${section || "other"}`}
          >
            <SectionHead
              title={title(section)}
              count={modified > 0 ? t("settings.cfg.modifiedCount", { count: modified }) : undefined}
            />
            <ConfigGrid items={bucket} allCells />
          </Group>
        ))}
      </div>
    </div>
  );
}

/** 搜索结果：按大类分段，全部展开（匹配的项数通常不多）；排法同各节页面的格子，同一项在页面上和搜索里一个样子。 */
export function ConfigResults({ items, query }: { items: readonly OmpConfigItem[]; query: string }) {
  const locale = useLocale();
  return (
    <Groups>
      {[...placeConfigItems(items)].map(([category, sections]) => {
        const inCategory = [...sections.values()].flat();
        return (
          <Group key={category} data-testid={`cfg-result-${category}`}>
            <SectionHead title={categoryTitle(locale, category)} count={inCategory.length} />
            <Cells>
              {inCategory.map((item) => (
                <ConfigRow key={item.key} item={item} query={query} />
              ))}
            </Cells>
          </Group>
        );
      })}
    </Groups>
  );
}
