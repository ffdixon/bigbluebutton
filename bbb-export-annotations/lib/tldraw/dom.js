import {createSVGWindow} from 'svgdom';

const noop = () => {};

const createStorage = () => {
  const items = new Map();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, value),
    removeItem: (key) => items.delete(key),
  };
};

/**
 * Makes the few browser globals that tldraw touches while it is loaded and
 * while it builds SVG elements. There is no layout: text is measured by
 * text-measure.js.
 * @return {Object} The document, for tldraw's elements only.
 */
export function installDom() {
  const window = createSVGWindow();
  const {document, Node, SVGElement} = window;
  // tldraw's ticker takes this one. It would run forever.
  window.requestAnimationFrame = () => 0;
  const createElement = document.createElement.bind(document);
  document.createElement = (name) => Object.assign(createElement(name),
      name === 'canvas' ? {getContext: () => null} : {});
  document.addEventListener = noop;
  document.fonts = [];

  const globals = {
    window: globalThis,
    document,
    Node,
    SVGElement,
    HTMLElement: Node,
    sessionStorage: createStorage(),
    localStorage: createStorage(),
    location: {href: 'http://localhost/', origin: 'http://localhost'},
    devicePixelRatio: 1,
    innerWidth: 0,
    innerHeight: 0,
    addEventListener: noop,
    removeEventListener: noop,
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: noop,
    getComputedStyle: () => ({}),
    matchMedia: () => ({
      matches: false, addEventListener: noop, removeEventListener: noop,
    }),
    CSS: {supports: () => false},
    // For the tabs of a browser. An open channel keeps the worker running.
    BroadcastChannel: undefined,
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
  };

  for (const [name, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, name,
        {value, configurable: true, writable: true});
  }

  return document;
}
