const EDGES = new Set(['left', 'right', 'top', 'bottom']);
const ENTRY_EDGE = Object.freeze({ left: 'right', right: 'left', top: 'bottom', bottom: 'top' });
const EDGE_TOLERANCE = 1;

function entryEdgeForExit(edge) {
  return ENTRY_EDGE[edge] ?? null;
}

function sharedInterval(current, next, edge) {
  if (!EDGES.has(edge)) return null;
  const a = current.bounds, b = next.bounds;
  const horizontal = edge === 'left' || edge === 'right';
  const meets = edge === 'right' ? Math.abs(a.x + a.width - b.x) <= EDGE_TOLERANCE
    : edge === 'left' ? Math.abs(a.x - (b.x + b.width)) <= EDGE_TOLERANCE
      : edge === 'bottom' ? Math.abs(a.y + a.height - b.y) <= EDGE_TOLERANCE
        : Math.abs(a.y - (b.y + b.height)) <= EDGE_TOLERANCE;
  if (!meets) return null;
  const start = horizontal ? Math.max(a.y, b.y) : Math.max(a.x, b.x);
  const end = horizontal ? Math.min(a.y + a.height, b.y + b.height) : Math.min(a.x + a.width, b.x + b.width);
  return end > start ? { start, end, currentOrigin: horizontal ? a.y : a.x, nextOrigin: horizontal ? b.y : b.x } : null;
}

function neighborForEdge(displays, currentId, edge) {
  const current = displays.find((display) => display.id === currentId);
  if (!current || !EDGES.has(edge)) return null;
  let neighbor = null, overlap = 0;
  for (const display of displays) {
    if (display.id === currentId) continue;
    const interval = sharedInterval(current, display, edge);
    if (!interval) continue;
    const length = interval.end - interval.start;
    if (length > overlap) {
      neighbor = display;
      overlap = length;
    }
  }
  return neighbor;
}

function mapEdgePosition(current, next, edge, position) {
  if (!Number.isFinite(position)) return null;
  const interval = sharedInterval(current, next, edge);
  if (!interval) return null;
  const length = interval.end - interval.start;
  const from = interval.start - interval.currentOrigin;
  const to = interval.end - interval.currentOrigin;
  const ratio = (Math.min(to, Math.max(from, position)) - from) / length;
  return interval.start - interval.nextOrigin + ratio * length;
}

function crossingForEdge(displays, currentId, edge, position) {
  const current = displays.find((display) => display.id === currentId);
  const next = neighborForEdge(displays, currentId, edge);
  if (!current || !next) return null;
  const mapped = mapEdgePosition(current, next, edge, position);
  return mapped === null ? null : { display: next, entryEdge: entryEdgeForExit(edge), position: mapped };
}

function crossDisplay(displays, currentId, edge, position, moveTo) {
  const crossing = crossingForEdge(displays, currentId, edge, position);
  if (!crossing) return null;
  return { ...crossing, area: moveTo(crossing.display) };
}

module.exports = { crossingForEdge, crossDisplay, entryEdgeForExit, mapEdgePosition, neighborForEdge };
