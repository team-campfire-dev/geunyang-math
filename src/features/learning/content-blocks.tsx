'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import katex from 'katex';
import type { ContentBlock, GlossaryEntry, PublicProblem } from '@/shared/api';
import {
  changeFor, cssColor, frameLimits, itemBounds, itemInZone, nextFrameIndex, placeInZone, placementOffset,
  removeFromZone, sceneItemKinds, sceneLimits, stepFrameIndex, taskComplete, zoneAt, zoneOf,
  type ScenePlacement, type SceneFrame, type SceneItem, type SceneTask, type SceneZone,
} from '@/shared/scene';
import { locateTerms, mathOptions, splitRichText, definitionRefId, type DefinitionLink, type DefinitionRef } from '@/shared/rich-text';
import { readTable, type Table, type TableColumn, type TableRow } from '@/shared/table';
import { barsMatching, chartComplete, chartTicks, heightOf, setBar,
  type ChartBuild, type ChartDrawing } from '@/shared/chart-build';
import { Icon } from './icons';

/**
 * Definitions the server chose to reveal here. An annotation whose definition is absent renders as plain text,
 * so the decision to withhold a definition lives on the server and never leaks into the markup.
 */
export type GlossaryContext = {
  entries: GlossaryEntry[];
  onOpenDefinition?: (ref: DefinitionRef, trigger: HTMLButtonElement) => void;
  activeDefinition?: string;
  allowUnresolvedDefinitions?: boolean;
  panelId?: string;
  /** Concepts the learner is still practising; their definitions get a stronger hint that help is there. */
  reviewConceptKeys?: string[];
  currentLessonKey?: string;
  onOpenLesson?: (lessonKey: string) => void;
};
const noGlossary: GlossaryContext = { entries: [] };

export function RichText({ text, definitions = [], glossary = noGlossary, asCaption = false }: { text: string; definitions?: DefinitionLink[]; glossary?: GlossaryContext; asCaption?: boolean }) {
  // Holds the scoped reference, not the bare key: two scopes may use the same key.
  const [openDefinition, setOpenDefinition] = useState<string | null>(null);
  const panelId = useId();
  const entryOf = (ref: string) => glossary.entries.find((entry) => definitionRefId(entry) === ref);
  // A caption renders inline inside figcaption, where an expanding panel has nowhere to open.
  const spans = asCaption ? [] : locateTerms(text, definitions.filter((definition) => ((glossary.onOpenDefinition && glossary.allowUnresolvedDefinitions) || entryOf(definitionRefId(definition))))).spans;
  const open = openDefinition ? entryOf(openDefinition) : undefined;
  // Only the math renderer creates HTML. Text and authored content remain React text nodes.
  const nodes: ReactNode[] = [];
  // A blank line between paragraphs is drawn as a short gap rather than a whole empty line. The
  // newlines stay in the text, so a quote dragged across two paragraphs still reads as written.
  const pushText = (value: string, key: number) => {
    if (!value) return;
    if (asCaption) { nodes.push(<span key={key}>{value}</span>); return; }
    let at = key;
    for (const piece of value.split(/(\n[ \t]*\n\s*)/)) {
      if (piece) nodes.push(<span key={at} className={/^\n[ \t]*\n/.test(piece) ? 'paragraph-break' : undefined}>{piece}</span>);
      at += piece.length;
    }
  };
  for (const segment of splitRichText(text)) {
    if (segment.kind === 'math') {
      try {
        const html = katex.renderToString(segment.equation, { ...mathOptions, displayMode: segment.display });
        nodes.push(<span key={segment.start} className={segment.display ? 'display-math' : undefined} dangerouslySetInnerHTML={{ __html: html }} />);
      } catch { pushText(segment.value, segment.start); }
      continue;
    }
    const segmentEnd = segment.start + segment.value.length;
    let cursor = segment.start;
    for (const span of spans) {
      if (span.start < cursor || span.end > segmentEnd) continue;
      const entry = entryOf(span.ref);
      const expanded = (glossary.onOpenDefinition ? glossary.activeDefinition : openDefinition) === span.ref;
      pushText(text.slice(cursor, span.start), cursor);
      nodes.push(<button key={span.start} type="button" aria-expanded={expanded} aria-controls={expanded ? glossary.panelId ?? panelId : undefined}
        className={`term-mark${glossary.reviewConceptKeys?.includes(span.conceptKey) ? ' needs-review' : ''}${expanded ? ' open' : ''}`}
        onClick={(event) => {
          event.stopPropagation();
          if (glossary.onOpenDefinition) glossary.onOpenDefinition(entry ?? definitions.find(ref => definitionRefId(ref) === span.ref)!, event.currentTarget);
          else setOpenDefinition(expanded ? null : span.ref);
        }}>{text.slice(span.start, span.end)}</button>);
      cursor = span.end;
    }
    pushText(text.slice(cursor, segmentEnd), cursor);
  }
  const Wrapper = asCaption ? 'span' : 'div';
  return <Wrapper className={asCaption ? 'caption-text' : 'rich-text'} onKeyDown={(event) => { if (event.key === 'Escape' && openDefinition) { event.stopPropagation(); setOpenDefinition(null); } }}>
    {nodes}
    {open && <aside className="term-panel" id={panelId}>
      <div className="term-panel-head"><strong>{open.label}</strong>
        <button type="button" className="icon-button" aria-label="뜻풀이 닫기" onClick={() => setOpenDefinition(null)}><Icon name="close" size={15} /></button></div>
      <p className="term-usage">{open.usageNote}</p><div className="term-summary"><RichText text={open.summary} /></div>
      {/* Problem and legacy contexts remain leaves even if the stored definition has links. */}
      <ContentBlocks blocks={open.blocks} />
      {open.lessonKey && open.lessonKey !== glossary.currentLessonKey && glossary.onOpenLesson &&
        <button type="button" className="text-button" onClick={() => glossary.onOpenLesson!(open.lessonKey!)}>이 개념 다시 배우기<Icon name="arrow" size={15} /></button>}
    </aside>}
  </Wrapper>;
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);

