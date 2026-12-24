import {createRequire} from 'module';
import {installDom} from './dom.js';
import {TextMeasure, fontName, loadFonts} from './text-measure.js';

// What CairoSVG finds these fonts under, see Shape.determineFontFromFamily.
const FONT_FAMILIES = {
  draw: 'Shantell Sans Informal',
  sans: 'IBM Plex Sans Medm',
  serif: 'IBM Plex Serif Medm',
  mono: 'IBM Plex Mono Medm',
};

// tldraw breaks right-to-left text into words and puts them in the wrong
// places; it has no fonts for scripts outside of these either.
const PLAIN_TEXT = new RegExp('^[' + [
  'Latin', 'Greek', 'Cyrillic', 'Common', 'Inherited',
].map((script) => `\\p{Script=${script}}`).join('') + ']*$', 'u');

// The server adds others to a record, such as isModerator, and process.js adds
// children. tldraw refuses a record with a field it does not know.
const RECORD_FIELDS = [
  'id', 'typeName', 'type', 'x', 'y', 'rotation', 'index', 'parentId',
  'isLocked', 'opacity', 'props', 'meta',
];

/** The types that tldraw can draw. It has no SVG of a poll. */
export const SUPPORTED_TYPES = Object.freeze(
    ['draw', 'geo', 'highlight', 'line', 'arrow', 'text', 'note']);

/**
 * Draws shapes with the code that draws them in the client, so that an export
 * looks like the meeting did.
 */
export class TldrawRenderer {
  /**
   * @param {Object} options
   * @param {string[]} options.types - The shape types to draw.
   * @param {Object<string, string>} options.fonts - woff2 file per font.
   * @return {Promise<TldrawRenderer>}
   */
  static async create({types, fonts}) {
    // Throws when the package, which is optional, is not installed.
    const document = installDom();
    const tldraw = createRequire(import.meta.url)('@bigbluebutton/tldraw');
    return new TldrawRenderer(
        {types, tldraw, document, fonts: await loadFonts(fonts)});
  }

  constructor({types, tldraw, document, fonts}) {
    this.types = types.filter((type) => SUPPORTED_TYPES.includes(type));
    this.fonts = fonts;
    this.document = document;

    const {
      DefaultColorThemePalette, Editor, createTLStore, defaultShapeUtils,
    } = tldraw;
    // As the client does: setupColorThemePaletteOverrides in its
    // whiteboard/service.js.
    const {black, yellow} = DefaultColorThemePalette.lightMode;
    black.highlight = {srgb: '#FFFF00', p3: '#FFFF00'};
    yellow.highlight = {srgb: '#FFFF00', p3: '#FFFF00'};
    yellow.solid = '#FFFF00';

    this.editor = new Editor({
      store: createTLStore({shapeUtils: defaultShapeUtils}),
      shapeUtils: defaultShapeUtils,
      tools: [],
      getContainer: () => document.documentElement,
    });
    this.theme = DefaultColorThemePalette.lightMode;
    const {measureText, measureTextSpans} = new TextMeasure(fonts);
    Object.assign(this.editor.textMeasure, {measureText, measureTextSpans});
  }

  /**
   * Takes the shapes of a slide. All are needed: an arrow ends at the outline
   * of the shape it points to.
   * @param {Object[]} shapes - tldraw records.
   * @return {string[]} Why tldraw refused some of them: canDraw() is false
   * for these, and the other renderer draws them.
   */
  setShapes(shapes) {
    const {store} = this.editor;
    const page = this.editor.getCurrentPageId();
    const ids = new Set(shapes.map(({id}) => id));
    const refusals = [];
    store.mergeRemoteChanges(() => {
      store.remove([...this.editor.getCurrentPageShapeIds()]);
      for (const shape of shapes) {
        const parentId = ids.has(shape.parentId) ? shape.parentId : page;
        const record = Object.fromEntries(RECORD_FIELDS
            .filter((field) => field in shape)
            .map((field) => [field, shape[field]]));
        try {
          store.put([{...record, parentId}]);
        } catch (error) {
          refusals.push(error.message);
        }
      }
    });
    return refusals;
  }

  /**
   * @param {Object} annotation - A tldraw record.
   * @return {boolean}
   */
  canDraw({id, type, props}) {
    return this.types.includes(type) && this.editor.store.has(id) &&
      PLAIN_TEXT.test(props?.text ?? '');
  }

  /**
   * Draws one shape, placed in its parent.
   * @param {string} id - Of the shape.
   * @return {Promise<string>} An SVG group.
   */
  async draw(id) {
    const shape = this.editor.getShape(id);
    const util = this.editor.getShapeUtil(shape);
    // Fonts are installed on the server; fills are replaced below.
    const context = {addExportDef: () => {}};
    const group = this.createElement('g', {
      'transform': this.editor.getShapeLocalTransform(shape).toCssString() +
        ((shape.props.scale ?? 1) === 1 ? '' : ` scale(${shape.props.scale})`),
      'opacity': shape.opacity,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    });

    // Not toBackgroundSvg(), the second layer of a highlight: tldraw puts it
    // below all shapes. The slide is one of them in a meeting, and hides it.
    const part = await util.toSvg(shape, context);
    if (part) group.appendChild(part);

    this.adaptPatterns(group, shape);
    this.adaptText(group);
    return group.outerHTML;
  }

  /**
   * CairoSVG does not draw tldraw's hatching: a pattern with a mask that lets
   * the color below shine through. This draws the lines on top instead.
   */
  adaptPatterns(group, {id, props}) {
    const hatched = [...group.querySelectorAll('path')].filter(
        (path) => path.getAttribute('fill') === 'url(#hash_pattern)');
    if (!hatched.length) return;

    const patternId = `hatch-${id.replace(/[^\w-]/g, '_')}`;
    const pattern = this.createElement('pattern', {
      id: patternId, width: 8, height: 8, patternUnits: 'userSpaceOnUse',
    });
    const t = 8 / 12;
    const lines = [[1, 3, 3, 1], [5, 7, 7, 5], [9, 11, 11, 9]];
    for (const [x1, y1, x2, y2] of lines) {
      pattern.appendChild(this.createElement('line', {
        x1: t * x1, y1: t * y1, x2: t * x2, y2: t * y2,
        stroke: this.theme[props.color].pattern,
      }));
    }
    const defs = this.createElement('defs');
    defs.appendChild(pattern);
    group.insertBefore(defs, group.firstChild);

    for (const path of hatched) {
      path.previousSibling.setAttribute('fill', this.theme.solid);
      path.setAttribute('fill', `url(#${patternId})`);
    }
  }

  /**
   * CairoSVG ignores the baseline tldraw asks for, "mathematical", which
   * browsers put at half the ascent.
   */
  adaptText(group) {
    for (const text of group.querySelectorAll('text')) {
      const name = fontName(text.getAttribute('font-family'));
      const shift = parseFloat(text.getAttribute('font-size')) *
        this.fonts[name].ascent / 2;
      text.setAttribute('font-family', FONT_FAMILIES[name]);
      for (const span of text.querySelectorAll('tspan')) {
        span.setAttribute('y', parseFloat(span.getAttribute('y')) + shift);
      }
    }
  }

  createElement(name, attributes = {}) {
    const element = this.document.createElementNS(
        'http://www.w3.org/2000/svg', name);
    for (const [key, value] of Object.entries(attributes)) {
      element.setAttribute(key, value);
    }
    return element;
  }
}
