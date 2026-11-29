import type { Fields, Filters, Item, Kind, Model, Proposal, Spec, SpecNode, Tab, Target } from './types';

export const KINDS = ['behavior', 'guideline'] as const;
export const LISTS: Partial<Record<Kind, 'definitions' | 'principles'>> = { definition: 'definitions', principle: 'principles' };
export const COVERS: Record<string, boolean> = { add: true, remove: true };
export const OP_VERB = { update: 'change', remove: 'remove', add: 'add' };
export const STATUS_NAMES = ['open defect', 'not checked'];

function eachItem(s: Spec, visit: (item: Item) => void) {
  for (const e of [...(s.principles || []), ...(s.definitions || [])]) visit(e);
  const stack = [...(s.groups || [])];
  while (stack.length) {
    const g = stack.pop()!;
    visit(g);
    for (const kind of KINDS) for (const e of g[`${kind}s`] || []) visit(e);
    stack.push(...(g.groups || []));
  }
}

export function upgrade(s: Spec) {
  eachItem(s, item => {
    const old = item as Item & { review?: { thread?: Item['thread'] } };
    if (!old.review) return;
    if (old.review.thread && old.review.thread.length && !item.thread) item.thread = old.review.thread;
    delete old.review;
  });
  return s;
}

export function lastFrom(n: SpecNode) {
  const t = n.item && n.item.thread;
  return t && t.length ? t[t.length - 1].from : null;
}

export function isAgent(from: string | null | undefined) {
  return from === 'agent' || from === 'claude';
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

export function proposalOf(n: SpecNode): Proposal | undefined {
  return n.item ? n.item.proposal : undefined;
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
  const roots = buildTree(upgrade(spec));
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
  return !!(f.comment || f.status || f.proposal || f.kind || f.q);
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
  const last = lastFrom(n);
  if (f.comment && (f.comment === 'any' ? !last : f.comment === 'agent' ? !isAgent(last) : last !== f.comment)) return false;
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
  if (q && ![n.key, e.title, e.text, e.test, needs.join(' '), p.text, p.test, p.reason].join(' ').toLowerCase().includes(q)) return false;
  return true;
}

export function isUndecided(n: SpecNode, f: Filters) {
  const p = proposalOf(n);
  return !!(p && isWaiting(n) && (!filtering(f) || matches(n, f)));
}

export function tally(nodes: SpecNode[], f: Filters) {
  const t = { replied: 0, sent: 0, defect: 0, undecided: 0 };
  for (const n of nodes) {
    const last = lastFrom(n);
    if (isAgent(last)) t.replied++;
    else if (last === 'owner') t.sent++;
    if (n.item && n.item.status === 'open defect') t.defect++;
    if (isUndecided(n, f)) t.undecided++;
  }
  return t;
}

export function diffOf(n: SpecNode) {
  const own = proposalOf(n);
  const covering = coveringGroup(n);
  const p = own || (covering ? proposalOf(covering) : null);
  return p ? { op: p.op, rejected: p.decision === 'rejected', own } : null;
}

export function isWaiting(n: SpecNode) {
  return !proposalOf(n)!.decision && lastFrom(n) !== 'owner';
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

export type AddChoice = { value: string; label: string; kind: Kind };

export function addChoices(n: SpecNode): AddChoice[] {
  if (n.type === 'entry') return [{ value: n.kind, label: `New ${n.kind}`, kind: n.kind }];
  if (!n.item) {
    const kind: Kind = n.key === 'g:definitions' ? 'definition' : 'principle';
    const own = { value: kind, label: `New ${kind}`, kind };
    return kind === 'principle' ? [own, { value: 'after', label: 'New group at the top', kind: 'group' }] : [own];
  }
  return [
    { value: 'behavior', label: 'New behavior in this group', kind: 'behavior' },
    { value: 'guideline', label: 'New guideline in this group', kind: 'guideline' },
    { value: 'group', label: 'New group in this group', kind: 'group' },
    { value: 'after', label: 'New group after this group', kind: 'group' },
  ];
}

export function kindOf(n: SpecNode, choice: string | null): Kind {
  return choice === null ? n.kind : addChoices(n).find(c => c.value === choice)!.kind;
}

export function idProblem(m: Model, n: SpecNode, choice: string | null, id: string) {
  if (!/^[\w-]+$/.test(id)) return 'Give an ID of letters, digits and hyphens.';
  if (choice === null && id === n.item!.id) return '';
  let beside = m.all.filter(o => o.type === 'entry');
  if (kindOf(n, choice) === 'group') {
    const home = choice === 'group' ? n : n.parent;
    beside = (home ? home.children : m.roots).filter(g => g.type === 'group' && g.item);
  }
  return beside.some(o => o.item!.id === id) ? `The ID ${id} is taken.` : '';
}

export function freeId(m: Model, n: SpecNode, choice: string, text: string) {
  const base = text.replace(/\[([^\]]+)\]\([^)\s]+\)/g, '$1').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).slice(0, 5).join('-');
  if (!base) return '';
  for (let i = 1; ; i++) {
    const id = i === 1 ? base : `${base}-${i}`;
    if (!idProblem(m, n, choice, id)) return id;
  }
}

