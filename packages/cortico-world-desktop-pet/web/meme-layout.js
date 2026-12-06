const MARGIN = 8;
const GAP = 12;
const SCALES = [1, 0.85, 0.7, 0.55, 0.4, 0.3, 0.2, 0.1, 0.05];

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function overlaps(a, b) {
  return a.left < b.left + b.width && a.left + a.width > b.left
    && a.top < b.top + b.height && a.top + a.height > b.top;
}

function bubbleAt(head, bubble, viewport, side, edge) {
  const width = Math.min(bubble.width, Math.max(1, viewport.width - MARGIN * 2));
  const height = Math.min(bubble.height, Math.max(1, viewport.height - MARGIN * 2));
  const anchor = bubble.anchor ?? head;
  const wanted = edge ? (side > 0 ? anchor.x + GAP : anchor.x - width - GAP) : anchor.x - width / 2 + side * 26;
  const left = clamp(wanted, MARGIN, viewport.width - width - MARGIN);
  const bottom = anchor.y - bubble.extraUp;
  const top = bottom - height < MARGIN ? MARGIN : bottom - height;
  return { left, top, width, height, side, edge };
}

/** Places the image around the head and returns the bubble side that keeps their visible rectangles apart. */
export function placeMemeAndBubble({ head, facing, image, bubble, obstacles = [], viewport }) {
  const preferredSide = facing < 0 ? -1 : 1;
  const sides = [1, -1];
  const bubbleCandidates = [
    { side: preferredSide, edge: false },
    { side: -preferredSide, edge: false },
    { side: -preferredSide, edge: true },
    { side: preferredSide, edge: true },
  ];
  for (const vertical of ['above', 'below']) {
    for (const scale of SCALES) {
      const width = image.width * scale;
      const height = image.height * scale;
      for (const side of sides) {
        const left = side > 0 ? head.x + GAP : head.x - GAP - width;
        if (left < MARGIN || left + width > viewport.width - MARGIN) continue;
        const matchingBubbles = bubble.fixedRect
          ? [{ ...bubble.fixedRect, side: preferredSide, edge: false }]
          : bubbleCandidates.map((candidate) => bubbleAt(head, bubble, viewport, candidate.side, candidate.edge));
        const yPositions = vertical === 'above'
          ? [head.y - height - GAP, ...matchingBubbles.map((rect) => rect.top - height - GAP)]
          : [head.y + GAP, ...matchingBubbles.map((rect) => rect.top + rect.height + GAP)];
        for (const top of yPositions) {
          if (top < MARGIN || top + height > viewport.height - MARGIN) continue;
          const imageRect = { left, top, width, height };
          if (obstacles.some((obstacle) => overlaps(imageRect, obstacle))) continue;
          const placedBubble = matchingBubbles.find((rect) => !overlaps(imageRect, rect));
          if (placedBubble) return { image: imageRect, bubble: placedBubble, bubbleSide: placedBubble.side, bubbleEdge: placedBubble.edge };
        }
      }
    }
  }
  return null;
}
