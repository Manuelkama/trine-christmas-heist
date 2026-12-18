import { emoteForKey } from './emotes.js';

export class InputController {
  constructor(canvas, controls = {}) {
    this.canvas = canvas;
    this.controls = controls;
    this.keys = new Set();
    this.dragging = false;
    this.lastPointer = null;
    this.cameraDelta = 0;
    this.cameraPitchDelta = 0;
    this.joystick = { x: 0, y: 0 };
    this.joystickPointer = null;
    this.crouchToggle = false;
    this.jumpRequested = false;
    this.interactRequested = false;
    this.abilityRequested = false;
    this.cyclePowerRequested = false;
    this.emoteRequested = null;
    this.sprintButton = false;
    this.disposed = false;
    this.controlListeners = [];

    this.onKeyDown = (event) => {
      if (event.target?.closest?.('input, textarea, [contenteditable]')) return; // typing chat
      const key = event.key.toLowerCase();
      if (['w', 'a', 's', 'd', ' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key)) event.preventDefault();
      this.keys.add(key);
      if (event.repeat) return; // a held key must not re-trigger actions
      if (key === 'e') this.interactRequested = true;
      if (key === 'q') this.abilityRequested = true;
      if (key === 'r') this.cyclePowerRequested = true;
      if (key === ' ') this.jumpRequested = true;
      if (key === 'c') this.crouchToggle = !this.crouchToggle;
      const emote = emoteForKey(key); // keys 1-8
      if (emote) this.emoteRequested = emote;
    };
    this.onKeyUp = (event) => { if (!event.target?.closest?.('input, textarea, [contenteditable]')) this.keys.delete(event.key.toLowerCase()); };
    this.onPointerDown = (event) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (this.dragging) return; // keep the first finger
      this.dragPointerId = event.pointerId;
      this.dragging = true;
      this.lastPointer = { x: event.clientX, y: event.clientY, pointerType: event.pointerType };
      if (this.canvas.setPointerCapture) {
        try { this.canvas.setPointerCapture(event.pointerId); } catch { /* Browser may reject capture after focus changes. */ }
      }
    };
    this.onPointerMove = (event) => {
      if (!this.dragging || !this.lastPointer || event.pointerId !== this.dragPointerId) return;
      const dx = event.clientX - this.lastPointer.x;
      const dy = event.clientY - this.lastPointer.y;
      this.cameraDelta += dx * 0.005;
      // Drag up lowers the orbit camera so the player can look upward at building facades.
      // Drag down raises the camera for a higher, more map-like view.
      this.cameraPitchDelta += dy * 0.0052;
      this.lastPointer = { x: event.clientX, y: event.clientY, pointerType: event.pointerType };
    };
    this.onPointerUp = (event) => {
      if (event && event.pointerId !== this.dragPointerId) return;
      this.dragging = false;
      this.lastPointer = null;
    };

    // Alt-Tab swallows keyup: release everything so the player does not run on alone.
    this.onBlur = () => {
      this.keys.clear();
      this.sprintButton = false;
      this.sprintPointers?.clear();
      this.joystickPointer = null;
      this.joystick = { x: 0, y: 0 };
      this.dragging = false;
      this.lastPointer = null;
      for (const el of Object.values(this.controls)) el?.classList?.remove?.('touch-pressed');
    };
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('pointercancel', this.onPointerUp);
    window.addEventListener('keydown', this.onKeyDown, { passive: false });
    window.addEventListener('keyup', this.onKeyUp);
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    this.bindTouchControls();
  }

  listenControl(element, type, handler, options) {
    if (!element) return;
    element.addEventListener(type, handler, options);
    this.controlListeners.push({ element, type, handler, options });
  }

  bindTouchControls() {
    const stick = this.controls.stick;
    const knob = this.controls.knob;
    if (stick && knob) {
      const updateStick = (event) => {
        const rect = stick.getBoundingClientRect();
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;
        const max = rect.width * 0.34;
        const dx = event.clientX - centerX;
        const dy = event.clientY - centerY;
        const length = Math.min(Math.hypot(dx, dy), max);
        const angle = Math.atan2(dy, dx);
        const x = Math.cos(angle) * length;
        const y = Math.sin(angle) * length;
        this.joystick.x = x / max;
        this.joystick.y = -y / max;
        knob.style.transform = `translate(${x}px, ${y}px)`;
      };
      this.listenControl(stick, 'pointerdown', (event) => {
        event.preventDefault();
        event.stopPropagation?.();
        if (this.joystickPointer !== null) return; // first finger owns the stick
        this.joystickPointer = event.pointerId;
        try { stick.setPointerCapture(event.pointerId); } catch { /* capture is best-effort */ }
        updateStick(event);
      });
      this.listenControl(stick, 'pointermove', (event) => {
        if (this.joystickPointer === event.pointerId) updateStick(event);
      });
      const reset = (event) => {
        if (this.joystickPointer !== event.pointerId) return;
        this.joystickPointer = null;
        this.joystick = { x: 0, y: 0 };
        knob.style.transform = 'translate(0, 0)';
      };
      this.listenControl(stick, 'pointerup', reset);
      this.listenControl(stick, 'pointercancel', reset);
    }

    // Action buttons fire on pointerdown, not click: click only fires on
    // release over the same element, so with the joystick held by another
    // finger (or the thumb sliding slightly) taps were swallowed. Each
    // button tracks its own pointerId, so multi-touch combinations
    // (stick + RUN + JUMP + camera drag) all register at once.
    this.sprintPointers = new Set();
    const press = (element, onPress, onRelease) => {
      if (!element) return;
      this.listenControl(element, 'pointerdown', (event) => {
        event.preventDefault();
        event.stopPropagation?.();
        try { element.setPointerCapture(event.pointerId); } catch { /* best-effort */ }
        element.classList?.add?.('touch-pressed');
        onPress(event);
      });
      const release = (event) => {
        element.classList?.remove?.('touch-pressed');
        onRelease?.(event);
      };
      this.listenControl(element, 'pointerup', release);
      this.listenControl(element, 'pointercancel', release);
      this.listenControl(element, 'contextmenu', (event) => event.preventDefault());
    };
    press(this.controls.sprint,
      (event) => { this.sprintPointers.add(event.pointerId); this.sprintButton = true; },
      (event) => { this.sprintPointers.delete(event.pointerId); this.sprintButton = this.sprintPointers.size > 0; });
    press(this.controls.crouch, () => {
      this.crouchToggle = !this.crouchToggle;
      this.controls.crouch.classList?.toggle?.('touch-toggled', this.crouchToggle);
      this.controls.crouch.setAttribute?.('aria-pressed', String(this.crouchToggle));
    });
    press(this.controls.jump, () => { this.jumpRequested = true; });
    press(this.controls.interact, () => { this.interactRequested = true; });
    press(this.controls.ability, () => { this.abilityRequested = true; });
    press(this.controls.cycle, () => { this.cyclePowerRequested = true; });
  }

  consumeActions() {
    const actions = {
      interact: this.interactRequested,
      ability: this.abilityRequested,
      cyclePower: this.cyclePowerRequested,
      jump: this.jumpRequested,
      emote: this.emoteRequested,
    };
    this.interactRequested = false;
    this.abilityRequested = false;
    this.cyclePowerRequested = false;
    this.emoteRequested = null;
    this.jumpRequested = false;
    this.emoteRequested = null;
    return actions;
  }

  read() {
    let x = 0;
    let y = 0;
    if (this.keys.has('a') || this.keys.has('arrowleft')) x -= 1;
    if (this.keys.has('d') || this.keys.has('arrowright')) x += 1;
    if (this.keys.has('w') || this.keys.has('arrowup')) y += 1;
    if (this.keys.has('s') || this.keys.has('arrowdown')) y -= 1;
    x += this.joystick.x;
    y += this.joystick.y;
    const length = Math.hypot(x, y);
    if (length > 1) { x /= length; y /= length; }
    const cameraDelta = this.cameraDelta;
    const cameraPitchDelta = this.cameraPitchDelta;
    this.cameraDelta = 0;
    this.cameraPitchDelta = 0;
    return {
      x,
      y,
      sprint: this.keys.has('shift') || this.sprintButton,
      crouch: this.crouchToggle,
      cameraDelta,
      cameraPitchDelta,
    };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('pointercancel', this.onPointerUp);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    for (const item of this.controlListeners) item.element.removeEventListener(item.type, item.handler, item.options);
    this.controlListeners = [];
  }
}