export function named(kind: Kind) {
  return kind === 'group' || kind === 'definition';
}

export function missing(kind: Kind, d: Fields) {
  if (kind === 'group') return d.title ? '' : 'Give a title.';
  if (kind === 'definition') return !d.title ? 'Give the term.' : d.text ? '' : 'Give the description.';
  return d.text ? '' : 'Give the text.';
}

export function fill(item: Item, kind: Kind, d: Fields) {
  if (kind === 'group') Object.assign(item, { title: d.title, description: d.description });
  else if (kind === 'definition') Object.assign(item, { title: d.title, text: d.text });
  else item.text = d.text;
  return item;
}

export function newItem(kind: Kind, d: Fields) {
  const item = fill({ id: d.id }, kind, d);
  if (kind === 'group') Object.assign(item, { behaviors: [], groups: [] });
  if (kind === 'behavior') Object.assign(item, { test: '', status: 'not checked', needs: ['write the test'] });
  return item;
}

export function relink(s: Spec, from: string, to: string) {
  const swap = (o: Item | Proposal) => {
    for (const field of ['text', 'title', 'description'] as const) if (typeof o[field] === 'string') o[field] = o[field]!.split(`](${from})`).join(`](${to})`);
  };
  eachItem(s, item => {
    swap(item);
    if (item.proposal) swap(item.proposal);
  });
}

function insertAfter(list: Item[], id: string, item: Item) {
  const i = list.findIndex(x => x.id === id);
  if (i < 0) throw new Error('The place is gone.');
  list.splice(i + 1, 0, item);
}

export function insertItem(s: Spec, anchor: SpecNode, choice: string, item: Item) {
  const t = anchor.target;
  if (anchor.type === 'entry') {
    const name = LISTS[t.kind];
    insertAfter((name ? s[name] : groupAt(s, t.path!)[`${t.kind as 'behavior' | 'guideline'}s`]) || [], t.id!, item);
    return `${name || t.path!.join('.')}.${item.id}`;
  }
  const path = t.path!;
  if (choice === 'after') {
    const above = anchor.item ? path.slice(0, -1) : [];
    const home = above.length ? groupAt(s, above) : s;
    const list = (home.groups ||= []);
    if (anchor.item) insertAfter(list, anchor.item.id, item);
    else list.unshift(item);
    return 'g:' + above.concat(item.id).join('.');
  }
  if (!anchor.item) {
    const name = path[0] as 'definitions' | 'principles';
    (s[name] ||= []).unshift(item);
    return `${name}.${item.id}`;
  }
  const g = groupAt(s, path);
  if (choice === 'group') {
    (g.groups ||= []).unshift(item);
    return 'g:' + path.concat(item.id).join('.');
  }
  (g[`${choice as 'behavior' | 'guideline'}s`] ||= []).unshift(item);
  return `${path.join('.')}.${item.id}`;
}

export function removeItem(s: Spec, t: Target) {
  const name = LISTS[t.kind];
  const path = t.path || [];
  let list: Item[] | undefined;
  if (name) list = s[name];
  else if (t.kind === 'group') list = (path.length > 1 ? groupAt(s, path.slice(0, -1)) : s).groups;
  else list = groupAt(s, path)[`${t.kind as 'behavior' | 'guideline'}s`];
  const id = t.kind === 'group' ? path[path.length - 1] : t.id;
  const i = (list || []).findIndex(x => x.id === id);
  if (i < 0) throw new Error('It is gone.');
  list!.splice(i, 1);
}
