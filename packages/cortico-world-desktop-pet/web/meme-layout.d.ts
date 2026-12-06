export interface MemeLayoutRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface MemeLayoutPoint {
  x: number;
  y: number;
}

export function placeMemeAndBubble(input: {
  head: MemeLayoutPoint;
  facing: number;
  image: { width: number; height: number };
  bubble: {
    width: number;
    height: number;
    extraUp: number;
    anchor?: MemeLayoutPoint;
    fixedRect?: MemeLayoutRect;
  };
  obstacles?: MemeLayoutRect[];
  viewport: { width: number; height: number };
}): {
  image: MemeLayoutRect;
  bubble: MemeLayoutRect & { side: number; edge: boolean };
  bubbleSide: number;
  bubbleEdge: boolean;
} | null;
