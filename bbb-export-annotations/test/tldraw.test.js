import assert from 'node:assert/strict';
import {before, describe, it} from 'node:test';
import {Worker} from 'node:worker_threads';
import {createSVGWindow} from 'svgdom';
import {TextMeasure, loadFonts} from '../lib/tldraw/text-measure.js';
import {TldrawRenderer} from '../lib/tldraw/renderer.js';

const FONTS = new URL(
    '../../build/packages-template/bbb-export-annotations/fonts/',
    import.meta.url).pathname;
const fonts = {
  draw: `${FONTS}Shantell_Sans-Tldrawish.woff2`,
  sans: `${FONTS}IBMPlexSans-Medium.woff2`,
  serif: `${FONTS}IBMPlexSerif-Medium.woff2`,
  mono: `${FONTS}IBMPlexMono-Medium.woff2`,
};

const style = {fontFamily: '\'tldraw_mono\', monospace', fontSize: 10};
// Every character of the mono font is 0.6 wide.
const CHARACTER = 6;

describe('TextMeasure', () => {
  let measure;
  before(async () => {
    measure = new TextMeasure(await loadFonts(fonts));
  });
  const words = (text, characters) => measure
      .lines(text, characters * CHARACTER, style)
      .map((line) => line.map(({text}) => text).join(''));

  it('breaks lines at spaces, and long words anywhere', () => {
    assert.deepEqual(words('one two three', 7), ['one two ', 'three']);
    assert.deepEqual(words('abcdefgh ij', 3), ['abc', 'def', 'gh ', 'ij']);
    assert.deepEqual(words('a\n\nb\r\nc', 9), ['a', ' ', 'b', 'c']);
  });

  it('never gives up on a width smaller than a character', () => {
    assert.deepEqual(words('abc', 0.5), ['a', 'b', 'c']);
    assert.deepEqual(words('👍👍', 0.1), ['👍', '👍']);
  });

  it('wraps a very long word without measuring every length of it', () => {
    const word = 'abcdefghij'.repeat(200);
    const width = measure.width.bind(measure);
    let count = 0;
    measure.width = (...args) => {
      count += 1;
      return width(...args);
    };
    const lines = words(word, 25);
    delete measure.width;
    assert.equal(lines.length, 80);
    assert.equal(lines.join(''), word);
    assert.ok(count < 80 * 20, `${count} measurements`);
  });

  it('knows both names tldraw has for a font', () => {
    const variable = {...style, fontFamily: 'var(--tl-font-mono)'};
    assert.equal(measure.width('abc', variable), measure.width('abc', style));
  });

  it('measures the box of a text', () => {
    const options = {...style, lineHeight: 1.5, maxWidth: null};
    assert.deepEqual(
        measure.measureText('abc\nde', {...options, padding: '4px 2px'}),
        {x: 0, y: 0, w: 3 * CHARACTER + 4, h: 2 * 15 + 8});
  });

  it('aligns each line', () => {
    const at = (textAlign) => measure.measureTextSpans('abc', {
      ...style, lineHeight: 1, width: 100, padding: 0, overflow: 'wrap',
      textAlign,
    })[0].box.x;
    assert.deepEqual(['start', 'middle', 'end'].map(at), [0, 41, 82]);
  });
});

const installed = await TldrawRenderer.create({types: ['draw'], fonts})
    .then(() => true, () => false);
const options = {skip: !installed && 'run `npm ci` in lib/tldraw'};

