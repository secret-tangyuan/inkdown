import { describe, expect, it } from 'vitest';
import type { GeoConstraint, GeoScene } from '../src/index.js';

describe('几何 IR 契约', () => {
  it('场景可以同时持有图元与约束', () => {
    const scene: GeoScene = {
      primitives: [
        { kind: 'point', id: 'a', at: { x: 0, y: 0 } },
        { kind: 'segment', id: 's1', from: 'a', to: 'b' },
        { kind: 'circle', id: 'c1', center: 'a', radius: 3 },
      ],
      constraints: [
        { kind: 'equal-length', a: 's1', b: 's2' },
        { kind: 'angle-value', at: 'a', degrees: 60 },
      ],
    };
    expect(scene.primitives).toHaveLength(3);
    expect(scene.constraints).toHaveLength(2);
  });

  it('约束类型是可辨识的联合', () => {
    const c: GeoConstraint = { kind: 'perpendicular', a: 's1', b: 's2' };
    expect(c.kind).toBe('perpendicular');
  });
});
