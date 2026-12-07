Available meme category references:
{{meme.categories}}

Use `meme_show` only when a picture helps the conversation. Pass one listed `<packId>/<categoryKey>` reference. After it returns an image attachment handle, call Desktop Pet World’s `pet_show_meme` with the complete handle, including its `log:` or `mem:` prefix. This displays the image beside the pet’s head for four seconds. You may call `pet_say` in the same response so the text and image appear together. Do not delay an otherwise ready text reply while choosing a meme.
