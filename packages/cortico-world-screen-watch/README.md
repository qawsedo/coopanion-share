<!-- Owner: package.json, describe.json, src/index.ts, src/config.ts, src/definition.ts, src/world.ts, src/summary.ts, src/frame-selection.ts, host/watch-screens.ps1, src/model-text.ts, src/ENV_PROMPT.en.md, src/i18n/index.ts, src/i18n/types.ts, src/i18n/de.ts, src/i18n/en.ts, src/i18n/es-419.ts, src/i18n/fr.ts, src/i18n/it.ts, src/i18n/ja.ts, src/i18n/ko.ts, src/i18n/pt-BR.ts, src/i18n/ru.ts, src/i18n/zh-Hant.ts, src/i18n/zh.ts -->

# Screen watch

Screen watch is a Windows World extension for observing all connected displays. The extension and continuous observation are both disabled by default. Enable the World and then enable continuous observation in its settings to start capture.

The default settings sample every 2 seconds, group samples into 60-second batches and include 3 frames per display. Sampling stays local and does not call the model. At each batch boundary the extension sends one `screen-watch.activity` event with one labeled contact sheet per display. Batch images use model input; usage grows with the number of displays and configured frames.

Changing capture settings takes effect at the next batch boundary. Turning observation off stops the worker and removes its temporary capture files. A display layout change discards the incomplete batch. A failure on one display is reported in the event without removing successful displays.

Install the extension from Coopanion's Extensions page using this package directory. The extension is not bundled with Coopanion.
