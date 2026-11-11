import type { Filters, Item, Kind, Model, Proposal, Review, ReviewState, Spec, SpecNode, Tab, Target } from './types';

export const KINDS = ['behavior', 'guideline'] as const;
export const LISTS: Partial<Record<Kind, 'definitions' | 'principles'>> = { definition: 'definitions', principle: 'principles' };
export const COVERS: Record<string, boolean> = { add: true, remove: true };
export const OP_VERB = { update: 'change', remove: 'remove', add: 'add' };
export const REVIEW_FILTER: Record<string, ReviewState[]> = { todo: ['new', 'changed', 'answered'], flagged: ['flagged'], accepted: ['accepted'] };
export const STATUS_NAMES = ['open defect', 'not checked'];
export const RESOLVE: Partial<Record<ReviewState, string>> = {
  answered: 'Close the thread: you accept it as it reads now',
  changed: 'The text changed by hand. Accept it as it reads now.',
  new: 'Accept it as it reads now',
};

export function hashOf(text: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16);
}

export function lastFrom(r?: Review | null) {
  const t = r && r.thread;
  return t && t.length ? t[t.length - 1].from : null;
}

export function isDecision(need: string) {
  return need.startsWith('decision');
}

export function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

export function noun(n: SpecNode) {
  return n.type === 'group' ? 'group' : 'entry';
}

export function label(n: SpecNode) {
  return n.key.replace(/^g:/, '');
}

export function textOf(n: SpecNode) {
  const item = n.item as Item;
  return n.type === 'group' ? `${item.title}\n${item.description}` : item.text || '';
}

export function isMarked(n: SpecNode) {
  return !!(n.item && n.item.review && n.item.review.remove);
}

export function proposalOf(n: SpecNode): Proposal | undefined {
  return n.item ? n.item.proposal : undefined;
}

export function stateOf(n: SpecNode): ReviewState {
  if (!n.item) return 'accepted';
  const r = n.item.review;
  if (!r && n.type === 'group') return 'accepted';
  if (!r || r.decision === 'open') return lastFrom(r) === 'claude' ? 'answered' : 'new';
  const same = r.textHash === hashOf(textOf(n));
  if (r.decision === 'accepted') return same ? 'accepted' : 'changed';
  if (!same) return 'changed';
  return lastFrom(r) === 'claude' ? 'answered' : 'flagged';
}

export function coveringGroup(n: SpecNode) {
  for (let g = n.parent; g; g = g.parent) if (COVERS[(proposalOf(g) || { op: '' }).op]) return g;
  return null;
}

function groupNode(item: Item | null, path: string[], title: string, description: string, parent: SpecNode | null): SpecNode {
  return { type: 'group', key: 'g:' + path.join('.'), item, target: { kind: 'group', path }, kind: 'group', title, description, depth: parent ? parent.depth + 1 : 0, parent, children: [], entries: [], nodes: [] };
}

function attach(g: SpecNode, n: SpecNode) {
  g.children.push(n);
  for (let p: SpecNode | null = g; p; p = p.parent) {
    p.nodes.push(n);
    if (n.type === 'entry') p.entries.push(n);
  }
}

function addEntry(g: SpecNode, kind: Kind, target: Target, key: string, e: Item) {
  attach(g, { type: 'entry', kind, target, key, item: e, title: '', description: '', depth: g.depth + 1, parent: g, children: [], entries: [], nodes: [] });
}

function listNode(s: Spec, kind: 'definition' | 'principle', title: string, description: string) {
  const name = LISTS[kind]!;
  const g = groupNode(null, [name], title, description, null);
  for (const e of s[name] || []) addEntry(g, kind, { kind, id: e.id }, `${name}.${e.id}`, e);
  return g;
}

function buildTree(s: Spec) {
  const out = [listNode(s, 'definition', 'Definitions', 'Terms that entries link to.'), listNode(s, 'principle', 'Principles', 'Rules that hold across the whole project.')];
  const stack: [Item, SpecNode | null, string[]][] = (s.groups || []).map(g => [g, null, []] as [Item, SpecNode | null, string[]]).reverse();
  while (stack.length) {
    const [g, parent, above] = stack.pop()!;
    const path = above.concat(g.id);
    const node = groupNode(g, path, g.title || '', g.description || '', parent);
    if (parent) attach(parent, node);
    else out.push(node);
    for (const kind of KINDS) {
      for (const e of g[`${kind}s`] || []) addEntry(node, kind, { kind, path, id: e.id }, `${path.join('.')}.${e.id}`, e);
    }
    for (const c of (g.groups || []).slice().reverse()) stack.push([c, node, path]);
  }
  return out;
}

export function buildModel(spec: Spec): Model {
  const roots = buildTree(spec);
  const byKey = new Map<string, SpecNode>();
  const all: SpecNode[] = [];
  const stack = roots.slice().reverse();
  while (stack.length) {
    const n = stack.pop()!;
    byKey.set(n.key, n);
    all.push(n);
    for (let i = n.children.length - 1; i >= 0; i--) stack.push(n.children[i]);
  }
  return { spec, roots, byKey, all, definitions: new Map((spec.definitions || []).map(d => [d.id, d.text || ''])) };
}

export function tabOf(m: Model, n: SpecNode): Tab {
  let root = n;
  while (root.parent) root = root.parent;
  return root === m.roots[0] ? 'definitions' : 'spec';
}

export function tabRoots(m: Model, tab: Tab) {
  return tab === 'definitions' ? m.roots[0].children : m.roots.slice(1);
}

export function subgroups(g: SpecNode) {
  return [g, ...g.nodes.filter(n => n.type === 'group')];
}

