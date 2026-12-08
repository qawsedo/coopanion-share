<!-- Owner: src/definition.ts (WorldDefinition), src/world.ts, src/ENV_PROMPT.md, src/ENV_PROMPT.en.md, src/webui/client.ts, src/meme-install.ts, src/sync-data.ts -->

# Meme Manager

Meme Manager is a Cortico World extension that installs image packs from the community index and returns one local image as an attachment through `meme_show`.

## Install

Coopanion includes Meme Manager with the World disabled by default. Enable the Meme Manager World in settings to open its page.

For a Cortico deployment without the bundled World, install `cortico-world-meme-manager` from the World extension market when its published version is available. To install a local checkout, run `corepack pnpm build` in its package directory before choosing that directory in the extension page. Restart Core after installing the extension, then enable the Meme Manager World.

On the Meme Manager World page, Resource market installs packs and Installed memes opens the local gallery. Select a pack to browse its categories and images; categories remain scoped to that pack. Select an image to view it full size with its filename, pack, category, source and licence. The local gallery loads independently of the market and remains available offline. Gallery viewing does not call the desktop pet display tool.

Installed categories are available to Coo as `<packId>/<categoryKey>`. When a requested category is unavailable, `meme_show` lists the available references or reports that there are none.

`meme_show` returns an image attachment. Coo passes its complete `log:` or `mem:` handle to Desktop Pet World's `pet_show_meme` to display the image beside its head for four seconds. The environment prompt allows `pet_say` in the same response and asks Coo to send ready text replies without waiting for meme selection.

The environment prompt is available in Chinese and English.

## Data and licences

Pack files live on the host running Core under `dataDir/meme-manager/packs/`. Installed packs can be used offline. The extension's MIT licence applies to its code; each image pack has its own licence shown in the market and installed-pack list.

When extension data sync is approved, each pack moves as one version containing its manifest, source and images. A partial transfer leaves the installed pack available until every file passes validation. Core refreshes its category list after a pack is replaced or removed.

The market shows the pack description, maintainer, GitHub source and declared licence. The gallery shows the installed pack's source and declared licence.
