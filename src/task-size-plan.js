import { boundsOf, intersects, translate, translateWaypoints } from './layout.js';
import { attachments, bottom, byId, changes, contains, moveTree, right, sameBox, validBox } from './alignment-state.js';
import { geometryWithLabels, resize } from './container-fit.js';
import { cutsInterior } from './route-flows.js';
import { planChangedConnection } from './graph-layout/collaboration-routes.js';

const GAP = 20;
const geometryError = 'Не удалось изменить размер задачи без наложений фигур.';
const routeError = (edge) => `Не удалось проложить связь «${edge.id}» после изменения размера задачи.`;

function geometryIndex(diagram) {
  const { figures, edges, auxiliary, messageFlows } = diagram;
  const lanes = Map.groupBy(figures.filter(({ kind }) => kind === 'lane'), ({ scope }) => scope);
  const parentOf = (figure) => figure.lane ?? (figure.kind === 'artifact' && !figure.host
    ? lanes.get(figure.scope)?.filter((lane) => contains(lane.box, figure.box))
      .sort((a, b) => a.box.width * a.box.height - b.box.width * b.box.height)[0]
    : undefined) ?? figure.parent;
  const parents = new Map(figures.map((figure) => [figure, parentOf(figure)]));
  return {
    lanes, parentOf: (figure) => parents.get(figure),
    children: Map.groupBy(figures, (figure) => parents.get(figure)),
    attachments: Map.groupBy(figures.filter(({ host }) => host), ({ host }) => host),
    internalEdges: [], connections: [...edges, ...auxiliary, ...messageFlows]
  };
}

function areaOf(state, index, figure) {
  return boundsOf([figure, ...attachments(index, figure)].flatMap((part) =>
    geometryWithLabels(part, state.boxes.get(part))));
}

const isFrame = ({ kind, expanded }) => kind === 'lane' || kind === 'pool' || expanded;
const isLength = (lane, axis) => axis === (lane.horizontal === false ? 'y' : 'x');

function makeSpace(state, index, task, next, axis) {
  const span = axis === 'x' ? 'width' : 'height';
  const end = axis === 'x' ? right : bottom;
  const before = state.boxes.get(task);
  if (sameBox(before, next)) return true;
  const previous = areaOf(state, index, task);
  resize(state, index, task, next);
  const after = areaOf(state, index, task);

  for (const sign of [-1, 1]) {
    const near = (box) => sign > 0 ? box[axis] : -end(box);
    const far = (box) => sign > 0 ? end(box) : -box[axis];
    if (far(after) <= far(previous) && far(next) <= far(before)) continue;

    const translateTree = (figure, amount) =>
      moveTree(state, index, figure, { x: 0, y: 0, [axis]: sign * amount });

    function stretch(figure, amount) {
      const box = state.boxes.get(figure);
      state.boxes.set(figure, { ...box, [span]: box[span] + amount,
        [axis]: sign < 0 ? box[axis] - amount : box[axis] });
    }

    function pushSiblings(figure, parent, oldArea) {
      const siblings = (index.children.get(parent) ?? []).filter((other) =>
        !other.host && other.kind !== 'group' &&
        (figure.kind === 'lane' || other.kind !== 'lane'));
      const pending = [[figure, oldArea]];
      const pushed = new Map([[figure, oldArea]]);
      for (const [leader, old] of pending) {
        const current = areaOf(state, index, leader);
        const sweep = boundsOf([old, current]);
        for (const sibling of siblings.toSorted((a, b) =>
          near(state.boxes.get(a)) - near(state.boxes.get(b)) || byId(a, b))) {
          if (sibling === leader) continue;
          const box = areaOf(state, index, sibling);
          if (pushed.has(sibling) && far(box) <= near(current)) continue;
          const overlap = (rect) => intersects(rect, box)
            ? Math.min(far(rect), far(box)) - Math.max(near(rect), near(box)) : 0;
          const previousOverlap = overlap(old);
          if (previousOverlap ? overlap(current) <= previousOverlap : !intersects(sweep, box)) continue;
          const amount = far(current) - near(box) + (sibling.kind === 'lane' ? 0 : GAP);
          if (amount <= 0) continue;
          // A forward cascade cannot move its originating resize.
          if (sibling === figure) return null;
          translateTree(sibling, amount);
          pending.push([sibling, box]);
          if (!pushed.has(sibling)) pushed.set(sibling, box);
        }
      }
      return pushed;
    }

    function propagate(figure, oldArea) {
      const parent = index.parentOf(figure);
      if (!parent) return true;
      const impacted = pushSiblings(figure, parent, oldArea);
      if (!impacted) return false;
      if (!isFrame(parent)) return true;

      const parentBefore = areaOf(state, index, parent);
      const frame = state.boxes.get(parent);
      let growth = 0;
      for (const [member, old] of impacted) {
        const current = areaOf(state, index, member);
        if (far(current) <= far(old)) continue;
        const header = sign < 0 && isLength(parent, axis) ? parent.header : 0;
        const inset = member.kind === 'lane' ? 0 : GAP;
        growth = Math.max(growth, far(current) - far(frame) + header + inset);
      }
      if (!growth) return true;

      if (parent.kind === 'lane' && isLength(parent, axis)) {
        const scope = parent.scope;
        // A lane shares its longitudinal edge with the other lanes of the scope.
        for (const lane of index.lanes.get(scope)) stretch(lane, growth);
        if (!isFrame(scope)) return true;
        const scopeBefore = areaOf(state, index, scope);
        stretch(scope, growth);
        return propagate(scope, scopeBefore);
      }

      stretch(parent, growth);
      // A task without explicit lane membership can still grow the pool's common edge.
      if (parent.kind !== 'lane') {
        for (const lane of index.lanes.get(parent) ?? []) {
          if (isLength(lane, axis)) stretch(lane, growth);
        }
      }
      return propagate(parent, parentBefore);
    }

    if (!propagate(task, previous)) return false;
  }
  return true;
}