export function filtering(f: Filters) {
  return !!(f.review || f.status || f.proposal || f.kind || f.q);
}

function proposalMatches(f: Filters, p?: Proposal) {
  if (!p) return false;
  if (f.proposal === 'any') return true;
  if (f.proposal === 'undecided') return !p.decision;
  if (f.proposal.startsWith('marked-')) return p.decision === f.proposal.slice(7);
  return p.op === f.proposal;
}

export function matches(n: SpecNode, f: Filters) {
  if (!n.item) return false;
  const e = n.item;
  const p: Partial<Proposal> = e.proposal || {};
  if (f.review === 'remove' ? !isMarked(n) : f.review && !REVIEW_FILTER[f.review].includes(stateOf(n))) return false;
  const covering = coveringGroup(n);
  if (f.proposal && !proposalMatches(f, e.proposal) && !(covering && proposalMatches(f, proposalOf(covering)))) return false;
  const q = f.q.toLowerCase();
  if (n.type === 'group') {
    if (f.kind || f.status) return false;
    return !q || [n.key, e.title, e.description, p.title, p.description, p.reason].join(' ').toLowerCase().includes(q);
  }
  if (f.kind && n.kind !== f.kind) return false;
  const needs = e.needs || [];
  if (f.status === 'needs' && !needs.length) return false;
  if (f.status === 'decision' && !needs.some(isDecision)) return false;
  if (f.status === 'towrite' && !needs.includes('write the test')) return false;
  if ((f.status === 'current' || STATUS_NAMES.includes(f.status)) && e.status !== f.status) return false;
  if (q && ![n.key, e.text, e.test, needs.join(' '), p.text, p.test, p.reason].join(' ').toLowerCase().includes(q)) return false;
  return true;
}

export function isUndecided(n: SpecNode, f: Filters) {
  const p = proposalOf(n);
  return !!(p && !p.decision && stateOf(n) !== 'flagged' && (!filtering(f) || matches(n, f)));
}

export function tally(nodes: SpecNode[], f: Filters) {
  const t = { review: 0, replied: 0, flagged: 0, remove: 0, defect: 0, undecided: 0 };
  for (const n of nodes) {
    const s = stateOf(n);
    if (s === 'new' || s === 'changed') t.review++;
    else if (s === 'answered') t.replied++;
    else if (s === 'flagged') t.flagged++;
    if (isMarked(n)) t.remove++;
    if (n.item && n.item.status === 'open defect') t.defect++;
    if (isUndecided(n, f)) t.undecided++;
  }
  return t;
}

export function hasCardContent(g: SpecNode) {
  return !!(proposalOf(g) || isMarked(g) || stateOf(g) !== 'accepted');
}

export function diffOf(n: SpecNode) {
  const own = proposalOf(n);
  const covering = coveringGroup(n);
  const p = own || (covering ? proposalOf(covering) : null);
  return p ? { op: p.op, rejected: p.decision === 'rejected', own } : null;
}

export function isWaiting(n: SpecNode) {
  return !proposalOf(n)!.decision && stateOf(n) !== 'flagged';
}

export function queueNodes(m: Model, tab: Tab) {
  const all = m.all.filter(n => proposalOf(n) && !coveringGroup(n) && tabOf(m, n) === tab);
  return [...all.filter(isWaiting), ...all.filter(n => !isWaiting(n))];
}

export type QueueRow = { n?: SpecNode; context?: boolean; divider?: boolean };

export function queueRows(m: Model, tab: Tab) {
  const rows: QueueRow[] = [];
  let shown = new Set<string>();
  let waiting = true;
  for (const n of queueNodes(m, tab)) {
    if (waiting && !isWaiting(n)) {
      waiting = false;
      shown = new Set();
      rows.push({ divider: true });
    }
    const chain: SpecNode[] = [];
    for (let g = n.parent; g; g = g.parent) chain.unshift(g);
    for (const g of chain) {
      if (!shown.has(g.key)) {
        shown.add(g.key);
        rows.push({ n: g, context: true });
      }
    }
    shown.add(n.key);
    rows.push({ n, context: false });
  }
  return rows;
}

export function linkedFrom(m: Model, n: SpecNode) {
  const needle = `](${n.item!.id})`;
  return m.all.filter(o => o.item && o !== n && JSON.stringify([o.item.text, o.item.title, o.item.description, o.item.proposal]).includes(needle));
}

export function testsText(test?: string | string[]) {
  return ([] as string[]).concat(test || []).join(', ');
}

function groupAt(s: Spec, path: string[]) {
  let g: Item = { id: '', groups: s.groups };
  for (const id of path) g = (g.groups || []).find(x => x.id === id)!;
  return g;
}

export function findItem(s: Spec, t: Target): Item {
  if (t.kind === 'group') return groupAt(s, t.path!);
  const name = LISTS[t.kind];
  const list = name ? s[name] : groupAt(s, t.path!)[`${t.kind as 'behavior' | 'guideline'}s`];
  return (list || []).find(e => e.id === t.id)!;
}

export function proposalsInside(g: Item) {
  const out: Proposal[] = [];
  const stack = [...(g.groups || [])];
  for (const kind of KINDS) for (const e of g[`${kind}s`] || []) if (e.proposal) out.push(e.proposal);
  while (stack.length) {
    const c = stack.pop()!;
    if (c.proposal) out.push(c.proposal);
    for (const kind of KINDS) for (const e of c[`${kind}s`] || []) if (e.proposal) out.push(e.proposal);
    stack.push(...(c.groups || []));
  }
  return out;
}
