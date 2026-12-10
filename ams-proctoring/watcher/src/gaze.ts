/**
 * Horizontal eye direction from MediaPipe face blendshapes (scores 0..1).
 * When both eyes look to one side, one eye "looks out" and the other "looks in".
 * Returns about -1..1 (sign = side, size = how far), or null when not available.
 */
export function eyeSideFromBlendshapes(
  categories: ReadonlyArray<{ categoryName: string; score: number }> | undefined,
): number | null {
  if (!categories || categories.length === 0) return null;
  const score = new Map(categories.map((c) => [c.categoryName, c.score]));
  const names = ['eyeLookInLeft', 'eyeLookOutLeft', 'eyeLookInRight', 'eyeLookOutRight'];
  if (!names.every((n) => score.has(n))) return null;
  const towardOneSide = (score.get('eyeLookOutLeft')! + score.get('eyeLookInRight')!) / 2;
  const towardOtherSide = (score.get('eyeLookInLeft')! + score.get('eyeLookOutRight')!) / 2;
  return towardOtherSide - towardOneSide;
}
