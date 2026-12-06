<!-- Owner: src/definition.ts (WorldDefinition) -->

# Meme Manager

Meme Manager is a Cortico World extension that installs image packs from the community index and returns one local image as an attachment through `meme_show`.

## Install

Update Coopanion to a release with Desktop Pet image display, then install `cortico-world-meme-manager` from the World extension market. To install a local checkout, run `corepack pnpm build` in its package directory before choosing that directory in the extension page. Restart Core after installing the extension, then enable the Meme Manager World.

Open the Meme Manager World page to install a resource pack. Its installed categories are available to Coo as `<packId>/<categoryKey>`. `meme_show` returns an image attachment; Desktop Pet World can display it when Coo passes its handle to `pet_show_meme`.

## Data and licences

Pack files live on the host running Core under `dataDir/meme-manager/packs/`. Installed packs can be used offline. The extension's MIT licence applies to its code; each image pack has its own licence shown in the market and installed-pack list.

The panel shows the pack description, maintainer, GitHub source and declared licence. It does not modify pack contents.
