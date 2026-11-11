import { testsText } from './model';
import { close } from './text';
import type { Item, Kind, Proposal, Spec } from './types';

export type DiffNode = {
  type: 'root' | 'group' | 'entry';
  kind?: Kind;
  id: string;
  key: string;
  path: string;
  item: Item;
  parent: DiffNode | null;
  children: DiffNode[];
};

export type RowState = 'added' | 'removed' | 'changed' | 'moved' | 'same';

export type DiffRow = { node: DiffNode; was?: DiffNode; state: RowState; review: boolean };

export type DiffTree = { rows: Map<DiffNode, DiffRow>; top: DiffNode[]; children: (n: DiffNode) => DiffNode[] };

function nodes(spec: Spec) {
  const list: DiffNode[] = [];
  const root: DiffNode = { type: 'root', id: '', key: '', path: '', item: { id: '' }, parent: null, children: [] };
  const attach = (parent: DiffNode, n: Omit<DiffNode, 'parent' | 'children'>) => {
    const node: DiffNode = { ...n, parent, children: [] };
    parent.children.push(node);
    return node;
  };
  for (const [name, title, kind] of [['definitions', 'Definitions', 'definition'], ['principles', 'Principles', 'principle']] as const) {
    const group = attach(root, { type: 'group', id: name, key: 'g:' + name, path: name, item: { id: name, title } });
    for (const e of spec[name] || []) attach(group, { type: 'entry', kind, id: e.id, key: `${name}.${e.id}`, path: `${name}.${e.id}`, item: e });
  }
  const stack: [Item, DiffNode, string][] = (spec.groups || []).map(g => [g, root, ''] as [Item, DiffNode, string]).reverse();
  while (stack.length) {
    const [g, parent, above] = stack.pop()!;
    const path = above ? `${above}.${g.id}` : g.id;
    const node = attach(parent, { type: 'group', id: g.id, key: 'g:' + path, path, item: g });
    for (const kind of ['behavior', 'guideline'] as const) {
      for (const e of g[`${kind}s`] || []) attach(node, { type: 'entry', kind, id: e.id, key: `${path}.${e.id}`, path: `${path}.${e.id}`, item: e });
    }
    for (const c of (g.groups || []).slice().reverse()) stack.push([c, node, path]);
  }
  const walk = root.children.slice().reverse();
  while (walk.length) {
    const n = walk.pop()!;
    list.push(n);
    for (let i = n.children.length - 1; i >= 0; i--) walk.push(n.children[i]);
  }
  return { root, list };
}

function words(n: DiffNode) {
  return n.type === 'group' ? `${n.item.title || ''}\n${n.item.description || ''}` : n.item.text || '';
}

function match(base: ReturnType<typeof nodes>, target: ReturnType<typeof nodes>) {
  const pair = new Map<DiffNode, DiffNode>();
  const taken = new Set<DiffNode>();
  const link = (t: DiffNode, b: DiffNode) => {
    pair.set(t, b);
    taken.add(b);
  };
  const baseByKey = new Map(base.list.map(n => [n.key, n]));
  for (const t of target.list) {
    const b = baseByKey.get(t.key);
    if (b) link(t, b);
  }
  const unique = (t: DiffNode, candidates: DiffNode[]) => {
    const open = candidates.filter(b => !taken.has(b) && b.type === t.type);
    return open.length === 1 ? open[0] : null;
  };
  for (const t of target.list) {
    if (pair.has(t)) continue;
    const bp = t.parent && pair.get(t.parent);
    const sibling = bp ? unique(t, bp.children.filter(b => b.id === t.id)) : null;
    if (sibling) {
      link(t, sibling);
      continue;
    }
    const sameText = unique(t, base.list.filter(b => words(b) === words(t)));
    if (sameText) {
      link(t, sameText);
      continue;
    }
    const sameId = unique(t, base.list.filter(b => b.id === t.id && close(words(b), words(t))));
    if (sameId) link(t, sameId);
  }
  return { pair, taken };
}

function same(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function definitionOf(n: DiffNode) {
  const e = n.item;
  return n.type === 'group'
    ? { title: e.title, description: e.description }
    : { kind: n.kind, text: e.text, test: testsText(e.test), status: e.status, needs: e.needs };
}

export function proposalOf(n: DiffNode): Omit<Proposal, 'decision'> | undefined {
  const p = n.item.proposal;
  if (!p) return undefined;
  const { decision: _, ...rest } = p;
  return rest;
}

function reviewOf(n: DiffNode) {
  return { review: n.item.review, decision: (n.item.proposal || {}).decision };
}

function compare(t: DiffNode, b: DiffNode | undefined, moved: boolean): { state: RowState; review: boolean } {
  if (!b) return { state: 'added', review: false };
  const changed = !same(definitionOf(b), definitionOf(t)) || !same(proposalOf(b), proposalOf(t));
  return { state: moved ? 'moved' : changed ? 'changed' : 'same', review: !same(reviewOf(b), reviewOf(t)) };
}

export function diffTree(baseSpec: Spec, targetSpec: Spec): DiffTree {
  const base = nodes(baseSpec);
  const target = nodes(targetSpec);
  const { pair, taken } = match(base, target);
  pair.set(target.root, base.root);
  const back = new Map([...pair].map(([t, b]) => [b, t]));
  const rows = new Map<DiffNode, DiffRow>();
  for (const t of target.list) {
    const b = pair.get(t);
    rows.set(t, { node: t, was: b, ...compare(t, b, !!b && (b.id !== t.id || pair.get(t.parent!) !== b.parent)) });
  }
  const removedUnder = new Map<DiffNode, DiffNode[]>();
  for (const b of base.list) {
    if (taken.has(b)) continue;
    rows.set(b, { node: b, was: b, state: 'removed', review: false });
    const host = back.get(b.parent!);
    if (!host) continue;
    if (!removedUnder.has(host)) removedUnder.set(host, []);
    removedUnder.get(host)!.push(b);
  }
  const merged = (n: DiffNode) => {
    const out = n.children.slice();
    const anchor = (s: DiffNode) => back.get(s) || s;
    for (const b of removedUnder.get(n) || []) {
      const siblings = b.parent!.children;
      const before = siblings.slice(0, siblings.indexOf(b)).reverse().find(s => out.includes(anchor(s)));
      out.splice(before ? out.indexOf(anchor(before)) + 1 : 0, 0, b);
    }
    return out;
  };
  const children = (n: DiffNode) => (rows.get(n)!.state === 'removed' ? n.children.filter(c => !taken.has(c)) : merged(n));
  return { rows, top: merged(target.root), children };
}
