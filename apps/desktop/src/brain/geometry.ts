/** Target radius for the circular “galaxy” shell. */
export function circleRadius(nodeCount: number): number {
  return 90 + 14 * Math.sqrt(Math.max(1, nodeCount));
}