/**
 * A drawing's label as HTML. The stored value is the same plain string prose stores, so a scene
 * still carries no markup; only this renderer turns `$...$` into a formula, and every character
 * around it is escaped on the way. A label is never display math — it sits beside a shape, not on
 * a line of its own. It also keeps TeX's own small fraction: labels are placed by hand around the
 * size they were drawn at, so the full-size fraction prose uses would push them into their shapes.
 */
function labelHtml(text: string): string {
  return splitRichText(text).map((segment) => {
    if (segment.kind !== 'math') return escapeHtml(segment.value);
    try { return katex.renderToString(segment.equation, { ...mathOptions, macros: {}, displayMode: false }); }
    catch { return escapeHtml(segment.value); }
  }).join('');
}

/**
 * Draws a scene. Every value is placed in an attribute of an element created here, and no authored
 * markup ever reaches the document, so an arbitrary drawing stays as safe as a fixed one. The
 * figure carries the accessible name and the shapes themselves are hidden from a reader.
 */
export function SceneFigure({ width, height, items, alt, caption, frames, frameMs = frameLimits.defaultMs, loop = false, autoplay = false }:
{ width: number; height: number; items: SceneItem[]; alt: string; caption?: string; frames?: SceneFrame[]; frameMs?: number; loop?: boolean; autoplay?: boolean }) {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const total = frames?.length ?? 0;
  const frame = total ? frames![Math.min(index, total - 1)] : undefined;
  const atEnd = !loop && index === total - 1;
  useEffect(() => {
    if (!autoplay || !total || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    setPlaying(true);
  }, [autoplay, total]);
  useEffect(() => {
    if (!playing || !total) return;
    const timer = setTimeout(() => {
      const next = nextFrameIndex(index, total, loop);
      if (next === index) setPlaying(false);
      else setIndex(next);
    }, frameMs);
    return () => clearTimeout(timer);
  }, [playing, index, total, loop, frameMs]);
  const step = (delta: number) => { setPlaying(false); setIndex(stepFrameIndex(index, total, delta)); };
  const toggle = () => {
    if (playing) { setPlaying(false); return; }
    if (atEnd) setIndex(0);
    setPlaying(true);
  };
  // A drawing that moves is still one picture: alt names the whole movement, as it named the still.
  return <figure className="scene-figure" role={total ? undefined : 'img'} aria-label={alt}>
    <svg viewBox={`0 0 ${width} ${height}`} style={{ aspectRatio: `${width} / ${height}`, maxWidth: width }} aria-hidden="true" focusable="false">
      <SceneShapes items={items} frame={frame} animated={!!total} />
    </svg>
    {(caption || frame?.caption) && <figcaption><RichText text={frame?.caption || caption || ''} asCaption /></figcaption>}
    {total > 1 && <div className="figure-controls">
      <button type="button" className="icon-button" aria-label="이전 장면" disabled={index === 0} onClick={() => step(-1)}><Icon name="back" size={16} /></button>
      <button type="button" className="control-button" onClick={toggle}>
        <Icon name={playing ? 'pause' : 'play'} size={14} />{playing ? '멈춤' : atEnd ? '다시 보기' : '재생'}
      </button>
      <button type="button" className="icon-button" aria-label="다음 장면" disabled={index === total - 1} onClick={() => step(1)}><Icon name="arrow" size={16} /></button>
      <span className="sequence-count" aria-live="polite">장면 {index + 1} / {total}</span>
    </div>}
  </figure>;
}

/**
 * A drawing the learner arranges. A shape is picked up by pointer, by tap, or from the keyboard —
 * choosing a shape and then a zone does the same thing a drag does, so nothing here depends on
 * dragging. Nothing is reported to the server: this is a thing to try, not a thing that is marked.
 */
export function SceneTaskFigure({ width, height, items, zones, task, alt, caption }:
{ width: number; height: number; items: SceneItem[]; zones: SceneZone[]; task: SceneTask; alt: string; caption?: string }) {
  const [placement, setPlacement] = useState<ScenePlacement>({});
  const [held, setHeld] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: string; dx: number; dy: number; fromX: number; fromY: number } | null>(null);
  const surface = useRef<SVGSVGElement>(null);
  const done = taskComplete(zones, placement);
  const movable = items.filter((item) => item.draggable && item.id);
  // A piece the learner picked up belongs on top of whatever it lands on. Drawn in the order the
  // author wrote them, 분수 막대 was painted after the 조각 dropped into it and swallowed it whole —
  // the learner could not see where the piece had gone.
  const painted = [...items.filter((item) => !item.draggable), ...movable];

  const at = (event: React.PointerEvent) => {
    const box = surface.current?.getBoundingClientRect();
    if (!box) return { x: 0, y: 0 };
    return { x: ((event.clientX - box.left) / box.width) * width, y: ((event.clientY - box.top) / box.height) * height };
  };
  const offsetOf = (item: SceneItem) => {
    // Only a named shape can be the one being held; an unnamed shape never matches a drag.
    if (drag && item.id && drag.id === item.id) return { dx: drag.dx, dy: drag.dy };
    const zone = zones.find((current) => current.id === zoneOf(placement, item.id));
    return zone ? placementOffset(item, zone) : { dx: 0, dy: 0 };
  };
  /** Choosing a zone is the other half of a drag, and the only half a keyboard has. */
  const putInto = (zone: SceneZone) => {
    if (!held) return;
    setPlacement(placeInZone(placement, held, zone));
    setHeld(null);
  };
  const status = done
    ? task.successText ?? '다 놓았어요.'
    : held
      ? `${items.find((item) => item.id === held)?.label ?? '도형'}을 들고 있어요. 놓을 자리를 골라 주세요.`
      : `${zones.length}곳 중 ${zones.filter((zone) => itemInZone(placement, zone.id)).length}곳을 채웠어요.`;

  return <div className="scene-task" role="group" aria-label={task.promptAlt ?? task.prompt}>
    <div className="builder-prompt"><RichText text={task.prompt} asCaption /></div>
    <div className="scene-figure">
      <svg ref={surface} viewBox={`0 0 ${width} ${height}`} style={{ aspectRatio: `${width} / ${height}`, maxWidth: width }}
        onPointerMove={(event) => {
          if (!drag) return;
          const point = at(event);
          setDrag({ ...drag, dx: point.x - drag.fromX, dy: point.y - drag.fromY });
        }}
        onPointerUp={(event) => {
          if (!drag) return;
          const point = at(event);
          const zone = zoneAt(zones, point, drag.id);
          setPlacement(zone ? placeInZone(placement, drag.id, zone) : removeFromZone(placement, drag.id));
          setDrag(null);
        }}
        onPointerCancel={() => setDrag(null)}>
        {zones.map((zone) => {
          const filled = itemInZone(placement, zone.id);
          return <g key={zone.id}>
            <rect x={zone.x} y={zone.y} width={zone.width} height={zone.height} rx={3}
              className={`scene-zone${filled ? ' filled' : ''}${held ? ' open' : ''}`} />
            {/* The seat says its own name on the page, not only to a screen reader. It was in
                `aria-label` alone, so 「분수 · 소수 · 백분율」 reached a sighted learner as three
                identical empty boxes and the only way to place anything was to guess by position. */}
            <text x={zone.x + zone.width / 2} y={zone.y + zone.height + 12} textAnchor="middle"
              className="scene-zone-label" aria-hidden="true">{zone.label}</text>
            {/* The zone is a control in its own right, so a tap or the keyboard can choose it. */}
            <rect x={zone.x} y={zone.y} width={zone.width} height={zone.height} fill="transparent"
              role="button" tabIndex={0} aria-label={`${zone.label}${filled ? ', 채움' : ', 비어 있음'}`}
              style={{ cursor: held ? 'pointer' : 'default' }}
              onClick={() => putInto(zone)}
              onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); putInto(zone); } }} />
          </g>;
        })}
        <SceneShapes items={painted} offsetOf={offsetOf} />
        {movable.map((item) => {
          const bounds = itemBounds(item);
          const shift = offsetOf(item);
          return <rect key={item.id} x={bounds.x + shift.dx - 2} y={bounds.y + shift.dy - 2}
            width={Math.max(bounds.width + 4, 8)} height={Math.max(bounds.height + 4, 8)} fill="transparent"
            role="button" tabIndex={0} aria-pressed={held === item.id}
            aria-label={`${item.label}${zoneOf(placement, item.id) ? ', 놓음' : ''}`}
            style={{ cursor: 'grab', touchAction: 'none' }}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              const point = at(event);
              setHeld(item.id!);
              setDrag({ id: item.id!, dx: shift.dx, dy: shift.dy, fromX: point.x - shift.dx, fromY: point.y - shift.dy });
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return;
              event.preventDefault();
              setHeld(held === item.id ? null : item.id!);
            }} />;
        })}
      </svg>
    </div>
    <p className={`builder-status ${done ? 'matched' : 'building'}`} aria-live="polite">{status}</p>
    <div className="builder-actions">
      <span className="editor-note">{alt}</span>
      <button type="button" className="text-button" onClick={() => { setPlacement({}); setHeld(null); }}>처음으로</button>
    </div>
    {caption && <p className="scene-task-caption"><RichText text={caption} asCaption /></p>}
  </div>;
}

