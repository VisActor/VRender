import { assertionError } from '../assertions.mjs';

/** 记录选框绘制的起止事件和最终尺寸。 */
export function createSpec(v, stage) {
  [60, 115, 90, 135, 75].forEach((height, index) => {
    stage.defaultLayer.add(v.createRect({ x: 20 + index * 45, y: 170 - height, width: 30, height, fill: '#4479b8' }));
  });
  const brush = new v.Brush({
    brushType: 'rect',
    delayTime: 0,
    interactiveRange: { minX: 0, maxX: 250, minY: 0, maxY: 200 }
  });
  const state = { starts: 0, ends: 0, width: 0, height: 0 };
  brush.addEventListener('drawStart', () => state.starts++);
  brush.addEventListener('drawEnd', event => {
    state.ends++;
    const bounds = event.detail.operateMask.AABBBounds;
    state.width = bounds.width();
    state.height = bounds.height();
  });
  stage.defaultLayer.add(brush);
  return state;
}

/** 先单击，再从同一点开始拖动。 */
export async function exercise(page) {
  await page.mouse.click(40, 40);
  await page.mouse.down();
  await page.mouse.move(160, 120, { steps: 4 });
  await page.mouse.up();
  await page.evaluate(() => {
    window.__visualStage.render();
  });
}

/** 单击不产生绘制事件，拖动产生一个有效选框。 */
export async function verify(page) {
  const { starts, ends, width, height } = await page.evaluate(() => window.__visualObjects);
  if (starts !== 1 || ends !== 1 || width < 120 || height < 80) {
    throw assertionError(`选框绘制异常: ${starts}/${ends}, ${width} × ${height}`);
  }
}
