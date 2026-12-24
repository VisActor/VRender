import type { IRect, ISymbol, Stage } from '@visactor/vrender-core';
import { DataZoom } from '../../src';
import { createCanvas } from '../util/dom';
import { createTestStage } from '../util/vrender';

describe('DataZoom 属性与手柄状态同步', () => {
  let stage: Stage;
  beforeAll(() => {
    createCanvas(document.body, 'datazoom-state');
    stage = createTestStage('datazoom-state');
  });
  afterAll(() => stage.release());

  describe.each(['bottom', 'left'] as const)('%s', orient => {
    let zoom: DataZoom;
    const expectRange = (start: number, end: number) => {
      const background = zoom.getElementsByName('background')[0] as IRect;
      const first = zoom.getElementsByName('startHandler')[0] as ISymbol;
      const last = zoom.getElementsByName('endHandler')[0] as ISymbol;
      const selected = zoom.getElementsByName('selectedBackground')[0] as IRect;
      const position = orient === 'bottom' ? 'x' : 'y';
      const size = orient === 'bottom' ? 'width' : 'height';
      expect((first.attribute[position] - background.attribute[position]) / background.attribute[size]).toBeCloseTo(
        start
      );
      expect((last.attribute[position] - background.attribute[position]) / background.attribute[size]).toBeCloseTo(end);
      expect((selected.attribute[position] - background.attribute[position]) / background.attribute[size]).toBeCloseTo(
        start
      );
      expect(selected.attribute[size] / background.attribute[size]).toBeCloseTo(end - start);
    };
    beforeEach(() => {
      zoom = new DataZoom({
        orient,
        start: 0,
        end: 0,
        position: { x: 40, y: 40 },
        size: orient === 'bottom' ? { width: 400, height: 30 } : { width: 30, height: 400 }
      });
      stage.defaultLayer.add(zoom as any);
    });
    afterEach(() => {
      stage.defaultLayer.removeChild(zoom as any);
      zoom.release();
    });

    it('构造时支持值为零的结束端点', () => {
      expectRange(0, 0);
    });
    it('端点经过零值后仍可通过属性更新，且不派发交互事件', () => {
      const changed = jest.fn();
      zoom.addEventListener('dataZoomChange', changed);
      zoom.setAttributes({ start: 0.2, end: 0.4 });
      expectRange(0.2, 0.4);
      zoom.setAttributes({ start: 0, end: 1 });
      expectRange(0, 1);
      zoom.setAttributes({ start: 0.3, end: 0.6 });
      expectRange(0.3, 0.6);
      expect(changed).not.toHaveBeenCalled();
    });
    it('样式和单端点更新不重置另一端的当前交互状态', () => {
      zoom.setStartAndEnd(0.2, 0.7);
      expectRange(0.2, 0.7);
      zoom.setAttributes({ backgroundStyle: { fill: '#eee' } });
      expectRange(0.2, 0.7);
      zoom.setAttributes({ end: 0.8 });
      expectRange(0.2, 0.8);
      zoom.setAttributes({ start: 0 });
      expectRange(0, 0.8);
    });
  });
});
