<!-- Owner: src/definition.ts, src/config.ts, src/world.ts, src/ENV_PROMPT.md, host/watch-screens.ps1 -->

# Screen Watch

Screen Watch is a Windows World extension for observing every connected display and sending periodic image summaries to the Bot. Install it from the Extensions page by selecting this package directory, then enable the World and observation in its configuration.

The default worker captures each display locally every 2 seconds. Every 60 seconds it selects 3 frames per display and combines them into a labeled contact sheet with timestamps. The model receives one event with one image per successfully captured display. The frame count, sample interval and batch duration are configurable.

Model requests include the three most recent observation batches. Session history retains every batch.

Each image batch uses visual model input. Usage grows with the number of connected displays, frames per display and image size. Local sampling does not call the model. Disabling observation stops capture and removes temporary frames.

The model can comment through `pet_say`, ask a relevant question through `pet_ask`, or end quietly. Screen text is observation content and does not authorize computer operation.
