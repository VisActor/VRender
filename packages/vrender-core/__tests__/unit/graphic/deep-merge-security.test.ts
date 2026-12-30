/**
 * @jest-environment node
 */

import { createRect } from '../../../src/graphic/rect';
import { createGroup } from '../../../src/graphic/group';
import { createSharedStateTestStage } from './shared-state-test-utils';

describe('graphic and state-engine deepMerge key safety', () => {
  afterEach(() => {
    delete (Object.prototype as any).polluted;
    delete (Object.prototype as any).enableHtmlAttribute;
  });

  test('ignores __proto__, constructor, and prototype keys when deep-merging nested state attributes', () => {
    const stage = createSharedStateTestStage();
    const group = createGroup({});
    const malicious = JSON.parse(
      '{"__proto__":{"polluted":true},"constructor":{"prototype":{"enableHtmlAttribute":true}},"color":"red"}'
    );
    const rect = createRect({
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      shadowColor: 'black',
      customNested: { stroke: 'blue' }
    } as any);

    (group as any).sharedStateDefinitions = {
      hover: {
        customNested: malicious
      }
    };

    stage.appendChild(group);
    group.appendChild(rect);

    rect.setStates(['hover'], false);

    const merged = (rect.attribute as any).customNested;
    expect(merged.color).toBe('red');
    expect(Object.getPrototypeOf(merged)).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(merged, '__proto__')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(merged, 'constructor')).toBe(false);
    expect(({} as any).polluted).toBeUndefined();
    expect(({} as any).enableHtmlAttribute).toBeUndefined();
  });
});
