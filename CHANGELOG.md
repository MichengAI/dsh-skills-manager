# Changelog

## [1.5.30] - 2026-12-29

### DeepSeek Harness 0.4.0-rc.2 Compatibility

- **Verified compatibility with DeepSeek Harness `0.4.0-rc.2`**: Skills Manager now officially supports `0.4.0-rc.2` while preserving full backward compatibility across `0.2.2-rc.1`, `0.2.2-rc.5`, `0.3.0-rc.1` through `0.3.0-rc.5`, `0.4.0-alpha.1`, `0.4.0-alpha.2`, and `0.4.0-rc.1`.
- **Updated support matrix and documentation**: localized README compatibility badges and tested-host notes have been updated to include `0.4.0-rc.2`.

## [1.5.29] - 2026-12-27

### DeepSeek Harness 0.4.0-rc.1 Compatibility

- **Verified compatibility with DeepSeek Harness `0.4.0-rc.1`**: Skills Manager now officially supports `0.4.0-rc.1` while preserving full backward compatibility across `0.2.2-rc.1`, `0.2.2-rc.5`, `0.3.0-rc.1` through `0.3.0-rc.5`, `0.4.0-alpha.1`, and `0.4.0-alpha.2`.
- **Updated support matrix and documentation**: localized README compatibility badges and tested-host notes have been updated to include `0.4.0-rc.1`.

## [1.5.28] - 2026-12-26

### DeepSeek Harness 0.4.0-alpha.2 Compatibility

- **Verified compatibility with DeepSeek Harness `0.4.0-alpha.2`**: Skills Manager now officially supports `0.4.0-alpha.2` while preserving full backward compatibility across `0.2.2-rc.1`, `0.2.2-rc.5`, `0.3.0-rc.1` through `0.3.0-rc.5`, and `0.4.0-alpha.1`.
- **Updated support matrix and documentation**: localized README compatibility badges and tested-host notes have been updated to include `0.4.0-alpha.2`.

## [1.5.27] - 2026-12-26

### Stable Read-Only Attributes for Companion Extensions