/** The shapes alone, so the editor's canvas draws exactly what the learner will see. */
export function SceneShapes({ items, frame, animated = false, offsetOf }:
{ items: SceneItem[]; frame?: SceneFrame; animated?: boolean; offsetOf?: (item: SceneItem) => { dx: number; dy: number } }) {
  const paint = (item: SceneItem) => ({
    fill: cssColor(item.fill), stroke: cssColor(item.stroke), strokeWidth: item.strokeWidth ?? (item.stroke ? 1 : 0),
    strokeDasharray: item.dash ? '4 3' : undefined, opacity: item.opacity, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const,
    transform: item.rotate ? rotateAround(item) : undefined,
  });
  return <>
    <defs><marker id="scene-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M0 0 L10 5 L0 10 z" fill="context-stroke" /></marker></defs>
    {items.map((item, index) => {
      const change = changeFor(frame, item);
      const placed = offsetOf?.(item);
      // A frame that names an opacity replaces the shape's own rather than dimming it further, which
      // is what lets a shape be authored hidden and revealed later. The two multiply in SVG, so a
      // shape left at its authored 0 would stay invisible however bright the frame made the group.
      const painted = { ...item, ...(change?.fill ? { fill: change.fill } : {}),
        ...(change && (change.opacity !== undefined || change.hidden) ? { opacity: undefined } : {}) };
      const style = paint(painted);
      const shift = placed ?? { dx: change?.dx ?? 0, dy: change?.dy ?? 0 };
      const moved = (shape: ReactNode) => change || animated || (placed && (placed.dx || placed.dy))
        ? <g key={index} style={{
            transform: `translate(${shift.dx}px, ${shift.dy}px)${change?.rotate ? ` rotate(${change.rotate}deg)` : ''}`,
            transformOrigin: 'center', transformBox: 'fill-box',
            opacity: change?.hidden ? 0 : change?.opacity ?? 1,
            transition: 'transform .45s ease, opacity .45s ease',
          }}>{shape}</g>
        : shape;
      return moved(renderShape(painted, style, index));
    })}
  </>;

  function renderShape(item: SceneItem, style: ReturnType<typeof paint>, index: number) {
        if (item.kind === 'rect') return <rect key={index} x={item.x} y={item.y} width={item.width} height={item.height} rx={item.radius} {...style} />;
        if (item.kind === 'ellipse') return <ellipse key={index} cx={item.cx} cy={item.cy} rx={item.rx} ry={item.ry} {...style} />;
        if (item.kind === 'line') return <line key={index} x1={item.x1} y1={item.y1} x2={item.x2} y2={item.y2} {...style}
          markerEnd={item.arrow === 'end' || item.arrow === 'both' ? 'url(#scene-arrow)' : undefined}
          markerStart={item.arrow === 'both' ? 'url(#scene-arrow)' : undefined} />;
        if (item.kind === 'polygon') {
          const points = item.points.map(([x, y]) => `${x},${y}`).join(' ');
          return item.closed === false
            ? <polyline key={index} points={points} {...style} fill="none" />
            : <polygon key={index} points={points} {...style} />;
        }
        if (item.kind === 'path') return <path key={index} d={item.d} {...style} />;
        if (item.kind === 'strip') {
          // A fraction bar, drawn as the block it replaced drew it: cells resting in a tray. Every
          // measurement is taken from the bar rather than fixed in user units, so the tray, the
          // gaps and the corners keep their proportions at whatever size a drawing gives the bar —
          // a flat `rx={1}` reads as a hard grid once the drawing is scaled up to the figure width.
          // The item's own box is the tray's, which is what the editor selects and resizes; the
          // cells sit inside it.
          const pad = item.height * 0.065;
          const gap = Math.min(pad, item.width / Math.max(item.parts * 6, 1));
          const inner = { x: item.x + pad, y: item.y + pad, width: item.width - pad * 2, height: item.height - pad * 2 };
          const cell = (inner.width - gap * (item.parts - 1)) / item.parts;
          const radius = Math.min(Math.max(cell, 0), Math.max(inner.height, 0)) * 0.09;
          // `fill` paints the filled cells and is its own edge; a pale outline drawn over it turns
          // the bar into a grid. `stroke` outlines the empty cells, which is where a line has
          // something to say.
          return <g key={index} transform={style.transform} opacity={item.opacity}>
            <rect x={item.x} y={item.y} width={item.width} height={item.height} rx={item.height * 0.08}
              fill="var(--white)" stroke="var(--line-strong)" strokeWidth={Math.max(item.height * 0.016, 0.3)} />
            {Array.from({ length: item.parts }, (_, cellIndex) => <rect key={cellIndex}
              x={inner.x + cellIndex * (cell + gap)} y={inner.y} width={Math.max(cell, 0)} height={Math.max(inner.height, 0)} rx={radius}
              fill={cellIndex < item.filled ? cssColor(item.fill, 'var(--accent)') : 'var(--accent-soft)'}
              stroke={cellIndex < item.filled ? 'none' : cssColor(item.stroke, 'var(--line-strong)')}
              strokeWidth={item.strokeWidth ?? 0.5} />)}
          </g>;
        }
    const size = item.size ?? 14;
    const anchor = item.anchor ?? 'start';
    // A label carrying a formula cannot be an SVG <text>: KaTeX lays out HTML. The box comes from
    // the same estimate the editor draws its handles from, and overflow stays visible so a formula
    // wider than the guess is still drawn whole rather than clipped.
    if (splitRichText(item.text).some((segment) => segment.kind === 'math')) {
      const box = itemBounds(item);
      return <foreignObject key={index} x={box.x} y={box.y} width={Math.max(box.width, 1)} height={Math.max(box.height, 1)}
        transform={style.transform} opacity={item.opacity} style={{ overflow: 'visible' }}>
        <div style={{
          display: 'flex', height: '100%', alignItems: 'center', whiteSpace: 'nowrap',
          justifyContent: anchor === 'middle' ? 'center' : anchor === 'end' ? 'flex-end' : 'flex-start',
          fontSize: size, lineHeight: 1.2, fontWeight: item.weight === 'bold' ? 600 : 400,
          color: cssColor(item.fill, 'var(--ink)'),
        }}>
          {/* One span, so the label is one flex item: a flex box drops the space on either side of
              each of its anonymous text items, which ate the space before every inline formula. */}
          <span dangerouslySetInnerHTML={{ __html: labelHtml(item.text) }} />
        </div>
      </foreignObject>;
    }
    return <text key={index} x={item.x} y={item.y} textAnchor={anchor} fontSize={size}
      fontWeight={item.weight === 'bold' ? 600 : 400} {...style} stroke="none" fill={cssColor(item.fill, 'var(--ink)')}>{item.text}</text>;
  }
}
const rotateAround = (item: SceneItem) => {
  const bounds = itemBounds(item);
  return `rotate(${item.rotate} ${bounds.x + bounds.width / 2} ${bounds.y + bounds.height / 2})`;
};

