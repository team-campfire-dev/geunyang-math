// SVG path data read as commands, so a drawing's curve can be moved, scaled and measured. Every
// command keeps its own arguments: H and V take one number, an arc takes seven of which only the
// last two are a point, and a lowercase command is relative to where the pen already is. Reading
// the numbers as alternating x and y gets all of those wrong.

export type PathSegment = { command: string; args: number[] };

// What each argument of a command is. `x` and `y` are coordinates, `rx` and `ry` are an arc's
// radii (they scale but never move), and `-` is a rotation or a flag that no transform touches.
type Role = 'x' | 'y' | 'rx' | 'ry' | '-';
const roles: Record<string, Role[]> = {
  m: ['x', 'y'], l: ['x', 'y'], t: ['x', 'y'], h: ['x'], v: ['y'],
  c: ['x', 'y', 'x', 'y', 'x', 'y'], s: ['x', 'y', 'x', 'y'], q: ['x', 'y', 'x', 'y'],
  a: ['rx', 'ry', '-', '-', '-', 'x', 'y'], z: [],
};

const isDigit = (char: string | undefined) => char !== undefined && char >= '0' && char <= '9';
const isSeparator = (char: string) => char === ' ' || char === ',' || char === '\t' || char === '\n' || char === '\r';

/**
 * Splits path data into one segment per argument group, the way a browser reads it. Extra pairs
 * after a moveto become the lineto they mean. Anything that is not a command or a number, or a
 * path that does not start with a moveto, gives null: such data would draw nothing.
 */
export function parsePath(d: string): PathSegment[] | null {
  let at = 0;
  const skip = () => { while (at < d.length && isSeparator(d[at])) at++; };
  const readNumber = (): number | null => {
    const start = at;
    if (d[at] === '+' || d[at] === '-') at++;
    let digits = 0;
    while (isDigit(d[at])) { at++; digits++; }
    if (d[at] === '.') { at++; while (isDigit(d[at])) { at++; digits++; } }
    if (!digits) { at = start; return null; }
    if (d[at] === 'e' || d[at] === 'E') {
      const mark = at++;
      if (d[at] === '+' || d[at] === '-') at++;
      if (!isDigit(d[at])) at = mark;
      while (isDigit(d[at])) at++;
    }
    return Number(d.slice(start, at));
  };
  // An arc's two flags are single characters and may be written with nothing between them.
  const readFlag = () => (d[at] === '0' || d[at] === '1' ? Number(d[at++]) : null);
  const startsNumber = (char: string) => isDigit(char) || char === '.' || char === '-' || char === '+';

  const segments: PathSegment[] = [];
  skip();
  while (at < d.length) {
    const letter = d[at];
    const argRoles = roles[letter.toLowerCase()];
    if (!argRoles) return null;
    at++;
    skip();
    if (!argRoles.length) { segments.push({ command: letter, args: [] }); continue; }
    let command = letter;
    do {
      const args: number[] = [];
      for (let index = 0; index < argRoles.length; index++) {
        skip();
        const value = command.toLowerCase() === 'a' && (index === 3 || index === 4) ? readFlag() : readNumber();
        if (value === null || !Number.isFinite(value)) return null;
        args.push(value);
      }
      segments.push({ command, args });
      if (command === 'M') command = 'L';
      if (command === 'm') command = 'l';
      skip();
    } while (at < d.length && startsNumber(d[at]));
  }
  return segments[0]?.command.toLowerCase() === 'm' ? segments : null;
}

const round = (value: number) => Math.round(value * 100) / 100;
const formatPath = (segments: PathSegment[]) =>
  segments.map(({ command, args }) => [command, ...args.map(round)].join(' ')).join(' ');

// A relative moveto that opens the path is read as absolute, so it moves like one.
const isAbsolute = (segment: PathSegment, index: number) =>
  segment.command === segment.command.toUpperCase() || index === 0;

function mapArgs(d: string, change: (value: number, role: Role, absolute: boolean) => number): string | null {
  const segments = parsePath(d);
  if (!segments) return null;
  return formatPath(segments.map((segment, index) => {
    const argRoles = roles[segment.command.toLowerCase()];
    const absolute = isAbsolute(segment, index);
    return { ...segment, args: segment.args.map((value, position) => change(value, argRoles[position], absolute)) };
  }));
}

/** Shifts the absolute coordinates. Relative ones are offsets from the pen and stay as they are. */
export function movePath(d: string, dx: number, dy: number): string | null {
  return mapArgs(d, (value, role, absolute) =>
    !absolute ? value : role === 'x' ? value + dx : role === 'y' ? value + dy : value);
}

/** Scales around a fixed point. Offsets and arc radii scale without moving. */
export function scalePath(d: string, origin: { x: number; y: number }, scaleX: number, scaleY: number): string | null {
  return mapArgs(d, (value, role, absolute) => {
    if (role === 'x') return absolute ? origin.x + (value - origin.x) * scaleX : value * scaleX;
    if (role === 'y') return absolute ? origin.y + (value - origin.y) * scaleY : value * scaleY;
    if (role === 'rx') return value * scaleX;
    if (role === 'ry') return value * scaleY;
    return value;
  });
}

/**
 * Every point the path passes through or pulls toward, in absolute coordinates. Control points
 * are included and an arc's bulge is not, so the box is a handle for the editor, not a tight fit.
 */
export function pathPoints(d: string): { x: number; y: number }[] {
  const segments = parsePath(d) ?? [];
  const points: { x: number; y: number }[] = [];
  let pen = { x: 0, y: 0 };
  let start = pen;
  segments.forEach((segment, index) => {
    const lower = segment.command.toLowerCase();
    const base = isAbsolute(segment, index) ? { x: 0, y: 0 } : pen;
    const { args } = segment;
    if (lower === 'z') { pen = start; return; }
    if (lower === 'h') pen = { x: base.x + args[0], y: pen.y };
    else if (lower === 'v') pen = { x: pen.x, y: base.y + args[0] };
    else if (lower === 'a') pen = { x: base.x + args[5], y: base.y + args[6] };
    else {
      for (let position = 0; position + 1 < args.length; position += 2) {
        points.push({ x: base.x + args[position], y: base.y + args[position + 1] });
      }
      pen = points[points.length - 1];
      if (lower === 'm') start = pen;
      return;
    }
    points.push(pen);
  });
  return points;
}
