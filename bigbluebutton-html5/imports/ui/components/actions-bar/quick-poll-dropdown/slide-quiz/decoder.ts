// Decodes the quizzes embedded in a slide's links. An address carries a part of a quiz as
//   https://...#v1.z.<id>.<part>of<total>.<data>
// where the joined data is base64url of raw DEFLATE of UTF-8 JSON, and the id is the start of
// the SHA-256 of that JSON. No address is ever fetched. This module has no UI code or imports,
// so that `node --test` can run its tests.

export interface SlideQuizLimits {
  maxOptions: number;
  maxQuestionLength: number;
  maxOptionLength: number;
}

export interface SlideQuizQuestion {
  question: string;
  answers: string[];
  correctAnswer: string;
}

export type Report = (reason: string) => void;

interface LinkPart {
  id: string;
  part: number;
  total: number;
  data: string;
}

const MAX_JSON_BYTES = 1024 * 1024;
const MAX_LABELS = 26;
const FRAGMENT = /^v1\.z\.([0-9a-f]{8})\.([1-9]\d?)of([1-9]\d?)\.([A-Za-z0-9_-]+)$/;

const parseUrl = (address: string): URL | null => {
  try {
    return new URL(address);
  } catch {
    return null;
  }
};

// Google Slides exports links as https://www.google.com/url?q=<address>&...
const unwrapGoogleLink = (address: string): string => {
  const url = parseUrl(address);
  const isWrapped = url?.protocol === 'https:' && url.hostname === 'www.google.com' && url.pathname === '/url';
  return (isWrapped && url.searchParams.get('q')) || address;
};

const parseLink = (link: unknown): LinkPart | null => {
  if (typeof link !== 'string') return null;
  const address = unwrapGoogleLink(link);
  if (parseUrl(address)?.protocol !== 'https:') return null;
  const hashIndex = address.indexOf('#');
  const match = hashIndex === -1 ? null : FRAGMENT.exec(address.slice(hashIndex + 1));
  if (!match) return null;
  const [, id, part, total, data] = match;
  if (Number(part) > Number(total)) return null;
  return {
    id, part: Number(part), total: Number(total), data,
  };
};

const joinParts = (parts: LinkPart[]): string => {
  const { total } = parts[0];
  const byNumber = new Map<number, string>();
  parts.forEach(({ part, data }) => {
    const known = byNumber.get(part);
    if (known !== undefined && known !== data) throw new Error(`part ${part} has two different values`);
    byNumber.set(part, data);
  });
  if (byNumber.size !== total) throw new Error(`${byNumber.size} of ${total} parts found`);
  return Array.from({ length: total }, (_, index) => byNumber.get(index + 1)).join('');
};

const fromBase64Url = (text: string): Uint8Array => {
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
};

const inflate = async (compressed: Uint8Array): Promise<Uint8Array> => {
  const reader = new Blob([compressed]).stream()
    .pipeThrough(new DecompressionStream('deflate-raw'))
    .getReader();
  const chunks: Uint8Array[] = [];

  const readAll = async (size: number): Promise<number> => {
    const { done, value } = await reader.read();
    if (done) return size;
    const newSize = size + value.length;
    if (newSize > MAX_JSON_BYTES) {
      reader.cancel().catch(() => {});
      throw new Error('the payload is too large');
    }
    chunks.push(value);
    return readAll(newSize);
  };

  const json = new Uint8Array(await readAll(0));
  chunks.reduce((offset, chunk) => {
    json.set(chunk, offset);
    return offset + chunk.length;
  }, 0);
  return json;
};

const shortHash = async (bytes: Uint8Array): Promise<string> => {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest.slice(0, 4), (byte) => byte.toString(16).padStart(2, '0')).join('');
};

const decodeGroup = async (parts: LinkPart[]): Promise<unknown[]> => {
  const json = await inflate(fromBase64Url(joinParts(parts)));
  if (await shortHash(json) !== parts[0].id) throw new Error('the id does not match the payload');
  const payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json));
  if (!Array.isArray(payload)) throw new Error('the payload is not an array');
  return payload;
};

const canDecode = () => typeof DecompressionStream === 'function'
  && typeof crypto === 'object' && Boolean(crypto.subtle);

/** The entries of every valid payload in one page's links, in the order of the links. */
export const decodeSlideLinks = async (links: unknown, report: Report = () => {}): Promise<unknown[]> => {
  if (!Array.isArray(links)) return [];
  const groups = new Map<string, LinkPart[]>();
  links.forEach((link) => {
    const part = parseLink(link);
    if (!part) return;
    const key = `${part.id}/${part.total}`;
    groups.set(key, [...(groups.get(key) ?? []), part]);
  });
  if (groups.size === 0) return [];
  if (!canDecode()) {
    report('this browser cannot decode embedded quizzes');
    return [];
  }

  const payloads = await Promise.all(Array.from(groups, ([key, parts]) => decodeGroup(parts)
    .catch((error) => {
      report(`embedded quiz ${key} ignored: ${error?.message ?? error}`);
      return [];
    })));
  return payloads.flat();
};

// The poll panel puts the question and each option on a line of its own and drops the
// spaces around them.
const toSingleLine = (value: unknown): string => (typeof value === 'string'
  ? value.replace(/\s*[\r\n\u2028\u2029]+\s*/g, ' ').trim()
  : '');

const toQuestion = (entry: unknown, limits: SlideQuizLimits): SlideQuizQuestion => {
  const {
    questionText, questionType, questionAnswer, questionMetadata,
  } = (entry ?? {}) as Record<string, unknown>;
  if (questionType !== 'MULTIPLE_CHOICE') throw new Error('unsupported question type');

  const question = toSingleLine(questionText);
  if (!question) throw new Error('no question text');
  if (question.length > limits.maxQuestionLength) throw new Error('the question is too long');

  const rawOptions = (questionMetadata as { options?: unknown } | null | undefined)?.options;
  const options = Array.isArray(rawOptions) ? rawOptions.map(toSingleLine) : [];
  if (options.length < 2) throw new Error('fewer than two options');
  if (options.some((option) => !option)) throw new Error('an option is empty');
  if (new Set(options).size !== options.length) throw new Error('two options are the same');
  if (options.length > Math.min(limits.maxOptions, MAX_LABELS)) throw new Error('too many options');

  const answers = options.map((option, index) => `${String.fromCharCode(65 + index)}. ${option}`);
  if (answers.some((answer) => answer.length > limits.maxOptionLength)) throw new Error('an option is too long');

  const correctIndex = options.indexOf(toSingleLine(questionAnswer));
  if (correctIndex === -1) throw new Error('the answer is not one of the options');
  return { question, answers, correctAnswer: answers[correctIndex] };
};

/** The questions that can be started as a quiz. The others are reported and skipped. */
export const getUsableQuestions = (
  entries: unknown[],
  limits: SlideQuizLimits,
  report: Report = () => {},
): SlideQuizQuestion[] => entries.flatMap((entry, index) => {
  try {
    return [toQuestion(entry, limits)];
  } catch (error) {
    report(`embedded question ${index + 1} skipped: ${(error as Error).message}`);
    return [];
  }
});
