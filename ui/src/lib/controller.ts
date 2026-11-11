import { Toast } from '@base-ui/react/toast';
import type { MouseEvent } from 'react';
import { getInfo, getSpec, putSpec, store, watch } from './api';
import {
  COVERS, RESOLVE, buildModel, coveringGroup, filtering, findItem, hasCardContent, hashOf, isMarked, label, matches,
  proposalOf, proposalsInside, queueNodes, stateOf, subgroups, tabOf, tabRoots, textOf,
} from './model';
import type { Filters, Info, Item, Model, Pane, Review, Spec, SpecNode, Tab, Target } from './types';

export const toasts = Toast.createToastManager();

type Focus = { pane: Pane; key: string; scroll: '' | 'nearest' | 'center'; note?: boolean };
type Saved = Partial<Filters> & { tab?: Tab; expanded?: string[]; open?: string[]; current?: string | null; queueKey?: string | null };

function clone<T>(value: T | undefined): T | null {
  return value ? JSON.parse(JSON.stringify(value)) : null;
}

export class Controller {
  info: Info | null = null;
  model: Model | null = null;
  version = '';
  banner = '';
  live = true;
  tab: Tab = 'spec';
  filters: Filters = { review: '', status: '', proposal: '', kind: '', q: '' };
  expanded = new Set<string>();
  open = new Set<string>();
  filterCollapsed = new Set<string>();
  queueInner = new Set<string>();
  current: string | null = null;
  queueKey: string | null = null;
  pane: Pane = 'tree';
  busy = new Set<string>();
  drafts = new Map<string, string>(Object.entries(store.get<Record<string, string>>('spec.drafts', {})));
  draftEpoch = 0;
  help = false;
  focus: Focus | null = null;
  private rev = 0;
  private listeners = new Set<() => void>();
  private started = false;

