type PurokPoint = { id: number; latitude: number; longitude: number };
type Point = [number, number];

const METERS_PER_DEGREE_LATITUDE = 110_540;
const METERS_PER_DEGREE_LONGITUDE = 111_320;
const BOUNDARY_SEGMENTS = 32;

/**
 * Puroks are stored as center points, not surveyed boundaries. This gives each
 * purok the ground nearer to its center than to any other purok's, limited to
 * `maxRadiusMeters`, so the areas never overlap. Returns [latitude, longitude]
 * rings keyed by purok id.
 */
export function buildPurokAreas(puroks: PurokPoint[], maxRadiusMeters: number): Map<number, Point[]> {
  const areas = new Map<number, Point[]>();
  if (puroks.length === 0) return areas;

  const originLatitude = puroks.reduce((sum, purok) => sum + purok.latitude, 0) / puroks.length;
  const originLongitude = puroks.reduce((sum, purok) => sum + purok.longitude, 0) / puroks.length;
  const longitudeScale = METERS_PER_DEGREE_LONGITUDE * Math.cos((originLatitude * Math.PI) / 180);
  const sites = puroks.map((purok): Point => [
    (purok.longitude - originLongitude) * longitudeScale,
    (purok.latitude - originLatitude) * METERS_PER_DEGREE_LATITUDE,
  ]);

  sites.forEach((site, index) => {
    let ring: Point[] = Array.from({ length: BOUNDARY_SEGMENTS }, (_, step): Point => {
      const angle = (step / BOUNDARY_SEGMENTS) * 2 * Math.PI;
      return [site[0] + maxRadiusMeters * Math.cos(angle), site[1] + maxRadiusMeters * Math.sin(angle)];
    });

    sites.forEach((other, otherIndex) => {
      if (otherIndex === index || ring.length < 3) return;
      const dx = other[0] - site[0];
      const dy = other[1] - site[1];
      const distance = Math.hypot(dx, dy);
      // Puroks sharing a center cannot be separated; farther ones cannot reach this area.
      if (distance < 1 || distance >= maxRadiusMeters * 2) return;
      const midX = (site[0] + other[0]) / 2;
      const midY = (site[1] + other[1]) / 2;
      const side = (point: Point) => (point[0] - midX) * dx + (point[1] - midY) * dy;
      const clipped: Point[] = [];
      ring.forEach((point, pointIndex) => {
        const next = ring[(pointIndex + 1) % ring.length];
        const pointSide = side(point);
        const nextSide = side(next);
        if (pointSide <= 0) clipped.push(point);
        if ((pointSide < 0 && nextSide > 0) || (pointSide > 0 && nextSide < 0)) {
          const ratio = pointSide / (pointSide - nextSide);
          clipped.push([point[0] + (next[0] - point[0]) * ratio, point[1] + (next[1] - point[1]) * ratio]);
        }
      });
      ring = clipped;
    });

    if (ring.length >= 3) {
      areas.set(
        puroks[index].id,
        ring.map(([x, y]): Point => [originLatitude + y / METERS_PER_DEGREE_LATITUDE, originLongitude + x / longitudeScale]),
      );
    }
  });

  return areas;
}
