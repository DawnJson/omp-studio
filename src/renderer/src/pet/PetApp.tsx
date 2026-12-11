// 宠物窗口的页面（docs/design/spec/4.32-pet.md）：宠物的位置由主进程给（PetLayout，平时在底部正中），气泡 / 属性卡 / 升级提示在它上方，
// 宠物贴近屏幕上边时放到下方。
// 透明的地方鼠标穿透：指针在带 data-pet-hit 的元素上时告诉主进程接住鼠标（setInteractive）。
// 宠物身上：按下拖动（主进程跟着光标挪窗口），没挪动就算单击 = 摸一下；双击打开 studio；右键弹系统菜单。
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import { createT } from "../../../shared/i18n/index.ts";
import { maxLevel } from "../../../shared/pet/growth.ts";
import {
  PET_NAME_MAX_CHARS,
  rarityInfo,
  stages,
  statNames,
  type Branch,
  type PetGaze,
  type PetLayout,
  type PetReaction,
  type PetView,
  type Stage,
} from "../../../shared/pet/model.ts";
import { Button } from "../ui/controls.tsx";
import { headRatio, PetSprite, usePetHitBox, type PetFace } from "./PetSprite.tsx";

/** 按下后挪动超过这么多像素就算拖动，不算单击。 */
const DRAG_THRESHOLD = 4;

/** 成就时撒的彩纸：从宠物头顶往两边抛起再落下（pet.css 的 pet-confetti）。 */
const CONFETTI = [
  { dx: -44, dy: -30, delay: 0, color: "#ff5c8a" },
  { dx: -30, dy: -52, delay: 0.1, color: "#ffd23f" },
  { dx: -16, dy: -40, delay: 0.05, color: "#6ec6ff" },
  { dx: -4, dy: -60, delay: 0.15, color: "#5fb760" },
  { dx: 8, dy: -46, delay: 0, color: "#a855f7" },
  { dx: 20, dy: -56, delay: 0.12, color: "#ff9f1a" },
  { dx: 34, dy: -38, delay: 0.06, color: "#ff5c8a" },
  { dx: 46, dy: -48, delay: 0.18, color: "#6ec6ff" },
] as const;

/** 单击等这么久看是不是双击（双击不摸）。 */
const CLICK_DELAY_MS = 260;
/** 被摸后眼睛笑成 ^ ^ 多久。 */
const HAPPY_MS = 1000;
/** 进化动画多长（同 pet.css 的 pet-evolve-*）。 */
const EVOLVE_MS = 2400;

/** 气泡停留：基础 5 秒，每个字多 60ms，最多 12 秒。 */
const bubbleMs = (text: string) => Math.min(12_000, 5000 + text.length * 60);

function applyPage(view: PetView): void {
  const root = document.documentElement;
  if (view.theme === null) delete root.dataset["theme"];
  else root.dataset["theme"] = view.theme;
  if (view.reduceMotion) root.dataset["motion"] = "reduced";
  else delete root.dataset["motion"];
  root.lang = view.locale;
}

/** 告诉主进程指针在不在可点的东西上；只在变化时发。 */
function useHitTracking(dragging: () => boolean): void {
  useEffect(() => {
    let interactive = false;
    const set = (next: boolean) => {
      if (next === interactive || dragging()) return;
      interactive = next;
      window.pet.setInteractive(next);
    };
    const onMove = (event: MouseEvent) =>
      set(event.target instanceof Element && event.target.closest("[data-pet-hit]") !== null);
    const onLeave = () => set(false);
    document.addEventListener("mousemove", onMove);
    document.documentElement.addEventListener("mouseleave", onLeave);
    return () => {
      document.removeEventListener("mousemove", onMove);
      document.documentElement.removeEventListener("mouseleave", onLeave);
    };
  }, [dragging]);
}

/** 气泡离窗口左右边的最小距离（同 pet.css 的 --space-2）。 */
const BUBBLE_MARGIN = 8;

/** 气泡：尽量以宠物为中心，靠窗口边时夹回窗口里，尾巴始终对着宠物中心。 */
function Bubble({
  text,
  stage,
  layout,
  onClose,
}: {
  text: string;
  stage: RefObject<HTMLDivElement | null>;
  layout: PetLayout;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const bubble = ref.current;
    const pet = stage.current;
    if (bubble === null || pet === null) return;
    const center = pet.offsetLeft + pet.offsetWidth / 2;
    const width = bubble.offsetWidth;
    const left = Math.min(Math.max(center - width / 2, BUBBLE_MARGIN), window.innerWidth - BUBBLE_MARGIN - width);
    bubble.style.left = `${left}px`;
    bubble.style.setProperty("--tail-x", `${center - left}px`);
  }, [text, stage, layout]);
  return (
    <div ref={ref} className="pet-bubble" data-pet-hit role="status" onClick={onClose} data-testid="pet-bubble">
      {text}
    </div>
  );
}

