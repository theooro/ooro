type Point = { latitude: number; longitude: number }

/** Great-circle metres. */
export function distance(a: Point, b: Point) {
  const rad = Math.PI / 180
  const h = Math.sin(((a.latitude - b.latitude) * rad) / 2) ** 2
    + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(((a.longitude - b.longitude) * rad) / 2) ** 2
  return 12742000 * Math.asin(Math.sqrt(Math.min(1, h)))
}
