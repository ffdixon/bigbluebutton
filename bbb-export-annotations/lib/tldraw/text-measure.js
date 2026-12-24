import fs from 'fs';
import * as harfbuzz from 'harfbuzzjs';
import wawoff2 from 'wawoff2';

const buffer = new harfbuzz.Buffer();

const sum = (tokens) => tokens.reduce((total, {w}) => total + w, 0);
const isSpace = (text) => /^\s/.test(text);
const withoutLastSpace = (line) => (
  line.length > 1 && isSpace(line.at(-1).text) ? line.slice(0, -1) : line);

/**
 * Loads the fonts of the whiteboard.
 * @param {Object<string, string>} paths - woff2 file per tldraw font name.
 * @return {Promise<Object>} HarfBuzz font, units per em and ascent per name.
 */
export async function loadFonts(paths) {
  const fonts = {};
  for (const [name, path] of Object.entries(paths)) {
    const file = await wawoff2.decompress(fs.readFileSync(path));
    const face = new harfbuzz.Face(new harfbuzz.Blob(file.buffer.slice(
        file.byteOffset, file.byteOffset + file.byteLength)));
    const font = new harfbuzz.Font(face);
    fonts[name] = {
      font, upem: face.upem, ascent: ascentOf(file) / face.upem,
    };
  }
  return fonts;
}

/**
 * Reads the ascender from the hhea table, the one browsers use.
 * @param {Uint8Array} file - A TrueType or OpenType font.
 * @return {number} In font units.
 */
function ascentOf(file) {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  for (let i = 0; i < view.getUint16(4); i++) {
    const entry = 12 + i * 16;
    if (view.getUint32(entry) === 0x68686561) { // 'hhea'
      return view.getInt16(view.getUint32(entry + 8) + 4);
    }
  }
  throw new Error('Font without hhea table');
}

/** @return {string} draw, sans, serif or mono, from tldraw's CSS family */
export const fontName = (family) => (
  /(?:tldraw_|tl-font-)(draw|sans|serif|mono)/.exec(family)?.[1] ?? 'draw');

/**
 * Replaces tldraw's text measuring, which reads the layout of a browser. The
 * lines break as the client's CSS breaks them: at white space, which is kept
 * (pre-wrap), and inside a word only when it is wider than a line.
 */
export class TextMeasure {
  /** @param {Object} fonts - From loadFonts */
  constructor(fonts) {
    this.fonts = fonts;
    this.widths = new Map();
  }

  width(text, {fontFamily, fontSize}) {
    const name = fontName(fontFamily);
    const key = `${name}:${text}`;
    if (!this.widths.has(key)) {
      const {font, upem} = this.fonts[name];
      buffer.reset();
      buffer.addText(text);
      buffer.guessSegmentProperties();
      harfbuzz.shape(font, buffer);
      const units = buffer.getGlyphPositions()
          .reduce((total, {xAdvance}) => total + xAdvance, 0);
      this.widths.set(key, units / upem);
    }
    return this.widths.get(key) * fontSize;
  }

  /** @return {Array<Array<{text: string, w: number}>>} Words and spaces */
  lines(text, maxWidth, style) {
    // Sums of rounded numbers must not wrap text that just fits.
    const max = maxWidth + 0.01;
    const token = (value) => ({text: value, w: this.width(value, style)});
    const lines = [];

    for (const paragraph of text.split(/\r\n|\r|\n/)) {
      let line = [];
      for (const part of (paragraph || ' ').match(/\s+|\S+/g)) {
        let current = token(part);
        if (!isSpace(part)) {
          if (line.length && sum(line) + current.w > max) {
            lines.push(line);
            line = [];
          }
          while (current.w > max && [...current.text].length > 1) {
            const characters = [...current.text];
            const head = (size) => token(characters.slice(0, size).join(''));
            // The most characters that fit, but at least one. Searched by
            // halves: a long link would take seconds one by one.
            let fit = 1;
            let tooMany = characters.length;
            while (tooMany - fit > 1) {
              const middle = Math.floor((fit + tooMany) / 2);
              if (head(middle).w > max) tooMany = middle;
              else fit = middle;
            }
            lines.push([head(fit)]);
            current = token(characters.slice(fit).join(''));
          }
        }
        line.push(current);
      }
      lines.push(line);
    }

    return lines;
  }

  measureText = (text, options) => {
    const {lineHeight, fontSize, maxWidth, minWidth, padding} = options;
    // CSS: "vertical horizontal", or one number for both
    const [vertical, horizontal = vertical] =
      (padding.match(/[\d.]+/g) ?? [0]).map(Number);
    const isWrapped = maxWidth !== null;
    const lines = this.lines(text,
        isWrapped ? maxWidth - 2 * horizontal : Infinity, options);
    const widest = Math.max(...lines.map(
        (line) => sum(isWrapped ? withoutLastSpace(line) : line)));
    return {
      x: 0,
      y: 0,
      w: Math.max(widest + 2 * horizontal, parseFloat(minWidth) || 0),
      h: lines.length * lineHeight * fontSize + 2 * vertical,
    };
  };

  measureTextSpans = (text, options) => {
    if (text === '') return [];
    const {width, padding, lineHeight, fontSize, textAlign} = options;
    const room = Math.ceil(width - padding * 2);
    const lines = this.lines(text, room, options);
    const h = lineHeight * fontSize;
    const isTruncated = options.overflow !== 'wrap';

    return (isTruncated ? lines.slice(0, 1) : lines).flatMap((line, index) => {
      const visible = withoutLastSpace(line);
      const rest = room - sum(visible);
      let x = 0;
      if (textAlign.startsWith('middle')) x = rest / 2;
      if (textAlign.startsWith('end')) x = rest;
      return visible.map(({text: word, w}) => {
        const span = {text: word, box: {x, y: index * h, w, h}};
        x += w;
        return span;
      });
    });
  };
}
