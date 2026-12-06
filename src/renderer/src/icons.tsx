// 界面里用到的少量线性图标：16 或 14px，stroke 取 currentColor，粗细跟 --icon-stroke。
// 会形变的几个（ui/MorphIcon.tsx）把几何写成 *_NODE 数据（morphicons 的 IconNode，16 栅格），静态图标照同一份数据画。
import { createElement, type SVGProps } from "react";
import type { IconNode } from "morphicons";

function Icon({ children, size = 16, ...rest }: SVGProps<SVGSVGElement> & { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="var(--icon-stroke)"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

function Shapes({ node }: { node: IconNode }) {
  return node.map(([tag, attrs], index) => createElement(tag, { key: index, ...attrs }));
}

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

export const ChevronRight = (props: IconProps) => (
  <Icon {...props}>
    <path d="M6 3.5 10.5 8 6 12.5" />
  </Icon>
);
export const ChevronLeft = (props: IconProps) => (
  <Icon {...props}>
    <path d="M10 3.5 5.5 8l4.5 4.5" />
  </Icon>
);
export const ChevronDown = (props: IconProps) => (
  <Icon {...props}>
    <path d="M3.5 6 8 10.5 12.5 6" />
  </Icon>
);
export const ChevronUp = (props: IconProps) => (
  <Icon {...props}>
    <path d="M3.5 10 8 5.5 12.5 10" />
  </Icon>
);
export const CHECK_NODE: IconNode = [["path", { d: "m3.5 8.5 3 3 6-7" }]];
export const Check = (props: IconProps) => (
  <Icon {...props}>
    <Shapes node={CHECK_NODE} />
  </Icon>
);
/** GitHub 的标志（Octicons mark-github，MIT）：实心，不走线性图标的描边。 */
export const GithubMark = (props: IconProps) => (
  <Icon fill="currentColor" stroke="none" {...props}>
    <path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z" />
  </Icon>
);
export const COPY_NODE: IconNode = [
  ["rect", { x: 5.5, y: 5.5, width: 7, height: 8, rx: 1.5 }],
  ["path", { d: "M10.5 3.5v-.2a1 1 0 0 0-1-1h-5a1 1 0 0 0-1 1v7.2a1 1 0 0 0 1 1h.2" }],
];
export const CopyIcon = (props: IconProps) => (
  <Icon {...props}>
    <Shapes node={COPY_NODE} />
  </Icon>
);
/** 源码：尖括号 */
export const Code = (props: IconProps) => (
  <Icon {...props}>
    <path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5" />
  </Icon>
);
export const CLOSE_NODE: IconNode = [["path", { d: "m4 4 8 8M12 4l-8 8" }]];
export const Close = (props: IconProps) => (
  <Icon {...props}>
    <Shapes node={CLOSE_NODE} />
  </Icon>
);
export const Plus = (props: IconProps) => (
  <Icon {...props}>
    <path d="M8 3.5v9M3.5 8h9" />
  </Icon>
);
export const ARROW_UP_NODE: IconNode = [["path", { d: "M8 13V3.5M4 7.5l4-4 4 4" }]];
export const ArrowUp = (props: IconProps) => (
  <Icon {...props}>
    <Shapes node={ARROW_UP_NODE} />
  </Icon>
);
// 审批模式（ApprovalChip 的四档）只经形变画（ui/morph-glyphs.ts），没有静态组件。
const SHIELD_D = "M8 2 3.5 3.8v3.6c0 3 2 5 4.5 6.1 2.5-1.1 4.5-3.1 4.5-6.1V3.8L8 2Z";
export const SHIELD_NODE: IconNode = [["path", { d: SHIELD_D }]];
/** 询问并记住：盾牌里一个勾 */
export const SHIELD_CHECK_NODE: IconNode = [
  ["path", { d: SHIELD_D }],
  ["path", { d: "m5.8 8 1.6 1.6L10.300 6.500" }],
];
/** 全自动：划掉的盾牌（不再询问）；斜线穿过的两处轮廓断开，14px 下不糊成一团 */
export const SHIELD_OFF_NODE: IconNode = [
  ["path", { d: "M3.5 6v1.4c0 3 2 5 4.5 6.1.55-.24 1.1-.53 1.6-.87" }],
  ["path", { d: "M6 2.8 8 2l4.5 1.8v3.6c0 .6-.07 1.15-.2 1.65" }],
  ["path", { d: "m2.5 2.5 11 11" }],
];
/** 后台任务：闪电 */
export const Bolt = (props: IconProps) => (
  <Icon {...props}>
    <path d="M9 2 3.500 9H8l-1 5 5.500-7H8L9 2Z" />
  </Icon>
);
export const Dots = (props: IconProps) => (
  <Icon {...props}>
    <circle cx="3.5" cy="8" r=".6" />
    <circle cx="8" cy="8" r=".6" />
    <circle cx="12.5" cy="8" r=".6" />
  </Icon>
);
export const FileIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M4.5 2.500h4l3 3v8h-7v-11Z" />
    <path d="M8.5 2.500v3h3" />
  </Icon>
);
/** 图片：方框 + 小圆 + 山形 */
export const ImageIcon = (props: IconProps) => (
  <Icon {...props}>
    <rect x="2.5" y="3" width="11" height="10" rx="1.5" />
    <circle cx="6" cy="6.5" r="1" />
    <path d="m13.5 10.5-3-3-6 5.5" />
  </Icon>
);
/** 大段粘贴的文字：几行长短不一的字 */
export const TextLines = (props: IconProps) => (
  <Icon {...props}>
    <path d="M3 4h10M3 7h10M3 10h10M3 13h6" />
  </Icon>
);
export const Terminal = (props: IconProps) => (
  <Icon {...props}>
    <path d="m3 4.5 3.5 3.5L3 11.500M8 12h5" />
  </Icon>
);
export const RESTART_NODE: IconNode = [
  ["path", { d: "M13 8a5 5 0 1 1-1.6-3.7" }],
  ["path", { d: "M12.500 2v3h-3" }],
];
export const Restart = (props: IconProps) => (
  <Icon {...props}>
    <Shapes node={RESTART_NODE} />
  </Icon>
);
export const Search = (props: IconProps) => (
  <Icon {...props}>
    <circle cx="7" cy="7" r="4" />
    <path d="m10 10 3.5 3.5" />
  </Icon>
);
export const PENCIL_NODE: IconNode = [
  ["path", { d: "m3 13 .8-3L10.5 3.3a1.2 1.2 0 0 1 1.7 0l.5.5a1.2 1.2 0 0 1 0 1.7L6 12.2 3 13Z" }],
];
export const Pencil = (props: IconProps) => (
  <Icon {...props}>
    <Shapes node={PENCIL_NODE} />
  </Icon>
);
export const Branch = (props: IconProps) => (
  <Icon {...props}>
    <circle cx="4.5" cy="3.5" r="1.5" />
    <circle cx="4.5" cy="12.5" r="1.5" />
    <circle cx="11.5" cy="5.5" r="1.5" />
    <path d="M4.5 5v6M11.5 7c0 2.500-3 2.500-7 4" />
  </Icon>
);
/** 子代理：两个人 */
export const Users = (props: IconProps) => (
  <Icon {...props}>
    <circle cx="6" cy="5.500" r="2" />
    <path d="M2.500 13c0-2 1.500-3.500 3.500-3.500s3.500 1.500 3.500 3.500" />
    <circle cx="11.500" cy="6" r="1.600" />
    <path d="M11 9.600c1.900 0 3 1.300 3 3.400" />
  </Icon>
);
/** 添加账号：一个人 + 加号 */
export const UserPlus = (props: IconProps) => (
  <Icon {...props}>
    <circle cx="6" cy="5.500" r="2" />
    <path d="M2.500 13c0-2 1.500-3.500 3.500-3.500s3.500 1.500 3.500 3.500M12 5v4M10 7h4" />
  </Icon>
);
/** API key：钥匙 */
export const KeyIcon = (props: IconProps) => (
  <Icon {...props}>
    <circle cx="5.500" cy="10.500" r="2.500" />
    <path d="M7.300 8.700 13 3M11 5l1.500 1.500M9.300 6.700l1.200 1.200" />
  </Icon>
);
/** 登录：箭头进门 */
export const SignIn = (props: IconProps) => (
  <Icon {...props}>
    <path d="M9.500 2.500h3v11h-3M2.500 8H9M6.500 5.500 9 8l-2.500 2.500" />
  </Icon>
);
/** 退出登录 / 清除 key：箭头出门 */
export const SignOut = (props: IconProps) => (
  <Icon {...props}>
    <path d="M6.500 2.500h-3v11h3M7 8h6.500M11 5.500 13.500 8 11 10.500" />
  </Icon>
);
/** 评审：一页纸上的 ± */
export const Diff = (props: IconProps) => (
  <Icon {...props}>
    <path d="M4 2.5h5.5l3 3v8H4z" />
    <path d="M8.25 6.25v3.5M6.5 8h3.5M6.5 11.5h3.5" />
  </Icon>
);
export const Folder = (props: IconProps) => (
  <Icon {...props}>
    <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.6l1.4 1.5h5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z" />
  </Icon>
);
/** 浏览器面板：地球 */
export const Globe = (props: IconProps) => (
  <Icon {...props}>
    <circle cx="8" cy="8" r="5.5" />
    <path d="M2.5 8h11M8 2.5c1.6 1.6 2.3 3.4 2.3 5.5S9.6 11.900 8 13.500M8 2.5C6.400 4.100 5.700 5.900 5.700 8s.7 3.900 2.300 5.500" />
  </Icon>
);
export const ArrowLeft = (props: IconProps) => (
  <Icon {...props}>
    <path d="M13 8H3M7 4 3 8l4 4" />
  </Icon>
);
export const ArrowRight = (props: IconProps) => (
  <Icon {...props}>
    <path d="M3 8h10M9 4l4 4-4 4" />
  </Icon>
);
/** 会话开关：两根推杆 */
export const Sliders = (props: IconProps) => (
  <Icon {...props}>
    <path d="M2.5 5h5.8M11.7 5h1.8M2.5 11h2M7.5 11h6" />
    <circle cx="10" cy="5" r="1.7" />
    <circle cx="6" cy="11" r="1.7" />
  </Icon>
);
/** ⓘ 说明 */
export const Info = (props: IconProps) => (
  <Icon {...props}>
    <circle cx="8" cy="8" r="6" />
    <path d="M8 7.2v3.6" />
    <circle cx="8" cy="5" r=".4" />
  </Icon>
);
/** 恢复默认：逆时针 ↺（"刷新"用 Restart ↻） */
export const Reset = (props: IconProps) => (
  <Icon {...props}>
    <path d="M3 8a5 5 0 1 0 1.6-3.7" />
    <path d="M3.5 2v3h3" />
  </Icon>
);
/** 在系统浏览器 / 外部程序里打开 */
export const External = (props: IconProps) => (
  <Icon {...props}>
    <path d="M9.5 3H13v3.5M13 3 7.5 8.5M11 9.5V13H3V5h3.5" />
  </Icon>
);
export const Trash = (props: IconProps) => (
  <Icon {...props}>
    <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" />
  </Icon>
);
/** 折行：一行文字绕回下一行 */
export const Wrap = (props: IconProps) => (
  <Icon {...props}>
    <path d="M2.5 4h11M2.5 12h4M2.5 8h8.5a2 2 0 0 1 0 4H9.5" />
    <path d="m11 10.500-1.500 1.500 1.500 1.500" />
  </Icon>
);
/** 评论：对话气泡 */
export const Comment = (props: IconProps) => (
  <Icon {...props}>
    <path d="M3 3.500h10v7H8.500L5.500 13v-2.500H3v-7Z" />
  </Icon>
);
/** 代码块"引用到输入框"：一对引号 */
export const Quote = (props: IconProps) => (
  <Icon {...props}>
    <path d="M3 8.500h3v4H3zM3 8.500c0-2.500.8-4 3-5M9.500 8.500h3v4h-3zM9.500 8.500c0-2.500.8-4 3-5" />
  </Icon>
);
/** 文件树"插入到输入框"：@ */
export const AtSign = (props: IconProps) => (
  <Icon {...props}>
    <circle cx="8" cy="8" r="2.670" />
    <path d="M10.670 5.330v3.330a2 2 0 0 0 4 0V8a6.670 6.670 0 1 0-2.670 5.330" />
  </Icon>
);
/** 模型角色 default：星 */
export const Star = (props: IconProps) => (
  <Icon {...props}>
    <path d="M8 2.5 9.7 6l3.8.5-2.8 2.6.7 3.8L8 11.1l-3.4 1.8.7-3.8-2.8-2.6L6.3 6 8 2.5Z" />
  </Icon>
);
/** 置顶（任务菜单、任务行）：图钉 */
export const Pin = (props: IconProps) => (
  <Icon {...props}>
    <path d="M6 2.5h4M6.8 2.5v3.8L4.5 9h7L9.2 6.3V2.5M8 9v4.5" />
  </Icon>
);
/** 目标模式（目标条）：靶心 */
export const Target = (props: IconProps) => (
  <Icon {...props}>
    <circle cx="8" cy="8" r="5.5" />
    <circle cx="8" cy="8" r="2" />
  </Icon>
);
/** 模型角色 slow（深度思考）：沙漏 */
export const Hourglass = (props: IconProps) => (
  <Icon {...props}>
    <path d="M4.5 2.5h7M4.5 13.5h7M5.5 2.5c0 3 2.5 3.5 2.5 5.5s-2.5 2.5-2.5 5.5M10.5 2.5c0 3-2.5 3.5-2.5 5.5s2.5 2.5 2.5 5.5" />
  </Icon>
);
/** 模型角色 plan（规划）：折页地图 */
export const MapIcon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M2.5 4.3 6 3l4 1.5 3.5-1.3v8.5L10 13l-4-1.5-3.5 1.3V4.3ZM6 3v8.5M10 4.5V13" />
  </Icon>
);
/** 模型角色 commit：一个提交节点 */
export const Commit = (props: IconProps) => (
  <Icon {...props}>
    <circle cx="8" cy="8" r="2.5" />
    <path d="M2 8h3.5M10.5 8H14" />
  </Icon>
);
/** 模型角色 advisor（顾问）：灯泡 */
export const Bulb = (props: IconProps) => (
  <Icon {...props}>
    <path d="M6.2 13.5h3.6M8 2.5a3.5 3.5 0 0 0-2.1 6.3c.4.3.6.8.6 1.3v1.4h3v-1.4c0-.5.2-1 .6-1.3A3.5 3.5 0 0 0 8 2.5Z" />
  </Icon>
);
/** 自定义的模型角色：标签 */
export const Tag = (props: IconProps) => (
  <Icon {...props}>
    <path d="M2.5 3.5v4l6 6 5-5-6-6h-4a1 1 0 0 0-1 1Z" />
    <circle cx="5.5" cy="5.5" r=".75" />
  </Icon>
);
/** 眼睛：模型角色 vision（看图）；key 输入框的"显示"（ui/morph-glyphs.ts 的 EYE_GLYPH ↔ EYE_OFF_GLYPH） */
export const EYE_NODE: IconNode = [
  ["path", { d: "M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8Z" }],
  ["circle", { cx: 8, cy: 8, r: 2 }],
];
export const Eye = (props: IconProps) => (
  <Icon {...props}>
    <Shapes node={EYE_NODE} />
  </Icon>
);
/** 划掉的眼睛：key 输入框的"隐藏"（只经形变画） */
export const EYE_OFF_NODE: IconNode = [...EYE_NODE, ["path", { d: "m2.5 2.5 11 11" }]];
/** 代码块"在侧栏预览"：窗口右边开一栏 */
export const PanelRight = (props: IconProps) => (
  <Icon {...props}>
    <rect x="2" y="3" width="12" height="10" rx="1.5" />
    <path d="M10 3v10" />
  </Icon>
);
/** 没有专属图标的内置模型角色：中性的小圆点（占住图标列，不冒充别的角色） */
export const RoleDot = (props: IconProps) => (
  <Icon {...props}>
    <circle cx="8" cy="8" r="2" />
  </Icon>
);
/** 生成（提交信息）：四角星 */
export const SPARKLE_NODE: IconNode = [
  [
    "path",
    {
      d: "M7 2.5 8.300 6 11.800 7.200 8.300 8.500 7 12 5.700 8.500 2.200 7.200 5.700 6 7 2.500ZM12.200 10.500l.5 1.300 1.300.5-1.300.5-.5 1.300-.5-1.300-1.300-.5 1.300-.5.5-1.300Z",
    },
  ],
];
export const Sparkle = (props: IconProps) => (
  <Icon {...props}>
    <Shapes node={SPARKLE_NODE} />
  </Icon>
);
/** 忽略空白：行尾带空格标记的折线 */
export const Whitespace = (props: IconProps) => (
  <Icon {...props}>
    <path d="M2.500 4.500h11M2.500 8h5M2.500 11.500h11M10 8h3.500M11.500 6.500l2 1.500-2 1.500" />
  </Icon>
);
/** MCP 服务器：插头 */
export const Plug = (props: IconProps) => (
  <Icon {...props}>
    <path d="M6 2.5v3M10 2.5v3M4.5 5.5h7v2a3.5 3.5 0 0 1-7 0v-2ZM8 11v2.5" />
  </Icon>
);
/** 插件：拼图块 */
export const Puzzle = (props: IconProps) => (
  <Icon {...props}>
    <path d="M2.5 5h2.8a1.6 1.6 0 1 1 2.4 0h2.8v2.8a1.6 1.6 0 1 1 0 2.4V13h-8V5Z" />
  </Icon>
);
/** 安装：向下箭头落进托盘 */
export const Download = (props: IconProps) => (
  <Icon {...props}>
    <path d="M8 2.5v7.5M4.5 6.5 8 10l3.5-3.5M3 11.5v1a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-1" />
  </Icon>
);
/** 修复：扳手 */
export const Wrench = (props: IconProps) => (
  <Icon {...props}>
    <path d="M10.2 2.7a3.2 3.2 0 0 0-3.8 4.3L2.9 10.5a1.4 1.4 0 0 0 2 2l3.5-3.5a3.2 3.2 0 0 0 4.3-3.8L10.9 7l-1.7-.3-.3-1.7 1.3-2.3Z" />
  </Icon>
);
/** 插件市场：带遮阳篷的小店 */
export const Storefront = (props: IconProps) => (
  <Icon {...props}>
    <path d="M2.5 6.5 3.5 3h9l1 3.5a1.83 1.83 0 0 1-3.67 0 1.83 1.83 0 0 1-3.66 0 1.83 1.83 0 0 1-3.67 0ZM3.5 8.3v5.2h9V8.3M6.5 13.5v-3h3v3" />
  </Icon>
);
