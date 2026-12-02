import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { downloadDiagram, openDiagram, readDiagram } from './helpers/diagram.js';

const fixture = (name) => new URL(`../test/fixtures/${name}.bpmn`, import.meta.url);
const shape = (page, id) => page.locator(`.djs-shape[data-element-id="${id}"]`);
const name = (page) => page.locator('#property-name');
const fit = (page) => page.getByRole('button', { name: 'Подогнать под текст' });
const longName = 'Подготовить комплект документов и проверить все сведения перед передачей заявки на согласование';
const tallName = Array.from({ length: 10 }, (_, index) => `Проверка документа ${index + 1}`).join('\n');
const right = (box) => box.x + box.width;
const bottom = (box) => box.y + box.height;

async function open(page, filename, edit = (xml) => xml) {
  const xml = edit(await readFile(fixture(filename), 'utf8'));
  await page.goto('/');
  await openDiagram(page, { name: `${filename}.bpmn`, mimeType: 'application/xml', buffer: Buffer.from(xml) }, `${filename}.bpmn`);
}

async function currentDiagram(page) {
  return readDiagram(page, await downloadDiagram(page));
}

async function editProperties(page, id, label) {
  await selectTask(page, id);
  await name(page).fill(label);
  await name(page).press('Tab');
}

async function selectTask(page, id) {
  const task = shape(page, id);
  if (!(await task.getAttribute('class')).split(' ').includes('selected')) await task.click();
}

async function assertTextFits(page, id, { bottom = 7 } = {}) {
  const bounds = await shape(page, id).locator('.djs-visual').evaluate((visual) => {
    const rect = visual.querySelector('rect').getBBox();
    const text = visual.querySelector('text.djs-label');
    const box = text.getBBox();
    const offset = text.transform.baseVal.consolidate()?.matrix.f ?? 0;
    const textRect = text.getBoundingClientRect();
    const clear = (node) => {
      const rect = node.getBoundingClientRect();
      return rect.right <= textRect.left || rect.left >= textRect.right ||
        rect.bottom <= textRect.top || rect.top >= textRect.bottom;
    };
    const decorations = [...visual.querySelectorAll('path, circle')];
    const markers = decorations.filter((node) => node.hasAttribute('data-marker'));
    return { width: rect.width, height: rect.height, x: box.x, right: box.x + box.width,
      y: box.y + offset, bottom: box.y + offset + box.height,
      iconCount: decorations.length - markers.length,
      markerCount: markers.length,
      clear: markers.every(clear),
      lines: [...text.querySelectorAll('tspan')].map((line) => line.textContent) };
  });
  expect(bounds.x).toBeGreaterThanOrEqual(7);
  expect(bounds.right).toBeLessThanOrEqual(bounds.width - 7);
  expect(bounds.y).toBeGreaterThanOrEqual(6);
  expect(bounds.bottom).toBeLessThanOrEqual(bounds.height - bottom);
  expect(bounds.clear).toBe(true);
  return bounds;
}

async function dragCorner(page, id, dx, dy) {
  const handle = page.locator(`.djs-resizer-${id}.djs-resizer-se .djs-resizer-visual`);
  const box = await handle.boundingBox();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 10 });
  await page.mouse.up();
}

test('fits task text from the canvas and properties, including explicit breaks and unbroken words', async ({ page }) => {
  await open(page, 'linear', (xml) => xml.replace('<bpmn:task id="Work" />', `<bpmn:userTask id="Work">
    <bpmn:documentation>Описание отдельно</bpmn:documentation>
    <bpmn:multiInstanceLoopCharacteristics />
  </bpmn:userTask>`));
  await editProperties(page, 'Work', 'Да');
  const short = await currentDiagram(page);
  expect(short.shapes.Work).toMatchObject({ width: 100, height: 80 });

  await shape(page, 'Work').dblclick();
  const direct = page.locator('.djs-direct-editing-content');
  await direct.fill(longName);
  await direct.press('Enter');
  const grown = await currentDiagram(page);
  expect(grown.shapes.Work).toMatchObject({ x: short.shapes.Work.x, y: short.shapes.Work.y, width: 240, height: 80 });
  expect(grown.shapes.End.x).toBe(right(grown.shapes.Work) + 20);
  expect(grown.routes.Finish).not.toEqual(short.routes.Finish);
  const decorated = await assertTextFits(page, 'Work', { bottom: 25 });
  expect(decorated.iconCount).toBeGreaterThan(0);
  expect(decorated.markerCount).toBeGreaterThan(0);

  await page.locator('#undo').click();
  await expect(shape(page, 'Work')).toContainText('Да');
  expect(await currentDiagram(page)).toEqual(short);
  await page.locator('#redo').click();
  expect(await currentDiagram(page)).toEqual(grown);

  const word = 'Сверхдлинноесловобезпробелов'.repeat(10);
  await editProperties(page, 'Work', `Первая строка\n${word}\nПоследняя строка`);
  await expect(name(page)).toHaveJSProperty('tagName', 'TEXTAREA');
  const label = await assertTextFits(page, 'Work', { bottom: 25 });
  expect(label.lines[0]).toBe('Первая строка');
  expect(label.lines.at(-1)).toBe('Последняя строка');
  expect(label.lines.slice(1, -1).join('')).toBe(word);
  await expect(page.locator('#documentation-entries textarea')).toHaveValue('Описание отдельно');

  const tall = await currentDiagram(page);
  await editProperties(page, 'Work', 'Коротко');
  expect((await currentDiagram(page)).shapes.Work).toEqual(tall.shapes.Work);
  await fit(page).click();
  expect((await currentDiagram(page)).shapes.Work).toMatchObject({ width: 100, height: 80 });
  await fit(page).click();
  await expect(page.locator('#unsaved-changes')).toBeEmpty();
});

