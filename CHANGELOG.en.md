# Changelog

What changed in each omp-studio release, written for users. Versions follow [SemVer](https://semver.org/): bug fixes bump the patch number, new features bump the minor number.

How to write it:

- This is the English twin of `CHANGELOG.md`. Every entry goes into both files under "Unreleased", grouped as Added / Fixed / Changed, one sentence each about what users see, no implementation details.
- The release script (`npm run release -- <version>`) turns "Unreleased" in both files into `[<version>] - <date>` and refuses to release when either one is empty. The GitHub Release shows this file's section first, then the Chinese one; the in-app changelog follows the UI language.
- Releases before 0.4.55 are only in `CHANGELOG.md` (Chinese); the English UI shows those in Chinese.

## [Unreleased]

## [0.15.9] - 2027-01-01

### Fixed

- Fixed web search source cards where excerpts overlapped the title or domain; clicking a card now opens its source (#50).
- Fixed the pet showing up as its own icon on the Windows taskbar (#49).
- Fixed custom provider models where clearing the context window and reopening would refill it automatically (#48).

## [0.15.8] - 2026-12-23

### Added

- omp's dialogs (background jobs, reports, session info, confirmations, sign-in and more) now have a close button in the top-right corner; read-only ones such as background jobs and reports also close when you click the empty space around them (#46).
- The background jobs dialog is laid out again for omp 19.8: one tab per job with its status icon and running time, and each job can be stopped on its own.
- Messages you send while a task is running are, by default since omp 19.8.12, answered on the side without interrupting the work, and only passed on when something has to be done; these exchanges are now clearly shown in the conversation. To go back to steering directly, search for "Steering Target" in Settings and choose steer.
- Descriptions in English, Chinese and Russian for the 25 settings added in omp 19.8.

### Changed

- When you are not signed in to any account yet, Settings and the sign-in list open faster instead of waiting several seconds each time while omp looks for models online.

### Fixed

- Pressing Esc once too often after closing a dialog, menu or preview, or holding it down, no longer stops the running task (#46).
- With omp 19.8, the background job count above the input box is no longer always empty, /jobs no longer claims there are no background jobs, and it opens on the job you clicked.
- With omp 19.8, /btw side questions show their answers and accept follow-ups again, including questions with backticks.
- With omp 19.8, interfaces that extensions draw in place of the input box can be used with the keyboard again.
- In Russian, the Loop condition options no longer stick out of the session toggles menu.

## [0.15.7] - 2026-12-18

### Added

- In question cards, opening and folding questions, and approval cards appearing or going away, now glide and fade into place instead of jumping (still instant with "Reduce motion" on).

### Fixed

- Swipe-card questions (right = yes, left = no) no longer lay the next card and the yes / no / skip labels out flat: the cards stack, and you can drag a card left or right to answer or up to skip, with the matching stamp shown while dragging.
- With the bundled omp 19.8, the tool approval card has its frame back and shows the Deny / Approve buttons again (before, the only choice was "Approve for this session", so a single call could not be approved on its own); Ctrl+Enter in the input box approves again, and slash commands are held back while an approval is waiting.

## [0.15.6] - 2026-12-17

### Added

- Local web pages embedded in answers have an "Open in browser" button; pages outside the task folder open in place with one click on the card, which no longer leaves a large blank box.
- Folders under Projects in the sidebar can be pinned to the top from the right-click menu; folders idle for more than 14 days with nothing running or waiting move into a collapsed "Older" group at the bottom and return to their spot when they see new activity; a collapsed folder shows a spinning mark while one of its tasks is running.

## [0.15.5] - 2026-12-17

### Added

- Settings → General → Appearance now has separate chat and input text sizes, following the interface size and the chat size by default; the old "Text size" is now "Interface text size" (#39).

### Changed

- Model picker rows now lead with the readable model name (e.g. Cantus, DeepSeek-Flash) followed by a dimmed `provider/id`; right-click a row to copy the model ID, and search also matches `provider/id` (#39).
- Settings → About → Versions: omp-studio and omp now share one layout, with version and status on the first row (the status is no longer cut off) and the update buttons on the second row, aligned across both (#39).

## [0.15.4] - 2026-12-15

### Added

- Subagents and background jobs mentioned in answers show as chips with a live status icon; clicking one opens its thread.

### Fixed

- omp's `:::cards`, `:::note`, `:::tabs` and other blocks, `> [!NOTE]` callouts and `<details>` folds in answers used to show as raw text with colons; they now render as cards, callouts, tabs, columns, steps, stats, file trees and folds.
- Bare file locations in answer text (like `src/foo.ts:42`) can now be clicked to preview, like the ones in inline code; an `<iframe>` on its own line shows as a link instead of raw tag text.

## [0.15.3] - 2026-12-15

### Added

- Settings → Advanced now has Russian labels, descriptions, categories and sections, with search in Russian.

### Fixed

- Settings → About: in a narrow window, at a large text size or in Russian, omp-studio's Check for updates button covered the omp buttons next to it. When there isn't room, the content now moves below the name instead of overlapping.
- Right after a task started, clicking the to-do board above the input sometimes showed only a strip of shadow and the list stayed closed for a while. It now opens every time.
- In Review, discarding a staged new file from the Unstaged group said the file would go back to the last commit, but it was deleted from disk. The confirmation now says it will be deleted.
- Settings → Advanced: after clicking a group in the outline, dragging the scrollbar to the bottom didn't move the outline highlight to the last group.
- Settings → Advanced: omp 19.6.1's new Default Model Preset setting is listed under Models → Roles instead of Other, with a proper name and description.
- In Settings → Advanced, scrolling to the last section no longer jumps back to the top, and long navigation labels wrap without covering adjacent items.
- In Usage and quota, the scrollbar no longer covers remaining limits or progress bars.
- In the context popover, long tool names and session totals now wrap without covering token counts or percentages.
- With omp 19.6.1, switching, saving or deleting a model preset failed with "omp did not confirm", and after a switch new tasks still showed the old default model and thinking level. These work now, the default model follows the active preset, and the model picker's preset row marks the active preset and offers "No preset".
- With omp 19.6.1, turning on Advisor without an advisor model left the toggle off. It now turns on and tells you no advisor model is set.
- Share dialog: when omp is configured to store shares as gists, leaving "Save as gist" unchecked still uploaded a gist; it now goes to the share server. It also warns that redaction is off when `secrets.enabled` is off.
- The Clear memory confirmation now says it also deletes the global memory bank shared by all projects.
- The Write approval mode description now says MCP tools also run automatically.
- The system notification for a waiting task now says "Waiting for you", since it fires for questions and omp dialogs too, not just confirmations.

### Changed

- The Russian interface clarifies permissions, session sharing, Git actions and usage estimates, and uses the original English reasoning levels.

## [0.15.2] - 2026-12-14

### Added

- The Advisor row in the session toggles menu has a button that opens the model picker straight at the advisor's model.

### Fixed

- With omp 19, session toggles (Advisor, Extended context, Skill listing, Computer use, Browser window) failed with "omp did not confirm" and stayed as they were, so the advisor could not be turned on or off; starting or completing a todo and pausing or resuming a goal timed out the same way, and `/jobs kill` with a wrong job id looked like it succeeded. They all work again, and when omp refuses, its own message is shown.

## [0.15.1] - 2026-12-13

### Fixed

- On Linux with a C / POSIX system locale, tasks failed as soon as they started; this is why 0.15.0 shipped without a Linux package. This release adds it.

## [0.15.0] - 2026-12-13

### Changed

- Settings → Advanced: all 500+ omp settings now have readable names, grouped by what they change into 12 categories and sections (for example "Providers & accounts → Prompt cache") instead of by key prefix. In Chinese every setting also has a translated description and common option values are translated; if omp later changes a setting's description, Studio shows omp's new text instead of an outdated translation.

### Fixed

- With the language set to System, Studio showed English on Russian Windows; it now follows the system display language. Number and time formatting no longer depends on which language packs are bundled.
- Settings → Advanced: the memory "rollout payload" share is a 0–1 fraction and no longer shows a stray % sign.
- In the conversation, the red background of a failed tool card (and the hover background of cards) was cut off at both sides, so the text touched its edges; the full background and rounded corners show again.

## [0.14.1] - 2026-12-12

### Added

- File paths written as inline code in answers (like `src/a.ts:12`) open in the preview; when the link has a line number, the preview scrolls to those lines and marks them.
- The slash command menu puts the commands you use most at the top.

### Fixed

- The session tree can go back to a message in the middle of an older branch after the session has forked; it used to say the action didn't finish (thanks to @Karbo123, whose fork found and fixed it first).
- Settings → About: in a narrow window the "Restart and install" button no longer wraps to the next line; the update status is truncated instead.

## [0.14.0] - 2026-12-12

### Added

- The Git menu below the input box can switch branches: search local and remote branches, or type a new name to create one from the current commit; if uncommitted changes would be overwritten, it doesn't switch and says why.
- Russian UI (translation by @nikimagic): the language setting in Settings → General is now a dropdown with System, 简体中文, English and Русский, and a Russian system language picks Russian automatically; the command palette has one "Switch language" entry per other language.

## [0.13.5] - 2026-12-11

### Added

- The desktop pet can keep a fixed look: pick a stage it has already reached from the right-click "Appearance" menu or `/pet look <stage>` (for example, stay a small baby), while its level and stats keep growing; "Follow growth" switches back.

### Changed

- Long conversations run smoother: scrolling up takes less than half the main-thread time, the UI uses about 20% less CPU while a reply streams, and an idle task barely uses any CPU or GPU after it finishes.

### Fixed

- Copying an answer that contains formulas now pastes them as LaTeX source (`$y_h$`, `$$…$$`) instead of letters split onto separate lines and repeated twice.
- Custom views that extensions open (lists, navigators) now receive keys: arrows, typing, Enter and Esc go to the extension without clicking it first; while one is open the input box asks you to press Esc to close it.

## [0.13.3] - 2026-12-05

### Added

- Press `Ctrl F` in a task to find text in the conversation: matches are highlighted, Enter / Shift Enter jump between them, Esc closes.
- The subagents panel has a new Timeline tab: one row per subagent showing when it was thinking, which tools it called, which step failed and where it is now; click a row to jump to that subagent.

### Fixed

- Closing a task's tab while it is still starting now ends its omp process instead of leaving it running in the background.
- Stopping a task whose process exits at the same moment no longer causes an error.
- Sending a message with images while switching models or rewinding no longer pastes the images into the open picker; image temp files that were not sent are deleted right away, and ones left behind by a crash are cleaned up on the next launch.
- When the shell in the built-in terminal exits on its own, its resources are released; quitting the app while a terminal is opening no longer leaves a process behind.
- Deleting a task with a worktree now recognizes that another task still uses that worktree even when the path differs in letter case or slashes, and keeps it.

### Changed

- In a task, focusing the sidebar search is now `Ctrl Shift F` (`Ctrl F` went to find in conversation); on the new-task page `Ctrl F` still focuses the sidebar search.

## [0.13.2] - 2026-12-05

### Added

- Settings → General → Network has a proxy field (http or socks5): checking for updates and downloading omp go through it, so you don't have to turn on the system proxy; leave it empty to keep following the system proxy. (#30)
- The usage dialog (click the cost in the input box) has a "By model" section: what each model cost and how many tokens it used today, over 7 days, 30 days or the year, biggest spend first; click a day on the heatmap to see just that day.
- With models billed in AI credits (such as Copilot), the cost in the input box also shows the credits this session used (like `1.25 cr`), as the terminal does.
- Signing out of a provider now warns you when the provider didn't confirm revoking the sign-in, so you know to revoke it from the provider's account page.

### Fixed

- With models billed in AI credits (such as Copilot), the cost no longer shows the credit count as dollars.
- Providers new in omp 19.4 that sign in with an API key (Google Gemini, Chutes, Scaleway and others) now show "Set API key" in Settings, and `otari` signs in through the in-app login.

### Changed

- Chinese text in code blocks, tool output and the built-in terminal now uses the monospaced Maple Mono CN: each character is exactly two Latin characters wide, so tables and comments with Chinese stay aligned.
- The usage card on the new-task page no longer has a "Models" tab; per-model usage now lives in the usage dialog.

## [0.13.1] - 2026-12-02

### Added

- The usage card on the new-task page has a "Models" tab: how many tokens each model used today and what it cost, biggest first.
- Click an image attachment in the input box to view it full size; ←/→ switch between this message's images. Works on the draft page too.

### Fixed

- Typing `/` after a space when the input box already has text now opens the skill picker too; picking one replaces only that word.
- When a file link in the conversation has the wrong path (another clone, an old worktree, or a `/C:/…` path), the file is found in the task folder by the end of its path and opened; if more than one matches, it isn't guessed.
- While a task is running, Esc on a full-size image now only closes the image instead of also stopping the task.

### Changed

- Shiny pets no longer cycle through rainbow colors; the stats card still says "Shiny".

## [0.13.0] - 2026-11-27

### Added

- Upgraded prompt enhancement: hover or right-click the ✦ button to choose between "Polish", "Structured spec", "Debug", "Concise", and "Custom", and optionally include "Recent conversation" or "Changed git files"; supports streaming preview, single-step Ctrl+Z undo, attachment preservation, the `Alt+E` shortcut, and a Command Palette entry.

### Changed

- Prompt enhancement skips LSP and MCP startup for faster responses and strips thinking tags from the output.
- Polished UI motion and controls across the app: smooth sliding indicators on segmented controls, tabs, and preview tabs; directional popovers and tooltips; unified enter/exit motion and frosted surfaces for dialogs, toasts, and jump-to-latest; removed shaded dialog footer bands in favor of a subtle top hairline.
- Aligned background jobs (`/jobs`), overlays, pickers, jobs hover cards, conversation outline, approval gates, and setup cards with studio's radius, typography, and spacing rhythm.
- Redesigned the subagents side panel layout: independent scrolling for the list and detail panes, a two-tier detail header with top-right actions, an unshaded single-row metric strip with a dedicated context meter, a pinned-filter two-line activity stream, and a compact single-row steer box.
- Updated Session Info usage to a single-row metric strip and aligned `/trace` numbers right with recessed detail cards; merged `/btw` topic tabs into the header with a compact pill input; added indent guide lines and compaction dividers to `/tree`.
- Unified the selected-row highlight across the task sidebar, file tree, subagent list, and review tree to a neutral surface, and added dynamic scroll-edge fades across main scrollable panels.

## [0.12.1] - 2026-11-26

### Fixed

- The macOS and Linux packages for 0.12.0 were not built; this release provides them, with the same content as 0.12.0.

## [0.12.0] - 2026-11-26

### Added

- Plan review from omp 19: the plan body is shown as Markdown, selected text can get comments (editable and removable), and double-clicking the body edits the Markdown source in place; the menu next to Approve offers "Approve and execute" and more.
- The model switcher has a thinking-level slider: drag or click a step to switch; it is greyed out with the reason when the model doesn't support it.
- After omp rewinds, the status line shows an "Undo" button that goes back to the session before the rewind.
- A reply line that is just an `<iframe>` now shows the page inside the conversation: click once to use it, Esc or click outside to leave; scrolled out of view it becomes a card with title, address and an open button.
- PageUp / PageDown page through omp's report popups.

### Fixed

- Running subagents in the subagent list no longer show 0 seconds; the time matches the details on the right.
- Files under folders whose names start with `..` (such as `..cache`) open from the task folder instead of being refused as outside it.
- omp 19 question cards: the task shows as waiting for your answer, clicking a single-choice option only selects it (Enter moves to the next question), and the chosen option is checked.
- With omp 19: todos omp marks as blocked show as pending; prompt enhancement and the pet's voice can use models from account extensions again; in auto mode the default thinking level shows as auto.
- After a rewind moves to a new session file, the sidebar no longer shows an extra row for the old session.

### Changed

- Token counts everywhere use one format: 12.3K / 1.2M / 1.5B.
- Image previews are read straight from the file instead of being turned into text for the window, so large images open faster and use less memory.
- The files panel refreshes faster when many files changed, and long conversations update with less work.

## [0.11.1] - 2026-11-25

### Added

- Slash menu rows for commands studio handles itself end with ↗, setting them apart from omp's own commands.
- Settings → Integrations → MCP: servers that need OAuth show "Sign-in needed" after a connection test, with a sign-in button that authorizes in the browser; HTTP / SSE servers can also sign in again from the ⋯ menu.
- With the sidebar collapsed, resting the mouse on the window's left edge slides the sidebar out over the main area so you can switch tasks; it tucks away again when the mouse leaves.

### Fixed

- In a task, `/mcp`, `/ssh`, `/tools`, `/memory`, `/changelog`, `/plugins` and `/marketplace` with arguments now go to omp (for example `/mcp reauth <name>`) instead of being refused; without arguments they still open the settings page.
- Diagrams drawn in answers now use studio's theme colors and follow light/dark switches; before, they could show light text on a light background.
- Clicking the ⋯ button of a sidebar task or folder again now closes its menu instead of immediately reopening it; in a short window a menu that fits neither above nor below now scrolls on one side instead of covering the ⋯ button.
- The desktop pet now only catches the mouse in a small margin around its body; clicks on the transparent space next to it reach the window underneath.

### Changed

- Collapsing / expanding the sidebar and opening / closing the right panel slide more smoothly: the main area widens and narrows along with them, opening and closing share one fast-then-settle curve, and the motion now takes half a second.
- The goal bar stands out more: a target icon in front, a background and left stripe colored by status (theme accent while active, amber when paused, red when the budget runs out), and the time the goal has been running.
- The run timer, goal time and usage, todo count, context percentage and the new-task page's weekly usage now animate only the part that changed: digits roll one by one, other text crossfades.
- When a task's title changes (it gets a title, or you rename it), the new title wipes in from the left in the sidebar and the tab.
- Menus, dropdowns, the popovers above the input box and the command palette are now frosted glass: what's behind shows through blurred, with a thin highlight along the top edge.
- The main area and the right panel now have thinner hairline edges; when the right panel opens it joins the main area into one sheet with a single divider between them.
- Hovering a drag-to-resize divider now draws its line out from the middle; just passing over it no longer flashes.
- The new-task page has a faint glow in the theme color at the top.
- Large titles and headings in answers are set slightly tighter; hover tooltips have rounder corners and a softer two-layer shadow.

## [0.11.0] - 2026-11-25

### Added

- Files in the file tree show an `@` button on hover (or press `@` in the tree) that inserts `@path` at the cursor in the prompt (#27).
- The preview panel can hold several files at once: one tab per file, up to 5, closing the one you looked at longest ago when full (#27).
- Task tabs replace the title in the middle of the top bar: each opened task gets a tab; click to switch, drag to reorder, `Ctrl Tab` / `Ctrl Shift Tab` to cycle, `Ctrl W` or × to close, and hover the current tab to restart its session. Open tabs come back after a restart.
- Right-click a task tab to rename it, give the task a color (a stripe on the left of its tab and sidebar row), or close other tabs, tabs to the right, or all tabs.

### Changed

- The file tree moved to the lower half of the sidebar, expanded by default, with a draggable divider above it; click its header or press `Ctrl Shift E` to collapse or expand it. The top-bar files button is gone, and the right panel only shows previews (#27).
- A task with an open tab keeps running; closing its tab stops it (with a confirmation while it is busy). "Keep running", "Close session" and the "Close idle tasks after" / "Max running tasks" settings are gone, and "Restart session" is now on the current tab and in the sidebar task menu.
- The task menu ⋯ in the top-right corner is gone; it was the same as the sidebar task row's right-click menu.
- A status line under the prompt: folder and branch on the left (click for the Git menu), and context usage bar (purple, with the part past the auto-compaction point striped), output speed (live while running; when idle, omp's measured average for the model), cache hit rate and whole-session tokens (including before compaction) on the right. The top-bar branch button and the toolbar's folder and context ring moved here, and the context popover no longer repeats the output speed.
- When the right panel opens or closes, the conversation and the panel move sideways together like two pages: the conversation gives up exactly as much as the panel takes, with no leftover ghost or jump.
- The top-bar "Open review" button moved into the Git menu on the status line's branch, as its first item; `Ctrl Shift D` still works.

## [0.10.6] - 2026-11-23

### Fixed

- The desktop pet no longer disappears after you change the font size: its window no longer zooms along with the main window.
- Settings → Providers: signing in to Antigravity CLI no longer fails right after the browser opens. It now runs in the in-app sign-in window: accept the risk notice, sign in in the browser, then paste the authorization code back (#24).

## [0.10.5] - 2026-11-21

### Changed

- Scrolling up in the conversation now shows "Jump to latest" right away instead of only after new content arrives; it goes away when you scroll back to the bottom or click it.
- The folder below the input box shows only the parent and current folder (e.g. `code\omp-studio`); hover to see the full path.

### Fixed

- With omp 19, side questions (`/btw`) no longer fail after about 8 seconds with "omp did not open the side question"; asking, following up and cancelling work again, and omp's side-question notes no longer show in the conversation next to the panel.
- In a narrow settings window with large text, settings with many choices (such as `personality`) no longer squeeze their name into one letter per line: the choices move below the name.
- With omp 19, Settings → Available tools shows the device entries of `ast_edit`, `debug` and `lsp` as `xd://…` again, with their hover explanation, instead of looking like duplicates of the tools.

## [0.10.4] - 2026-11-20

### Fixed

- When the main agent gives a finished subagent a new task, its row in the subagent panel shows Running and the 👥 count above the input box includes it, instead of staying Done; while it runs the session can't be restarted and isn't closed when idle (#23).

## [0.10.3] - 2026-11-19

### Fixed

- A long line from the pet no longer pushes its speech bubble past the window's left edge; when the pet sits at the top of the screen, the bubble no longer covers the level-up badge and the hearts no longer float out of the window; clicking a bubble next to the pet's head dismisses it instead of petting the pet behind it.

### Changed

- The desktop pet's hats are redrawn at the pet's own pixel size, with outlines and shading, so they no longer look like blown-up stickers.
- The pet's stats card and re-hatch confirmation now sit right by its head, so they no longer float far above an egg or baby; the card shows the name and the rarity on separate lines.

## [0.10.2] - 2026-11-19

### Changed

- While a task runs, the desktop pet shows three dots lighting up in turn instead of a sweat drop; its speech bubble, hearts, level-up badge and head marks now sit right by its head, so they no longer float far above an egg or baby.

## [0.10.1] - 2026-11-19

### Added

- Two new desktop pet species: Ember Dragon and Mecha. Newly hatched (or re-hatched) pets can roll them.

### Changed

- The desktop pet levels up faster: every event gives about 2.35× the XP, so regular daily use reaches max level in about a year. Existing pets keep their level and grow faster from now on.
- The desktop pet now only talks when petted, on level-up and on evolving; it no longer comments on finished turns, errors or approval requests.
- The pet's lines no longer start with its own name.

## [0.10.0] - 2026-11-19

### Changed

- Desktop pet redrawn: 16 species (new: fox, sprout, moth, penguin, hamster, turtle, mushroom, capybara, drake), each with 7 stages (egg → baby → child → teen → adult → final → awakened), and at adulthood the pet takes a steady or mischief path based on its stats, with different forms. Pets that already hatched keep their species.
- The desktop pet feels more alive: its eyes follow the mouse, it smiles when petted, squints > < while dragged and falls asleep after a long quiet spell; every 5 levels adds a little more element sparkle, later a glow; evolving plays a flashing transformation. The pet no longer bobs up and down.

### Fixed

- Settings → Model roles: when search, image and speech models are slow to load, Tiny, Memory and Judge can be set to chat models right away instead of waiting for the list or an error.
- Settings → Model roles: on machines where omp doesn't exit after listing search, image and speech models, those models now show up right away instead of failing with "timed out" after a minute.
- The first image referenced in a message (#1) is now highlighted like the later ones (#2…).
- Long pet names or stats at 100 no longer overflow the pet's stats card.
- Near a screen edge, the pet's speech bubble and stats card no longer go off screen.

## [0.9.5] - 2026-11-18

### Fixed

- Custom providers: with newer omp, models omp doesn't recognize are again prefilled from the public model catalog (thinking, image input, context); models the catalog lists as non-thinking are explicitly set to unsupported instead of being treated as thinking models by omp.

## [0.9.4] - 2026-11-18

### Added

- A standalone `<img src="…">` line in an answer now shows as an image (like `![](…)`) instead of the raw tag.

### Changed

- In side questions, your questions and follow-ups now appear as bubbles on the right, like in the main conversation, so they stand apart from the answers on the left.

### Fixed

- Settings → Model roles: when search, image and speech models can't be loaded, Tiny, Memory and Judge can still be set to chat models, and the notice shows why loading failed.
- Long options in a question now wrap and show in full instead of being cut off with an ellipsis.

## [0.9.3] - 2026-11-16

### Added

- While a task is running with queued messages, pressing Enter again in an empty input interrupts the current turn and processes the queue right away, as in the terminal.
- Context menus for file-tree entries and conversation file links can copy full paths or reveal files and folders in the file manager.

### Fixed

- File links directly preview local files, including files outside the workspace, without asking you to select them again; links still automatically match added workspace folders.

## [0.9.2] - 2026-11-14

### Fixed

- Copying content with an image in the input box now copies the image too: pasting back into an input box brings the image along, and other apps get the image as well.
- After clicking a sidebar folder, the + on its header no longer stays visible once the pointer moves away.
- Model picker: long thinking level names such as Medium and XHigh no longer stick out of the selected segment.

### Changed

- Sidebar: a collapsed folder's item count now sits at the far right instead of leaving a gap; it turns into + when you hover. The "waiting for you" diamond and "new result" dot move next to the folder name's arrow, so they stay visible while the pointer is on the header.
- Destructive buttons such as Cancel job and Discard now have a light red background and red border, so they stand out from ordinary buttons.
- The X-High thinking level is now written XHigh, without the hyphen.
- Settings: settings that fit in one column (such as the pet's spending today and in total) no longer take a whole row; theme cards fill the row and line up with the controls below; untitled settings get spacing from the block above.

## [0.9.1] - 2026-11-14

### Changed

- Settings: toggles, dropdowns and segmented controls sit on the right again, so their right edges line up down each column like the shortcut keys; the "Default thinking level" dropdown lines up with each role's thinking level below it.

## [0.9.0] - 2026-11-14

### Fixed

- Notifications at the top no longer cover menus that reach the top of the window, such as the task menu and session toggles; while such a menu is open they move to the bottom.
- When the default model in your config names only the model (no provider), new tasks recognize it and the model picker checks it.
- The model picker no longer says "No models available" when every provider group is collapsed.
- Truncated session titles now end with "…".
- Windows: when viewing an image full size, its close button is no longer hidden behind the window's own close button.
- In narrow windows, short Chinese words in answer tables no longer wrap one character per line.
- Very long messages in `Ctrl+R` history search no longer stretch past the popup and get cut off on the right; they end with "…".

### Changed

- The omp studio logo no longer sits at the top of every conversation; your message comes first.
- Grouped tool-call headers now show which files were read or written and what ran, not just icons and counts.
- Tool cards, todos and background jobs no longer have a filled background and line up with the answer text; your message bubble is neutral gray; running cards no longer use purple, and shimmering status text now pulses instead.
- The background jobs dialog (`/jobs`) no longer fills the job list, progress and chart with color or purple; only the command and output have a background. Red buttons such as Cancel job and Discard no longer have a red border.
- The row under the input box (model, approval mode, folder, usage) uses one text size with more spacing, and the folder path is no longer monospace; the subagent / background job pill above the input box loses its trough; the card shown when hovering a job no longer has fills or dividers.
- Model picker: model names stand out, number columns are small muted text, and missing values ("–") are fainter; the sidebar and role marks no longer have a filled background.
- Settings: theme thumbnails are small cards instead of filling half the screen; toggles and dropdowns sit right after their labels instead of at the far right; sections and provider / plugin cards no longer have fills or borders and are separated by space; section titles and setting labels use body text size.
- Command palette: shortcuts are plain muted text instead of boxed keycaps (tooltips too); the current row no longer has a purple bar; rows are shorter, so more fit on screen.
- Slash menu command names stand out more; the ＋ and ⋯ buttons on sidebar folder headers stay hidden until you hover.
- Review view: text uses body size; hunks and comment cards no longer have borders and `@@` lines no longer have a fill; branch name, status letters and +/− counts are no longer monospace; with no comments, "Send to agent" shows as a faint disabled button.
- Context popover and usage dialog: numbers use small interface text instead of monospace; the four stats at the top of the usage dialog no longer have a fill or dividers; this week's usage on the new-task page no longer sits in a card.
- Tables in answers: short file names and code such as `calc.py` or `3-5=-2` no longer break across two lines in narrow columns; in narrow windows a tool-group header only shortens the long command description, so `4/4` and `README.md` are no longer cut off.
- The branch button in the top bar no longer has a border or monospace text, matching the buttons next to it; small tags such as `+err` and `↓ last 5` in command output and the todo progress ring are no longer purple.
- Items in the todo popup use body text size.

## [0.8.6] - 2026-11-13

### Fixed

- When a resumed session used one of several same-named models, the identified provider was occasionally not saved with the task, so reopening it could start with another provider's model of the same name.

## [0.8.5] - 2026-11-13

### Fixed

- macOS: with the desktop pet on, the app no longer disappears from the Dock, the menu bar and the Force Quit list, and the pet now also floats above other apps' full-screen windows.
- Windows: the desktop pet is no longer covered by other always-on-top windows.
- Text fields in question forms delete only one character per Backspace or Delete, arrow keys move one character at a time, and typed text or digits are no longer duplicated; pressing Enter on a link in a question only opens the link instead of also sending Enter to omp.

### Changed

- In Settings → Integrations & plugins, the "Scope" label in the page header is now an icon: a globe for user scope, a folder for a project; hover shows "Scope".
- In Settings → Integrations & plugins, Add, Test connection, Upgrade, Details, Browse, Update catalog, Install, and the diagnostics Run and Fix are now icon buttons, and a lone Delete, Remove, or Uninstall at the end of a row is a trash icon; hovering shows the original text.

## [0.8.4] - 2026-11-12

### Fixed

- Quitting while a session is being deleted now also ends the temporary omp process used for the deletion instead of leaving it running.
- Plan Review adapts to the window width with a narrower contents list; both panes scroll independently, table columns remain readable, and actions stay reachable in short windows.

### Changed

- omp 18.14.1 is now the minimum version: older omp can't delete sessions that aren't running, and Settings and the input box ask you to update.

## [0.8.3] - 2026-11-12

### Fixed

- After reopening a session that used subagents, "Close session" and "Restart session" are no longer stuck greyed out, and the session closes on its own when idle again.

## [0.8.2] - 2026-11-12

### Added

- "Close session" in the task menu (sidebar right-click, ⋯, top bar ⋯) and the command palette: ends the task's omp process but keeps the conversation; opening the task or sending a message picks the same session back up. Close it here before continuing the session in a terminal, so the terminal doesn't fork an identical copy of it.

### Fixed

- In a long conversation, the side question panel (`/btw`) and the terminal are no longer squeezed into a thin strip with their text cut off; in a very short window only the answer area shrinks, and the header and input row stay whole.
- Opening a session that an omp in a terminal has open no longer silently forks a new session; it says "This session is open in another omp. Quit it there, then send again."
- Typing `/prewalk` in the composer turns Prewalk on directly, like in the terminal; `/prewalk status` still opens the model picker.
- Session toggle slash commands (`/skillful on`, `/browser headless`, `/prewalk` and others) now show omp's reply instead of giving no feedback.

## [0.8.1] - 2026-11-11

### Added

- The pet now has achievements: finishing a phase of the todo list, completing a goal or opening a pull request makes it throw confetti, say something and earn a big chunk of experience.
- The pet keeps growing after its final form: from Lv40 it gains a decoration every 10 levels (a flower, a mushroom, a butterfly, grass, a star), a gold outline at Lv90 and a rainbow outline at the Lv99 cap, with a ★ before its name on the stats card. The stats card also shows how many days you've been together and your check-in streak.

### Fixed

- The pet's speech bubble and stats card no longer cast a large grey shadow that looked like leftover background over the desktop and other windows.

### Changed

- The pet's "Hatch a new pet" confirmation now looks like the rest of omp-studio's confirmations and opens right above the pet instead of as a system dialog.
- The pet now gains experience in real time from what your tasks actually write (output tokens): more writing means more experience, with diminishing returns; simply finishing a turn no longer gives experience.
- The pet no longer wobbles side to side: every animation moves only up and down, it slumps on errors, and the egg follows its mood too.

## [0.8.0] - 2026-11-11

### Added

- Desktop pet: a small pixel pet lives on your desktop. It stays wherever you drag it, always on top and out of the taskbar. Its face follows your tasks: it sweats while one runs, raises a hand when one waits for you, gets dizzy on errors and cheers when a turn finishes. Click to pet it, double-click to open omp-studio (jumping to the task that needs you), right-click for its stats card, talk toggle, hatching a new one, or hiding it.
- Each machine gets its own pet: species (7, including π), rarity, hat and stats are drawn from a local seed, and a small model (omp's tiny role, or smol when tiny isn't set) names it and writes its personality the first time it appears. You can rename it from the stats card.
- The pet grows: finished turns, answered approvals, tasks fixed after an error and a daily check-in give experience. It hatches at Lv 5, grows up at Lv 15 and reaches its final form at Lv 30, looking different at each stage, and its stats slowly rise with how you work.
- The pet talks: a speech bubble when a task finishes, fails or waits for you, when you pet it, and when it levels up. Each line is one small-model call on your own account that only gets the task status and title, never the conversation. Turn it off in Settings -> General -> Desktop pet or from the right-click menu; the same place shows how many calls, tokens and dollars it has spent today and in total. The `/pet` command can also pet it, open the stats card, toggle talking or showing, and rename it.

## [0.7.9] - 2026-11-11

### Fixed

- The Files, Subagents and Browser panels on the right now slide back out when you close them instead of vanishing at once. Hover tips, the jobs card above the input box, sidebar status dots and the green dots on the tabs fade out too, matching how they appear.

## [0.7.8] - 2026-11-11

### Changed

- Connected cards in Settings -> Providers now use icon buttons like the custom provider cards: a key to set or replace the key, a door arrow to sign out or clear the key, a person with a plus to add an account, each explained on hover; the buttons sit on the right and names are no longer cut short by them.
- Cards no longer show the internal ids omp gives accounts (a UUID, `OAuth credential #9`, `API key #6` and the like), only the status badge; emails and user names still show.

## [0.7.7] - 2026-11-11

### Added

- The Projects and Chats tabs in the sidebar also get the small green dot: a tab lights up when it holds a task that finished in the background and you haven't opened yet.

### Fixed

- With the frosted-glass effect on, the sidebar's Tasks header (with the Projects / Chats / Archive tabs) scrolled away with the list; it now stays put while you scroll.

### Changed

- Past sessions and the Archive tab show up sooner after launch: the session index is kept on disk, so unchanged sessions aren't read again after a restart (from about 2 seconds to a few milliseconds with a few hundred sessions).
- Opening Settings is faster: omp settings aren't read again when they haven't changed.
- The model picker shows the model list it last read right away and swaps in the fresh list when it arrives, instead of placeholder rows first.

## [0.7.6] - 2026-11-10

### Added

- Files in the file panel, the preview title and composer attachments now show a colored icon for their type (ts, py, pdf, images and so on are easy to tell apart), and common folders such as src, docs and test have their own icons.
- In the sidebar, a task that finished in the background and you haven't opened yet gets a small green dot and a brighter title; a collapsed folder shows the dot on its header too. Opening the task clears it.

### Fixed

- "Copy session ID" and "Copy session file path" in the task menu now show a "Copied" toast.

### Changed

- Custom provider cards in Settings now show three lines: name, endpoint, and model tags (extras fold into +N, hover to see all); the icon shows which company the models come from (OpenAI, Claude, Gemini, Grok, ...); edit and delete are a pencil and a trash icon, and delete asks first.
- Copy buttons now turn into a check mark after copying and then back (side question, todo board, copy command on tool cards, restored copy-answer, login dialog link) instead of showing a "Copied" toast; tool and bash cards turn their spinner into ✓ / × when they finish, and the approval chip and the API key show/hide button (now an eye icon) morph their icon too.
- The three omp notification settings (asks waiting for you, task finished, task failed) are now switches instead of On / Off segments, matching the other switches in that group.
- The add / edit custom provider dialog now fits its content, so there's no big empty area before any models are added; its top stays put and it only grows downward.
- Confirmation dialogs (delete, discard, ...) no longer have a × in the corner; close them with Cancel or Esc.
- All controls have a cleaner look (modeled on shadcn/ui): buttons, inputs and dropdowns have slightly rounder corners, secondary buttons and inputs sit on a white surface with a light shadow; checked switches and checkboxes use the black/white primary color instead of purple; focused inputs get a light gray border and ring, and the keyboard focus ring is thicker; menus and popovers have a thin border; tooltips are dark with light text; badges are solid small tags that stay readable in every theme. Hand-made buttons and tags in the conversation, sidebar and Settings now follow the same style.

## [0.7.5] - 2026-11-10

### Fixed

- Local images referenced in an answer no longer show up as a single word: images inside the task folder are shown inline and open in the side panel when clicked; images elsewhere appear as a link with an image icon, with the path on hover.

## [0.7.4] - 2026-11-10

### Fixed

- A table in an answer with a long file name or path no longer squeezes the other columns to one word per line and cuts them off on the right: file names now wrap at _, / and `.`.

### Changed

- You now decide the order of sidebar folders: drag a folder to move it (or press Alt+↑ / Alt+↓ on its header), and a finished task no longer moves its folder to the top; new folders appear at the top.
- The sidebar list is split into "Projects | Chats | Archive": Projects holds your folders, Chats holds tasks that don't belong to a project (where new tasks start), and Archive holds archived sessions; the old "Time" view is gone. Selecting a task in the other view switches the sidebar to it.

## [0.7.3] - 2026-11-10

### Fixed

- Tasks set to "Keep running" now show a bolt icon after their title in the sidebar.

## [0.7.2] - 2026-11-10

### Added

- HTML, SVG, Mermaid and Markdown code blocks in answers can be previewed in the right file panel ("Preview in side panel" in the block header).
- HTML previews now run inline scripts when "Run scripts" is on; pages load in an isolated sandbox with no network access and no access to the app.

### Changed

- The tool-call group head now shows each tool's icon with its call count and the group's total time; hover lists every call.

### Fixed

- Your message bubbles no longer have a doubled inner padding; each side is back to the designed width.
- Pressing Ctrl+Shift+↑ at the bottom of a conversation to go back one message no longer occasionally skips one.
- In conversations whose context was compacted, the hover tip on each answer's usage line now shows the cache hit rate and finish time too (they used to disappear after any compaction).
- After you've dragged the input box's height, it grows with its content again (the dragged height is the minimum, up to 60% of the main area); it used to stay at a fixed height forever after one drag.
- Diagrams in ask forms (and other SVG images omp sends) no longer render as solid black blocks; their colours follow the current theme.
- In the subagent panel, two running subagents no longer keep swapping places in the list, and the details below no longer flicker between them.

## [0.7.1] - 2026-11-10

### Added

- The hover tip on each answer's usage line and the per-model session usage in the composer's bottom-right now show the cache hit rate.
- Conversations can now be deleted for real: "Delete conversation…" in the task menu (sidebar right-click, ⋯, or the top bar ⋯) and in archived conversations' menus deletes the session file through omp after a confirmation; it refuses while another omp has the conversation open.

### Changed

- Usage and quota dialog: when there are many accounts or the window is short, only the subscription-quota section scrolls; the summary strip at the top and the heatmap at the bottom stay fixed.
- With "Discover models automatically" on, a custom provider's model table is the full list the service offers, with no grey read-only rows: every model's reasoning, image input, context window and max output can be set, and models the service drops disappear after a model refresh. "Fetch models" and the "not listed" controls are hidden while it's on.

### Fixed

- Typing English with an input method in English mode no longer doubles every letter in the ask dialog's custom answer box (and other omp input boxes and picker search boxes).
- Tasks whose conversation was deleted in omp no longer stay in the sidebar: they're removed at startup and when the window regains focus (deleting one side of a fork no longer leaves two same-named conversations that both open).
- Hover tips no longer sometimes turn into the native Windows style: scrolling, pressing a key, or clicking while a tip is showing no longer makes a native tip pop up when the pointer moves, and the tick marks on ring charts in the conversation use the app's own tips too.

## [0.7.0] - 2026-11-10

### Added

- Conversations can be pinned: choose "Pin to top" in the task menu (sidebar right-click, ⋯, or the top bar ⋯) and the conversation moves to the top of its folder, the folder moves up (after the default folder), and the row shows a pin. Pins are shared with terminal omp's resume list. "Keep running" now uses a bolt icon.

### Changed

- The file preview tree's arrows now rotate when a folder opens instead of swapping icons.

### Fixed

- Built-in client accounts no longer vanish when an agent inside a task runs `omp usage`, `omp models`, `omp commit` and similar commands; a studio launched from a task's terminal now shows their quotas in the usage dialog.
- The usage dialog now shows a full quota card for accounts whose windows are all at 0%, instead of folding them into a final "Untouched" line that listed only provider names.

## [0.6.0] - 2026-11-09

### Added

- The command area of bash cards follows omp's readable view: indentation, colours, a × before failed commands, the rest dimmed while running, and folded long chunks that open on click; the right end of the first line switches between Pseudo and Raw (the original command).
- Buttons in omp's dialogs, questions and approvals render as real buttons, and segmented tabs (such as in `/git`) as a segmented control.

### Changed

- In a task, the input box and the elapsed-time / todo line above it sit directly on the background with no band behind them; the conversation fades out above that line instead of being cut off.
- Settings pages fit as many columns as the window allows; each setting takes one or more columns by its content and rows fill up in order with no gaps, and small groups that take a single row (such as "Idle tasks" and "Terminal") sit side by side. Text fields always stay on the same line as their name.
- The send ↔ stop, copy → check, prompt-enhance ✦ ↔ ×, browser reload ↔ stop and sidebar-toggle icons now morph smoothly instead of swapping instantly; with reduced motion they switch at once.

### Fixed

- The "Retry turn" item in the answer menu shows its icon again (omp 18.18.6).
- Session usage now includes the usage omp records separately (background jobs, task completion, title generation, cache warm-ups) and no longer counts spend from before a `/clear`; on real sessions it matches omp's own numbers exactly.
- Works with omp 18.18.5: code blocks with non-contiguous lines (grep, ranged reads, LSP results) show the real line numbers with a `…` row where lines are skipped, and match marks land on the right lines (they used to count 1, 2, 3…).
- Works with the omp 18.15+ background jobs list: jobs started by the model no longer drop out, failed or cancelled jobs are no longer recorded as completed, and eval jobs are no longer labelled bash.
- Rows in the subagent panel no longer flicker: between two tool calls the second line keeps showing the last tool instead of jumping back to the task description, and the elapsed time no longer shifts sideways when "Running" turns into the progress ring.
- Hovering the copy and fork icons under an answer no longer also pops up a Windows-style tooltip (the usage text of the row around them); every hover tip now looks the same.
- In short windows or at large font sizes, tooltips, dropdowns, right-click menus, the slash / @ file / history search menus, the background-jobs card and the model picker no longer extend past the window and scroll when needed, and the input box stays visible with both the side question panel and the terminal open.

## [0.5.2] - 2026-11-09

### Added

- The task menu (the ⋯ in the top bar and on sidebar task rows, or right-click) now has "Session tree", to open the session tree and go back to an earlier message or fork from it.

### Changed

- "Edit" on a user message now only puts the message in the input box for you to change and send; it no longer goes back to before that message, so the message and the replies after it stay in the conversation.

## [0.5.1] - 2026-11-09

### Fixed

- A question with many options no longer gets its lower options and buttons cut off: the question area scrolls when it is taller than the conversation area, and moving to an option out of view with the arrow keys scrolls to it.

## [0.5.0] - 2026-11-09

### Added

- Subagent panel: the details show the subagent's thinking level after its model name (such as `· High`).
- Thinking level can be set to "Auto" (omp picks per turn for the model) for new sessions, in a conversation, and for the default and per-role levels in Settings -> Models; Alt T cycles to it too.
- Hovering a user message shows a fork button: it starts a new task from before that message. Forked sessions are indented under the original in the sidebar, the original's row has an arrow to collapse its forks, and their title no longer gets " (fork)".
- The usage line under an answer has two more buttons, "Copy plain text" and "Fork from here": the forked task keeps the conversation up to that answer. Right-clicking an answer's copy button also offers "Copy Markdown" or "Copy plain text".
- Consecutive tool calls are grouped: once done they collapse into one row (tool icons, "N tool calls", ✓); open it to see each card, Ctrl+O expands all; it can be turned off in Settings -> General.
- The tooltip of the usage line under an answer now shows when the answer finished.
- Sessions in the sidebar (past sessions not attached to a task) can be archived too; the session list has an "Archived" view where opening one restores it.
- Custom providers: after fetching models, tick the ones to add in the list that pops up (search, then select all); each row in the model table has an × to remove it; models the server no longer lists are marked "Not listed" and can be removed in one click (models you add by hand in that dialog aren't marked).
- Session info usage now shows the cache hit rate (cache reads as a share of all prompt tokens); it is hidden when there is no cache data.
- Code blocks in answers have a "Quote in message" button that adds the code, fenced with its language, to the end of your message draft.
- Hovering a user message shows an "Edit" button: it goes back to before that message and puts its text in the composer so you can change it and resend.
- An "Enhance prompt" button left of Send rewrites your draft more clearly with omp's small model and replaces the draft; Ctrl+Z brings the original back. Only the draft is sent and nothing is added to the conversation; Esc cancels it without stopping the task. Without a small or default model configured, the task's own model is used.
- The conversation column can be resized: drag its right edge (or ← / → on the keyboard); the width is kept as a share of the window across restarts, and double-click resets it.
- Hovering the conversation line on the right opens an outline with one row per user message; click a row to jump to that turn. Ctrl+Shift+↑ / ↓ jumps to the previous / next turn (in a text field that has text, these keys still select text).
- Settings -> General -> Terminal picks the shell for the built-in terminal: one found on this machine (PowerShell, cmd, Git Bash, WSL and so on) or an executable you choose; the default is automatic.
- Large pastes also get a card at the top of the composer (line count and first line); open it to preview the text or "Expand into text" to put it back in the draft.
- User messages longer than 12 lines are collapsed in the conversation; click "N more lines" to see all of it.
- omp's questions show a number before each option; press the digit to pick that option (omp itself ignores digit keys).

### Fixed

- Task titles saved before 0.4.55 that were terminal titles (`Administrator: C:\Windows\system32\cmd.exe`, `Windows PowerShell` and the like) are replaced with omp's session title at startup.
- After Ctrl+T / Ctrl+O, omp's status line in the conversation ("Thinking blocks: …", "Tool output expansion: …") updates instead of keeping the first result.
- In resumed sessions every answer has its copy button again (before, only turns that had just run did).
- Picking a thinking level that omp doesn't offer for the model now corrects the level list to what omp actually offers, instead of keeping levels that can't be picked.

### Changed

- Subagent panel: the elapsed time moved from the stats in the details to each row of the list, left of the progress percentage.
- "Remove from list" in the folder menu no longer asks you to archive tasks first: it just hides the folder from the sidebar, tasks are not archived and running ones keep running; opening the folder again brings it back.
- With "Show tool calls as titles only" on, collapsed tool cards show the command's first line or the call's description in the title row, not just "Bash".
- A finished tool card keeps its ✓ in the title row instead of fading it out.
- The tooltip of "Restart session" in the top bar says it reloads the conversation from the session file (use it after editing the session in another omp).
- Custom providers: fetched models no longer all land in the table to be removed by unticking; with "Discover models automatically" on, discovered models show greyed out and read-only in the table, and the tooltip says they can't be removed one by one.
- Archived tasks no longer come back to the session list; open them from the list's "Archived" view to restore.
- The sidebar no longer shows a green check on finished tasks and sessions; only running, waiting, error and interrupted states get an icon.

## [0.4.58] - 2026-11-06

### Added

- Usage and quota: when a provider has several signed-in accounts, the one the current task is using is marked "In use".

### Changed

- Usage and quota: "Syncing…" during a refresh now sits in the title row, left of the update time, aligned with it and the refresh button.
- Output speed (tok/s) moved out of the input box toolbar into "Session usage" in the context ring popover, where the last reply's speed shows even when nothing is generating.

## [0.4.57] - 2026-11-06

### Fixed

- The "Fallback" badge after the model name now goes away once omp switches back to the original model after the cooldown (it used to stay even while Opus was answering).

## [0.4.56] - 2026-11-06

### Added

- Settings → Providers: a signed-in provider's card (such as Anthropic) now has "Add account" in its ⋯ menu; sign in with another account in the browser to add it, and omp switches to another account when one runs out of quota.
- When omp hits an error and switches to a fallback model, a "Fallback" badge appears after the model name in the input box (hover to see which model), and in the subagent details too; the switch notice in the conversation is drawn as a visible warning bar.
- Settings → Model roles: a new "Fallback chains" row shows chains set by model or provider (such as `anthropic/*`); before, only chains keyed by a role were shown.

### Fixed

- With a theme illustration as the background, moving the mouse over the sidebar task list no longer lags a frame on every move: the illustration is no longer redrawn with every repaint of the sidebar or the input box.

### Changed

- omp status lines in the conversation show at most two lines: with many MCP tools, the startup notice listing every mounted tool no longer fills the screen; click "more lines" to see all of it.
- Settings → About → Changelog follows the UI language: the English UI shows English notes (releases before 0.4.55 are in Chinese only); release notes on GitHub list English first, then Chinese.

## [0.4.55] - 2026-11-05

### Added

- Settings → General has a new "Show tool calls as titles only" switch: collapsed tool cards show just their title line, with no output preview; click one or press Ctrl+O to see everything (#8).

### Fixed

- In Settings → About, the result of checking for omp updates ("You're up to date") now sits to the left of the "Check for updates" button, like omp-studio's own, instead of on a separate line below.
- Task titles no longer turn into terminal titles such as `C:\WINDOWS\system32\cmd.exe` or `Windows PowerShell`; omp-studio now uses the session title omp records (#8).
- Opening a session you deleted in omp now explains that the session file was deleted, and sending a message starts a new session in the same task; before, the task only showed a red dot and nothing worked (#8).
- Sessions of archived tasks show up again in the sidebar's session history, and opening one restores the original task; before, archived sessions could not be found again (#8).
- The sidebar's session history refreshes when the window comes back to the foreground, so sessions created or deleted in a terminal appear without restarting (#8).
- A task you just archived (while it can still be undone) no longer blocks "Remove from list" on its folder (#8).
- Tool cards you opened can be collapsed again with Ctrl+O.
- Settings → Integrations → MCP: a successful connection test shows just "Connected, N tools", with the tool names in the tooltip; before, every tool name was listed on the card, making it very tall when a server had many tools.