function Card({ view, onClose }: { view: PetView; onClose: () => void }) {
  const t = createT(view.locale);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [invalid, setInvalid] = useState(false);
  const { bones, soul } = view;
  const stopEditing = () => {
    setEditing(false);
    setInvalid(false);
    window.pet.setEditing(false);
  };
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") stopEditing();
    if (event.key !== "Enter") return;
    const name = draft.trim();
    if (name === "" || name.length > PET_NAME_MAX_CHARS) {
      setInvalid(true);
      return;
    }
    void window.pet.rename(name).then(stopEditing, () => setInvalid(true));
  };
  const xpShare = view.levelXpNeeded === 0 ? 1 : view.levelXp / view.levelXpNeeded;
  return (
    <section className="pet-card" data-pet-hit data-testid="pet-card">
      <header className="pet-card-head">
        {editing ? (
          <input
            className="pet-card-name-input"
            value={draft}
            maxLength={PET_NAME_MAX_CHARS}
            autoFocus
            aria-invalid={invalid}
            aria-label={t("pet.rename")}
            title={invalid ? t("pet.renameInvalid") : undefined}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKey}
            onBlur={stopEditing}
            data-testid="pet-rename-input"
          />
        ) : (
          <button
            type="button"
            className="pet-card-name"
            title={t("pet.rename")}
            onClick={() => {
              setDraft(soul?.name ?? "");
              setEditing(true);
              window.pet.setEditing(true);
            }}
            data-testid="pet-name"
          >
            {view.level >= maxLevel && (
              <span className="pet-card-max" aria-hidden="true">
                ★{" "}
              </span>
            )}
            {soul?.name ?? t("pet.hatching")}
          </button>
        )}
        <span className="pet-card-meta">
          <span data-rarity={bones.rarity}>
            {"★".repeat(rarityInfo[bones.rarity].stars)} {t(`pet.rarity.${bones.rarity}`)}
          </span>
          <span>{t(`pet.species.${bones.species}`)}</span>
          {bones.shiny && <span className="pet-card-shiny">{t("pet.shiny")}</span>}
        </span>
        <button
          type="button"
          className="pet-card-close"
          aria-label={t("common.close")}
          onClick={onClose}
          data-testid="pet-card-close"
        >
          ×
        </button>
      </header>
      <div className="pet-card-level">
        <span>
          {[t(`pet.stage.${view.stage}`), ...(view.branch === null ? [] : [t(`pet.branch.${view.branch}`)])].join(
            " · ",
          )}{" "}
          · {t("pet.level", { level: view.level })}
        </span>
        <span className="pet-bar" role="progressbar" aria-valuenow={Math.round(xpShare * 100)} data-testid="pet-xp">
          <span className="pet-bar-fill" style={{ width: `${xpShare * 100}%` }} />
        </span>
      </div>
      <div className="pet-card-together" data-testid="pet-together">
        {[
          t("pet.together", { days: view.days }),
          ...(view.streak > 1 ? [t("pet.streak", { streak: view.streak })] : []),
        ].join(" · ")}
      </div>
      <dl className="pet-card-stats">
        {statNames.map((name) => {
          const value = view.stats[name];
          const grown = view.growth[name];
          return (
            <div key={name} className="pet-stat">
              <dt>{t(`pet.stat.${name}`)}</dt>
              <dd>
                <span className="pet-bar">
                  <span className="pet-bar-fill" style={{ width: `${value - Math.min(grown, value)}%` }} />
                  <span className="pet-bar-grown" style={{ width: `${Math.min(grown, value)}%` }} />
                </span>
                <span className="pet-stat-value">{value}</span>
              </dd>
            </div>
          );
        })}
      </dl>
      {soul !== null && soul.personality !== "" && <p className="pet-card-personality">{soul.personality}</p>}
    </section>
  );
}

/**
 * 重新孵化的确认框：和 studio 的 ConfirmDialog 同一套样式（ui-dialog 的标题、说明、页脚，取消在前、danger-solid 在后），
 * 放在宠物窗口里属性卡的位置，不用系统对话框。打开时窗口临时可聚焦，焦点落在确认框本身（右键是鼠标操作，
 * 不在按钮上画焦点环；同 Dialog 没有 data-autofocus 时），Tab 进到按钮，Esc 取消。
 */
