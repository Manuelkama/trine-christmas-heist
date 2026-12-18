import { describe, it, expect, beforeEach } from 'vitest';
import { InputController } from '../input.js';

// Minimal fake DOM element: records listeners, dispatches pointer events.
class FakeElement {
  constructor(rect = { left: 0, top: 0, width: 100, height: 100 }) {
    this.listeners = new Map();
    this.rect = rect;
    this.style = {};
    this.attrs = {};
    const classes = new Set();
    this.classList = {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      toggle: (c, force) => (force ? classes.add(c) : classes.delete(c)),
      contains: (c) => classes.has(c),
    };
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    const list = this.listeners.get(type) || [];
    this.listeners.set(type, list.filter((f) => f !== fn));
  }
  setPointerCapture() {}
  setAttribute(k, v) { this.attrs[k] = v; }
  getBoundingClientRect() { return this.rect; }
  dispatch(type, event = {}) {
    const evt = {
      pointerId: 1, pointerType: 'touch', button: 0,
      clientX: 50, clientY: 50,
      preventDefault() {}, stopPropagation() {},
      ...event,
    };
    for (const fn of this.listeners.get(type) || []) fn(evt);
    return evt;
  }
}

function makeInput() {
  const windowListeners = new Map();
  globalThis.window = {
    addEventListener: (type, fn) => {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(fn);
    },
    removeEventListener: () => {},
  };
  const canvas = new FakeElement();
  const controls = {
    stick: new FakeElement({ left: 0, top: 0, width: 100, height: 100 }),
    knob: new FakeElement(),
    sprint: new FakeElement(),
    crouch: new FakeElement(),
    jump: new FakeElement(),
    interact: new FakeElement(),
    ability: new FakeElement(),
    cycle: new FakeElement(),
  };
  const input = new InputController(canvas, controls);
  const windowDispatch = (type, event = {}) => {
    const evt = { pointerId: 1, pointerType: 'touch', clientX: 0, clientY: 0, preventDefault() {}, ...event };
    for (const fn of windowListeners.get(type) || []) fn(evt);
  };
  return { input, canvas, controls, windowDispatch };
}

describe('touch input (v0.28.0 mobile fix)', () => {
  let ctx;
  beforeEach(() => { ctx = makeInput(); });

  it('action buttons fire on pointerdown, not click/release', () => {
    const { input, controls } = ctx;
    controls.jump.dispatch('pointerdown', { pointerId: 2 });
    // No pointerup/click yet: jump must already be queued.
    expect(input.consumeActions().jump).toBe(true);
    controls.interact.dispatch('pointerdown', { pointerId: 3 });
    controls.ability.dispatch('pointerdown', { pointerId: 4 });
    controls.cycle.dispatch('pointerdown', { pointerId: 5 });
    const actions = input.consumeActions();
    expect(actions.interact).toBe(true);
    expect(actions.ability).toBe(true);
    expect(actions.cyclePower).toBe(true);
  });

  it('joystick + RUN + JUMP + camera drag work simultaneously (multi-touch)', () => {
    const { input, canvas, controls, windowDispatch } = ctx;
    // Finger 1: joystick pushed up.
    controls.stick.dispatch('pointerdown', { pointerId: 1, clientX: 50, clientY: 16 });
    // Finger 2: RUN held.
    controls.sprint.dispatch('pointerdown', { pointerId: 2 });
    // Finger 3: JUMP tapped while the others are held.
    controls.jump.dispatch('pointerdown', { pointerId: 3 });
    // Finger 4: camera drag on the canvas.
    canvas.dispatch('pointerdown', { pointerId: 4, clientX: 200, clientY: 200 });
    windowDispatch('pointermove', { pointerId: 4, clientX: 260, clientY: 190 });

    const state = input.read();
    expect(state.y).toBeGreaterThan(0.9); // stick up
    expect(state.sprint).toBe(true);
    expect(state.cameraDelta).toBeGreaterThan(0);
    expect(input.consumeActions().jump).toBe(true);

    // Releasing RUN does not kill the joystick; releasing stick recentres.
    controls.sprint.dispatch('pointerup', { pointerId: 2 });
    expect(input.read().sprint).toBe(false);
    expect(input.read().y).toBeGreaterThan(0.9);
    controls.stick.dispatch('pointerup', { pointerId: 1 });
    expect(input.read().y).toBe(0);
  });

  it('second finger cannot steal the joystick', () => {
    const { input, controls } = ctx;
    controls.stick.dispatch('pointerdown', { pointerId: 1, clientX: 50, clientY: 16 });
    controls.stick.dispatch('pointerdown', { pointerId: 9, clientX: 84, clientY: 50 });
    controls.stick.dispatch('pointermove', { pointerId: 9, clientX: 84, clientY: 84 });
    const state = input.read();
    expect(state.y).toBeGreaterThan(0.9);
    expect(Math.abs(state.x)).toBeLessThan(0.1);
  });

  it('crouch toggles on press with visual state', () => {
    const { input, controls } = ctx;
    controls.crouch.dispatch('pointerdown', { pointerId: 2 });
    expect(input.read().crouch).toBe(true);
    expect(controls.crouch.classList.contains('touch-toggled')).toBe(true);
    controls.crouch.dispatch('pointerdown', { pointerId: 2 });
    expect(input.read().crouch).toBe(false);
  });

  it('sprint releases on pointercancel (finger interrupted)', () => {
    const { input, controls } = ctx;
    controls.sprint.dispatch('pointerdown', { pointerId: 2 });
    expect(input.read().sprint).toBe(true);
    controls.sprint.dispatch('pointercancel', { pointerId: 2 });
    expect(input.read().sprint).toBe(false);
  });
});
