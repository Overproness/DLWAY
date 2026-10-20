---
name: Studio Agent UI
description: Scoped record of the shipped Studio Agent panel and AI settings extension.
---

# Studio Agent UI

## Overview

This records the incumbent Studio interface in **Operate** mode. Studio Agent extends the existing workspace with a project-scoped **Ask AI** panel and AI settings sections. It preserves the Studio sidebar, theme, typography and shared components. It establishes no replacement brand, global token set or separate design sidecar.

The implementation is authoritative. Product behavior and operating limits are described in [Studio Agent](studio-agent.md) and [Industry Studio deployments](studio-agent-industry.md).

Primary sources:

- [StudioAgentPanel.tsx](../components/studio/ai/StudioAgentPanel.tsx): conversation, approval, steps, artifact navigation, recovery and responsive panel behavior.
- [StudioShell.tsx](../components/studio/StudioShell.tsx): persistent placement, project boundary, header trigger and focus return.
- [SettingsView.tsx](../components/studio/settings/SettingsView.tsx): settings navigation, section routes and responsive layout.
- [AiSwitchesCard.tsx](../components/studio/settings/AiSwitchesCard.tsx), [GlobalAgentCard.tsx](../components/studio/settings/GlobalAgentCard.tsx), [IndustryAiCard.tsx](../components/studio/settings/IndustryAiCard.tsx), [AiOrganizationMembers.tsx](../components/studio/settings/AiOrganizationMembers.tsx): availability, execution/data controls and organization administration.

Review disposition supplied for this record: **ship**; all three material fixes are resolved, with no remaining material findings. The single detector result was `[]` at `/tmp/dlway-agent-ui-detect.json`; it was not rerun for documentation.

## Colors

Use the existing semantic tokens from [app/globals.css](../app/globals.css), mapped through [tailwind.config.ts](../tailwind.config.ts). The panel uses Studio panel/background/border roles; settings use the shared card surface. Foreground and muted foreground distinguish primary content from supporting explanations. Primary marks approval, submission, checked switches and focus. Destructive marks errors. Both light and dark modes come from the incumbent variables.

**The inherited theme rule.** Reference existing semantic roles. Do not copy the visible light or dark values into agent-specific tokens or a new palette.

## Typography

The extension inherits Inter body typography. Space Grotesk remains part of the existing shell identity; JetBrains Mono remains the code/keyboard family. Font loading and aliases live in [app/layout.tsx](../app/layout.tsx), [app/globals.css](../app/globals.css) and [tailwind.config.ts](../tailwind.config.ts).

The panel uses a compact hierarchy: plan and empty-state headings (16px), body and action text (14px), metadata, step status and settings hints (12px). Headings and field names use medium or semibold weight. Conversation text preserves line breaks and wraps; JSON inputs are disclosed in a bounded scrolling code block. Do not introduce a display type treatment inside the panel.

## Layout

| Surface | Shipped behavior |
| --- | --- |
| Desktop panel, at least 640px | Right-side flex sibling of the workspace, relative positioning, left divider. Initial width is 460px; pointer and keyboard resizing clamp to 320–760px. Width is component state, not a saved preference. |
| Mobile panel, below 640px | Fixed right-edge modal at the full viewport height, above the shell. Width still uses panel state and is capped at the viewport width; it fills viewports narrower than its current width. It is not unconditionally `100vw` at every width below 640px. |
| Panel interior | Fixed header, expanded project/provider/policy/history context, independently scrolling task body, and bottom composer/status controls. Horizontal padding is 16px; dividers separate these regions. |
| Global header, below 640px | Search becomes a 40px icon control; secondary header controls collapse or hide. Ask AI stays visible. This compact-header behavior does not collapse the agent metadata block. |
| Settings | Existing section sidebar appears from 768px; smaller screens use the existing section selector. Content is centered with a 768px maximum width. Number fields and module checkboxes switch from one column to two at 640px. |

The panel remains mounted through module navigation. A project change remounts it with the new project key. Closing it unmounts the panel; reopening restores project run data from storage. The main Studio sidebar is retained.

## Elevation & Depth

The agent panel separates itself with its surface color and a left border, without a new shadow treatment. Existing settings cards retain the shared subtle card shadow. Mobile uses stacking order rather than an added visual material. The extension does not introduce blur, gradients or decorative elevation.

## Shapes

Use the existing [Button](../components/ui/button.tsx), [Card](../components/ui/card.tsx) and [Switch](../components/ui/switch.tsx) primitives. Buttons and the composer use the incumbent medium corner radius; settings cards use the large radius; switches remain pill-shaped. Native selects and simple inputs retain their compact bordered form treatment. Plan steps are divided rows rather than nested cards.

