import assert from 'node:assert/strict';
import test from 'node:test';
import { planTaskSize } from '../src/task-size-plan.js';
import { cutsInterior } from '../src/route-flows.js';

const box = (x, y, width, height) => ({ x, y, width, height });
const root = { id: 'Root', kind: 'root', horizontal: true };
const figure = (id, bounds, options = {}) => ({
  id, box: bounds, parent: root, scope: root, type: 'bpmn:Task', kind: 'node', ...options
});
const plan = (figures, task, next, edges = []) => planTaskSize({
  root, figures, edges, auxiliary: [], messageFlows: []
}, task, next);

test('pushes a chain horizontally before growing vertically, without shifting unrelated figures', () => {
  const task = figure('task', box(0, 0, 100, 80));
  const next = figure('next', box(120, 0, 100, 80));
  const last = figure('last', box(250, 0, 100, 80));
  const belowTask = figure('belowTask', box(150, 100, 100, 80));
  const stationary = figure('stationary', box(300, 100, 100, 80));
  const figures = [task, next, last, belowTask, stationary];
  const result = plan(figures, task, box(0, 0, 240, 150));
  assert.deepEqual([...result.boxes], [
    [task, box(0, 0, 240, 150)], [next, box(260, 0, 100, 80)],
    [last, box(380, 0, 100, 80)], [belowTask, box(150, 170, 100, 80)]
  ]);
});

test('pushes away from a north-west corner and carries boundary events on the moved contour', () => {
  const task = figure('task', box(120, 100, 100, 80));
  const event = figure('event', box(156, 82, 36, 36), { host: task, kind: 'artifact' });
  const neighbor = figure('neighbor', box(0, 100, 100, 80));
  const result = plan([task, event, neighbor], task, box(80, 60, 140, 120));
  assert.deepEqual(result.boxes.get(neighbor), box(-40, 100, 100, 80));
  assert.deepEqual(result.boxes.get(event), box(156, 42, 36, 36));
});

test('clears a pre-existing overlap if growing the task makes it worse', () => {
  const task = figure('task', box(0, 0, 100, 80));
  const neighbor = figure('neighbor', box(90, 0, 100, 80));
  const result = plan([task, neighbor], task, box(0, 0, 120, 80));
  assert.deepEqual(result.boxes.get(neighbor), box(140, 0, 100, 80));
});

test('expands a nested subprocess and vertical lane, moving the next lane and neighboring pool as units', () => {
  const pool = figure('pool', box(0, 0, 310, 420), { kind: 'pool', header: 30, horizontal: false });
  const lane = figure('lane', box(0, 30, 160, 390), { kind: 'lane', parent: pool, scope: pool, header: 30, horizontal: false });
  const nextLane = figure('nextLane', box(160, 30, 150, 390), { ...lane, id: 'nextLane', box: box(160, 30, 150, 390) });
  const outer = figure('outer', box(10, 70, 145, 300), { parent: pool, scope: pool, lane, expanded: true });
  const inner = figure('inner', box(20, 100, 130, 210), { parent: outer, scope: outer, expanded: true });
  const task = figure('task', box(35, 120, 100, 80), { parent: inner, scope: inner });
  const otherTask = figure('otherTask', box(180, 90, 100, 80), { parent: pool, scope: pool, lane: nextLane });
  const neighbor = figure('neighbor', box(330, 0, 180, 420), { kind: 'pool', header: 30, horizontal: false });
  const child = figure('child', box(350, 60, 100, 80), { parent: neighbor, scope: neighbor });
  const figures = [pool, lane, nextLane, outer, inner, task, otherTask, neighbor, child];
  const result = plan(figures, task, box(35, 120, 240, 80));
  assert.equal(result.reason, undefined);
  assert.deepEqual(result.boxes.get(inner), box(20, 100, 275, 210));
  assert.deepEqual(result.boxes.get(outer), box(10, 70, 305, 300));
  assert.deepEqual(result.boxes.get(lane), box(0, 30, 335, 390));
  assert.deepEqual(result.boxes.get(nextLane), box(335, 30, 150, 390));
  assert.deepEqual(result.boxes.get(otherTask), box(355, 90, 100, 80));
  assert.deepEqual(result.boxes.get(pool), box(0, 0, 485, 420));
  assert.deepEqual(result.boxes.get(neighbor), box(505, 0, 180, 420));
  assert.deepEqual(result.boxes.get(child), box(525, 60, 100, 80));
});

test('reroutes a stationary connection blocked by a newly grown task', () => {
  const task = figure('task', box(0, 40, 100, 80));
  const source = figure('source', box(160, -80, 100, 80));
  const target = figure('target', box(160, 160, 100, 80));
  const points = [{ x: 210, y: 0 }, { x: 210, y: 160 }];
  const edge = { id: 'flow', source, target, points, type: 'bpmn:SequenceFlow' };
  const resized = box(0, 40, 240, 80);
  const result = plan([task, source, target], task, resized, [edge]);
  assert.equal(result.reason, undefined);
  assert.deepEqual([...result.boxes.keys()], [task]);
  const path = result.routes.get(edge);
  assert.ok(path.length > 2);
  assert.ok(path.slice(1).every((point, index) => !cutsInterior(path[index], point, resized)));
});
