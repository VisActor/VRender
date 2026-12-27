import { assertionError } from '../assertions.mjs';

/** 两个重叠的矩形通过拾取结果区分前后顺序。 */
export function createSpec(v, stage) {
  const group = v.createGroup({});
  const first = v.createRect({ x: 40, y: 40, width: 100, height: 80, fill: '#3366cc' });
  const second = v.createRect({ x: 90, y: 40, width: 100, height: 80, fill: '#e8684a' });
  const third = v.createRect({ x: 220, y: 40, width: 100, height: 80, fill: '#42b883' });
  group.appendChild(first);
  group.appendChild(second);
  stage.defaultLayer.add(group);
  return { group, first, third };
}

/** 将底层矩形移到末尾，再追加不重叠的矩形。 */
export async function exercise(page) {
  await page.evaluate(() => {
    const { group, first, third } = window.__visualObjects;
    group.insertInto(first, 1);
    group.appendChild(third);
    window.__visualStage.render();
  });
}

/** 同时检查移到最上面的矩形和新追加的矩形。 */
export async function verify(page) {
  const ok = await page.evaluate(() => {
    const { first, third } = window.__visualObjects;
    const stage = window.__visualStage;
    return stage.pick(110, 80)?.graphic === first && stage.pick(260, 80)?.graphic === third;
  });
  if (!ok) {
    throw assertionError('重排后追加图元应保留原图元的拾取顺序');
  }
}
