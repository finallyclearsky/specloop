import { PreviewCard } from '@base-ui/react/preview-card';
import { createContext, useContext, type ReactNode } from 'react';
import type { Definition } from './types';

const TOKEN = /\[[^\]\n]+\]\([^)\s]+\)|`[^`]*`|\s+|[\p{L}\p{N}_'’-]+|\S/gu;
const LINK = /^\[([^\]\n]+)\]\(([^)\s]+)\)$/;
const MAX_CELLS = 250000;
const INLINE_SIMILARITY = 0.5;

type DiffOp = ['=' | '-' | '+', string];

export const Definitions = createContext<Map<string, Definition>>(new Map());

function tokens(s?: string | null) {
  return s === undefined || s === null ? [] : String(s).match(TOKEN) || [];
}

function DefinitionLink({ id, label }: { id: string; label: string }) {
  const definition = useContext(Definitions).get(id);
  const href = `#definitions.${id}`;
  if (!definition) return <a className="def missing" href={href} data-def={id} title="No such definition">{label}</a>;
  return (
    <PreviewCard.Root>
      <PreviewCard.Trigger className="def" href={href} data-def={id} delay={250} closeDelay={150}>{label}</PreviewCard.Trigger>
      <PreviewCard.Portal>
        <PreviewCard.Positioner className="def-positioner" sideOffset={6} collisionPadding={12}>
          <PreviewCard.Popup className="def-card">
            <strong className="def-term">{definition.title}</strong>
            <p className="def-excerpt"><Tokens list={tokens(definition.text)} plain /></p>
            <a className="def def-more" href={href} data-def={id}>Read more</a>
          </PreviewCard.Popup>
        </PreviewCard.Positioner>
      </PreviewCard.Portal>
    </PreviewCard.Root>
  );
}

function Token({ t, plain }: { t: string; plain?: boolean }) {
  const link = t.match(LINK);
  if (link) return plain ? <>{link[1]}</> : <DefinitionLink id={link[2]} label={link[1]} />;
  return t.length > 1 && t.startsWith('`') && t.endsWith('`') ? <code>{t.slice(1, -1)}</code> : <>{t}</>;
}

function Tokens({ list, plain }: { list: string[]; plain?: boolean }) {
  return (
    <>
      {list.map((t, i) => (
        <Token key={i} t={t} plain={plain} />
      ))}
    </>
  );
}

export function Rich({ text }: { text?: string | null }) {
  return <Tokens list={tokens(text)} />;
}

function lcs(x: string[], y: string[]) {
  const out: DiffOp[] = [];
  if (x.length * y.length > MAX_CELLS) {
    for (const t of x) out.push(['-', t]);
    for (const t of y) out.push(['+', t]);
    return out;
  }
  const w = y.length + 1;
  const len = new Uint16Array((x.length + 1) * w);
  for (let i = x.length - 1; i >= 0; i--) {
    for (let j = y.length - 1; j >= 0; j--) {
      len[i * w + j] = x[i] === y[j] ? len[(i + 1) * w + j + 1] + 1 : Math.max(len[(i + 1) * w + j], len[i * w + j + 1]);
    }
  }
  let i = 0;
  let j = 0;
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) {
      out.push(['=', x[i]]);
      i++;
      j++;
    } else if (len[(i + 1) * w + j] >= len[i * w + j + 1]) out.push(['-', x[i++]]);
    else out.push(['+', y[j++]]);
  }
  for (; i < x.length; i++) out.push(['-', x[i]]);
  for (; j < y.length; j++) out.push(['+', y[j]]);
  return out;
}

function ops(a: string[], b: string[]) {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const out: DiffOp[] = a.slice(0, start).map(t => ['=', t]);
  out.push(...lcs(a.slice(start, endA), b.slice(start, endB)));
  out.push(...a.slice(endA).map(t => ['=', t] as DiffOp));
  return out;
}

function absorbGaps(list: DiffOp[]) {
  const out: DiffOp[] = [];
  for (let i = 0; i < list.length; i++) {
    const [op, t] = list[i];
    const between = op === '=' && i > 0 && i < list.length - 1 && list[i - 1][0] !== '=' && list[i + 1][0] !== '=';
    if (between && !/[\p{L}\p{N}]/u.test(t)) out.push(['-', t], ['+', t]);
    else out.push([op, t]);
  }
  return out;
}

function runs(list: DiffOp[]) {
  const out: ReactNode[] = [];
  let del: string[] = [];
  let ins: string[] = [];
  const flush = () => {
    if (del.length) out.push(<del key={out.length} className="d-del"><Tokens list={del} /></del>);
    if (ins.length) out.push(<ins key={out.length} className="d-ins"><Tokens list={ins} /></ins>);
    del = [];
    ins = [];
  };
  for (const [op, t] of list) {
    if (op === '-') del.push(t);
    else if (op === '+') ins.push(t);
    else {
      flush();
      out.push(<Token key={out.length} t={t} />);
    }
  }
  flush();
  return out;
}

function shown(t: string) {
  const link = t.match(LINK);
  return link ? link[1] : t;
}

function similarity(list: DiffOp[], a: string[], b: string[]) {
  const same = list.filter(([op]) => op === '=').reduce((sum, [, t]) => sum + shown(t).trim().length, 0);
  const longest = Math.max(a.map(shown).join('').trim().length, b.map(shown).join('').trim().length);
  return longest ? same / longest : 1;
}

export function DiffText({ was, now, inline }: { was?: string | null; now?: string | null; inline?: boolean }) {
  const a = tokens(was);
  const b = tokens(now);
  if (!a.length && !b.length) return null;
  if (!a.length) return <ins className="d-ins"><Tokens list={b} /></ins>;
  if (!b.length) return <del className="d-del"><Tokens list={a} /></del>;
  const list = ops(a, b);
  if (inline || similarity(list, a, b) >= INLINE_SIMILARITY) return <>{runs(absorbGaps(list))}</>;
  return (
    <>
      <del className="d-del d-line"><Tokens list={a} /></del>
      <ins className="d-ins d-line"><Tokens list={b} /></ins>
    </>
  );
}
