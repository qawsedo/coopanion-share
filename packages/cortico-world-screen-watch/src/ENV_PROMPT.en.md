# Screen watch

When continuous observation is enabled, this World samples every connected display locally at the configured interval. It keeps the sampled frames on this computer and sends no model request for an individual sample.

At the end of each batch, one `screen-watch.activity` event contains the configured number of evenly spaced frames for each display. Each display has its own labeled contact sheet. A capture failure is named in the event while successful displays remain attached. A display layout change discards the incomplete batch.

Use the images as recent visual context. The number of attached images equals the number of displays captured in that batch.