/** The cells every strip is drawn from: a still figure, a frame of an animation, and the board a
 *  learner fills all show the same object, so they share one way of drawing it. */
function StripCells({ parts, filled, animated = false }: { parts: number; filled: number; animated?: boolean }) {
  return <div className="fraction-strip" style={{ gridTemplateColumns: `repeat(${parts}, minmax(0, 1fr))`, minWidth: parts > 24 ? `${parts * 7}px` : undefined }} aria-hidden="true">
    {Array.from({ length: parts }, (_, index) =>
      // Cells settle one after another so a filling strip reads as a movement, not a jump.
      <span key={index} className={index < filled ? 'filled' : ''} style={animated ? { transitionDelay: `${Math.min(index, 8) * 45}ms` } : undefined} />)}
  </div>;
}

export function FractionStrip({ parts, filled, label, accessibleLabel }: { parts: number; filled: number; label?: string; accessibleLabel?: string }) {
  // KaTeX gives the caption its own MathML; an aria-label would instead be read as raw markup.
  const named = accessibleLabel ?? (label && !label.includes('$') ? label : `${parts}등분 중 ${filled}개`);
  return <figure className="fraction-figure" aria-label={named}>
    <StripCells parts={parts} filled={filled} />
    {label && <figcaption><RichText text={label} asCaption /></figcaption>}
  </figure>;
}

