import { assertionError } from '../assertions.mjs';

/**
 * 验证目的：DataZoom 零端点、单属性同步及跨端点交换后，真实手柄和选区与目标范围一致。
 * 关键条件：横向和纵向各一个组件，覆盖批量和单属性更新、两端交换及交换后的继续更新。
 * 最终检查：实际图元位置为 30%–70%，属性更新不派发交互事件。
 * 覆盖边界：不执行拖动；交互后部分属性更新由单测覆盖。
 */
export function createSpec(v, stage) {
  const horizontal = new v.DataZoom({
    start: 0,
    end: 0,
    orient: 'bottom',
    position: { x: 50, y: 70 },
    size: { width: 400, height: 32 }
  });
  const vertical = new v.DataZoom({
    start: 0,
    end: 0,
    orient: 'left',
    position: { x: 550, y: 50 },
    size: { width: 32, height: 350 }
  });
  const objects = { horizontal, vertical, events: 0 };
  for (const zoom of [horizontal, vertical]) {
    zoom.addEventListener('dataZoomChange', () => objects.events++);
    stage.defaultLayer.add(zoom);
  }
  return objects;
}

/** 使用公开属性 API 更新，不手动修改内部 state。 */
export async function exercise(page) {
  await assertRange(page, 0, 0);
  for (const [attributes, start, end] of [
    [{ start: 0.2, end: 0.4 }, 0.2, 0.4],
    [{ start: 0, end: 1 }, 0, 1],
    [{ start: 0.3, end: 0.6 }, 0.3, 0.6],
    [{ backgroundStyle: { fill: '#f2f5fc' } }, 0.3, 0.6],
    [{ end: 0.7 }, 0.3, 0.7]
  ]) {
    await page.evaluate(attributes => {
      for (const zoom of [window.__visualObjects.horizontal, window.__visualObjects.vertical]) {
        zoom.setAttributes(attributes);
      }
      window.__visualStage.render();
    }, attributes);
    await assertRange(page, start, end);
  }
  for (const [key, value, start, end] of [
    ['start', 0, 0, 0.7],
    ['start', 0.8, 0.7, 0.8],
    ['end', 0.4, 0.4, 0.7],
    ['start', 0.3, 0.3, 0.7]
  ]) {
    await page.evaluate(({ key, value }) => {
      for (const zoom of [window.__visualObjects.horizontal, window.__visualObjects.vertical]) {
        zoom.setAttribute(key, value);
      }
      window.__visualStage.render();
    }, { key, value });
    await assertRange(page, start, end);
  }
}

/** 根据实际背景、手柄和选区图元校验比例，不只检查组件 attribute。 */
async function assertRange(page, start, end) {
  const actual = await page.evaluate(() => {
    const objects = window.__visualObjects;
    return {
      events: objects.events,
      ranges: [objects.horizontal, objects.vertical].map((zoom, index) => {
        const at = name => zoom.getElementsByName(name)[0].attribute;
        const background = at('background'),
          first = at('startHandler'),
          last = at('endHandler'),
          selected = at('selectedBackground');
        const position = index ? 'y' : 'x',
          size = index ? 'height' : 'width';
        return [
          (first[position] - background[position]) / background[size],
          (last[position] - background[position]) / background[size],
          (selected[position] - background[position]) / background[size],
          selected[size] / background[size]
        ];
      })
    };
  });
  if (
    actual.events ||
    actual.ranges.some(range =>
      range.some((value, i) => !Number.isFinite(value) || Math.abs(value - [start, end, start, end - start][i]) > 1e-8)
    )
  ) {
    throw assertionError('零端点更新后的真实手柄、选区或事件不正确：' + JSON.stringify(actual));
  }
}

export async function verify(page) {
  await assertRange(page, 0.3, 0.7);
}