- **Expose consistent read-only `data-*` attributes on skill rows, source groups, and skill details**: external companion extensions can now identify skills and sources directly without parsing visible display text or hidden path labels (#116, thanks @Sheldon-Bacchus).
  - Skill rows (across source, category, repository, and project views) now carry `data-skill-name` (canonical skill directory name), `data-source-key`, and `data-skill-path` (`SKILL.md` file path when available).
  - Source group containers (in both default and repository-grouped views) now carry `data-source-path` (active source root directory path when available) alongside `data-source-key`.
  - Skill detail dialogs now carry `data-skill-name` (canonical skill name), `data-source-key`, and `data-skill-path` (`SKILL.md` file path when available).
- **Zero visual or behavioral change**: optional attributes are omitted when empty or unavailable, and existing layouts, styles, and backend behavior remain unchanged.

## [1.5.26] - 2026-12-26

### Fix Invocation Display for Model-Only Skills

- **Show accurate invocation policy in skill details**: when a skill sets `user-invocable: false` in `SKILL.md` (callable automatically by the model but excluded from `/` manual invocation), **Skill details → Invocation** now correctly displays **Model only (user-invocable: false)** (Chinese: `仅模型调用（user-invocable: false）`; Russian: `Только для модели (user-invocable: false)`) instead of **Model + Manual** (#126, thanks @gufifbdb).
- **Keep list presentation and token estimates consistent**: list rows stay clean without adding extra badges, and enabled model-only skills continue to use the standard system-prompt token tooltip and summary count because they remain visible in the model catalog.

## [1.5.25] - 2026-12-25

### Single-Skill ClawHub Updates & Unknown Version Reconciliation

- **Check and update individual ClawHub skills from the skill list**: in **Global skills** and **Project skills**, ClawHub-installed skills now show a **Check for updates** action in the row **More** menu. Clicking it checks only that skill, opens the update preview dialog right on the current list, and refreshes the list afterward without switching tabs or leaving stale messages behind (#125, thanks @KunCheng-He).
- **Reconcile legacy ClawHub records missing a version number**: when an older install has a saved file baseline and its current files already match the target version, the verification dialog now explains that only the version record is missing and offers **Mark as up to date** to record the version without replacing files or creating a backup (#125).
- **Clearer version status and empty-diff dialogs**: unrecorded ClawHub versions now display **Version unrecorded** with a **Verify version** action instead of misleading update arrows; already up-to-date skills show a direct notice without opening an empty preview; and legacy installs missing a file baseline that already match the target package show a clear single-version notice with only a **Close** button instead of a disabled replacement action (#125).

## [1.5.24] - 2026-12-24

### On-Demand Skill Selection While a Source Is Disabled

- **Enable individual skills without turning on the entire source**: when a source (such as WorkBuddy with dozens of skills) is turned off, you can now toggle individual skills on directly. The source header displays an **On-demand · N selected** badge with contextual hints, while unselected and newly added skills remain off and other plugins' same-name skills are not blocked (#123, thanks @WYCisme).
- **Clear selections and restore your previous configuration**: turning the source switch off while in on-demand mode clears the current selections without overwriting your previous per-skill settings, and turning it back on restores that configuration. Turning off the last selected skill also returns the source to the closed state.
- **Consistent behavior across views and safe cleanup**: on-demand badges, hints, and counts stay consistent across source-folder, repository, and project views, and search or status filters do not alter the total selected count. Invalid or non-loadable skills cannot be newly selected; if a selected skill becomes unavailable or a project source directory is removed, the entry stays available so you can uncheck or clear it, and recreating the directory does not silently revive old selections.
- **Narrow-screen multilingual layout and error feedback**: wrapped source headers on narrow panes so Chinese, English, and Russian on-demand badges remain fully visible without clipping or crowding the toggle switch, aligned mode hints with skill titles, refreshed state automatically after server or network failures without replaying requests, and added status/alert accessibility roles to main panel feedback.

## [1.5.23] - 2026-12-24

### DeepSeek Harness 0.4.0-alpha.1 & 0.3.0-rc.5 Compatibility

- **Support DeepSeek Harness `0.4.0-alpha.1` and `0.3.0-rc.5`**: Skills Manager now installs and runs on the `0.4.0` host generation and `0.3.0-rc.5`, widening the supported host range to `>=0.2.2-rc.1 <0.5.0-0` while preserving backward compatibility across `0.2.2-rc.1` through `0.3.x`.
- **Keep project workspace discovery working on `0.4.0-alpha.1`**: updated workspace resolution to follow the new host environment directory structure so listing, opening, creating, importing, and toggling project skills continue to work normally on both `0.4.0` and earlier hosts.
- **React 19 compatibility**: widened React peer compatibility so installation succeeds cleanly alongside both React 18 and React 19 hosts.
- **Updated support matrix and documentation**: verified compatibility across `0.2.2-rc.1`, `0.2.2-rc.5`, `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3`, `0.3.0-rc.4`, `0.3.0-rc.5`, and `0.4.0-alpha.1`, with localized README compatibility badges and notes updated to match.

## [1.5.22] - 2026-12-23

### ClawHub Version Checks, Updates & Rollback, plus External Lock Recognition

- **Check, update, and roll back installed ClawHub skills**: **Discover Skills → ClawHub** now shows an installed skills panel where you can check for the latest version, preview release notes and file changes, back up and update in place, and restore the previous version when needed (#122, thanks @Hefeizhang-doc).
- **Safeguards for local edits and legacy installs**: newly installed ClawHub skills record their version automatically and ask for confirmation before overwriting local edits. Older installs without a saved file baseline warn clearly that local edits cannot be detected automatically before backing up and replacing. Skills distributed directly via external GitHub report clearly that online package updates are not supported.
- **Read-only recognition for external `npx skills` lock files**: the global Shared Agent directory now reads `.skill-lock.json` from its parent directory (or `XDG_STATE_HOME/skills/.skill-lock.json` when using the default directory), and project Shared Agent directories prefer `skills-lock.json` at the project root with fallback to legacy `.skills-lock.json`. External lock files are strictly read-only (#122).
- **Quick repository links and update-check shortcut**: skills with a recognized HTTPS source repository that are not managed by this plugin now show an **Open source repository** action in the **More** menu. The **Global skills** and **Project skills** toolbars also add a **Check updates** shortcut that switches straight to **Discover Skills → Git Repos** and checks repositories for updates.

## [1.5.21] - 2026-12-23

### Auto-hide Empty Workspaces in Project Skills Dropdown

- **Hide workspaces without skills**: the **Project skills** workspace dropdown now hides available workspaces that have no skills and no registered custom source folders, making it easier to find active projects when many workspaces are registered (#121, thanks @Hoomarck). Empty workspaces with registered custom source folders (including missing directories) stay visible so you can still manage or remove them.
- **Clear empty state when no workspaces have skills**: when all registered workspaces are available but none contain any skills, the dropdown is disabled and displays a unified empty-state message.
- **Automatic refresh without jarring jumps**: creating, importing, moving to Trash, restoring skills, or adding, editing, or removing workspace custom sources updates the workspace dropdown automatically. If you remove the last skill from the workspace you are currently viewing, the view stays put until you switch workspaces, switch tabs, or click refresh.
- **Create and import targets remain complete**: the target workspace selector inside the **Create skill** and **Import skill** dialogs still lists all available empty workspaces so you can add the first skill to any workspace.

## [1.5.20] - 2026-12-22

### Russian UI Localization

- **Full Russian interface support**: when DeepSeek Harness is set to Russian, the sidebar entry («Навыки»), settings panel, repository discovery view, destination picker, dialogs, warnings, and error messages now display in Russian instead of falling back to English (#120, thanks @nuoiosa).
- **Natural Russian pluralization and search**: skill counts and summaries follow Russian singular/plural forms across the main panel, upload selector, custom sources, and repository cards; searching for «Только вручную» now matches manual-only skills.
- **Consistent Russian phrasing and narrow-window tab layout**: repository icon tooltips and multi-repository refresh failure lists now display cleanly in Russian without stray Chinese text or punctuation, and long Russian tab labels truncate gracefully with ellipsis and hover tooltips on narrow panes instead of overlapping neighboring tabs.

## [1.5.19] - 2026-12-19

### Shared Agent Nested Skill Deletion and In-Dialog Error Feedback

- **Delete and restore nested and root Shared Agent skills**: skills inside subdirectories under Shared Agent (`.agents/skills`) as well as a root-level `SKILL.md` can now be moved to Trash and restored back to their original location without affecting sibling skills (#117). Directory links and junctions continue to be rejected safely on delete and restore.
- **Show confirmation and form errors inside the open dialog**: when moving a skill to Trash, permanently deleting a Trash item, deleting or editing a category, creating a skill, or saving a skill note fails, the error message now appears directly inside the active dialog instead of behind the backdrop (#117). Reopening or cancelling a dialog clears previous errors cleanly, and failures from requests still finishing after a dialog is closed appear on the main page.

## [1.5.18] - 2026-12-17

- **Verified compatibility with DeepSeek Harness `0.3.0-rc.4`**:
  - **Latest host verified**: skill discovery, repository subscriptions and updates, workspace and project activation controls, and slash-command integration all work normally on DeepSeek Harness `0.3.0-rc.4`, preserving compatibility from `0.2.2-rc.1` up to before `0.4.0`;
  - **Support matrix and documentation updated**: the verified host matrix now covers `0.2.2-rc.1`, `0.2.2-rc.5`, `0.3.0-rc.1`, `0.3.0-rc.2`, `0.3.0-rc.3`, and `0.3.0-rc.4`, with multi-language README compatibility notes updated to match.

## [1.5.17] - 2026-12-17

### Layout Fixes for Long Paths and Labels in Dropdown Controls

- **Keep long workspace paths and source filters within the settings panel**: in **Project skills** and **Global skills** (as well as repository filter toolbars), selecting a workspace path or custom source with a very long name or path no longer stretches the dropdown button past the right edge of the settings dialog or pushes the search box and toolbar buttons out of view (#118). Long dropdown labels now truncate smoothly with an ellipsis while keeping the status filter, search input, and action buttons visible and usable on DeepSeek Harness `0.3.x`.
- **Prevent modal form dropdowns from overflowing dialogs**: dropdown selectors inside skill creation, import, move, and source folder dialogs now stay bounded to the dialog width and truncate overly long workspace names or paths cleanly instead of expanding past the modal border.

## [1.5.16] - 2026-12-16

- **Verified compatibility with DeepSeek Harness `0.3.0-rc.3`**:
  - **Latest host verified**: skill discovery, repository subscriptions and updates, workspace and project activation controls, and slash-command integration all work normally on DeepSeek Harness `0.3.0-rc.3`, preserving compatibility from `0.2.2-rc.1` up to before `0.4.0`;
  - **Support matrix and documentation updated**: the verified host matrix now covers `0.2.2-rc.1`, `0.2.2-rc.5`, `0.3.0-rc.1`, `0.3.0-rc.2`, and `0.3.0-rc.3`, with multi-language README compatibility notes updated to match.

## [1.5.15] - 2026-12-15

### GitHub Repository Row Metadata, Stars, and Updatable Skills Summary

- **Compact repository version metadata, resolved default branch, and GitHub stars**: repository rows in **Discover** -> **Git repositories** now display the active branch (resolving the real default branch instead of a generic placeholder), short commit hash, optional subdirectory, and GitHub star count in a single metadata line without clipping the star badge on narrow rows or long branch names (#109).
- **Clickable repository links and sharper brand icon**: GitHub repository titles now open the corresponding repository, branch, or subdirectory directly in a new tab without collapsing the row, with safe handling for subdirectory names containing special characters and an aligned GitHub brand icon (#109).
- **Non-blocking star updates and preserved metadata**: checking repository updates returns scan results immediately without waiting for GitHub star requests, preserves previously fetched branch names and star counts when transient network errors occur, and pauses briefly before retrying failed star lookups.
- **Promoted Check updates button and collapsible Updates summary panel**: the **Check updates** action now stands out as a primary toolbar button, and available updates appear in a collapsible summary panel filtered by your current search, source, and status selections, showing distinct skill counts and installed copy locations with direct **Review update** and **Update all** actions (#109).

## [1.5.14] - 2026-12-15

### Bulk Secondary Install & Preflight Conflict Detection for Subscribed Repository Skills

- **Batch-install already-installed repository skills into additional destinations**: in **Discover Skills** -> **Git repositories**, selecting an already-installed copy or skill now activates the **Install** action on the bulk toolbar (deduplicated per skill even when multiple copies of the same skill are checked), letting you roll out subscribed skills to extra workspaces or user directories in one batch (#115).
- **Real-time same-destination conflict preflight**: switching target workspaces or user directories in the bulk install preflight modal immediately flags skills that already exist at the chosen destination as conflicting and skips them safely before execution, disabling **Run** if nothing runnable remains.
- **Cleaner toolbar & visible selection checkboxes**: the bulk **Install** button now stays hidden when none of the selected skills are installable, and selection checkboxes across repository skills and category assignment modals remain properly sized and visible on DeepSeek Harness `0.3.0-rc.2`.

## [1.5.13] - 2026-12-15

### DeepSeek Harness 0.3.0-rc.2 Host Compatibility

- **Verification baseline moved to `0.3.0-rc.2`**: creating, importing, moving, scoping, and toggling skills now runs against DeepSeek Harness `0.3.0-rc.2`, preserving backward compatibility from `0.2.2-rc.1` onward (`>=0.2.2-rc.1 <0.4.0-0`);
- **Support matrix streamlined**: compatibility verification now covers milestone hosts `0.2.2-rc.1`, `0.2.2-rc.5`, `0.3.0-rc.1`, and `0.3.0-rc.2`, removing intermediate alpha releases from routine checks, with all localized READMEs updated.

## [1.5.12] - 2026-12-14

### Per-Workspace Custom Read-Only Skill Directories

- **Add custom read-only skill sources per workspace in Project Skills**: in the **Project Skills** tab, open **Source folders…** from the header ➕ menu to register unlisted skill directories (such as a team or custom agent folder like `.my-agent/skills`) for the selected workspace, supporting both workspace-relative paths and external absolute paths (up to 32 per workspace). Discovery, toggles, and DSH session loading remain scoped strictly to that workspace without moving or altering files on disk (#107).
- **Dot-directory scanning and full source management**: enter `.` or a parent folder in workspace **Source folders…** and click **Scan subfolders** to automatically discover hidden dot-prefixed skill directories such as `.xxxx/skills` inside the workspace. Workspace custom sources support inline path editing, source- and skill-level toggles, categories, custom notes, and safe removal, and remain listed for repair or removal when a configured folder goes missing (#107).
- **Orphaned configuration detection and cleanup**: if a workspace with registered custom directories is later removed from DSH, **Source folders…** surfaces those orphaned registrations for one-click cleanup.
- **Downgrade note**: per-workspace custom directory registrations are stored in `~/.dsh/skills-manager/roots.json` alongside global custom sources. If you downgrade to `1.5.11` or earlier and modify source folder settings, the older writer will not preserve workspace custom registrations (skill files on disk remain untouched).

## [1.5.11] - 2026-12-13

### DeepSeek Harness 0.3.0 Host Compatibility

- **Verification baseline moved to `0.3.0-rc.1`**: creating, importing, moving and enabling skills now runs against the newest `0.3.0` release candidate. Every host from `0.2.2-rc.1` upward keeps working exactly as before.
- **Support matrix trimmed to milestone hosts**: compatibility is verified on `0.2.2-rc.1`, `0.2.2-rc.5`, `0.2.3-alpha.4` and `0.3.0-rc.1`; the intermediate alpha releases in between are no longer verified separately.

## [1.5.10] - 2026-12-12

### DeepSeek Harness 0.3.0 Host Compatibility

- **Install and update on DeepSeek Harness 0.3.0 hosts**: the 0.3.0 host generation now admits Skills Manager, so `@latest` installs and updates are no longer refused as an incompatible plugin version. Verified on the official `0.3.0-alpha.1` host while the existing `0.2.2-rc.1` through `0.2.3-alpha.4` verification stays valid; the supported range now runs from `0.2.2-rc.1` through every `0.3.x` release, and the `0.4.0` generation remains blocked.
- **No more host deprecation warnings in restricted sandboxes**: creating a skill in a read-only or workspace-write session no longer makes the host warn about the way the session's sandbox mode is read. Approval prompts appear under exactly the same conditions as before.

## [1.5.9] - 2026-12-10

### Hide Deleted Workspaces in Project Skills Selector

- **Exclude unavailable workspaces from the Project Skills dropdown**: the workspace selector on the Project Skills page now lists only available registered workspaces and performs duplicate-name path disambiguation only across visible entries, preventing deleted directories from lingering as disabled options (#108). When all registered workspaces are unavailable, the empty-state notice remains shown cleanly.
- **Sync workspace deletions from the host sidebar in real time**: subscribed to the host `workspaces.list` store with signature deduplication (ignoring session-only updates) so removing a workspace from the DSH sidebar immediately updates an already-open Project Skills view, falls back to a remaining available workspace, and clears stale detail caches for removed paths (#108).

## [1.5.8] - 2026-12-07

### DeepSeek Harness 0.2.3-alpha.4 Host Compatibility

- **DeepSeek Harness 0.2.3-alpha.4 host support**: verified and aligned compatibility with official host `0.2.3-alpha.4` (supporting `0.2.2-rc.1` through `0.2.3-alpha.4`), ensuring stable skill management across the latest Web and Desktop host runtimes.

### Abort In-Flight Git Repository Fetches on Plugin Disable

- **Stop active Git operations when disabling the plugin**: disabling or unloading Skills Manager now immediately aborts any ongoing remote repository checks and Git fetches, cleans up temporary staging directories instead of continuing in the background or writing to local repository cache and state files, and returns a clear localized cancellation message (#106).

## [1.5.7] - 2026-12-01

### Symlink & Junction Support for User Roots, Directory Picker, and Local Imports

- **Valid symlinks and Windows junctions for user skill roots**: allowed reading, creating, editing, trashing, restoring, and installing or updating repository skills when user `.dsh` / `.agents` roots or their `skills` directories point to real target directories (such as another drive), instead of rejecting writes as unsafe (#104). Broken links, cyclic links, links to files, top-level directory symlinks inside skill roots, and symlinked project-level `.dsh` / `.agents` roots remain restricted or blocked.
- **Directory picker and local import symlink support**: displayed valid directory symlinks and Windows junctions in the directory picker while filtering out broken and file links, supported importing skills from sources containing valid symlinks by materializing linked targets as regular files, and ensured the 64-level import depth limit applies strictly to directories rather than regular files inside a depth-64 directory.
- **Clearer repository directory error feedback**: separated unavailable/non-directory repository errors from invalid or disallowed symlink errors with dedicated Chinese and English client error messages.

## [1.5.6] - 2026-11-29

### DeepSeek Harness 0.2.3-alpha.3 Host Compatibility

- **DeepSeek Harness 0.2.3-alpha.3 host support**: verified and aligned compatibility with official host `0.2.3-alpha.3` (supporting `0.2.2-rc.1` through `0.2.3-alpha.3`), ensuring stable skill management across the latest Web and Desktop host runtimes.
- **Compatibility matrix and runtime verification**: updated published host compatibility documentation and strengthened automated compatibility and Node.js runtime checks across supported environments.

## [1.5.5] - 2026-11-24

### DeepSeek Harness 0.2.3 Host Compatibility and UI Localization

- **DeepSeek Harness 0.2.3 host support**: fully supported the latest official host 0.2.3-alpha.2, ensuring stable skill management and smooth operation across latest host environments.
- **UI localization and date formatting resilience**: improved locale and timestamp detection across different host generations, ensuring dates in the trash bin and interface strings adapt seamlessly to user locale preferences.

## [1.5.4] - 2026-11-24

### Settings Navigation Icon Compatibility Fix

- **Custom host settings icon restoration**: fixed an issue where the navigation icon for the "Skills" section could disappear or appear blank in custom desktop hosts like DS-Bot, restoring visual consistency with other settings entries (#49).
- **Navigation icon display stability**: improved icon rendering across various UI skins and desktop host environments to ensure stable and unified appearance (#49).

## [1.5.3] - 2026-11-23

### Multiline Skill Description Separators

- **Preserve separators in multiline descriptions**: supported retaining horizontal separator lines (`---`) inside block scalar descriptions (`|-`, `|`, `>-`) without truncating description content or dropping following metadata (#99).
- **Ensure skill metadata integrity**: guaranteed that skill names, authors, and configuration fields defined after multiline descriptions are properly recognized and displayed in the skill manager UI (#99).

## [1.5.2] - 2026-11-23

### Lightweight Host and Reverse Proxy Support

- **Standalone and lightweight host compatibility**: fully supported loading and managing agent skills in lightweight and single-process host environments (such as dsh-go) without central connection services (#84).
- **Flexible reverse proxy deployment**: supported accessing plugin interfaces through arbitrary reverse proxy sub-paths, ensuring reliable access across varied deployment topologies and intranet environments (#84).

### Network Stability and Transfer Protection

- **Robust transfer handling**: improved response handling when transferring large payloads or encountering interrupted client connections, preventing stalled requests and improving reliability during network instability.

## [1.5.1] - 2026-11-23

### Category Custom Reordering and Natural Sorting

- **Category reordering and natural sorting**: added "Move up" and "Move down" actions on category cards to customize the display order of categories; provided a quick "Sort by name" action in the source toolbar to instantly sort categories in ascending or descending natural order (#98).

### Category Name Length Limit

- **64-character category name limit**: expanded the character limit for category names from 24 to 64 characters, allowing more expressive category names; added truncation styling and full text tooltips for long category names in the interface (#98).

## [1.5.0] - 2026-11-19

### Host Compatibility Matrix

- **DeepSeek Harness 0.2.2-rc.5 support**: verified full compatibility with DeepSeek Harness `0.2.2-rc.5`, aligning the supported host matrix to `>=0.2.2-rc.1 <0.3.0-0`. Users on `0.1.x` hosts should install plugin `1.1.23`; users on `0.2.0.x` or `0.2.1.x` hosts should install plugin `1.4.12` instead of `@latest`.

### Native Switch Interaction

- **Host-native Switch alignment**: updated toggle switches across skill lists and details to align with the host's native Switch styling and interactive feedback, delivering consistent toggle transitions and accessible state indication.

### Skill Management Experience

- **Smoother skill workflows**: optimized search responsiveness, category keyboard submissions, and local skill package parsing for a cleaner, faster management workflow.

## [1.4.12] - 2026-11-18

### Search Input Clear Button

- **Search input clear button**: added a dedicated clear button (`×`) on the right side of search inputs across skill lists, repositories, and discovery catalogs (#96).
- **Quick clear via click or Esc**: the clear button appears when there is text in the search box; clicking it or pressing `Esc` instantly clears the search query and restores the full list while retaining input focus.

### Category Modal Keyboard Interaction

- **Submit category on Enter**: pressing `Enter` inside the category name input when creating or renaming a category now immediately submits the action, providing a seamless keyboard workflow.

### Compatibility

- Verified full compatibility with DeepSeek Harness `0.2.2-rc.4`, smoothly supporting the latest Web and Desktop runtimes.

## [1.4.11] - 2026-11-16

### Official Office Built-in Skills Management Support

- **Manage DSH official Office built-in skills**: added full support for discovering and managing official Office skills introduced in DeepSeek Harness 0.2.2-rc.2 and above (such as `office`, `office-docx`, `office-pptx`, and `office-xlsx`) (#95).
- **Source and per-skill toggle control**: when the host environment includes built-in Office skills, the "Official Office" source automatically appears in the skills list (older hosts without these skills maintain a clean view); allows users to view skill details, estimate Token costs, and add categories or custom notes; seamlessly supports toggling the entire Office source or individual Office skills, ensuring disabled skills are immediately excluded from model invocation.

## [1.4.10] - 2026-11-15

### Entry Location Preference Persistence Fix

- **Persist entry location preference across restarts**: fixed an issue where configuring the skills manager entry location to "sidebar only" (or any chosen preference) would be reset to show in both locations upon restarting DeepSeek Harness, causing the skills manager item to unexpectedly reappear in the settings page (#94). Selected placement preferences now remain stable and preserved across application restarts.

## [1.4.9] - 2026-11-15

### Complex Skill Catalog Installation & Mid-Run Cancellation

- **Uncap complex skill catalog install limits**: resolved an issue where installing complex productivity skills containing extensive templates, scripts, and references (such as `ppt-master`) from community catalogs was erroneously blocked as invalid or oversized data (#93). Full support is now in place for complex skill packages spanning hundreds of files and tens of MiBs.
- **Stop catalog downloads**: when installing from an online catalog, the modal offers a Stop button during the download phase. Users can halt slow downloads at any time; the download is aborted without writing any files and the UI becomes usable again immediately.
- **Honest cancellation boundaries**: local repository install, uninstall, and delete are atomic writes that would leave partial state if interrupted, so they no longer show a stop button and simply report progress. Bulk operations can still be stopped safely between items.

## [1.4.8] - 2026-11-14

### Full File Access Mode Skill Creation Deadlock Fix

- **Resolve skill creation rejection in Danger Full Access mode**: fixed an issue where AI attempts to create skills using the `create_skill` tool were automatically rejected and falsely reported as "user rejected" when running in full file access mode (`danger-full-access`).
- **Prevent unattended mode deadlocks**: ensured skill creation tools can execute smoothly without unexpected approval interruptions when strict unattended policy (`approval: never`) is configured, eliminating deadlocks where the AI repeatedly asks the user for authorization (#92).

## [1.4.7] - 2026-11-14

### Repository Bulk Operations & Cancellation Support

- **Uncap batch operation limits**: removed the 100-item batch ceiling across repository selection, bulk installation, uninstallation, and updates. Users can now select and bulk-process large repositories containing hundreds of skills (such as `google/skills` with nearly 200 skills) in a single action (#90).
- **Live batch progress feedback**: display real-time operation progress and skill names during bulk tasks, with text truncation preventing layout overflow for long skill identifiers.
- **Cancel batch operations at any time**: a responsive Stop button is available in the dialog footer throughout bulk execution. Users can safely halt running batches at any point; completed items are preserved and the summary accurately reports both finished and unexecuted skills (#90).

## [1.4.6] - 2026-11-13

### Skill Token Cost Estimation & Display

- **Inline description token badges**: displays estimated description token counts directly in skill rows, with full description/body token breakdowns on hover and keyboard/screen-reader accessibility support.
- **Persistent system prompt token total**: the status bar now displays the live sum of description tokens across all active, model-invocable skills, giving users clear visibility into persistent system prompt costs.
- **Invocation policy and status awareness**: distinguishes manual-only (`disable-model-invocation: true`), blocked, disabled, and overridden skills with precise tooltip notes clarifying that they do not stay in the persistent prompt catalog.
- **Detailed token breakdown in modals**: skill detail views now present formatted token counts for both description and body alongside runtime loading notes.

### Compatibility

- Verified full compatibility with DeepSeek Harness `0.2.2-rc.3`, smoothly supporting the latest Web and Desktop runtimes.

## [1.4.5] - 2026-11-13

### Settings UI Standardization

- Unified settings header card: wrapped the header in an elevated card container using standard design tokens for light and dark themes.
- Native button and icon styling: updated the issue feedback action to use the host's native pen icon and outline button primitive.

## [1.4.3] - 2026-11-12

### Compatibility & Maintenance

- Verified full compatibility with DeepSeek Harness `0.2.2-rc.2`, covering all `0.2.x` RC hosts (`0.2.0-rc.1` through `0.2.2-rc.2`).
- Align development dependencies with official `0.2.2-rc.2`, Cordis `4.1.0`, and Schemastery `3.19.0`, and update compatibility badges and verified host lists across all README manuals.

[中文](CHANGELOG.zh-CN.md)

## [1.4.2] - 2026-11-12

### New Features

- **Discover and browse built-in Agent Preset skills**: skills bundled with official built-in presets (such as Creator Mode) are now automatically discovered, categorized, and presented at the bottom of the global skills list with read-only detail inspection (#86).
- **Full skill lifecycle management for custom Agent Presets**: custom Agent Preset folders using absolute paths enjoy full parity with standard skills — toggle individual skills or the entire preset source on/off (actively intercepted in host runtime), organize categories and notes, create, upload, import from folders, install/uninstall via Git repositories and registries, move to Trash, and restore back to the original preset folder (#86).
- **Three-way Destination Picker**: creation, import, and repository installation modals now allow selecting between Global (User), Workspace (Project), and Custom Agent Preset targets, while preventing unsafe writes to preset paths that overlap with global directories (#86).

### Behavior Changes

- **Localized preset display and multi-folder disambiguation**: built-in preset labels automatically adapt to the host locale, and presets configured with multiple skill folders are numbered sequentially across all views, filters, repository copy tags, and Trash (#86).
- **Read-only built-in and relative presets**: official built-in presets and relative-path presets remain read-only without toggles, whereas custom absolute-path presets support full toggling and lifecycle management (#86).
- **Refined conflict detection in repositories**: repository skill lists no longer report false-positive conflicts against read-only built-in preset skills, while preserving duplicate protection across user, custom preset, and external Agent sources.

[中文](CHANGELOG.zh-CN.md)

## [1.4.1] - 2026-11-10

### New Features

- **Distinguish invocation policy from manager state in skill list**: skills declaring `disable-model-invocation: true` in `SKILL.md` now display a native host "Manual only" badge beside the skill name with an informative hover tooltip (model cannot invoke automatically; manual invocation via / remains available). Standard skills stay visually silent to prevent clutter (#85).
- **Single-field clarity in skill details**: skill details now feature a dedicated single-line "Invocation" attribute clearly stating whether the skill is "Model + Manual" or "Manual only (disable-model-invocation: true)", eliminating redundant deduced state comparisons (#85).
- **Search by invocation mode**: typing keywords such as "Manual only" or "manual" in the list search box instantly filters and matches skills declared for manual invocation only (#85).

[中文](CHANGELOG.zh-CN.md)

## [1.4.0] - 2026-11-09

### New Features

- **Full support for 8 host languages**: added plugin metadata manifests (`locale/*.json`) and comprehensive documentation for German, Spanish, French, Japanese, Portuguese, and Russian, delivering native descriptions and guides across all supported host locales.

### Behavior Changes

- **Retire in-panel update entry and toggle**: the plugin's installation and update lifecycle is now managed uniformly by the DSH host plugin manager. The "Check for updates" button in the header and the redundant update toggle in bundle settings have been removed.
- **Enrich standard plugin metadata**: added publisher details, standardized icon export paths, and declared manifest version for seamless compatibility with host package managers.

[中文](CHANGELOG.zh-CN.md)

## [1.3.1] - 2026-11-09

### Behavior Changes

- **Toolbar layout optimized to prevent boundary clipping**: on the default DSH desktop window, top-right action buttons such as "Import skill" and "Source folders" are no longer cut off by the container boundary (#83).
- **Consolidate grouping and invocation status filters**: the separate "Group by" and "Status" menus are combined into a single multi-section dropdown that displays current active filters adaptively when closed, freeing up horizontal space.
- **Unify action buttons into an add menu**: action buttons across Global Skills and Project Skills tabs are standardized to a Refresh button and a "➕" add dropdown menu, providing consistent access to creating skills, importing skills, and managing source folders.

[中文](CHANGELOG.zh-CN.md)


## [1.3.0] - 2026-11-08

### New Features

- **Bulk operations for skill repositories**: select several entries and install, check for updates, update, restore the previous version, or uninstall in one run. A preflight shows what will run and what will be skipped, and each item reports success, failure, skip, or not run.
- **The batch scope is spelled out in the header**: items hidden by filters stay selected, and the header says so before you run anything.

### Behavior Changes

- **Reinstalling after a permanent delete no longer creates duplicate records**: the same skill used to come back as two source records, which then failed with "install record is ambiguous, choose a location"; there is now always exactly one.
- **A failed permanent delete keeps both the backup and the source record**: if writing provenance or removing the files fails, the trash entry stays and its source record is kept, so you can still restore or retry instead of being left with missing files and a stale record.
- **A state file that already exceeds 16 MiB can still shrink by deleting trash entries**: the write was rejected before, which made the size limit a dead end.
- **An interrupted uninstall recovers on its own**: if a single uninstall fails midway, reopening the repository page confirms the files and restores the source record instead of leaving a dangling trash entry.
- **Batch runs no longer show a possibly wrong progress percentage**: the current phase is shown instead, so concurrent windows cannot interfere. The internal `POST /repositories/progress` endpoint was removed with it, so any external script calling it now gets a 404.
- **A failed batch uninstall no longer certifies an edited copy as installed**: when files change during the move, that copy now shows as untracked (conflicting) and is claimed again automatically once the files match the install record, so both entry points agree about the same failure.
- **Clearing the repository list also clears the selection**: removing the last repository no longer leaves a stale selected count or a persisted selection that comes back later.
- **"Retry failed items" says so when nothing is left to retry**: it no longer does nothing silently when the state changed.
- **Select-all uses a short label**: long repository names no longer push the header out. Checkboxes now use host controls, so keyboard and screen-reader behavior matches the rest of DSH.

[中文](CHANGELOG.zh-CN.md)


## [1.2.35] - 2026-11-06

### Behavior Changes

- **Skill repositories are fetched on demand, and size limits apply while downloading**:
  - every repository source now downloads only the skill directories, so README images and other unrelated assets no longer count; this requires Git on the machine, and adding a repository asks you to install Git when it is missing;
  - size limits take effect during the transfer: free disk space is checked first, and an oversized repository stops immediately with the real limit and the actual size instead of failing after the download;
  - installing reuses the already scanned checkout, so nothing is downloaded twice;
  - upgrade note: the first install from a repository added before this version shows "repository cache missing or expired, refresh the repository and retry" — one refresh migrates it.

[中文文档](CHANGELOG.zh-CN.md)

## [1.2.34] - 2026-11-06

### Improvements

- **Load large skill repositories without size-limit errors** (Issue #79):
  - GitHub repositories are now fetched on demand: only directories containing `SKILL.md` are downloaded, so README screenshots and other unrelated assets no longer count against the size limit (the reported 235 MiB repository now transfers about 20 MiB while listing all 177 skills);
  - Repository scanning and installation are no longer capped by the old 32 MiB archive limit; when no usable local Git is available, the plugin falls back to the previous full-archive download;
  - The snapshot version badge now shows the Git commit of GitHub repositories.

[中文文档](CHANGELOG.zh-CN.md)

## [1.2.33] - 2026-11-05

### Improvements

- **Allow closing the repository management modal during updates and scans** (Issue #78):
  - In the "Discover Skills -> Manage Repositories" panel, clicking the top-right close button (X) now immediately closes the modal while repository updates or initial scans are in progress.
  - Background refresh tasks continue smoothly with progress visible on the main page, avoiding modal freeze during network delays.

[中文文档](CHANGELOG.zh-CN.md)

## [1.2.32] - 2026-11-05

### Security & Compatibility

- **Require authenticated host connection for management routes** (PR #76):
  - Completely remove legacy raw HTTP fallback routes; privileged management APIs and plugin updater strictly require authenticated host services and fail-closed with a warning when absent, improving defense-in-depth.
  - Enforce strict same-origin validation on plugin updates, improving overall runtime security.

[中文文档](CHANGELOG.zh-CN.md)

## [1.2.31] - 2026-11-05

### Added & Improvements

- **Add "Group by source repository" view** (PR #69):
  - Toggle between "Source directory" and "Source repository" directly in the skills management list.
  - Automatically aggregates skills under each source directory into repositories and subdirectories using verified install records, lockfiles, and skill metadata.
  - Automatically identifies platform brand icons (GitHub, GitLab, Gitee, and Git for self-hosted instances) matching native group action button styles.
  - Extends skill search to match against repository names and in-repository category paths.
- **Auto-approve skill creation in danger-full-access mode** (Issue #77):
  - Skips redundant approval prompts when invoking the skill creation tool inside sessions configured for full file access, avoiding unexpected rejections in unattended mode.

[中文文档](CHANGELOG.zh-CN.md)

## [1.2.30] - 2026-11-04

### Compatibility & Dependencies

- Align with official DSH `0.2.2-rc.1` release; upgrade development dependencies to `0.2.2-rc.1`.
- Clean up obsolete alpha versions from the host compatibility matrix; support all `0.2.x` RC hosts (`0.2.0-rc.1` through `0.2.2-rc.1`).
- Update documentation badges and verified build ranges.

## 1.2.29 - 2026-11-04

- Fix settings navigation icon fallback to generic gear on legacy hosts, ensuring the custom skills icon displays properly.
- Fix settings section disappearing when toggling the skills manager entry location between sidebar and settings on legacy hosts.
- Improve navigation icon selector compatibility with external settings theme skins.

## 1.2.28 - 2026-11-03

- Integrate official native settings navigation icon slot: present dedicated vector icon on newer hosts while maintaining graceful compatibility with older hosts to prevent dual icons.

## 1.2.26 - 2026-11-01

- Improve responsive layout on mobile and narrow viewports:
  - Prevent ugly single-character wrapping on segmented view tabs (Global/Project/Repositories/Trash);
  - Upgrade summary stats cards into a 2x2 grid on narrow containers, saving 50% vertical height and improving above-the-fold space utilization;
  - Support responsive wrapping for filter toolbar on narrow screens, letting the search input span the full second row to completely eliminate clipping overflow.

## 1.2.25 - 2026-11-01

- Support arbitrary public Git hosting platforms and proxy mirrors (Issue #74):
  - Allow adding any valid Git HTTPS / HTTP repository URLs, including GitLab, Gitee, GitCode, Codeup, self-hosted Git services, and GitHub acceleration proxy mirrors (such as `gh-proxy.com`);
  - Automatically detect the repository platform and display brand icons (GitHub, GitLab, Gitee, and a generic Git icon for self-hosted / other servers);
  - Add remote connectivity checks prior to adding repositories with clear error messages for unreachable URLs;
  - Improve checkout support for large skill repositories, preventing unexpected size limit rejections during clone;
  - Adopt host native refresh and rotating loading icons, resolving distortion and visual overlap to align seamlessly with DSH host appearance.

## 1.2.24 - 2026-10-31

- Support custom skill notes without modifying `SKILL.md` (Issue #73):
  - Add "Edit note" option under skill card "More" menu to record custom descriptions and usage scenarios;
  - Display custom notes directly on skill cards while preserving the original prompt description in tooltip;
  - Support searching skill cards by custom notes keywords;
  - Store notes safely in plugin display mapping layer without modifying underlying `SKILL.md` files;
  - Automatically cleanup note entries upon permanently deleting trash items or removing custom sources, while protecting active skills with the same name.

## 1.2.23 - 2026-10-29

- Refactor API routes to host `connection.fetch.register`:
  - Delegate API routes to host `connection.fetch.register`, unifying network admission and cookie authentication with official host semantics;
  - Remove bespoke host fence and `webStartup` inspection, preventing Cordis Context Proxy errors from un-injected property access;
  - Rely on host `connection.admit` for loopback, listener bind addresses, and `--trusted-host` entries;
  - Notice for reverse proxy and custom domain deployments: configured trusted domains should be passed via host `--trusted-host` option.
- Distinguish workspace path error reasons and preserve errno in diagnostics (Issue #72):
  - Differentiate `ENOENT`/`ENOTDIR` as `warning.project.missing` and `EACCES`/`EPERM` as `warning.project.unreadable` with errno;
  - Display granular error reasons in workspace dropdown when paths are unavailable.

## 1.2.22 - 2026-10-29

- Fix 403 Forbidden Host on DSH 0.2.x with LAN IP and remote access (Issue #71):
  - Completely remove legacy DSH 0.1.x `webRuntime` access, preventing Cordis Context Proxy errors from short-circuiting service fallback;
  - Fully align with DSH 0.2.x `webStartup` service to properly inherit `--trusted-host` entries;
  - Admit `--host` listener bind address authorities across arbitrary ports matching host fence semantics, resolving 403 errors when accessing via LAN IP;
  - Extract authority host from `--public-url` when specified;
  - Add `DSH_SKILLS_MANAGER_TRUSTED_HOSTS` environment variable fallback (comma-separated list of accepted authorities) for reverse proxy and custom domain deployments.

## 1.2.21 - 2026-10-28

- Fix Windows transient directory rename locks: Reuse `renameWithRetry` across atomic skill copy, upload staging, skill creation, and repository updates to automatically retry on transient `EPERM`/`EBUSY` locks caused by background filesystem indexers or antivirus scanners, preventing spurious "Import failed" errors.

## 1.2.20 - 2026-10-26

- Support registering custom skill sources: Allow adding skill folders for third-party agents outside the built-in list as read-only external sources, persisted to the `customSources` section in `roots.json` with full support for grouping, categories, and toggles (Issue #67, PR #68).
- Scan product directories for skill candidates: Add automatic detection of sub-profile skill folders up to two levels down, reporting skill counts, conflicts, and registration states for one-click batch registration (PR #68).
- Refine custom source form UX: Place the display name field before the folder path field; retain the settings modal and smoothly fallback to remaining sources when unregistering a custom source, keeping scan candidates up to date.
- Modal action layout polish: Add visual separation and ample margin between form actions and the global footer buttons, preventing misclicks and visual grouping ambiguity.

## 1.2.19 - 2026-10-25

- Configurable external skill source folders: External read-only agent sources (Codex, Claude Code, Cursor, CC Switch, Google Antigravity, etc.) can now be pointed at custom folders directly from the UI, persisted to `~/.dsh/skills-manager/roots.json` taking precedence over environment variables with immediate effect (PR #66).
- New header "Source folders…" management action with in-dialog source switching, enabling first-time configuration for sources that are empty or have missing default directories.
- Fix custom folder dialog pre-fill: Retain the currently active directory instead of falling back to default, preventing accidental resets when saving without edits.
- Atomic configuration persistence: Commit in-memory root path configuration only after successful disk writes, preventing memory contamination on filesystem errors.
- Responsive custom badge layout: Move the "Custom" badge into the header label to ensure visibility even when paths are hidden in narrow container widths.

## 1.2.18 - 2026-10-24

- Upgrade host admission policy: Declare `engines.dsh: ">=0.2.0-rc.1 <0.3.0-0"` to support the entire DeepSeek Harness `0.2.x` line (including `0.2.0-rc.1` onwards, future alphas, RCs, and stable releases) without requiring routine plugin version bumps.
- Decouple peerDependencies locks: Broaden all `@deepseek-ai/dsh-*` peer dependencies to the `0.2.x` generation range.
- Upgrade build-time development dependencies: Synchronize all `@deepseek-ai/dsh-*` devDependencies to latest `0.2.1-rc.3`.

## 1.2.16 - 2026-10-24

- Dynamically migrate non-baseline external sources in `migrateManagerStateDocument()`, resolving state lockup and accidental fail-closed disablement when upgrading from older releases (Issue #63).

## 1.2.15 - 2026-10-24

- Recognize Google Antigravity global skills under `~/.gemini/config/skills` with `DSH_ANTIGRAVITY_HOME` override support (#61).

## 1.2.14 - 2026-10-24

- Support DeepSeek Harness `0.2.1-rc.3` while retaining all existing supported versions.

## 1.2.13 - 2026-10-23

- Hide the heading version chip when online updates are disabled alongside the update check action.
- Disable the bundle config toggle with localized diagnostics when online updates are locked by host configuration (`updater: false` or `onlineUpdate: false`), preventing silent 403 bounces.
- Clean up sidebar controller listeners and slots on plugin teardown, invalidating late initialization and rollback responses.

## 1.2.12 - 2026-10-23

- Support opt-out toggle for online updates with a native switch under bundle configuration (Issue #50).
- Support host-level Cordis plugin configuration (`updater: false` or `onlineUpdate: false`) to disable the update endpoint and automatically hide the update action (#50).
- Intercept update requests with HTTP 403 when online updates are disabled (#50).

## 1.2.11 - 2026-10-21

- Resolve API endpoints and plugin self-update URLs against the page base (`document.baseURI`) instead of raw site-root paths, fixing "non-JSON response (HTTP 404)" when DeepSeek Harness is deployed behind a prefix-stripping reverse proxy (Issue #56).
- Handle base URLs lacking trailing slashes and gracefully fall back to literal paths in non-browser and test environments (#56).

## 1.2.10 - 2026-10-21

- Enlarge skill detail dialogs to 760px wide with a spacious, monospace body reader that can be resized vertically (Issue #54).
- Add a one-click "Copy body" button with transient status feedback and full-title tooltips for truncated skill names (Issue #54).
- Unify the wide layout and reading experience across local skills, repository skills, and catalog skills (ClawHub and skills.sh) (Issue #54).
- Preserve Unicode and non-ASCII skill names, preventing Chinese and mixed skill names from being truncated into invalid short candidates (#53).
- Enforce host naming policies with clear diagnostics while allowing historical non-conforming skills to be safely disabled and cleaned up (#53).
- Align the sidebar panel width with the 960px host baseline and adopt native switch controls.

## 1.2.9 - 2026-10-21

- Align the enable/disable switch with lifecycle gatekeeper semantics: disabling globally blocks both model and slash invocations; enabling respects source frontmatter (`disable-model-invocation` and `user-invocable`) without forcing privileges (#43, #51).
- Prevent repository and catalog installations from overriding `disable-model-invocation: true`, keeping user-only skills out of the model `skill-catalog` (#51).
- Restore clean frontmatter policy inheritance when re-enabling a previously toggled skill (#43).

## 1.2.8 - 2026-10-19

- Let the settings page fill the host content column by removing the 820px cap.
- Scroll the modal body when content exceeds the viewport while keeping footer actions visible across create, import, detail, and category dialogs.
- Only decorate settings nav buttons that render the host `svg` as a direct child, so wrapped icons keep the host layout.

## 1.2.7 - 2026-10-19

- Keep the Skills settings nav icon visible under third-party skins by rendering it as an independent CSS mask instead of rewriting the host SVG (#49).
- Align the scope tabs indicator with the 2px inset used by the Skills page.
- Document the environment variables that override each supported agent directory.

## 1.2.6 - 2026-10-18

- Hide native skills when the native DSH source (`~/.dsh/skills`) is turned off in Settings → Skills by publishing a rank-399 overlay with `modelInvocable: false` (#48).

## 1.2.5 - 2026-10-17

- List top-level directory links in writable DSH skill folders (`~/.dsh/skills` and project `.dsh/skills`) as read-only entries. Details and enable/disable work; delete, overwrite, and import replacement are refused (#45).

## 1.2.4 - 2026-10-17

- Align confirmation dialog destructive action styling with host warning patterns, using red outlined buttons for deletion and uninstallation.

## 1.2.3 - 2026-10-17

- Support DeepSeek Harness `0.2.1-rc.2` while retaining all existing supported versions.

## 1.2.2 - 2026-10-17

- Support DeepSeek Harness `0.2.1-rc.1`; supported host versions are `0.2.0-rc.1`, `0.2.0-rc.2`, and `0.2.1-rc.1`.
- Remove intermediate pre-release support for `0.2.1-alpha.1` through `0.2.1-alpha.5`.

## 1.2.1 - 2026-10-17

- After this plugin updates itself, installing or removing other plugins no longer fails the one-day supply-chain check just because this package was published recently.
- Installed copies list the global copy first, then project copies. Location labels use a middle dot, and both the label and the path stay within their half of the row.
- Source paths in Global and Project stay within half the row instead of a fixed 180px. The full path remains in the tooltip.
- Confirmation text sits in the dialog description, and the buttons stay in the footer, so the text is no longer pushed down against the buttons.

## 1.2.0 - 2026-10-17

- Supported hosts are now DeepSeek Harness `0.2.0-rc.1`, `0.2.0-rc.2`, `0.2.1-alpha.1`, `0.2.1-alpha.2`, `0.2.1-alpha.3`, `0.2.1-alpha.4`, and `0.2.1-alpha.5`. Hosts before `0.2.0` are no longer supported. If you still use a `0.1.x` host, install plugin `1.1.23` instead of `@latest`.
- Tabs, dialogs, inputs, and icon buttons use the host controls. The screen no longer depends on Ant Design.
- Search-bar icon buttons use the same outlined buttons as the actions on a skill row.
- Source paths in Global and Project stay on one line and are capped at 180px. The full path remains in the tooltip.
- The project DSH source uses the same name as the global DSH source.

## 1.1.23 - 2026-10-16

- Dialog actions now share one layout: cancel is an outline button, ordinary confirm is solid, and destructive confirm is solid red.
- Renaming a category asks you to confirm, and the button stays disabled until the name changes.
- Source filter choices are text only. Filter controls keep even spacing, and the search field uses the remaining width. Dialog dropdowns use the host menu and fill their column.
- The settings entry uses the same skill icon as Codex UI. It no longer changes another dialog row that merely says Skills, and disabling the plugin restores the original gear.
- GitHub, feedback, and check for updates use the same host outline buttons.

## 1.1.22 - 2026-10-16

- Official DSH Design & Token Alignment: Align completely with official DSH design tokens and bridge Ant Design styles to host semantic CSS variables; adopt the official radius scale (R4/R8/R12/R16/R20/R28) and ensure seamless light/dark and frosted glass theme adaptation (#41).
- Accessible Switch & Primitive Alignment: Refactor skill and category toggle switches to match host Switch primitive dimensions and interactions; replace forced red disabled states with host neutral dark tokens and brand active colors for WCAG contrast and full WAI-ARIA support; unify events on native onClick and align focus-ring tokens (#42).
- Dropdown Polish: Elevate Select trigger style specificity to eliminate hover/open background flashes; align active focus state with host focus rings and apply prominent elevation tokens to popup menus.

## 1.1.21 - 2026-10-15

- Support DSH `0.2.1-alpha.3` while retaining all existing supported versions.
- Allow ordinary user-level Shared Agent skills to be managed, trashed and restored without installation records, preserving discovery, loading and path safety while keeping other agent sources read-only.
- Add real ClawHub / skills.sh search and individual skill installation, with ten-item download-ranking pages and an explicit load-more button.
- Fix concurrent repository operations overwriting catalog state, lost workspace installation badges, and interference between same-name copies; preserve source identity through trash and restore.
- Allow installation beyond 500 source records without discarding active copies or recoverable trash identities; retain the state file's byte-size limit.
- Keep failed recovery from blocking listings and unrelated operations, preserve pending state with actionable warnings, and mark legacy identities with unknown locations rather than guessing directories.
- Improve oversized-response diagnostics, stream cleanup, and cancellation on navigation or unmount; remove unused skill-array expansion.
- Support explicit indentation indicators in YAML block scalars.
- Source tracking above 16 MiB can still be reduced by removing Trash records or legacy identities, without deleting active installation copies. Further growth is rejected.
- Permanent deletion removes Trash files only after source tracking is saved. A catalog skill with a known installation location no longer also shows an unknown-location badge.

## 1.1.19 - 2026-10-14

- Adjust settings navigation section order to ensure stable placement and avoid conflicts with other plugins.

## 1.1.18 - 2026-10-13

- Visual and brand enhancements: integrate official brand logos for ecosystem sources (DSH, WorkBuddy, CC Switch, Codex, Qoder, Cursor, Claude Code, etc.), remove redundant collapse arrows on source cards, and preserve full paths.
- Category UX improvements: collapse category folders by default (expand automatically when searching), add modal for batch-assigning skills with descriptions and search, and support HTML5 drag-and-drop categorization within the same source.
- Source toggle: wire DSH source toggle in persistence and policy layers to align with external sources.
- List streamlining: automatically hide empty external read-only sources in the global view and dropdown selector.
- Repository view: format branch label as default branch and style commit SHA with monospace badge and spacing.
- Disabled external sources no longer hide same-name bundled skills from enabled plugins. Native-source blocking and explicit per-skill disables remain effective, including mixed disabled-source groups (#33, #34).

## 1.1.17 - 2026-10-12

- Support DSH `0.2.1-alpha.2` while retaining all existing supported versions.

[简体中文](CHANGELOG.zh-CN.md)

## 1.1.16 - 2026-10-12

- You can add categories inside each skill source and place skills in them. Categories stay in the manager and do not move files. Each category can be turned on or off together.
- The project tab selects a registered workspace from the dropdown at the top. It no longer lists every workspace collapsed by default, and it no longer treats a plain skills folder at the project root as a skill source.

## 1.1.15 - 2026-10-11

- Creating, importing, and installing from a repository can target a registered workspace. The copy goes to that project's `.dsh/skills`. The user directory stays the default, and the dialog warns that project files may be committed.
- The project tab lists registered workspaces, collapsed by default. Expand one to view and manage its skills.
- The same repository skill can be installed in more than one place. Update, roll back, and uninstall apply only to the copy you select.
- A repository skill that only conflicts with a local copy shows Name conflict and cannot be installed over it.
- If a workspace is no longer registered, or its project root has changed, managing, restoring, or removing that project skill stops. It does not write to another project.
- Creating and importing can also write to Shared Agent. Codex, Claude, and other agent directories stay read-only.

## 1.1.13 - 2026-10-07

- Repository installs can go to DSH skills or Shared Agent. Codex, Claude and other agent directories stay read-only.
- Tracked repository copies can be uninstalled to Trash, including local edits. Restore keeps the original destination.
- Thanks to @funk80rus (#26).

## 1.1.12 - 2026-10-07

- Official Desktop can update this plugin in place. It no longer targets the web profile by mistake.
- A new version is marked with a warning color. Version numbers keep their normal color.
- After updating, fully quit and reopen DSH Desktop.

## 1.1.10 - 2026-10-06

- The installed-plugin list shows “Skills Manager” and a localized description instead of the package name. Titles and descriptions come from `meta.title` and `meta.description` in `locale/zh.json` and `locale/en.json`.
- Installing from GitHub now includes the compiled runtime, so no manual build is required.

## 1.1.9 - 2026-10-04

- Fix a stale `/api/dsh-skills-manager` route after plugin unload or reactivation that could fail startup with `duplicate prefix route` and leave the Skills settings panel unavailable (#25). The route now uses an explicit Cordis effect so restarts and failed startup release it correctly.

## 1.1.8 - 2026-09-30

- Recognize WorkBuddy skills in `~/.workbuddy/skills` and `<project>/.workbuddy/skills`.
- Recognize Qoder (`~/.qoder/skills`, `<project>/.qoder/skills`), Qoder CN CLI (`~/.qoder-cn/skills`), and Qoder CN IDE (`~/.lingma/skills`, `<project>/.lingma/skills`). Qoder CN CLI project skills use the shared Qoder project directory.

## 1.1.7 - 2026-09-30

- Installing a skill from a repository now records the same explicit enable policy as turning the switch on. The skill appears in the slash menu immediately, including when its description is not accepted by the host YAML parser.

## 1.1.6 - 2026-09-30

This release supports DeepSeek Harness `0.2.0-rc.2`. Previously supported versions remain available.

## 1.1.5 - 2026-09-28

This release supports DeepSeek Harness `0.2.0-rc.1`. Previously supported versions remain available.

## 1.1.4 - 2026-09-25

This release supports DeepSeek Harness `0.1.7-rc.2`. Previously supported versions remain available.

## 1.1.3 - 2026-09-24

This release publishes the `0.1.7-rc.1` support. `1.1.1` and `1.1.2` were tagged but not published.

- Compatibility installs pin Cordis plugins to the host's Cordis line, so older rc hosts still boot during release verification.
- The README compatibility sentence now matches the package version.

## 1.1.2 - 2026-09-24

This release publishes the `0.1.7-rc.1` support from 1.1.1. That tag was not published: newer Cordis plugins no longer match the Cordis `4.0.2` pin used by older rc hosts, so those hosts exited before the compatibility check could connect.

- Compatibility installs now pin `cordis-plugin-group`, `cordis-plugin-hmr`, `cordis-plugin-include`, `cordis-plugin-loader`, and `cordis-plugin-timer` to the host's Cordis line.
- Supported hosts remain `0.1.0-rc.8`, `0.1.1-rc.2`, `0.1.2-rc.1`, `0.1.5-rc.1`, `0.1.5-rc.2`, and `0.1.7-rc.1`.

## 1.1.1 - 2026-09-24

This release supports DeepSeek Harness `0.1.7-rc.1` and no longer accepts alpha host versions.

- Supported hosts are `0.1.0-rc.8`, `0.1.1-rc.2`, `0.1.2-rc.1`, `0.1.5-rc.1`, `0.1.5-rc.2`, and `0.1.7-rc.1`.
- `0.1.6-alpha.1`, `0.1.6-alpha.2`, and `0.1.7-alpha.1` are no longer in the compatibility range.

## 1.1.0 - 2026-09-23

This release rebuilds **Settings → Skills** and adds DeepSeek Harness `0.1.7-alpha.1`, while keeping the seven earlier supported versions.

- The page follows the host light or dark theme, with the usual blue controls.
- Refresh, create, and import use round buttons. GitHub, feedback, and check for updates stay small and keep their icons.
- Source and status are compact dropdowns, with search on the same row at the right. Escape closes an open filter or More menu without closing Settings.
- Skills are grouped by source and can be collapsed. Hover a name to read its description. Skill detail matches repository detail: name, description, file path, and a read-only body.
- The enable switch sits at the right of each row. Enabled and disabled labels next to it are gone; shadowed and invalid skills still show a status.
- Check for updates opens a normal dialog, not a centered one. Status sits next to the latest version, and the manual command wraps. Escape closes only that dialog.

## 1.0.1 - 2026-09-21

This maintenance release improves source development, packaging verification and screenshot privacy while retaining the existing plugin runtime interfaces.

### Development and packaging

- Migrate ten source modules to strict TypeScript, retaining the existing plugin architecture and JavaScript runtime entry points. Add domain, host and client contracts, plus positive and negative type tests; include type checking in the main test command.
- Stop tracking `lib` in Git. Run type checks and build automatically before packing, and verify that a clean directory without `lib` produces a package with all runtime files and a loadable server entry point.
- Cover the exact minimum Node.js version 22.19.0 alongside Node.js 24 in CI. Code changes continue to trigger the supported-host compatibility matrix.
- Document supported installation via the npm registry or locally built `.tgz` packages; direct Git/GitHub dependency installation is not supported. Align the English and Chinese development instructions.

### Fixes

- Restore modal focus after an asynchronous form submission disables the focused button, so Escape after an error closes only the plugin dialog instead of the entire host settings page.

### Documentation and privacy

- Crop all nine screenshots to their feature panels, redact local paths, and remove real filenames and project directories from the background. Reduce total screenshot size by 81% with lossless compression.
- Correct the English screenshot caption and align image display sizes with the cropped files.

## 1.0.0 - 2026-09-21

### 1.0 release scope

This release upgrades directly from published 0.1.53 to 1.0.0. The planned 0.1.54 was not released separately; all its changes are included here. The plugin enters the 1.x series, while host support remains limited to the explicitly listed DSH versions.

### New: skill repositories and installation

- Add a Repositories tab alongside Global skills, Project skills and Trash, with public GitHub subscription management.
- Accept owner/repo, HTTPS repository URLs and tree URLs; select a branch, tag or skill subdirectory, or use the default branch.
- Browse collapsible repository groups; search names and descriptions, filter repositories and installation states, and read skill contents, paths and snapshot details.
- Install individual skills into global DSH with their instructions, scripts and resources. Installation does not execute scripts or overwrite same-name skills.
- Show Available, Installed, Name conflict, Invalid format and Update available states, with inline installation progress and success or failure feedback.
- Distinguish local skills from repository installations, link to their GitHub source, and navigate directly to repository update management.
- Removing a subscription preserves installed skills and source tracking.

### New: skill updates and backup rollback

- Combine refresh and update checks into Refresh & check updates. Refresh updates the scan cache and detects changes without replacing local copies.
- Compare content hashes for every skill file, including instructions, scripts and resources; unrelated repository changes do not trigger an update.
- Preview added, modified and deleted files before explicitly confirming backup and replacement.
- Protect local edits by default; overwriting requires Back up local edits and replace. Changes after preview require a new preview.
- Restore the previous version after previewing changes and backing up the current copy, preserving any local edits stored in the backup.
- Use directory replacement and failure rollback, including recovery from tracking-write failures. Historical backups are retained without automatic cleanup.

### Downloads and reliability

- Download ZIP archives directly from codeload.github.com without consuming GitHub REST anonymous quotas. Unspecified branches use HEAD first; only 404 triggers main/master fallback. A 403 or timeout does not trigger blind branch retries.
- Use SHA-256 content snapshots and verified caches for installation and updates. Missing or corrupt caches require refresh instead of silently installing different content.
- Preserve the previous catalog and cache after scan or network failures, remove duplicate catalog reads and hash calculations, and keep downloads outside the local file mutation queue.
- Recover interrupted installation tracking only after verifying the complete installed directory. Modified, missing or extra files and linked directories are not automatically adopted.
- Provide specific archive-size and tracking-write errors; enforce limits on expanded size, entry count, paths and instruction size, and reject unsafe paths, duplicate paths and corrupt archives.
- Cover cross-site and write-request protection and path traversal rejection; serialize repository mutations.

### Interface and interactions

- Align headings, tabs, tab-specific actions, filters and lists; use host Input/Menu components with archive-style input and dropdown presentation.
- Use compact two-line skill rows with source links, invocation state and a More menu; reduce long-list clutter through filtering and collapsible groups.
- Scope import results to their tab so Global import completion no longer appears in Repositories.
- Fix background flicker when opening repository details: show a loading dialog immediately and read details without changing the whole page's busy state or reloading its list.
- Add a spinner, current repository and item counts to both all-repository refresh and single-repository refresh in the management dialog. Stop on completion or failure, allow retries, and respect reduced-motion preferences.
- Complete Chinese and English labels, errors, progress and results; remove unused strings and correct the project empty-state hint to include ordinary workspaces.
- Use host semantic colors with fallbacks for older hosts; retain dropdown keyboard navigation, dismissal and focus restoration.

### Documentation and validation

- Update both READMEs with repository installation, source tracking, update and rollback guidance and limits; provide complete Chinese and English repository guides.
- Refresh bilingual banners with DSH Skills Manager at the top and replace Global/Repositories screenshots. Use WebP with lossless screenshot compression at original resolution.
- Keep public documentation focused on current product behavior, excluding internal handoffs, runtime evidence, machine paths and historical test screenshots.
- Pin official host dependencies throughout the compatibility graph and verify installed versions, fixing mixed prerelease dependencies; retain seven-host and real-browser regression coverage.

### Existing capabilities retained in 1.0

These capabilities were already available in 0.x and remain supported; they are not all new in this release:

- Global and current-session project discovery, search, details, diagnostics and per-skill or per-source toggles, for both ordinary workspaces and Git projects.
- Project precedence, independent same-name copies and global fallback after disabling a copy. Toggles affect DSH invocation without modifying other agents' source files.
- Sources including DSH, Shared Agent, CC Switch, Codex, Claude Code, Gemini, OpenCode, Cursor, Copilot, Windsurf, Trae, OpenClaw, Roo and CodeBuddy.
- Skill creation and ZIP, folder or SKILL.md import into global DSH; Trash, restore and permanent deletion for DSH skills.
- Plugin version checking and update controls, plus Chinese and English interfaces.

### Upgrade and boundaries

- After publication, update the plugin through Settings → Skills → Check for updates or rerun the README installation command, then restart DSH and refresh the page. Repository Refresh & check updates checks skill contents, not the plugin version.
- No manual migration of existing skills is required. Users of local 0.1.54 test builds should back up skills and skills-manager state under DSH_HOME before upgrading.
- Only public GitHub repositories, global DSH installation and manually confirmed updates are supported. Private credentials, automatic updates, bulk overwrites and project-level repository installation are not included.
- Repository archives are limited to 32 MiB; subdirectory filtering does not reduce download size. Backups are not automatically deleted, and only the most recent backup has a quick rollback action. Forced termination or power loss may require manual recovery.
- Supported DSH versions: 0.1.0-rc.8, 0.1.1-rc.2, 0.1.2-rc.1, 0.1.5-rc.1, 0.1.5-rc.2, 0.1.6-alpha.1 and 0.1.6-alpha.2. Node.js: ^22.19.0 or >=24.0.0.

## 0.1.53 - 2026-09-18

- Fix the empty Project tab on official DeepSeek Harness `0.1.6-alpha.2`. Session lists no longer expose a current-session field; the tab now follows the session shown in the main view, while older hosts keep the previous current-session binding.
- Add support for DeepSeek Harness `0.1.6-alpha.2` while retaining the six previously supported versions.
- Use a bilingual package.json description matching the GitHub repository.

## 0.1.52 - 2026-09-16

- Add support for DeepSeek Harness `0.1.6-alpha.1` while retaining support for the five previously supported versions; skill discovery, enable/disable policies, and management workflows remain unchanged.
- Canonicalize isolated-host sandbox paths so Windows 8.3 temp directories still match project skill roots in CI.

## 0.1.51 - 2026-09-16

- Add support for DeepSeek Harness `0.1.6-alpha.1` while retaining support for the five previously supported versions; skill discovery, enable/disable policies, and management workflows remain unchanged.

## 0.1.50 - 2026-09-12

- Fix project skills being skipped in non-Git workspaces. When no `.git` ancestor exists, use the current session cwd as the project root so skills can be viewed and toggled without running `git init`.

## 0.1.49 - 2026-09-12

- Add Copilot support for global `~/.copilot/skills` and project `.github/skills`, and expand project sources for common agents. The project tab follows only the current session; direct project-management API calls must include its ID in `x-dsh-skills-session`.
- Prioritize project copies over global copies and toggle each source independently. Another enabled copy can take over when one is disabled, with the active source identified in the UI; invocation is blocked only when all copies are disabled.
- Give Global, Project, and Trash separate tabs, group skills into collapsible sources, hide long descriptions, and remove redundant information. Creation and import always save to global DSH; generic project `skills/` directories use a neutral source label.
- Fix update buttons and dialogs not following language changes, and align Trash date formatting and import-warning separators with the UI language.