type BlockContext = { problems: PublicProblem[]; renderProblem: (problem: PublicProblem) => ReactNode; glossary: GlossaryContext };
/**
 * How one kind of block is drawn. `read` checks a payload and hands back what `render` draws, or
 * null when the renderer cannot draw it, so the check and the drawing agree on one typed value.
 */
type Renderer<T> = { read: (payload: Record<string, unknown>, context: BlockContext) => T | null; render: (value: T, context: BlockContext) => ReactNode };
const renderer = <T,>(entry: Renderer<T>) => entry as Renderer<unknown>;
const validFraction = (payload: Record<string, unknown>) => Number.isInteger(payload.parts) && Number(payload.parts) >= 1 && Number(payload.parts) <= 100 && Number.isInteger(payload.filled) && Number(payload.filled) >= 0 && Number(payload.filled) <= Number(payload.parts);
// The shape of a scene, checked the way the other blocks are: enough to know the renderer can draw
// it. The publishing schema is the authority on what a scene may contain.
const validScene = (payload: Record<string, unknown>) => typeof payload.alt === 'string' && payload.alt.length > 0
  && Number.isFinite(payload.width) && Number.isFinite(payload.height) && Number(payload.width) > 0 && Number(payload.height) > 0
  && Array.isArray(payload.items) && payload.items.length <= sceneLimits.maxItems
  && payload.items.every((item) => !!item && typeof item === 'object' && sceneItemKinds.includes((item as SceneItem).kind))
  && (payload.frames === undefined || (Array.isArray(payload.frames) && payload.frames.length <= frameLimits.maxFrames
    && payload.frames.every((frame) => !!frame && typeof frame === 'object' && Array.isArray((frame as SceneFrame).changes))))
  // A drawing to arrange needs both halves: somewhere to put things, and a task that says what for.
  && (payload.zones === undefined || (Array.isArray(payload.zones)
    && payload.zones.every((zone) => !!zone && typeof zone === 'object' && typeof (zone as SceneZone).id === 'string' && typeof (zone as SceneZone).label === 'string')
    && (!payload.zones.length || (!!payload.task && typeof (payload.task as SceneTask).prompt === 'string'))));
