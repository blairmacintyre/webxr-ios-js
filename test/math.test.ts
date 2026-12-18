import { fromRotationTranslation, getRotation, invert, multiply, rotationFromNegativeZ, transformPoint, type Quat } from '../src/math/mat4';
import { XRRigidTransform } from '../src/core/XRRigidTransform';

function expectClose(actual: ArrayLike<number>, expected: ArrayLike<number>, precision = 5): void {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) expect(actual[i]).toBeCloseTo(expected[i]!, precision);
}

describe('mat4', () => {
  const q: Quat = [0.1825742, 0.3651484, 0.5477226, 0.7302967];

  it('inverts a rigid transform', () => {
    const m = fromRotationTranslation(q, [1, 2, 3]);
    expectClose(multiply(m, invert(m)!), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  });

  it('recovers the rotation of a matrix', () => {
    expectClose(getRotation(fromRotationTranslation(q, [0, 0, 0])), q);
  });

  it('turns -Z into a direction', () => {
    for (const direction of [[1, 0, 0], [0, 1, 0], [0, 0, -1], [0.6, 0, -0.8]] as [number, number, number][]) {
      const m = fromRotationTranslation(rotationFromNegativeZ(direction), [0, 0, 0]);
      expectClose(transformPoint(m, [0, 0, -1]), direction);
    }
  });
});

describe('XRRigidTransform', () => {
  it('normalizes the orientation and builds the matrix', () => {
    const transform = new XRRigidTransform({ x: 1, y: 2, z: 3 }, { x: 0, y: 2, z: 0, w: 0 });

    expectClose([transform.orientation.x, transform.orientation.y, transform.orientation.z, transform.orientation.w], [0, 1, 0, 0]);
    expectClose(transform.matrix, [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 1, 2, 3, 1]);
  });

  it('has an inverse that undoes it', () => {
    const transform = new XRRigidTransform({ x: 1, y: 2, z: 3 }, { x: 0.1825742, y: 0.3651484, z: 0.5477226, w: 0.7302967 });

    expectClose(multiply(transform.matrix, transform.inverse.matrix), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    expect(transform.inverse.inverse).toBe(transform);
  });

  it('rejects a position with w other than 1', () => {
    expect(() => new XRRigidTransform({ w: 0 })).toThrow(TypeError);
  });
});