  constructor() {
    const saved = store.get<Saved>('spec.tree', {});
    this.tab = saved.tab || 'spec';
    for (const key of Object.keys(this.filters) as (keyof Filters)[]) this.filters[key] = saved[key] || '';
    this.expanded = new Set(saved.expanded || []);
    this.open = new Set(saved.open || []);
    this.current = saved.current || null;
    this.queueKey = saved.queueKey || null;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  snapshot = () => this.rev;

  emit() {
    this.rev++;
    for (const listener of this.listeners) listener();
  }

  start() {
    if (this.started) return;
    this.started = true;
    getInfo().then(info => {
      this.info = info;
      document.title = `${info.title} spec`;
      this.emit();
    }, () => undefined);
    this.load();
    watch(() => this.load(), live => {
      this.live = live;
      this.emit();
    });
    window.addEventListener('focus', () => this.load());
  }

  async load() {
    try {
      const side = await getSpec();
      if (side.version === this.version && this.model) return;
      this.model = buildModel(JSON.parse(side.text));
      this.version = side.version;
      this.banner = '';
    } catch {
      this.banner = this.model ? 'Could not read docs/spec.json. This page shows the last copy it read.' : 'Could not read docs/spec.json.';
    }
    this.emit();
  }

  toast(text: string, undo?: () => void) {
    const id: string = toasts.add({
      description: text,
      timeout: 6000,
      actionProps: undo ? { children: 'Undo', onClick: () => { toasts.close(id); undo(); } } : undefined,
    });
  }

  saveUi() {
    store.set('spec.tree', { tab: this.tab, ...this.filters, expanded: [...this.expanded], open: [...this.open], current: this.current, queueKey: this.queueKey });
  }

  saveDrafts() {
    store.set('spec.drafts', Object.fromEntries(this.drafts));
  }

  setDraft(key: string, value: string) {
    this.drafts.set(key, value);
    this.saveDrafts();
  }

  clearDraft(key: string) {
    this.drafts.delete(key);
    this.saveDrafts();
    this.draftEpoch++;
  }

  node(key: string | null) {
    return (key && this.model && this.model.byKey.get(key)) || null;
  }

  isExpanded(g: SpecNode) {
    return filtering(this.filters) ? !this.filterCollapsed.has(g.key) : this.expanded.has(g.key);
  }

  setExpanded(g: SpecNode, value: boolean) {
    if (filtering(this.filters)) {
      if (value) this.filterCollapsed.delete(g.key);
      else this.filterCollapsed.add(g.key);
    } else if (value) this.expanded.add(g.key);
    else this.expanded.delete(g.key);
  }

  cardShown(n: SpecNode) {
    return n.type === 'group' && hasCardContent(n) ? this.isExpanded(n) : this.open.has(n.key);
  }

  visibleRows() {
    const rows: SpecNode[] = [];
    if (!this.model || this.tab === 'diff') return rows;
    const f = this.filters;
    const on = filtering(f);
    const stack = tabRoots(this.model, this.tab).slice().reverse();
    while (stack.length) {
      const n = stack.pop()!;
      if (n.type === 'entry') {
        if (!on || matches(n, f)) rows.push(n);
        continue;
      }
      if (on && !matches(n, f) && !n.nodes.some(c => matches(c, f))) continue;
      rows.push(n);
      if (this.isExpanded(n)) for (let i = n.children.length - 1; i >= 0; i--) stack.push(n.children[i]);
    }
    return rows;
  }

  setFilter(key: keyof Filters, value: string) {
    this.filters = { ...this.filters, [key]: value };
    this.filterCollapsed.clear();
    this.saveUi();
    this.emit();
  }

  setTab(tab: Tab) {
    if (tab === this.tab) return;
    this.tab = tab;
    this.queueKey = null;
    this.current = null;
    this.saveUi();
    this.emit();
  }

  setHelp(open: boolean) {
    this.help = open;
    this.emit();
  }

  reveal(key: string) {
    const n = this.node(key);
    if (!n) return;
    this.tab = tabOf(this.model!, n);
    for (let g = n.parent; g; g = g.parent) this.setExpanded(g, true);
    if (n.type === 'entry') this.open.add(key);
    this.pane = 'tree';
    this.current = key;
    this.focus = { pane: 'tree', key, scroll: 'center' };
    this.saveUi();
    this.emit();
  }

  setCurrent(key: string, scroll: boolean) {
    this.current = key;
    this.saveUi();
    this.focus = { pane: 'tree', key, scroll: scroll ? 'nearest' : '' };
    this.emit();
  }

  setQueue(key: string | null, scroll: boolean) {
    this.queueKey = key;
    this.saveUi();
    if (key) this.focus = { pane: 'queue', key, scroll: scroll ? 'nearest' : '' };
    this.emit();
  }

  toggleQueue(key: string) {
    const n = this.node(key);
    if (!n) return;
    if (!coveringGroup(n)) {
      this.setQueue(this.queueKey === key ? null : key, false);
      return;
    }
    if (this.queueInner.has(key)) this.queueInner.delete(key);
    else this.queueInner.add(key);
    this.focus = { pane: 'queue', key, scroll: '' };
    this.emit();
  }

  moveQueue(delta: number) {
    if (!this.model) return;
    const list = queueNodes(this.model, this.tab);
    if (!list.length) return;
    let i = list.findIndex(n => n.key === this.queueKey);
    i = i < 0 ? 0 : Math.max(0, Math.min(list.length - 1, i + delta));
    this.setQueue(list[i].key, true);
  }

  settleQueue(key: string) {
    if (this.pane !== 'queue' || this.queueKey !== key) return;
    this.queueKey = null;
    this.saveUi();
    this.emit();
  }

  focusTarget(key: string) {
    if (this.pane === 'queue') {
      this.focus = { pane: 'queue', key, scroll: '' };
      this.emit();
    } else this.setCurrent(key, false);
  }

  refresh(key: string) {
    this.setCurrent(key, true);
  }

  toggle(key: string) {
    const n = this.node(key);
    if (!n) return;
    if (n.type === 'group') this.setExpanded(n, !this.isExpanded(n));
    else if (this.open.has(key)) this.open.delete(key);
    else this.open.add(key);
    this.refresh(key);
  }

  toggleCard(key: string) {
    if (this.open.has(key)) this.open.delete(key);
    else this.open.add(key);
    this.refresh(key);
  }

  move(delta: number) {
    const rows = this.visibleRows();
    if (!rows.length) return;
    let i = rows.findIndex(r => r.key === this.current);
    i = i < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, i + delta));
    this.setCurrent(rows[i].key, true);
  }

  goIn() {
    const n = this.node(this.current);
    if (!n) {
      this.move(0);
      return;
    }
    if (n.type === 'group') {
      if (this.isExpanded(n)) this.move(1);
      else {
        this.setExpanded(n, true);
        this.refresh(n.key);
      }
      return;
    }
    if (!this.open.has(n.key)) {
      this.open.add(n.key);
      this.refresh(n.key);
    }
  }

  goOut() {
    const n = this.node(this.current);
    if (!n) return;
    if (n.type === 'entry' && this.open.has(n.key)) {
      this.open.delete(n.key);
      this.refresh(n.key);
      return;
    }
    if (n.type === 'group' && this.isExpanded(n)) {
      this.setExpanded(n, false);
      this.refresh(n.key);
      return;
    }
    if (n.parent) this.setCurrent(n.parent.key, true);
  }

  setSubtree(value: boolean) {
    const n = this.node(this.current);
    if (!n) return;
    const g = n.type === 'group' ? n : n.parent!;
    for (const s of subgroups(g)) this.setExpanded(s, value);
    this.refresh(value ? n.key : g.key);
  }

  expandAll(value: boolean) {
    if (!this.model) return;
    const groups = this.model.all.filter(n => n.type === 'group');
    if (filtering(this.filters)) {
      this.filterCollapsed.clear();
      if (!value) for (const n of groups) this.filterCollapsed.add(n.key);
    } else {
      this.expanded.clear();
      if (value) for (const n of groups) this.expanded.add(n.key);
    }
    this.saveUi();
    this.emit();
  }

  private async edit(change: (spec: Spec) => void) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const side = await getSpec();
      const spec = JSON.parse(side.text) as Spec;
      change(spec);
      if (await putSpec(JSON.stringify(spec, null, 2) + '\n', side.version)) return side.text;
    }
    throw new Error('The file kept changing.');
  }

  private async restore(text: string) {
    const side = await getSpec();
    await putSpec(text, side.version);
    await this.load();
  }

  private failed(n: SpecNode) {
    this.busy.delete(n.key);
    this.emit();
    this.toast('Could not save. Check that spec still runs in the terminal.');
    return false;
  }

  private async decide(n: SpecNode, decision: 'accepted' | 'rejected' | null, text: string, note: string) {
    this.busy.add(n.key);
    this.emit();
    try {
      const before = await this.edit(spec => {
        const item = findItem(spec, n.target);
        const p = item.proposal!;
        if (decision) p.decision = decision;
        else delete p.decision;
        if (decision && n.type === 'group' && p.op === 'add') for (const inner of proposalsInside(item)) if (!inner.decision) inner.decision = decision;
        if (note) {
          const r: Review = item.review || { decision: 'open', textHash: hashOf(textOf(n)) };
          r.thread = (r.thread || []).concat({ from: 'owner', text: note });
          item.review = r;
        }
      });
      this.busy.delete(n.key);
      await this.load();
      this.toast(text, () => this.restore(before));
      return true;
    } catch {
      return this.failed(n);
    }
  }

  private post(updates: { target: Target; review: Review | null }[]) {
    return this.edit(spec => {
      for (const { target, review } of updates) {
        const found: Item = findItem(spec, target);
        if (review === null) delete found.review;
        else found.review = review;
      }
    });
  }

  private async write(n: SpecNode, next: Review, text: string) {
    const prev = { target: n.target, review: clone(n.item!.review) };
    this.busy.add(n.key);
    this.emit();
    try {
      await this.post([{ target: n.target, review: next }]);
      this.busy.delete(n.key);
      await this.load();
      this.toast(text, async () => {
        await this.post([prev]);
        await this.load();
      });
      return true;
    } catch {
      return this.failed(n);
    }
  }

  private review(n: SpecNode, decision: Review['decision'], note?: string) {
    const out: Review = { decision, textHash: hashOf(textOf(n)) };
    const thread = clone(n.item!.review && n.item!.review.thread) || [];
    if (note) thread.push({ from: 'owner', text: note });
    if (decision !== 'accepted' && thread.length) out.thread = thread;
    if (isMarked(n)) out.remove = true;
    return out;
  }

  private reviewable(key: string | null) {
    const n = this.node(key);
    return n && n.item ? n : null;
  }

  private async markProposal(key: string | null, decision: 'accepted' | 'rejected') {
    const n = this.reviewable(key);
    const p = n && proposalOf(n);
    if (!n || !p) return;
    const note = (this.drafts.get(n.key) || '').trim();
    const undo = p.decision === decision;
    const text = undo ? `Cleared the mark on p-${p.op} for ${label(n)}.` : `Marked p-${p.op} on ${label(n)} as ${decision}.`;
    if (!(await this.decide(n, undo ? null : decision, text, note))) return;
    if (note) this.clearDraft(n.key);
    if (!undo) this.settleQueue(n.key);
    this.emit();
  }

  acceptProposal(key: string | null) {
    return this.markProposal(key, 'accepted');
  }

  rejectProposal(key: string | null) {
    return this.markProposal(key, 'rejected');
  }

  async toggleRemove(key: string | null) {
    const n = this.reviewable(key);
    if (!n || proposalOf(n)) return;
    const r: Review = clone(n.item!.review) || { decision: n.type === 'group' ? 'accepted' : 'open', textHash: hashOf(textOf(n)) };
    const marking = !r.remove;
    if (marking) r.remove = true;
    else delete r.remove;
    if (await this.write(n, r, `${marking ? 'Marked' : 'Unmarked'} ${label(n)} for removal.`)) this.focusTarget(n.key);
  }

  async accept(key: string | null) {
    const n = this.reviewable(key);
    if (!n) return;
    if (proposalOf(n)) await this.acceptProposal(key);
    else if (RESOLVE[stateOf(n)]) await this.resolve(n.key);
  }

  async resolve(key: string) {
    const n = this.reviewable(key);
    if (!n) return;
    if (await this.write(n, this.review(n, 'accepted'), `Resolved ${label(n)}.`)) {
      this.clearDraft(key);
      this.settleQueue(key);
      this.emit();
    }
  }

  async sendFlag(key: string) {
    const n = this.reviewable(key);
    if (!n) return;
    const note = (this.drafts.get(key) || '').trim();
    if (!note) {
      this.toast('Write a note first. It tells Claude what to change.');
      return;
    }
    if (await this.write(n, this.review(n, 'flagged', note), `Flagged ${label(n)}.`)) {
      this.clearDraft(key);
      this.settleQueue(key);
      this.emit();
    }
  }

  openNote(key: string | null) {
    const n = this.reviewable(key);
    if (!n) return;
    if (this.pane === 'queue' && coveringGroup(n)) this.queueInner.add(n.key);
    else if (this.pane === 'queue') this.queueKey = n.key;
    else {
      if (n.type === 'group') this.setExpanded(n, true);
      this.open.add(n.key);
      this.current = n.key;
    }
    this.saveUi();
    this.focus = { pane: this.pane, key: n.key, scroll: '', note: true };
    this.emit();
  }

  act(name: string, key: string) {
    if (name === 'resolve') this.resolve(key);
    else if (name === 'flag') this.sendFlag(key);
    else if (name === 'toggleRemove') this.toggleRemove(key);
    else if (name === 'toggleCard') this.toggleCard(key);
    else if (name === 'acceptProposal') this.acceptProposal(key);
    else if (name === 'rejectProposal') this.rejectProposal(key);
  }

  paneClick(name: Pane, e: MouseEvent) {
    const target = e.target as HTMLElement;
    this.pane = name;
    const link = target.closest<HTMLElement>('a.def, a.ref');
    if (link) {
      e.preventDefault();
      this.reveal(link.dataset.def ? 'definitions.' + link.dataset.def : link.dataset.key!);
      return;
    }
    const button = target.closest<HTMLElement>('button[data-act]');
    const card = target.closest<HTMLElement>('.card');
    const row = target.closest<HTMLElement>('.row[data-row]');
    if (button) {
      this.act(button.dataset.act!, card ? card.dataset.id! : row!.dataset.row!);
      return;
    }
    if (card) {
      if (!target.closest('a, textarea, button')) this.focusTarget(card.dataset.id!);
      return;
    }
    if (row) {
      if (name === 'queue') this.toggleQueue(row.dataset.row!);
      else this.toggle(row.dataset.row!);
    }
  }

  private target() {
    return this.pane === 'queue' ? this.queueKey : this.current;
  }

  private openRow() {
    if (this.pane === 'queue') {
      if (this.queueKey) this.toggleQueue(this.queueKey);
      else this.moveQueue(0);
    } else if (this.current) this.toggle(this.current);
    else this.move(0);
  }

  onKey(e: KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const target = e.target as HTMLElement;
    if (target.closest('input, textarea, select, [role="combobox"], [role="listbox"], [role="switch"]')) return;
    if (e.key === '?') {
      e.preventDefault();
      this.setHelp(!this.help);
      return;
    }
    if (this.help || !this.model || this.tab === 'diff') return;
    if ((e.key === 'Enter' || e.key === ' ') && target.closest('button, a')) return;
    const name = !e.shiftKey ? e.key : e.key.startsWith('Arrow') ? 'Shift+' + e.key : e.key.toUpperCase();
    const queue = this.pane === 'queue';
    const keys: Record<string, () => void> = {
      j: () => (queue ? this.moveQueue(1) : this.move(1)),
      k: () => (queue ? this.moveQueue(-1) : this.move(-1)),
      l: () => !queue && this.goIn(),
      h: () => !queue && this.goOut(),
      L: () => !queue && this.setSubtree(true),
      H: () => !queue && this.setSubtree(false),
      Enter: () => this.openRow(),
      ' ': () => this.openRow(),
      a: () => this.accept(this.target()),
      r: () => this.rejectProposal(this.target()),
      f: () => this.openNote(this.target()),
      x: () => this.toggleRemove(this.target()),
      '/': () => document.getElementById('search')?.focus(),
    };
    keys.ArrowDown = keys.j;
    keys.ArrowUp = keys.k;
    keys.ArrowRight = keys.l;
    keys.ArrowLeft = keys.h;
    keys['Shift+ArrowRight'] = keys.L;
    keys['Shift+ArrowLeft'] = keys.H;
    const action = keys[name];
    if (!action) return;
    e.preventDefault();
    action();
  }
}

export const COVERING = COVERS;