/**
 * A table of numbers, drawn as a table.
 *
 * The header cells are `<th scope>` rather than bold text, so a reader who cannot see the screen
 * hears 「A지점 · 2024년 · 3,600」 instead of a bare number. The caption is the table's name and is
 * announced first, which is why the validator keeps math out of it.
 *
 * It scrolls sideways rather than shrinking. Eight columns squeezed into a phone are unreadable and
 * a column that wraps to three lines has stopped being a column, so the box takes the scroll and the
 * cells keep their width. The box is focusable, so the scroll is reachable without a pointer.
 */
export function TableFigure({ caption, note, columns, rows, rowHeader }: Table) {
  const align = (index: number) => (columns[index]?.align === 'end' ? 'is-end' : undefined);
  return <div className="data-table" role="group" aria-label={caption} tabIndex={0}>
    <table>
      <caption>{caption}{note && <span className="data-table-note"><RichText text={note} asCaption /></span>}</caption>
      <thead><tr>{columns.map((column, index) => <th key={index} scope="col" className={align(index)}>
        <RichText text={column.label} asCaption /></th>)}</tr></thead>
      <tbody>{rows.map((row, at) => <tr key={at}>{row.cells.map((cell, index) => (rowHeader && index === 0
        ? <th key={index} scope="row"><RichText text={cell} asCaption /></th>
        : <td key={index} className={align(index)}><RichText text={cell} asCaption /></td>))}</tr>)}</tbody>
    </table>
  </div>;
}

/**
 * A chart the learner draws. The data sits in a table beside an empty grid and they raise each bar
 * until the two agree. Nothing is reported to the server: this is a thing to try, not a thing that
 * is marked — the same footing as a drawing the learner arranges.
 *
 * A bar is a slider, not a shape that happens to be draggable. That is what gives it arrow keys,
 * a value a screen reader can read out, and a place in the tab order, so the task can be finished
 * without a pointer. Dragging is the other half of the same control, not a second way of working.
 */
export function ChartBuildFigure({ chart }: { chart: ChartBuild }) {
  const [drawing, setDrawing] = useState<ChartDrawing>({});
  const [holding, setHolding] = useState<string | null>(null);
  const plot = useRef<SVGSVGElement>(null);
  const ticks = chartTicks(chart.axisMax, chart.axisStep);
  const done = chartComplete(chart, drawing);
  const matched = barsMatching(chart, drawing);
  // Every other tick carries a number once there are more than seven; a crowded axis is unread.
  const labelled = (index: number) => ticks.length <= 7 || index % 2 === 0;

  const [width, height] = [320, 210];
  const [left, top, floor] = [44, 18, 154];
  const span = (width - left - 14) / chart.bars.length;
  const barWidth = Math.min(34, span * 0.56);
  const atY = (value: number) => floor - (value / chart.axisMax) * (floor - top);
  const valueAt = (clientY: number) => {
    const box = plot.current?.getBoundingClientRect();
    if (!box) return 0;
    const y = ((clientY - box.top) / box.height) * height;
    return ((floor - y) / (floor - top)) * chart.axisMax;
  };
  const move = (label: string, value: number) => setDrawing((current) => setBar(current, chart, label, value));
  const nudge = (label: string, steps: number) => move(label, heightOf(drawing, label) + steps * chart.axisStep);

  const status = done
    ? chart.successText ?? '자료와 똑같아졌어요.'
    : `막대 ${chart.bars.length}개 중 ${matched}개가 자료와 같아요.`;

  return <div className="chart-build" role="group" aria-label={chart.promptAlt ?? chart.prompt}>
    <div className="builder-prompt"><RichText text={chart.prompt} asCaption /></div>
    <TableFigure caption={chart.caption} note={chart.note} rowHeader
      columns={[{ label: '항목', align: 'start' }, { label: '값', align: 'end' }]}
      rows={chart.bars.map((bar) => ({ cells: [bar.label, String(bar.value)] }))} />
    <div className="scene-figure chart-plot">
      <svg ref={plot} viewBox={`0 0 ${width} ${height}`} style={{ aspectRatio: `${width} / ${height}`, maxWidth: width }}
        onPointerMove={(event) => { if (holding) move(holding, valueAt(event.clientY)); }}
        onPointerUp={() => setHolding(null)} onPointerCancel={() => setHolding(null)}>
        {ticks.map((tick, index) => <g key={tick}>
          <line x1={left} y1={atY(tick)} x2={width - 10} y2={atY(tick)} className={tick ? 'chart-grid' : 'chart-axis'} />
          {labelled(index) && <text x={left - 6} y={atY(tick) + 3} textAnchor="end" className="chart-tick">{tick}</text>}
        </g>)}
        <line x1={left} y1={top} x2={left} y2={floor} className="chart-axis" />
        {chart.bars.map((bar, index) => {
          const value = heightOf(drawing, bar.label);
          const x = left + span * index + (span - barWidth) / 2;
          return <g key={bar.label}>
            {/* The whole column takes the press, so a bar at zero — a rectangle of no height — can still be grabbed. */}
            <rect x={left + span * index} y={top} width={span} height={floor - top} fill="transparent"
              onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId);
                setHolding(bar.label);
                move(bar.label, valueAt(event.clientY));
              }} style={{ cursor: 'ns-resize', touchAction: 'none' }} />
            <rect x={x} y={atY(value)} width={barWidth} height={floor - atY(value)}
              className={`chart-bar${value === bar.value ? ' settled' : ''}`} pointerEvents="none" />
            <rect x={x} y={top} width={barWidth} height={floor - top} fill="transparent"
              role="slider" tabIndex={0} aria-label={bar.label}
              aria-valuemin={0} aria-valuemax={chart.axisMax} aria-valuenow={value}
              style={{ cursor: 'ns-resize', touchAction: 'none' }}
              onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId);
                setHolding(bar.label);
                move(bar.label, valueAt(event.clientY));
              }}
              onKeyDown={(event) => {
                const step = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[event.key];
                if (step) { event.preventDefault(); nudge(bar.label, step); return; }
                if (event.key === 'Home') { event.preventDefault(); move(bar.label, 0); }
                if (event.key === 'End') { event.preventDefault(); move(bar.label, chart.axisMax); }
              }} />
            <text x={left + span * index + span / 2} y={floor + 16} textAnchor="middle" className="chart-name">{bar.label}</text>
          </g>;
        })}
      </svg>
    </div>
    <p className={`builder-status ${done ? 'matched' : 'building'}`} aria-live="polite">{status}</p>
    <div className="builder-actions">
      <span className="editor-note">위아래 화살표로도 막대를 올리고 내릴 수 있어요.</span>
      <button type="button" className="text-button" onClick={() => setDrawing({})}>처음으로</button>
    </div>
  </div>;
}

