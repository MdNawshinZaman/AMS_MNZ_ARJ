import { expect, test } from 'vitest';
import { eyeSideFromBlendshapes } from '../src/gaze';

const shapes = (values: Record<string, number>) =>
  Object.entries(values).map(([categoryName, score]) => ({ categoryName, score }));

test('eyes straight ahead give about zero', () => {
  const side = eyeSideFromBlendshapes(
    shapes({ eyeLookInLeft: 0.05, eyeLookOutLeft: 0.05, eyeLookInRight: 0.05, eyeLookOutRight: 0.05 }),
  );
  expect(side).toBeCloseTo(0, 5);
});

test('both eyes turned one way give a strong signed value', () => {
  // Left eye looks out and right eye looks in: both point to the same side.
  const oneWay = eyeSideFromBlendshapes(shapes({ eyeLookOutLeft: 0.8, eyeLookInRight: 0.7, eyeLookInLeft: 0, eyeLookOutRight: 0 }));
  const otherWay = eyeSideFromBlendshapes(shapes({ eyeLookInLeft: 0.8, eyeLookOutRight: 0.7, eyeLookOutLeft: 0, eyeLookInRight: 0 }));
  expect(oneWay).toBeCloseTo(-0.75, 5);
  expect(otherWay).toBeCloseTo(0.75, 5);
});

test('missing eye scores give null', () => {
  expect(eyeSideFromBlendshapes([])).toBeNull();
  expect(eyeSideFromBlendshapes(undefined)).toBeNull();
});
