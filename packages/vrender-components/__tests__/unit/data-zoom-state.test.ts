import type { IRect, IStage, ISymbol, Stage } from '@visactor/vrender-core';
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
    const expectConfiguredRange = (start: number, end: number) => {
      expect([zoom.attribute.start, zoom.attribute.end]).toEqual([start, end]);
    };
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
      const changed = jest.fn();
      zoom.addEventListener('dataZoomChange', changed);
      zoom.setStartAndEnd(0.2, 0.7);
      expectRange(0.2, 0.7);
      expectConfiguredRange(0, 0);
      expect(changed).toHaveBeenCalledTimes(1);
      expect(changed.mock.calls[0][0].detail).toMatchObject({ start: 0.2, end: 0.7 });
      zoom.setAttributes({ backgroundStyle: { fill: '#eee' } });
      expectRange(0.2, 0.7);
      expectConfiguredRange(0, 0);
      zoom.setAttributes({ end: 0.8 });
      expectRange(0.2, 0.8);
      expectConfiguredRange(0, 0.8);
      zoom.setAttributes({ start: 0 });
      expectRange(0, 0.8);
      expectConfiguredRange(0, 0.8);
      expect(changed).toHaveBeenCalledTimes(1);
    });
    it('手柄拖拽通过事件报告当前范围，不回写端点配置', () => {
      zoom.setAttributes({ start: 0.2, end: 0.7 });
      const changed = jest.fn();
      zoom.addEventListener('dataZoomChange', changed);
      const background = zoom.getElementsByName('background')[0] as IRect;
      const handler = zoom.getElementsByName('startHandler')[0] as ISymbol;
      const { x, y } = handler.attribute;
      const target =
        orient === 'bottom'
          ? { x: background.attribute.x + 0.4 * background.attribute.width, y }
          : { x, y: background.attribute.y + 0.4 * background.attribute.height };
      const pointer = (type: string, point: { x: number; y: number }) => {
        (stage as unknown as IStage).eventSystem.handleNativeEvent(
          new MouseEvent(type, { clientX: point.x, clientY: point.y, button: 0 }),
          { canvasPoint: point, inViewport: true }
        );
      };
      pointer('mousedown', { x, y });
      pointer('mousemove', target);
      pointer('mouseup', target);

      expectRange(0.4, 0.7);
      expectConfiguredRange(0.2, 0.7);
      expect(changed).toHaveBeenCalled();
      const { start, end } = changed.mock.calls[changed.mock.calls.length - 1][0].detail;
      expect(start).toBeCloseTo(0.4);
      expect(end).toBeCloseTo(0.7);
    });
    it('单属性更新同步端点，且保留另一端的当前状态和单次渲染', () => {
      zoom.setStartAndEnd(0.2, 0.7);
      const changed = jest.fn();
      zoom.addEventListener('dataZoomChange', changed);
      const render = jest.spyOn(zoom, 'render');
      zoom.setAttribute('start', 0);
      expectRange(0, 0.7);
      expect(render).toHaveBeenCalledTimes(1);
      render.mockClear();
      zoom.setAttribute('end', 0.5);
      expectRange(0, 0.5);
      expect(render).toHaveBeenCalledTimes(1);
      zoom.setAttribute('backgroundStyle', { fill: '#eee' });
      expectRange(0, 0.5);
      expect(changed).not.toHaveBeenCalled();
      render.mockRestore();
    });
    it.each(['single', 'batch'] as const)('%s 单端点跨越后交换端点，后续更新沿用交换结果', mode => {
      zoom.setAttributes({ start: 0.2, end: 0.9 });
      zoom.setStartAndEnd(0.7, 0.9);
      const changed = jest.fn();
      zoom.addEventListener('dataZoomChange', changed);
      const update = (key: 'start' | 'end', value: number) => {
        if (mode === 'single') {
          zoom.setAttribute(key, value);
        } else {
          zoom.setAttributes({ [key]: value });
        }
      };
      update('end', 0.4);
      expectRange(0.4, 0.7);
      expectConfiguredRange(0.2, 0.4);
      zoom.setAttributes({ backgroundStyle: { fill: '#eee' } });
      expectRange(0.4, 0.7);
      expectConfiguredRange(0.2, 0.4);
      update('start', 0.8);
      expectRange(0.7, 0.8);
      expectConfiguredRange(0.8, 0.4);
      update('end', 0.7);
      expectRange(0.7, 0.7);
      update('end', 0);
      expectRange(0, 0.7);
      expectConfiguredRange(0.8, 0);
      expect(changed).not.toHaveBeenCalled();
    });
    it('同时更新两个端点时交换倒置区间', () => {
      zoom.setAttributes({ start: 0.7, end: 0.4 });
      expectRange(0.4, 0.7);
      expectConfiguredRange(0.7, 0.4);
      zoom.setAttributes({ end: 0.8 });
      expectRange(0.4, 0.8);
      expectConfiguredRange(0.7, 0.8);
    });
    it('构造时交换倒置区间，后续样式更新保留结果', () => {
      stage.defaultLayer.removeChild(zoom as any);
      zoom.release();
      zoom = new DataZoom({
        orient,
        start: 0.7,
        end: 0.4,
        position: { x: 40, y: 40 },
        size: orient === 'bottom' ? { width: 400, height: 30 } : { width: 30, height: 400 }
      });
      stage.defaultLayer.add(zoom as any);
      expectRange(0.4, 0.7);
      expectConfiguredRange(0.7, 0.4);
      zoom.setAttributes({ backgroundStyle: { fill: '#eee' } });
      expectRange(0.4, 0.7);
      expectConfiguredRange(0.7, 0.4);
    });
    it('单属性更新保留更新回调的 key 和 context，并同步回调返回的端点', () => {
      zoom.setStartAndEnd(0.2, 0.7);
      const context = {};
      const beforeUpdate = jest.fn(() => ({ start: 0.8 } as any));
      zoom.onBeforeAttributeUpdate = beforeUpdate;
      zoom.setAttribute('start', 0.3, true, context);
      expect(beforeUpdate).toHaveBeenCalledTimes(1);
      expect(beforeUpdate).toHaveBeenCalledWith({ start: 0.3 }, zoom.attribute, 'start', context);
      expectRange(0.7, 0.8);
      expectConfiguredRange(0.8, 0);
    });
    it('批量更新同步更新回调返回的端点', () => {
      zoom.setStartAndEnd(0.2, 0.7);
      zoom.onBeforeAttributeUpdate = () => ({ end: 0.1 } as any);
      zoom.setAttributes({ end: 0.6 });
      expectRange(0.1, 0.2);
      expectConfiguredRange(0, 0.1);
    });
  });
});
