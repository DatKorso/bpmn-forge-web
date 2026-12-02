import { bottom, contains, transpose, validBox } from '../alignment-state.js';
import { isAnnotation } from '../annotation-layout.js';
import { ceilGrid } from '../layout.js';
import { ROUTE_MARGIN } from '../route-flows.js';
import { modelOf } from './model-order.js';

const isBlock = ({ kind }) => kind !== 'pool' && kind !== 'lane';

export function structuralFrames(figure) {
  const frames = [];
  for (let parent = figure.parent; parent; parent = parent.parent) {
    if (parent.kind === 'pool' || parent.expanded) frames.push(parent);
  }
  return frames;
}

export function annotationFrames(diagram, { owner, order, auxiliary }) {
  const anchors = new Map(diagram.figures.filter(isAnnotation).map((note) => [note, new Set()]));
  for (const { type, source, target } of auxiliary) {
    if (type !== 'bpmn:Association') continue;
    if (anchors.has(source) && !anchors.has(target)) anchors.get(source).add(target);
    if (anchors.has(target) && !anchors.has(source)) anchors.get(target).add(source);
  }
  return new Map([...anchors].map(([note, linked]) => {
    const structural = structuralFrames(note);
    let inferredPool;
    if (!structural.length && modelOf(note).$parent === modelOf(diagram.root)) {
      const pools = new Set([...linked].filter(isBlock)
        .map((anchor) => owner.get(anchor))
        .filter((pool) => pool && contains(pool.box, note.box)));
      if (pools.size === 1) [inferredPool] = pools;
    }
    const frames = inferredPool ? [inferredPool] : structural;
    const pool = frames.find((frame) => frame.kind === 'pool');
    const priority = (figure) => {
      if (inferredPool) return Number(!isBlock(figure) || owner.get(figure) !== inferredPool);
      if (pool && owner.get(figure) !== pool) return 2;
      return figure.scope === note.scope ? 0 : 1;
    };
    const anchor = [...linked].sort((a, b) =>
      priority(a) - priority(b) || order.get(a) - order.get(b))[0] ?? frames[0];
    return [note, { frames, anchor }];
  }));
}

export function reserveAnnotationStrips(scope, lanes, state, vertical = scope.horizontal === false) {
  const notes = state.annotationRoom?.get(scope);
  if (!notes?.size) return;

  const orient = vertical ? transpose : (box) => box;
  const base = orient(state.boxes.get(scope));
  const padding = ROUTE_MARGIN * 2;
  const header = scope.header ?? 0;
  let width = base.width;
  let end = bottom(base);
  const strips = new Map();
  for (const note of notes) {
    const size = orient(note.box);
    const height = ceilGrid(size.height + padding * 2);
    width = Math.max(width, ceilGrid(header + size.width + padding * 2));
    strips.set(note, { x: header + padding, y: end - base.y + padding, height: height - padding * 2 });
    end += height;
  }
  const expanded = orient({ ...base, width, height: end - base.y });
  if (!validBox(expanded)) {
    return { reason: 'annotations', scope, elementId: [...notes].at(-1).id };
  }
  for (const [note, strip] of strips) {
    strips.set(note, orient({ ...strip, width: width - strip.x - padding }));
  }
  state.annotationStrips.set(scope, { base: orient({ ...base, x: 0, y: 0 }), strips });
  state.boxes.set(scope, expanded);
  for (const lane of lanes) {
    const box = orient(state.boxes.get(lane));
    state.boxes.set(lane, orient({ ...box, width: box.width + width - base.width }));
  }
}
