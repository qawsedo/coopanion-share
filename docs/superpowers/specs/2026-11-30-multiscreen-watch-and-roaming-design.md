Owner: planned screen-watch World extension and the desktop-pet World window/display interface.

# Multi-Screen Watching and Pet Roaming

## Goal

Let Coo receive a periodic visual summary of every connected display, and let the desktop pet walk between displays that share an edge. Screen observation and computer input remain separate capabilities with separate controls.

## Package boundaries

The work has two independently configurable World extensions:

- A new installable screen-watch extension captures displays and delivers image summaries to the Bot.
- The existing `cortico-world-desktop-pet` extension owns the pet window and implements movement between displays. Its configuration controls roaming.

The screen-watch extension does not move or control the pet window. Existing CUA tools remain in `desktop-pet`; they already capture one selected display and map input coordinates to that display. Their authorization rules do not change.

## Screen observation

The screen-watch extension is Windows-only for its first release, following `cortico-world-watch-anything`'s local capture and batch-image approach. It enumerates all active displays and captures each display separately, preserving its identity and dimensions.

While the user has explicitly started watching, the extension captures a frame from every active display every 2 seconds. At the end of each 60-second batch, it selects the configured number of frames from each display at evenly spaced points in the batch. The default is 3 frames, representing the beginning, middle and end. Each display gets one contact sheet with per-frame local timestamps and a display label. The sheets are attached to one World event for that batch so the Bot receives a single multi-display summary input.

The frames used to make a summary remain local and are deleted after the summary is produced. The extension does not send each sampled frame to the model. The image attachments in each one-minute event do incur visual input usage; that usage grows with the number of displays, configured frame count and image size. The Bot receives the summary event and can describe the observed activity in context.

The extension's settings own the sample interval, batch duration, frame count per display (default 3), and explicit watch start/stop state. A layout change ends the current batch and begins sampling the new display layout. A capture failure on one display is reported for that display while capture continues on the others.

## Pet roaming

The `desktop-pet` extension owns roaming configuration and window movement. Cross-display roaming is enabled by default and can be disabled in its settings. When the pet reaches an edge shared with an adjacent display, it continues onto that display, with position and scale mapped to the actual display geometry. A gap between displays is not traversed. If a display disappears during movement, the pet continues on a connected display.

The implementation uses the display geometry already available to the Electron window host and the pet's movement bounds. It does not add a World-to-World programmatic dependency. Any new animation follows the repository's motion-level settings.

## Failure and lifecycle

Stopping observation ends capture and prevents later summary events. Stopping the World or its owning process also stops its capture worker. Incomplete frames are not mixed across different display layouts. A display that cannot be captured is identified in the batch event; other displays remain available.

If the roaming destination is removed, movement falls back to a remaining display. If no display remains available, the window host's existing display-removal placement applies.

## Verification

Tests cover display enumeration and ordering, frame selection for configurable counts, one event containing correctly labeled per-display images, and no capture or delivery after watching stops. Multi-display cases include displays positioned left, right, above and below the primary display, mixed display scales, a layout change during a batch, and a single-display capture failure.

Pet movement tests cover crossing shared edges in each supported direction, gaps and partial edge overlap, differing display scales, and removal of the current or destination display. Existing CUA tests continue to verify that screenshot coordinates target the display shown and that permission behavior is unchanged.

## Initial scope

Screen capture and summary delivery ship on Windows first. Multi-display roaming belongs to the existing desktop-pet extension. macOS and Linux screen capture adapters, change-triggered summaries, and cross-display mouse drags are outside this design.