test('centers labels and fits content identically with or without a service task icon', async ({ page }) => {
  async function measure(taskType, expectedIcon) {
    await open(page, 'linear', (xml) => xml.replace('<bpmn:task id="Work" />',
      `<bpmn:${taskType} id="Work" name="Подтвердить запуск&#10;кампаний" />`)
      .replace('width="100" height="80"', 'width="130" height="80"'));

    const { y, bottom, lines, iconCount } = await assertTextFits(page, 'Work');
    expect(iconCount > 0).toBe(expectedIcon);
    expect(lines).toEqual(['Подтвердить запуск', 'кампаний']);

    await editProperties(page, 'Work', tallName);
    const grown = (await currentDiagram(page)).shapes.Work;
    expect(grown.height).toBeGreaterThan(80);
    const grownText = await assertTextFits(page, 'Work');

    await editProperties(page, 'Work', 'Коротко');
    await fit(page).click();
    const fitted = (await currentDiagram(page)).shapes.Work;
    expect(fitted.height).toBe(80);
    return { y, bottom, grown, fitted, grownTextY: grownText.y, grownTextBottom: grownText.bottom };
  }

  const plain = await measure('task', false);
  const service = await measure('serviceTask', true);
  expect(service).toEqual(plain);
});

test('preserves imported sizes and constrains all four corner handles to text-fitting sizes', async ({ page }) => {
  await open(page, 'linear', (xml) => xml.replace('id="Work" />', 'id="Work" name="Проверка" />')
    .replace('x="178" y="133" width="100" height="80"', 'x="178" y="133" width="275" height="180"')
    .replace('x="320"', 'x="520"').replace('x="300"', 'x="480"').replace('x="278"', 'x="453"'));
  const imported = await currentDiagram(page);
  await expect(page.locator('#undo')).toBeDisabled();
  expect(imported.shapes.Work).toMatchObject({ width: 275, height: 180 });

  await selectTask(page, 'Work');
  await expect(page.locator('.djs-resizer-Work')).toHaveCount(4);
  await dragCorner(page, 'Work', 30, 30);
  const expanded = await currentDiagram(page);
  expect(expanded.shapes.Work.width).toBeGreaterThan(275);
  expect(expanded.shapes.Work.height).toBeGreaterThan(180);

  await editProperties(page, 'Work', tallName + '\n' + tallName);
  const tall = await currentDiagram(page);
  expect(tall.shapes.Work.width).toBe(expanded.shapes.Work.width);
  expect(tall.shapes.Work.height).toBeGreaterThan(expanded.shapes.Work.height);
  await page.locator('#zoom-fit').click();
  await selectTask(page, 'Work');
  await dragCorner(page, 'Work', -150, -150);
  await expect(page.getByRole('alert')).toContainText('название задачи не помещается');
  expect(await currentDiagram(page)).toEqual(tall);

  await editProperties(page, 'Work', 'Да');
  await dragCorner(page, 'Work', -50, -50);
  const reduced = (await currentDiagram(page)).shapes.Work;
  expect(reduced.width).toBeLessThan(tall.shapes.Work.width);
  expect(reduced.height).toBeLessThan(tall.shapes.Work.height);
  await fit(page).click();
  expect((await currentDiagram(page)).shapes.Work).toMatchObject({ width: 100, height: 80 });
});

