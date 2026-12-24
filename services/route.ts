export type Route = [number, number][];

/** In metres, about as exact as the GPS fixes that make up a recorded route */
export const ROUTE_TOLERANCE = 10;

const METRES_PER_DEGREE = 111_195;

// Distance in metres from a point to the line between two others. Exact enough for the few hundred metres between fixes.
const distanceToLine = (point: [number, number], from: [number, number], to: [number, number]): number => {
  const shrink = Math.cos((from[0] * Math.PI) / 180);
  const x = (p: [number, number]) => (p[1] - from[1]) * shrink * METRES_PER_DEGREE;
  const y = (p: [number, number]) => (p[0] - from[0]) * METRES_PER_DEGREE;
  const lengthSquared = x(to) ** 2 + y(to) ** 2;
  const along = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, (x(point) * x(to) + y(point) * y(to)) / lengthSquared));
  return Math.hypot(x(point) - along * x(to), y(point) - along * y(to));
};

/**
 * Leaves out the points of a route that add nothing: those within `tolerance` metres of the line without them.
 * A phone records a point nearly every second, and an unthinned year of trips does not fit into the browser.
 */
export function simplifyRoute(route: Route, tolerance: number): Route {
  if (route.length < 3) return route;
  const keep = new Set([0, route.length - 1]);
  const parts: [number, number][] = [[0, route.length - 1]];
  while (parts.length > 0) {
    const [first, last] = parts.pop()!;
    let farthest = 0;
    let farthestDistance = tolerance;
    for (let i = first + 1; i < last; i++) {
      const distance = distanceToLine(route[i], route[first], route[last]);
      if (distance > farthestDistance) {
        farthest = i;
        farthestDistance = distance;
      }
    }
    if (farthest) {
      keep.add(farthest);
      parts.push([first, farthest], [farthest, last]);
    }
  }
  const round = (degrees: number) => Math.round(degrees * 1e5) / 1e5; // about one metre
  return route.filter((_, i) => keep.has(i)).map(([lat, lon]) => [round(lat), round(lon)]);
}
