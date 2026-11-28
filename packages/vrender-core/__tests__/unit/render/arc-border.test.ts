import '../../../src/modules';
import { Arc } from '../../../src/graphic/arc';
import type { IContext2d, IDrawContext } from '../../../src/interface';
import { DefaultArcRenderContribution } from '../../../src/render/contributions/render/contributions/arc-contribution-render';

describe('arc border contribution', () => {
  test.each([
    ['innerBorder', [64, 38]],
    ['outerBorder', [70, 32]]
  ] as const)('keeps radius padding stable across frames with %s', (border, radii) => {
    const startAngle = 0;
    const endAngle = Math.PI;
    const shape = new Arc({
      innerRadius: 40,
      outerRadius: 60,
      innerPadding: 5,
      outerPadding: 7,
      startAngle,
      endAngle,
      padAngle: 0.1,
      keepStrokeScale: true,
      [border]: { stroke: '#f00', distance: 3 }
    });
    const context = {
      arc: jest.fn(),
      beginPath: jest.fn(),
      closePath: jest.fn(),
      lineTo: jest.fn(),
      moveTo: jest.fn()
    };
    const contribution = new DefaultArcRenderContribution();
    const stroke = jest.fn();
    const theme = shape.getGraphicTheme();
    const frames = [];
    for (let i = 0; i < 2; i++) {
      context.arc.mockClear();
      contribution.drawShape(
        shape,
        context as unknown as IContext2d,
        0,
        0,
        true,
        true,
        true,
        true,
        theme,
        {} as IDrawContext,
        undefined,
        stroke
      );
      expect(context.arc.mock.calls.map(call => call[2])).toEqual(radii);
      expect(shape.attribute).toMatchObject({ innerRadius: 40, outerRadius: 60, startAngle, endAngle });
      frames.push(context.arc.mock.calls);
    }
    expect(stroke).toHaveBeenCalledTimes(2);
    expect(frames[1]).toEqual(frames[0]);
  });
});