test('grows a horizontal lane and shifts its neighbors, preserving DI and BPMN relations on re-open', async ({ page }) => {
  await open(page, 'tight-pool');
  const original = await currentDiagram(page);
  await editProperties(page, 'Review', tallName);
  const download = await downloadDiagram(page);
  const grown = await readDiagram(page, download);
  expect(grown.shapes.Intake.height).toBeGreaterThan(original.shapes.Intake.height);
  expect(grown.shapes.Resolution.y).toBe(bottom(grown.shapes.Intake));
  expect(grown.shapes.Decision.y - original.shapes.Decision.y).toBe(grown.shapes.Resolution.y - original.shapes.Resolution.y);
  expect(grown.shapes.Timeout.y + grown.shapes.Timeout.height / 2).toBe(bottom(grown.shapes.Review));
  expect(grown.lanes).toEqual(original.lanes);
  expect(grown.timers).toEqual(original.timers);
  expect(grown.flows).toEqual(original.flows);
  expect(grown.routes.TimeoutToEnd).not.toEqual(original.routes.TimeoutToEnd);

  await page.locator('#undo').click();
  await expect(name(page)).toHaveValue('Проверить заявку');
  expect(await currentDiagram(page)).toEqual(original);
  await page.locator('#redo').click();
  await expect(name(page)).toHaveValue(tallName);
  expect(await currentDiagram(page)).toEqual(grown);

  await openDiagram(page, { name: 'tight-pool.bpmn', mimeType: 'application/xml',
    buffer: await readFile(await download.path()) }, 'tight-pool.bpmn');
  expect(await currentDiagram(page)).toEqual(grown);
  await shape(page, 'Review').click();
  await expect(name(page)).toHaveValue(tallName);
  await assertTextFits(page, 'Review');
});

test('expands nested subprocesses and a vertical lane, shifting a neighboring pool and rerouting its message', async ({ page }) => {
  await open(page, 'task-size-vertical');
  const original = await currentDiagram(page);
  await editProperties(page, 'Work', longName);
  const download = await downloadDiagram(page);
  const grown = await readDiagram(page, download);
  for (const id of ['Inner', 'Outer', 'First', 'Pool']) {
    expect(grown.shapes[id].width).toBeGreaterThan(original.shapes[id].width);
  }
  expect(grown.shapes.Second.x).toBe(right(grown.shapes.First));
  expect(grown.shapes.OtherTask.x - original.shapes.OtherTask.x).toBe(grown.shapes.Second.x - original.shapes.Second.x);
  expect(grown.shapes.Neighbor.x).toBe(right(grown.shapes.Pool) + 20);
  expect(grown.shapes.Receiver.x - original.shapes.Receiver.x).toBe(grown.shapes.Neighbor.x - original.shapes.Neighbor.x);
  expect(grown.routes.Notice).not.toEqual(original.routes.Notice);
  expect(grown.lanes).toEqual(original.lanes);
  expect(grown.messages).toEqual(original.messages);

  await page.locator('#undo').click();
  expect(await currentDiagram(page)).toEqual(original);
  await page.locator('#redo').click();
  expect(await currentDiagram(page)).toEqual(grown);
  await openDiagram(page, { name: 'task-size-vertical.bpmn', mimeType: 'application/xml',
    buffer: await readFile(await download.path()) }, 'task-size-vertical.bpmn');
  expect(await currentDiagram(page)).toEqual(grown);
  await selectTask(page, 'Work');
  await expect(name(page)).toHaveValue(longName);
});

test('keeps the edited name and the original geometry when a connection cannot be rerouted', async ({ page }) => {
  await open(page, 'linear', (xml) => xml
    .replace('<bpmn:endEvent id="End" />', '<bpmn:endEvent id="End" /><bpmn:task id="Blocker" />')
    .replace('      <bpmndi:BPMNEdge id="Begin_di"', `      <bpmndi:BPMNShape id="Blocker_di" bpmnElement="Blocker">
        <dc:Bounds x="450" y="70" width="140" height="130" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Begin_di"`)
    .replaceAll('x="320"', 'x="500"'));
  const original = await currentDiagram(page);
  await editProperties(page, 'Work', tallName);
  await expect(page.getByRole('alert')).toContainText('Не удалось проложить связь «Finish»');
  await expect(name(page)).toHaveValue(tallName);
  expect(await currentDiagram(page)).toEqual(original);

  await fit(page).click();
  await expect(page.getByRole('alert')).toContainText('Не удалось проложить связь «Finish»');
  await expect(page.locator('#unsaved-changes')).toBeEmpty();
  await page.locator('#undo').click();
  await expect(name(page)).toHaveValue('');
  await expect(page.locator('#undo')).toBeDisabled();
});