describe('TldrawRenderer', options, () => {
  const all = ['draw', 'geo', 'highlight', 'line', 'arrow', 'text', 'note'];
  const base = {
    typeName: 'shape', x: 10, y: 20, rotation: 0, index: 'a1',
    parentId: 'page:7', isLocked: false, opacity: 0.5, meta: {},
  };
  const geo = (id, props, more) => ({
    ...base, id: `shape:${id}`, type: 'geo', ...more,
    props: {
      geo: 'rectangle', labelColor: 'black', color: 'blue', fill: 'none',
      dash: 'draw', size: 'm', font: 'draw', align: 'middle',
      verticalAlign: 'middle', url: '', w: 100, h: 50, growY: 0, text: '',
      ...props,
    },
  });
  let renderer;
  before(async () => {
    renderer = await TldrawRenderer.create({types: all, fonts});
  });
  const draw = async (shapes, id = shapes[0].id) => {
    renderer.setShapes(shapes);
    const svg = await renderer.draw(id);
    const {document} = createSVGWindow();
    document.documentElement.innerHTML = svg; // throws unless well-formed
    return svg;
  };

  it('draws every geometric shape, the forgotten ones too', async () => {
    for (const name of ['pentagon', 'octagon', 'rhombus-2', 'rectangle']) {
      const svg = await draw([geo('a', {geo: name})]);
      assert.match(svg, /<path d="M/, name);
      assert.match(svg, /translate|matrix\(1, 0, 0, 1, 10, 20\)/);
      assert.match(svg, /opacity="0.5"/);
    }
  });

  it('accepts a record as the server stores it', () => {
    const stored = {...geo('a'), isModerator: true, children: []};
    assert.deepEqual(renderer.setShapes([stored]), []);
    assert.equal(renderer.canDraw(stored), true);
  });

  it('draws the one layer of a highlight that a meeting shows', async () => {
    const svg = await draw([{
      ...base, id: 'shape:a', type: 'highlight', opacity: 1,
      props: {
        color: 'yellow', size: 'm', isComplete: true, isPen: false,
        segments: [{type: 'free', points: [
          {x: 0, y: 0, z: 0.5}, {x: 50, y: 20, z: 0.5}, {x: 90, y: 0, z: 0.5},
        ]}],
      },
    }]);
    assert.equal(svg.match(/<path/g).length, 1);
    assert.match(svg, /opacity="0.35"/);
  });

  it('hatches without a mask', async () => {
    const svg = await draw([geo('a', {fill: 'pattern'})]);
    assert.match(svg, /url\(#hatch-shape_a\)/);
    assert.match(svg, /<pattern id="hatch-shape_a"/);
    assert.doesNotMatch(svg, /hash_pattern|mask/);
  });

  it('names the fonts as the server knows them, and escapes', async () => {
    const svg = await draw([geo('a', {text: 'a < b & c', font: 'sans'})]);
    assert.match(svg, /font-family="IBM Plex Sans Medm"/);
    assert.doesNotMatch(svg, /tldraw_sans/);
    assert.match(svg, /&lt;/);
    assert.match(svg, /&amp;/);
  });

  it('ends an arrow at the shape it points to', async () => {
    const terminal = (x) => ({type: 'point', x, y: 0});
    const arrow = (end) => ({
      ...base, id: 'shape:arrow', type: 'arrow', index: 'a2',
      props: {
        labelColor: 'black', color: 'black', fill: 'none', dash: 'solid',
        size: 's', arrowheadStart: 'none', arrowheadEnd: 'arrow',
        font: 'draw', start: terminal(0), end, bend: 0, text: '',
      },
    });
    const target = geo('a', {}, {x: 400, y: 300});
    const bound = await draw([target, arrow({
      type: 'binding', boundShapeId: target.id,
      isExact: false, isPrecise: false,
      normalizedAnchor: {x: 0.5, y: 0.5},
    })], 'shape:arrow');
    const [, x] = /L\s*([\d.]+)/.exec(bound);
    assert.ok(x > 250 && x < 450, bound);
  });

  it('leaves to the other renderer what tldraw cannot draw well', () => {
    const shapes = [
      geo('ok', {text: 'Ünïcödé, Привет ✓'}),
      geo('hebrew', {text: 'שלום'}),
      geo('chinese', {text: '中文'}),
      geo('invalid', {w: 'wide'}),
      {...base, id: 'shape:poll', type: 'poll', props: {}},
    ];
    const refusals = renderer.setShapes(shapes);
    assert.equal(refusals.length, 2);
    assert.match(refusals[0], /shape:invalid.*Expected number/);
    assert.deepEqual(shapes.map((shape) => renderer.canDraw(shape)),
        [true, false, false, false, false]);
  });

  it('draws only the types it was asked to', async () => {
    const strokes = await TldrawRenderer.create(
        {types: ['draw', 'poll', 'nonsense'], fonts});
    strokes.setShapes([geo('a')]);
    assert.equal(strokes.canDraw(geo('a')), false);
    assert.deepEqual(strokes.types, ['draw']);
  });

  it('lets the worker end', {timeout: 10000}, async () => {
    const url = new URL('../lib/tldraw/renderer.js', import.meta.url);
    const worker = new Worker(`
      import('${url}').then(({TldrawRenderer}) => TldrawRenderer.create(
          {types: ['draw'], fonts: ${JSON.stringify(fonts)}}));`,
    {eval: true});
    const code = await new Promise((resolve, reject) => {
      worker.on('exit', resolve).on('error', reject);
    });
    assert.equal(code, 0);
  });

  it('forgets the shapes of the previous slide', () => {
    renderer.setShapes([geo('a')]);
    renderer.setShapes([geo('b')]);
    assert.equal(renderer.canDraw(geo('a')), false);
    assert.equal(renderer.canDraw(geo('b')), true);
  });
});
