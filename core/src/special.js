// What tessvm and the Cojam accelerator give a work beyond Entry: ordinary variables and one signal with fixed names
// (tessvm chose them; the accelerator takes the same). On plain Entry they are variables nothing touches, until the maker
// puts tessapi into the work with the tessvm extension.

/** mouse.NAME in an expression -> the variable behind it; `bit` picks one button out of the mask */
export const MOUSE_PROPS = {
    buttons: { name: '$M_BUTTONS' },
    left: { name: '$M_BUTTONS', bit: 1 },
    right: { name: '$M_BUTTONS', bit: 2 },
    middle: { name: '$M_BUTTONS', bit: 4 },
    wheel: { name: '$SCROLL_Y' },
    wheel_x: { name: '$SCROLL_X' },
    dx: { name: '$DELTA_X' },
    dy: { name: '$DELTA_Y' },
    locked: { name: '$M_LOCK' },
};
export const SCROLL_SIGNAL = '$SCROLL';
/** a variable a work may already have declared under the longer spelling */
export const ALIASES = { $M_BUTTONS: '$MOUSE_BUTTONS', $M_LOCK: '$MOUSE_LOCK' };

/** names that only do something on a fast runtime (the two that merely ask "which runner is this" are not among them) */
export const INPUT_NAMES = ['$M_BUTTONS', '$MOUSE_BUTTONS', '$M_LOCK', '$MOUSE_LOCK', '$DELTA_X', '$DELTA_Y', '$SCROLL_X', '$SCROLL_Y', '$CURSOR', '$CLIPBOARD'];
/** of the Cojam accelerator only: screen of pixels, files, sockets, screen capture */
export const ACCEL_ONLY = /^\$(SCREEN|FILE|SOCKET|CAPTURE)(_[A-Z_]+)?$/;

export const usesRunnerFeatures = (project) =>
    (project.variables ?? []).some((v) => INPUT_NAMES.includes(v.name) || ACCEL_ONLY.test(v.name)) || (project.messages ?? []).some((m) => m.name === SCROLL_SIGNAL);

/** mouse buttons named like keys, in --keys and test scripts */
export const BUTTON_KEYS = { lmb: 'left', rmb: 'right', mmb: 'middle' };