## Components

### Ask AI and keyboard behavior

Ask AI exposes its expanded state and panel relationship. Opening the panel focuses the composer. Close or Escape returns focus to Ask AI. Mobile exposes a named modal dialog and wraps Tab/Shift+Tab across visible enabled panel controls; desktop exposes a complementary landmark. The panel's own mobile focus wrap is the implemented focus containment mechanism; it does not apply `inert` to the rest of the shell.

The resize separator is named, focusable and reports its minimum, maximum and current width. ArrowLeft widens it by 20px; ArrowRight narrows it by 20px; Home sets 320px and End sets 760px. The separator is present on mobile as well as desktop in the current source. Ctrl/Cmd+Enter submits the composer. Native form controls and disclosure summaries keep their keyboard behavior.

### Task states and approvals

| State | Presentation and actions |
| --- | --- |
| No project | Open-project explanation; submission disabled. |
| AI unavailable or policy missing | Availability/sign-in explanation and Open AI settings action; submission disabled. |
| Ready | Outcome prompt, example request, optional project asset attachments and task history. New task resets the selected conversation and attachments. |
| Planning/running | Real persisted step statuses, running spinner, latest event/status and Pause/Stop. Starting a new task, history selection and submission are disabled while active. |
| Plan ready | Title, summary, assumptions, ordered steps, disclosed inputs/dependencies, limitations and limits. Approve plan and run is the execution action. Displayed code/external effects additionally require a checkbox bound to the current plan hash. |
| Paused/interrupted/partially completed/failed | Approved runs expose Resume and Retry failed steps. Steps requiring reconciliation expose Reconcile existing jobs. |
| Completed/output available | Created artifacts open their existing editors. Mobile closes the panel on navigation and then focuses the Studio workspace. Desktop keeps the panel open. |
| Recoverable local changes | Undo disclosure explains revision-sensitive rollback before offering Undo unchanged agent outputs. |

Errors use an alert region. The footer announces status politely; step state remains readable as text as well as an icon. Activity is a disclosure of the selected run's ordered events. Running spinners honor reduced motion. Shared buttons supply existing hover, disabled and visible-focus styles; the example request, artifact actions and composer supply explicit focus rings.

### AI settings placement

| Settings section | Controls |
| --- | --- |
| **AI controls** (`/studio/settings/ai`) | All AI, Provider access, Studio Agent, Copilot, Research workspace, Inline completions and Local assistants. Feature rows expose global switches and, except for All AI/Provider access, additional active-project restrictions. Administrator locks and dependency restrictions have inline explanations. Changes save immediately. |
| **Provider and model** (`copilot`) | Existing shared provider/model connection settings; the existing provider view also retains AI availability access. |
| **Studio Agent** (`studio-agent`) | Shared UTC request/token usage; per-task and daily limits; repair attempts; history retention; allowed modules; redacted samples; excluded columns; project memory. Draft changes use Save global AI settings. Clear project AI history retains artifacts. |
| **Industry policy** (`ai-industry`) | Effective deployment/data boundary, company gateway connection when applicable, administrator policy editing, organization restrictions/quotas, approved origins/model IDs, membership and recent policy audit. Owners can assign administrators; the UI does not remove owners. |

Existing Agent mode, Spending limits and MCP sections retain their own destinations. Global feature search remains functionality-only; project assets and files belong in the panel's explicit attachment/editor flows.

## Do's and Don'ts

- **Do** retain project context, concrete approval, persisted progress and editable output navigation when extending this UI.
- **Do** distinguish global availability, project restrictions and administrator locks in both labels and disabled states.
- **Do** reuse incumbent primitives and semantic tokens; keep task detail in disclosures and the task body scrollable.
- **Don't** describe a preview, synthetic example or spinner as completed work; render execution receipts and stored status.
- **Don't** imply that closing the panel stops a run, that re-enabling AI resumes it, or that external effects can be undone. Runtime limits remain defined in [Studio Agent](studio-agent.md).
- **Don't** turn this scoped record into a global redesign mandate or promote one-off dimensions into new global tokens.

Review used temporary local screenshots in `/tmp/dlway-agent-ui/`: `desktop-plan.png`, `desktop-complete.png`, `mobile-complete.png`, `desktop-settings.png`, `desktop-execution-settings.png`, `mobile-execution-settings.png` and `mobile-artifact.png`. These are local review artifacts, not durable product assets. This record describes source and supplied review results; it does not certify a live provider, company gateway, network boundary or screen-reader session.
