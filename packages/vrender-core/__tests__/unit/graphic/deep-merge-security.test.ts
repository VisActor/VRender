/**
 * @jest-environment node
 */

import { createRect } from '../../../src/graphic/rect';
import { createGroup } from '../../../src/graphic/group';
import { HtmlAttributePlugin } from '../../../src/plugins/builtin-plugin/html-attribute-plugin';
import { createSharedStateTestStage } from './shared-state-test-utils';

class MockCanvasElement {
  width = 20;
  height = 20;
  tagName = 'CANVAS';
}

class MockHtmlElement {
  tagName = 'DIV';
}

describe('graphic and state-engine deepMerge key safety', () => {
  afterEach(() => {
    delete (Object.prototype as any).polluted;
    delete (Object.prototype as any).enableHtmlAttribute;
  });

  test('ignores __proto__ while preserving own constructor/prototype keys without polluting Object.prototype', () => {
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
    expect(merged.constructor).toEqual({ prototype: { enableHtmlAttribute: true } });
    expect(Object.getPrototypeOf(merged)).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(merged, '__proto__')).toBe(false);
    expect(({} as any).polluted).toBeUndefined();
    expect(({} as any).enableHtmlAttribute).toBeUndefined();
  });

  test('preserves nested canvas background resource reference and cache hit across animate bind', () => {
    const canvas = new MockCanvasElement();
    const rect = createRect({
      width: 20,
      height: 20,
      background: { background: canvas as any }
    });

    if (!rect.resources) {
      rect.resources = new Map();
    }
    rect.resources.set(canvas as any, { state: 'success', data: canvas as any });

    rect.onAnimateBind({} as any);

    const bg = (rect.attribute.background as any).background;
    expect(bg).toBe(canvas);
    expect(rect.resources.get(bg)?.state).toBe('success');
  });

  test('preserves html.dom element reference across animate bind for HtmlAttributePlugin', () => {
    const dom = new MockHtmlElement();
    const stage = createSharedStateTestStage();
    const rect = createRect({
      width: 20,
      height: 20,
      html: { dom: dom as any, width: 20, height: 20, container: null }
    });
    stage.appendChild(rect);

    rect.onAnimateBind({} as any);

    expect((rect.attribute.html as any).dom).toBe(dom);

    const appendedNodes: unknown[] = [];
    const plugin = new HtmlAttributePlugin();
    plugin.getWrapContainer = () => ({
      wrapContainer: {
        appendChild: (node: unknown) => {
          if (!(node instanceof MockHtmlElement)) {
            throw new TypeError('Failed to execute appendChild: parameter 1 is not of type Node.');
          }
          appendedNodes.push(node);
        }
      } as any,
      nativeContainer: {} as any
    });
    plugin.updateStyleOfWrapContainer = () => undefined;

    expect(() => plugin.renderGraphicHTML(rect)).not.toThrow();
    expect(appendedNodes).toEqual([dom]);
  });
});
