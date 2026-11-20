import type { Server } from 'socket.io';

/**
 * `values.map((v) => JSON.stringify(v))`, with whatever the values have in common serialised once instead of once per
 * value. Each seat's view of a table is mostly the same play areas, scores and reveal, so a table's views cost little
 * more than one.
 *
 * In common means the same reference (or an equal primitive) at the same place in every value: that is what makes the
 * shortcut exact, whatever the values hold, since one object always serialises to the same text. Plain objects that
 * differ only further down, with the same keys in the same order, are compared key by key; anything else that differs
 * (another array, another type) is serialised per value. A value with nothing in common costs one extra walk over its
 * top-level keys and is then serialised whole.
 */
export function stringifyShared(values: readonly unknown[]): string[] {
  if (values.length < 2) return values.map(stringify);
  const holes: (readonly unknown[])[] = [];
  const template = carve(values, holes);
  const text = stringify(template);
  if (holes.length === 0) return values.map(() => text);
  // Each hole left a marker string in the template. Its JSON text is found exactly where the marker went unless some
  // shared string happens to contain it too; then the cut is ambiguous and every value is serialised on its own.
  const cuts = holes.map((_, i) => {
    const marker = JSON.stringify(markerFor(i));
    const at = text.indexOf(marker);
    return at >= 0 && text.indexOf(marker, at + 1) < 0 ? { hole: i, at, end: at + marker.length } : null;
  });
  if (cuts.some((cut) => cut === null)) return values.map(stringify);
  const ordered = (cuts as { hole: number; at: number; end: number }[]).sort((a, b) => a.at - b.at);
  const pieces = ordered.map((cut, i) => text.slice(i === 0 ? 0 : ordered[i - 1]!.end, cut.at));
  const tail = text.slice(ordered.at(-1)!.end);
  const filled = ordered.map(({ hole }) => holes[hole]!.map((value) => JSON.stringify(value) as string | undefined));
  // A hole holding something JSON leaves out (undefined, a function) must drop its key, which a cut cannot do.
  if (filled.some((texts) => texts.includes(undefined))) return values.map(stringify);
  return values.map((_, v) => {
    let out = '';
    for (let i = 0; i < pieces.length; i += 1) out += pieces[i]! + filled[i]![v]!;
    return out + tail;
  });
}

const stringify = (value: unknown): string => JSON.stringify(value);

const markerFor = (hole: number): string => `\u0000shared-json-hole-${hole}\u0000`;

/** One value standing for all of `values`: shared parts as they are, a marker string where they differ. */
function carve(values: readonly unknown[], holes: (readonly unknown[])[]): unknown {
  const first = values[0];
  if (values.every((v) => v === first)) return first;
  if (isPlainRecord(first)) {
    const keys = Object.keys(first);
    if (values.every((v) => isPlainRecord(v) && sameKeys(Object.keys(v), keys))) {
      const out: Record<string, unknown> = {};
      for (const key of keys) out[key] = carve(values.map((v) => (v as Record<string, unknown>)[key]), holes);
      return out;
    }
  }
  holes.push(values);
  return markerFor(holes.length - 1);
}

/** An object JSON.stringify serialises as its own enumerable keys, in order (no array, no toJSON). */
function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value) as unknown;
  return (proto === Object.prototype || proto === null) && typeof (value as { toJSON?: unknown }).toJSON !== 'function';
}

function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((key, i) => key === b[i]);
}

/**
 * Lets `encoder` (a socket.io server's packet encoder) send JSON text made beforehand: once `preEncode(value, text)`
 * has run, an event emitted with `value` as its only argument goes out as `text` instead of being serialised again.
 * `text` must be what JSON.stringify gives for `value` when it is emitted (so register it just before, and do not
 * change `value` in between), and `value` must be plain data: socket.io-parser would send binary attachments
 * separately, and nothing here looks for them. The texts are held weakly: they go when their values do.
 */
export function preEncoding(encoder: Server['encoder']): (value: object, text: string) => void {
  const texts = new WeakMap<object, string>();
  const encode = encoder.encode.bind(encoder);
  encoder.encode = (packet) => {
    const data: unknown = packet.data;
    if (packet.type === EVENT && packet.nsp === '/' && packet.id === undefined && Array.isArray(data) && data.length === 2) {
      const [name, value]: unknown[] = data;
      const text = typeof name === 'string' && typeof value === 'object' && value !== null ? texts.get(value) : undefined;
      // What socket.io-parser writes for such an event: its packet type, then the JSON of [name, value].
      if (text !== undefined) return [`${EVENT}[${JSON.stringify(name)},${text}]`];
    }
    return encode(packet);
  };
  return (value, text) => {
    texts.set(value, text);
  };
}

/** socket.io-parser's PacketType.EVENT (the parser is not a direct dependency to import it from). */
const EVENT = 2;