const validLinks = (payload: Record<string, unknown>) => Array.isArray(payload.definitions) && payload.definitions.every((definition) => !!definition && typeof definition === 'object' && typeof (definition as DefinitionLink).conceptKey === 'string' && typeof (definition as DefinitionLink).surface === 'string');
type Fraction = { parts: number; filled: number; label?: string; labelAlt?: string };
const fractionOf = (payload: Record<string, unknown>): Fraction | null => (validFraction(payload) ? {
  parts: Number(payload.parts), filled: Number(payload.filled),
  label: typeof payload.label === 'string' ? payload.label : undefined,
  labelAlt: typeof payload.labelAlt === 'string' ? payload.labelAlt : undefined,
} : null);
type SceneBlock = { width: number; height: number; items: SceneItem[]; alt: string; caption?: string; frames?: SceneFrame[];
  frameMs?: number; loop: boolean; autoplay: boolean; zones?: SceneZone[]; task?: SceneTask };
const sceneOf = (payload: Record<string, unknown>): SceneBlock | null => (validScene(payload) ? {
  width: Number(payload.width), height: Number(payload.height), items: payload.items as SceneItem[], alt: payload.alt as string,
  caption: typeof payload.caption === 'string' ? payload.caption : undefined,
  frames: Array.isArray(payload.frames) ? payload.frames as SceneFrame[] : undefined,
  frameMs: typeof payload.frameMs === 'number' ? payload.frameMs : undefined,
  loop: payload.loop === true, autoplay: payload.autoplay === true,
  zones: Array.isArray(payload.zones) ? payload.zones as SceneZone[] : undefined, task: payload.task as SceneTask | undefined,
} : null);
// A table whose rows do not line up with its columns is drawn as nothing rather than as a table
// with holes in it: a hole in a table of numbers reads as a value, and there is no value there.
const tableOf = (payload: Record<string, unknown>): Table | null => {
  const { columns, rows } = payload;
  const lined = typeof payload.caption === 'string' && !!payload.caption
    && Array.isArray(columns) && columns.length > 0
    && columns.every((column) => !!column && typeof column === 'object' && typeof (column as TableColumn).label === 'string')
    && Array.isArray(rows) && rows.length > 0
    && rows.every((row) => !!row && typeof row === 'object' && Array.isArray((row as TableRow).cells)
      && (row as TableRow).cells.length === columns.length
      && (row as TableRow).cells.every((cell) => typeof cell === 'string'));
  return lined ? readTable(payload) : null;
};
// A chart whose values do not land on ticks is drawn as nothing rather than as a task the learner
// can work at forever: the bars move a tick at a time, so a value between two of them is one no
// amount of trying reaches.
const chartOf = (payload: Record<string, unknown>): ChartBuild | null => {
  const { axisMax, axisStep, bars } = payload;
  if (typeof payload.caption !== 'string' || !payload.caption || typeof payload.prompt !== 'string' || !payload.prompt) return null;
  if (typeof axisMax !== 'number' || typeof axisStep !== 'number' || axisMax <= 0 || axisStep <= 0 || axisMax % axisStep !== 0) return null;
  if (!Array.isArray(bars) || bars.length < 2) return null;
  const onTicks = bars.every((bar: Partial<ChartBuild['bars'][number]> | null) => !!bar && typeof bar === 'object'
    && typeof bar.label === 'string' && !!bar.label && typeof bar.value === 'number'
    && bar.value >= 0 && bar.value <= axisMax && bar.value % axisStep === 0);
  return onTicks ? payload as ChartBuild : null;
};
const textOf = (payload: Record<string, unknown>) => (typeof payload.text === 'string' ? payload.text : null);

