<!-- Owner: src/definition.ts (WorldDefinition), src/world.ts, src/ENV_PROMPT.md, src/ENV_PROMPT.en.md -->

# Changelog

## Unreleased

- Render installed category references in the environment prompt and list available references when a requested category is unavailable.
- Document complete attachment handles, four-second display, and text replies alongside memes in the environment prompt.
- Provide Chinese and English environment prompts selected by request language.

## 0.2.0

- Add separate resource market and installed gallery tabs, pack categories, thumbnails, and image details with filename, source and licence.
- Load installed images independently of the market and fetch image bytes on demand.
- Use the GitHub Contents API when the raw index or preview host is unavailable.

## 0.1.0

- Add an installable World with a community pack market, validated local installs, and `meme_show` image attachments.
- Add a localized panel for market previews, installation, removal, and installed category counts.