function segments(points) {
  return points.slice(1).map((point, index) => [points[index], point]);
}

function addedArea(old, box) {
  if (!intersects(old, box)) return [box];
  const left = Math.max(old.x, box.x);
  const top = Math.max(old.y, box.y);
  const r = Math.min(right(old), right(box));
  const b = Math.min(bottom(old), bottom(box));
  return [
    { ...box, width: left - box.x },
    { ...box, x: r, width: right(box) - r },
    { x: left, y: box.y, width: r - left, height: top - box.y },
    { x: left, y: b, width: r - left, height: bottom(box) - b }
  ].filter(({ width, height }) => width > 0 && height > 0);
}

function routeObstacle(figure, box, edge) {
  if (figure.kind === 'group' || figure === edge.source || figure === edge.target) return;
  if (figure.kind === 'lane' || isFrame(figure) && [edge.source, edge.target].some((endpoint) => {
    for (let parent = endpoint.parent; parent; parent = parent.parent) {
      if (parent === figure) return true;
    }
    return false;
  })) {
    if (!figure.header) return;
    return figure.horizontal === false ? { ...box, height: figure.header } : { ...box, width: figure.header };
  }
  return box;
}

function overlapArea(a, b) {
  if (!intersects(a, b)) return 0;
  return (Math.min(right(a), right(b)) - Math.max(a.x, b.x)) *
    (Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y));
}

function safeGeometry(index, state, boxes) {
  const ancestors = new Map([...state.boxes.keys()].map((figure) => {
    const chain = new Set();
    for (let parent = figure.host ?? index.parentOf(figure); parent; parent = index.parentOf(parent)) chain.add(parent);
    return [figure, chain];
  }));
  for (const [figure, box] of boxes) {
    if (!validBox(box)) return false;
    if (figure.kind === 'group') continue;
    for (const [other, otherBox] of state.boxes) {
      if (other === figure || other.kind === 'group' || ancestors.get(figure).has(other) ||
          ancestors.get(other).has(figure)) continue;
      if (overlapArea(box, otherBox) > overlapArea(figure.box, other.box) + 1e-7) return false;
    }
  }
  return true;
}

export function planTaskSize(diagram, task, bounds) {
  const index = geometryIndex(diagram);
  const state = { boxes: new Map(diagram.figures.map((figure) => [figure, figure.box])), routes: new Map() };
  const horizontal = { ...task.box, x: bounds.x, width: bounds.width };
  if (!validBox(bounds) || !makeSpace(state, index, task, horizontal, 'x')) return { reason: geometryError };
  const vertical = { ...state.boxes.get(task), y: bounds.y, height: bounds.height };
  if (!makeSpace(state, index, task, vertical, 'y')) return { reason: geometryError };

  const { boxes } = changes(state);
  if (!safeGeometry(index, state, boxes)) return { reason: geometryError };
  const routes = new Map();
  const fixed = [];
  const pending = [];
  for (const edge of index.connections) {
    const { source, target, points } = edge;
    const a = state.boxes.get(source);
    const b = state.boxes.get(target);
    const delta = { x: a.x - source.box.x, y: a.y - source.box.y };
    const rigid = a.width === source.box.width && a.height === source.box.height &&
      b.width === target.box.width && b.height === target.box.height &&
      delta.x === b.x - target.box.x && delta.y === b.y - target.box.y;
    const shift = rigid && (delta.x || delta.y);
    const candidate = shift ? translateWaypoints(points, delta) : points;
    const added = [];
    for (const figure of (shift ? diagram.figures : boxes.keys())) {
      const old = routeObstacle(figure, figure.box, edge);
      const box = routeObstacle(figure, state.boxes.get(figure), edge);
      if (box) added.push(...addedArea(shift ? translate(old, delta) : old, box));
    }
    const blocked = added.length && segments(candidate).some(([a, b]) =>
      added.some((box) => cutsInterior(a, b, box)));
    if (blocked || !rigid && (boxes.has(source) || boxes.has(target))) pending.push(edge);
    else {
      fixed.push(candidate);
      if (shift) routes.set(edge, candidate);
    }
  }
  for (const edge of pending) {
    const points = planChangedConnection(diagram.figures, state.boxes, edge, fixed);
    if (!points) return { reason: routeError(edge) };
    routes.set(edge, points);
    fixed.push(points);
  }
  return { boxes, routes };
}