const registry: Record<string, Renderer<unknown>> = {
  'core.rich_text@1': renderer({ read: textOf, render: (text) => <RichText text={text} /> }),
  'core.rich_text@3': renderer({
    read: (payload) => {
      const text = textOf(payload);
      return text !== null && validLinks(payload) ? { text, definitions: payload.definitions as DefinitionLink[] } : null;
    },
    render: ({ text, definitions }, context) => <RichText text={text} definitions={definitions} glossary={context.glossary} />,
  }),
  'math.fraction_strip@1': renderer({
    read: (payload) => { const fraction = fractionOf(payload); return fraction && (!fraction.label?.includes('$') || fraction.labelAlt !== undefined) ? fraction : null; },
    render: ({ parts, filled, label, labelAlt }) => <FractionStrip parts={parts} filled={filled} label={label} accessibleLabel={labelAlt} />,
  }),
  'core.figure@1': renderer({
    read: (payload) => {
      const primitive = payload.primitive && typeof payload.primitive === 'object' ? payload.primitive as Record<string, unknown> : null;
      const fraction = primitive?.kind === 'fraction_strip' ? fractionOf(primitive) : null;
      if (typeof payload.alt !== 'string' || !fraction) return null;
      return { alt: payload.alt, fraction, caption: typeof payload.caption === 'string' ? payload.caption : fraction.label };
    },
    // role="img" hides descendants, so alt alone names the figure and the caption may carry math.
    render: ({ alt, fraction, caption }) => <div role="img" aria-label={alt}>
      <FractionStrip parts={fraction.parts} filled={fraction.filled} label={caption} accessibleLabel={alt} /></div>,
  }),
  'core.scene@1': renderer({
    read: sceneOf,
    render: (scene) => scene.zones?.length
      ? <SceneTaskFigure width={scene.width} height={scene.height} items={scene.items} zones={scene.zones}
          task={scene.task!} alt={scene.alt} caption={scene.caption} />
      : <SceneFigure width={scene.width} height={scene.height} items={scene.items} alt={scene.alt} caption={scene.caption}
          frames={scene.frames} frameMs={scene.frameMs} loop={scene.loop} autoplay={scene.autoplay} />,
  }),
  'core.table@1': renderer({ read: tableOf, render: (table) => <TableFigure {...table} /> }),
  'core.chart_build@1': renderer({ read: chartOf, render: (chart) => <ChartBuildFigure chart={chart} /> }),
  'core.problem_set@2': renderer({
    read: (payload, context) => {
      const ids = payload.problemVersionIds;
      if (!Array.isArray(ids) || !ids.length) return null;
      const problems = ids.map((id) => context.problems.find((problem) => problem.problemVersionId === id));
      return problems.every((problem) => problem !== undefined) ? problems : null;
    },
    render: (problems, context) => <div className="problem-set">{problems.map((problem) =>
      <div key={problem.problemVersionId}>{context.renderProblem(problem)}</div>)}</div>,
  }),
};

export function unsupportedRequiredBlocks(blocks: ContentBlock[], problems: PublicProblem[] = []): boolean {
  const context: BlockContext = { problems, renderProblem: () => null, glossary: noGlossary };
  return blocks.some((block) => block.required && (registry[`${block.kind}@${block.typeVersion}`]?.read(block.payload, context) ?? null) === null);
}

export function ContentBlocks({ blocks, problems = [], renderProblem = () => null, glossary = noGlossary, wrap }: {
  blocks: ContentBlock[]; problems?: PublicProblem[]; renderProblem?: BlockContext['renderProblem']; glossary?: GlossaryContext;
  /**
   * Puts something of the caller's own around each block. The editor makes every block pickable, and
   * a lesson gives each one somewhere to leave feedback; without this either would need a second
   * renderer that could drift from the one that ships.
   */
  wrap?: (block: ContentBlock, index: number, drawn: ReactNode, className: string) => ReactNode;
}) {
  const context: BlockContext = { problems, renderProblem, glossary };
  return <div className="content-blocks">{blocks.map((block, index) => {
    const entry = registry[`${block.kind}@${block.typeVersion}`];
    const value = entry?.read(block.payload, context) ?? null;
    const supported = value !== null;
    const className = supported
      ? `content-block block-${block.kind.replaceAll('.', '-')}`
      : block.required ? 'unsupported-block' : 'optional-block';
    const drawn = supported ? entry.render(value, context) : <>
      <strong>{block.required ? '이 학습 내용은 현재 버전에서 열 수 없어요.' : '추가 콘텐츠'}</strong>
      <p>{block.fallback ?? '지원하지 않는 콘텐츠 형식이에요.'}</p>
      {block.required && <p>필수 내용이므로 이 단계를 완료할 수 없어요. 최신 버전에서 다시 열어 주세요.</p>}
    </>;
    if (wrap) return wrap(block, index, drawn, className);
    return <div key={block.blockId} className={className} role={!supported && block.required ? 'alert' : undefined}>{drawn}</div>;
  })}</div>;
}
