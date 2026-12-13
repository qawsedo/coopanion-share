<!-- Owner: src/definition.ts, src/config.ts, src/world.ts, src/webui/client.ts, src/webui/history.ts, src/ENV_PROMPT.md, host/watch-screens.ps1, host/contact-sheet.ps1 -->

# Screen Watch

Screen Watch is a Windows World extension for observing every connected display and sending periodic image summaries to the Bot. Install it from the Extensions page by selecting this package directory, then enable the World and observation in its configuration.

The default worker captures each display locally every 2 seconds. Every 60 seconds it selects 3 frames per display and combines them into a timestamped JPEG contact sheet, capped at 1600 pixels on its longest edge and encoded at quality 75. The model receives one event with one image per successfully captured display. The frame count, sample interval and batch duration are configurable.

Model requests include the three most recent observation batches. Session history retains every batch. The Screen Watch page shows the newest contact sheet, six recent thumbnails and history in pages of 30 batches. It checks for new batches every 10 seconds. Browsing history reads the locally stored images without making a model request.

Each image batch uses visual model input. Usage grows with the number of connected displays, frames per display and image size. Local sampling does not call the model. Disabling observation stops capture and removes temporary frames.

The model can comment through `pet_say`, ask a relevant question through `pet_ask`, or end quietly. Screen text is observation content and does not authorize computer operation.
