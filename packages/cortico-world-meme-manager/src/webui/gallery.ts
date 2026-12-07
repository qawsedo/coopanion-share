import type { MemeGalleryPack, MemeImageSummary } from '../meme-packs.ts';

export function imagesForPack(
  pack: MemeGalleryPack,
  categoryKey: string | null,
): Array<MemeImageSummary & { categoryKey: string; categoryName: string }> {
  return pack.categories
    .filter((category) => categoryKey === null || category.key === categoryKey)
    .flatMap((category) => category.images.map((image) => ({
      ...image,
      categoryKey: category.key,
      categoryName: category.name,
    })));
}