function RehatchConfirm({ view, onClose }: { view: PetView; onClose: () => void }) {
  const t = createT(view.locale);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    window.pet.setEditing(true);
    ref.current?.focus();
    return () => window.pet.setEditing(false);
  }, []);
  return (
    <section
      ref={ref}
      tabIndex={-1}
      className="ui-dialog pet-confirm"
      role="alertdialog"
      aria-labelledby="pet-confirm-title"
      aria-describedby="pet-confirm-desc"
      data-pet-hit
      data-testid="pet-rehatch-confirm"
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
    >
      <header className="ui-dialog-head">
        <div>
          <h2 id="pet-confirm-title" className="ui-dialog-title">
            {t("pet.rehatch.title")}
          </h2>
          <p id="pet-confirm-desc" className="ui-dialog-desc">
            {t("pet.rehatch.body")}
          </p>
        </div>
      </header>
      <footer className="ui-dialog-foot">
        <Button onClick={onClose} testId="pet-rehatch-cancel">
          {t("pet.rehatch.cancel")}
        </Button>
        <Button
          variant="danger-solid"
          onClick={() => {
            onClose();
            window.pet.rehatch();
          }}
          testId="pet-rehatch-confirm-button"
        >
          {t("pet.rehatch.confirm")}
        </Button>
      </footer>
    </section>
  );
}

interface PetAppProps {
  initial: PetView;
  initialLayout: PetLayout;
  /** 订阅主进程推来的动作（main.tsx 先攒着页面加载期间到的那些，订阅时补发）。 */
  subscribeReactions: (listener: (reaction: PetReaction) => void) => () => void;
}

