import { is } from 'bpmn-js/lib/util/ModelUtil';
import { RuleProvider } from './bpmn-internals.js';
import { sameBox } from './alignment-state.js';

const MIN_WIDTH = 100;
const MIN_HEIGHT = 80;
const AUTO_WIDTH = 240;
const SIDE_PADDING = 7;

const isTask = (shape) => is(shape, 'bpmn:Task') && !shape.labelTarget;
const nameOf = (shape) => shape.businessObject.name ?? '';

class TaskSize extends RuleProvider {
  static $inject = ['eventBus', 'textRenderer', 'bpmnRenderer', 'rules', 'autoAlign'];

  constructor(eventBus, textRenderer, bpmnRenderer, rules, autoAlign) {
    super(eventBus);
    this.textRenderer = textRenderer;
    this.autoAlign = autoAlign;
    this.eventBus = eventBus;

    this.addRule('shape.resize', 1500, ({ shape, direction, newBounds }) => {
      if (!isTask(shape)) return;
      if (direction && direction.length !== 2) return false;
      return !newBounds || this.fits(shape, newBounds);
    });

    eventBus.on('resize.start', 1500, ({ context }) => {
      if (isTask(context.shape)) context.minDimensions = { width: MIN_WIDTH, height: MIN_HEIGHT };
    });

    eventBus.on('resize.end', 1100, ({ context }) => {
      const { shape, direction, newBounds } = context;
      if (!isTask(shape)) return;
      if (newBounds) {
        const bounds = Object.fromEntries(['x', 'y', 'width', 'height'].map((key) => [key, Math.round(newBounds[key])]));
        if (rules.allowed('shape.resize', { shape, direction, newBounds: bounds })) this.apply(shape, bounds);
        else this.report('В выбранном размере название задачи не помещается.');
      }
      return false;
    });

    this.postExecute('element.updateLabel', ({ element, oldLabel, newLabel }) => {
      if (!isTask(element) || !newLabel?.trim() || (oldLabel?.length ?? 0) > newLabel.length ||
          this.contentFits(element, element)) return;
      const width = Math.max(element.width, this.preferredWidth(element));
      this.apply(element, { x: element.x, y: element.y, width,
        height: Math.max(element.height, this.requiredHeight(element, width)) });
    }, true);

    eventBus.on('render.shape', 1500, ({ gfx, element, attrs }) => {
      if (!isTask(element)) return;
      const { top, bottom } = this.padding(element);
      if (!nameOf(element) || (top === SIDE_PADDING && bottom === SIDE_PADDING)) return;
      const outline = bpmnRenderer.drawShape(gfx, element, attrs);
      const label = gfx.querySelector('text.djs-label');
      if (label && this.contentFits(element, element)) {
        const text = textRenderer.createText(nameOf(element), {
          ...this.textOptions(element.width, element.height - top - bottom),
          style: { fill: label.getAttribute('fill') }
        });
        text.classList.add('djs-label');
        text.setAttribute('transform', `translate(0 ${top})`);
        label.replaceWith(text);
      }
      return outline;
    });
  }

  padding(shape) {
    const { $type, loopCharacteristics, isForCompensation } = shape.businessObject;
    return { top: $type === 'bpmn:Task' ? SIDE_PADDING : 28, bottom: loopCharacteristics || isForCompensation ? 25 : SIDE_PADDING };
  }

  textOptions(width, height = 0) {
    return { box: { width, height }, align: 'center-middle', padding: SIDE_PADDING };
  }

  requiredHeight(shape, width) {
    const { top, bottom } = this.padding(shape);
    return Math.ceil(this.textRenderer.getDimensions(nameOf(shape), this.textOptions(width)).height + top + bottom);
  }

  preferredWidth(shape) {
    const { width } = this.textRenderer.getDimensions(nameOf(shape), this.textOptions(Number.MAX_SAFE_INTEGER));
    return Math.max(MIN_WIDTH, Math.min(AUTO_WIDTH, Math.ceil(width) + 2 * SIDE_PADDING));
  }

  contentFits(shape, { width, height }) {
    return height >= this.requiredHeight(shape, width);
  }

  fits(shape, bounds) {
    return bounds.width >= MIN_WIDTH && bounds.height >= MIN_HEIGHT && this.contentFits(shape, bounds);
  }

  fit(shape) {
    if (!isTask(shape)) return;
    const width = this.preferredWidth(shape);
    this.apply(shape, { x: shape.x, y: shape.y, width,
      height: Math.max(MIN_HEIGHT, this.requiredHeight(shape, width)) });
  }

  apply(shape, bounds) {
    if (sameBox(shape, bounds)) return;
    const { reason, apply } = this.autoAlign.planTaskSize(shape, bounds);
    if (reason) this.report(reason);
    else {
      this.eventBus.fire('taskSize.result');
      apply?.();
    }
  }

  report(reason) {
    this.eventBus.fire('taskSize.result', { reason });
  }
}

export default {
  __init__: ['taskSize'],
  taskSize: ['type', TaskSize]
};