export function PetApp({ initial, initialLayout, subscribeReactions }: PetAppProps) {
  const [view, setView] = useState(initial);
  const [layout, setLayout] = useState(initialLayout);
  const [gaze, setGaze] = useState<PetGaze>({ x: 0, y: 0 });
  const [happy, setHappy] = useState(0);
  const [dragged, setDragged] = useState(false);
  const [evolvingFrom, setEvolvingFrom] = useState<{ stage: Stage; branch: Branch | null } | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [bubble, setBubble] = useState<{ text: string; key: number } | null>(null);
  const [badge, setBadge] = useState<{ text: string; key: number } | null>(null);
  const [hearts, setHearts] = useState(0);
  const [confetti, setConfetti] = useState(0);
  const [cardOpen, setCardOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const dragRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const clickTimer = useRef<number | undefined>(undefined);
  const localeRef = useRef(initial.locale);
  localeRef.current = view.locale;
  const dragging = useRef(() => dragRef.current !== null).current;
  useHitTracking(dragging);
  const shown = useRef(initial);
  const evolveTimer = useRef<number | undefined>(undefined);

  // 同一只画成了后面的阶段：播一次进化动画（重新孵化换了一只、回到蛋、外观固定在小阶段时不算；减少动效时不播）。
  // 计时器不随 view 的下一次更新清掉（动画途中经验还在涨），只在卸载时清。
  useEffect(() => {
    const before = shown.current;
    shown.current = view;
    if (
      view.reduceMotion ||
      before.bones.species !== view.bones.species ||
      stages.indexOf(view.look) <= stages.indexOf(before.look)
    )
      return;
    setEvolvingFrom({ stage: before.look, branch: before.branch });
    window.clearTimeout(evolveTimer.current);
    evolveTimer.current = window.setTimeout(() => setEvolvingFrom(null), EVOLVE_MS);
  }, [view]);
  useEffect(() => () => window.clearTimeout(evolveTimer.current), []);

  useEffect(() => window.pet.onGaze(setGaze), []);

  useEffect(() => {
    applyPage(view);
  }, [view]);

  useEffect(() => {
    const off = window.pet.onLayout(setLayout);
    // 拿初值和订阅之间主进程可能已经挪过一次窗口：订阅后再取一次。
    void window.pet.getLayout().then(setLayout);
    return off;
  }, []);

  useEffect(() => {
    const offView = window.pet.onView(setView);
    let key = 0;
    const timers = new Set<number>();
    const later = (ms: number, run: () => void) => {
      const id = window.setTimeout(() => {
        timers.delete(id);
        run();
      }, ms);
      timers.add(id);
    };
    const offReaction = subscribeReactions((reaction) => {
      key += 1;
      const current = key;
      switch (reaction.kind) {
        case "say":
          setBubble({ text: reaction.text, key: current });
          later(bubbleMs(reaction.text), () => setBubble((shown) => (shown?.key === current ? null : shown)));
          break;
        case "hearts":
          setHearts(current);
          setHappy(current);
          later(HAPPY_MS, () => setHappy((shown) => (shown === current ? 0 : shown)));
          later(2500, () => setHearts((shown) => (shown === current ? 0 : shown)));
          break;
        case "celebrate":
          setConfetti(current);
          later(2500, () => setConfetti((shown) => (shown === current ? 0 : shown)));
          break;
        case "levelUp":
        case "evolve": {
          const t = createT(localeRef.current);
          const text =
            reaction.kind === "levelUp" ? t("pet.level", { level: reaction.level }) : t(`pet.stage.${reaction.stage}`);
          setBadge({ text, key: current });
          later(3000, () => setBadge((shown) => (shown?.key === current ? null : shown)));
          break;
        }
        case "card":
          setConfirmOpen(false);
          setCardOpen(true);
          break;
        case "confirmRehatch":
          setCardOpen(false);
          setConfirmOpen(true);
          break;
      }
    });
    return () => {
      offView();
      offReaction();
      for (const id of timers) window.clearTimeout(id);
    };
  }, [subscribeReactions]);

  const t = createT(view.locale);
  const name = view.soul?.name ?? t("pet.hatching");
  const label = `${name} · ${t(`pet.species.${view.bones.species}`)} · ${t("pet.level", { level: view.level })}`;
  const hitBox = usePetHitBox(view.bones, view.look, view.branch);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { x: event.screenX, y: event.screenY, moved: false };
    window.pet.dragStart();
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag === null || drag.moved) return;
    if (Math.hypot(event.screenX - drag.x, event.screenY - drag.y) > DRAG_THRESHOLD) {
      drag.moved = true;
      setDragged(true);
    }
  };
  const onPointerUp = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    setDragged(false);
    window.pet.dragEnd();
    if (drag === null || drag.moved) return;
    window.clearTimeout(clickTimer.current);
    clickTimer.current = window.setTimeout(() => window.pet.pet(), CLICK_DELAY_MS);
  };
  const face: PetFace = dragged ? "dragged" : happy !== 0 ? "happy" : null;

  return (
    <div
      className="pet-root"
      data-card={cardOpen || confirmOpen || undefined}
      data-below={layout.below || undefined}
      style={
        {
          "--pet-x": `${layout.x}px`,
          "--pet-y": `${layout.y}px`,
          "--pet-head": headRatio(view.bones, view.look, view.branch),
        } as CSSProperties
      }
    >
      {confirmOpen ? (
        <RehatchConfirm view={view} onClose={() => setConfirmOpen(false)} />
      ) : cardOpen ? (
        <Card view={view} onClose={() => setCardOpen(false)} />
      ) : (
        bubble !== null &&
        view.talk && (
          <Bubble
            key={bubble.key}
            text={bubble.text}
            stage={stageRef}
            layout={layout}
            onClose={() => setBubble(null)}
          />
        )
      )}
      {badge !== null && (
        <div key={badge.key} className="pet-badge" data-testid="pet-badge">
          {badge.text}
        </div>
      )}
      {hearts !== 0 && (
        <div key={hearts} className="pet-hearts" aria-hidden="true">
          <span>♥</span>
          <span>♥</span>
          <span>♥</span>
        </div>
      )}
      {confetti !== 0 && (
        <div key={confetti} className="pet-confetti" aria-hidden="true" data-testid="pet-confetti">
          {CONFETTI.map((piece, index) => (
            <span
              key={index}
              style={
                {
                  "--dx": `${piece.dx}px`,
                  "--dy": `${piece.dy}px`,
                  "--delay": `${piece.delay}s`,
                  background: piece.color,
                } as CSSProperties
              }
            />
          ))}
        </div>
      )}
      <div ref={stageRef} className="pet-stage">
        <PetSprite
          bones={view.bones}
          stage={view.look}
          branch={view.branch}
          mood={view.mood}
          level={view.level}
          label={label}
          gaze={gaze}
          face={face}
          evolvingFrom={evolvingFrom}
        />
        {/* 只有宠物身子（加帽子）四周一圈接住鼠标，框里其余透明的地方穿透到下面的窗口（usePetHitBox） */}
        <div
          className="pet-hit"
          data-pet-hit
          data-testid="pet-hit"
          style={hitBox}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDoubleClick={() => {
            window.clearTimeout(clickTimer.current);
            window.pet.openStudio();
          }}
          onContextMenu={(event) => {
            event.preventDefault();
            window.pet.menu();
          }}
        />
      </div>
    </div>
  );
}
