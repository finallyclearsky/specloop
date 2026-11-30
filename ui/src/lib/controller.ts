import type { MouseEvent } from 'react';
import { toast } from 'sonner';
import { embedded, getInfo, getSpec, putSpec, store, watch } from './api';
import {
  addChoices, buildModel, coveringGroup, fill, filtering, filtersFor, findItem, freeId, idProblem, insertItem, isAgent, kindOf,
  label, matches, missing, named, newItem, plural, proposalOf, proposalsInside, queueNodes, relink, removeItem, subgroups, tabOf, tabRoots,
} from './model';
import type { Fields, Filters, Form, Info, Model, Pane, Spec, SpecNode, Tab } from './types';

type Focus = { pane: Pane; key: string; scroll: '' | 'nearest' | 'center'; comment?: boolean };
type Saved = Partial<Filters> & { collapsed?: string[]; openKey?: string | null; queueKey?: string | null };

export class Controller {
  info: Info | null = null;
  model: Model | null = null;
  version = '';
  banner = '';
  live = true;
  tab: Tab = 'spec';
  filters: Filters = { show: '', q: '' };
  collapsed = new Set<string>();
  openKey: string | null = null;
  filterCollapsed = new Set<string>();
  queueInner: string | null = null;
  current: string | null = null;
  queueKey: string | null = null;
  pane: Pane = 'tree';
  busy = new Set<string>();
  drafts = new Map<string, string>(Object.entries(store.get<Record<string, string>>('spec.drafts', {})));
  draftEpoch = 0;
  help = false;
  form: Form | null = null;
  focus: Focus | null = null;
  readonly = false;
  private rev = 0;
  private listeners = new Set<() => void>();
  private started = false;
  private tabChosen = false;

  constructor() {
    const saved = store.get<Saved>('spec.tree', {});
    for (const key of Object.keys(this.filters) as (keyof Filters)[]) this.filters[key] = saved[key] || '';
    this.filters = filtersFor(this.filters, this.tab);
    this.collapsed = new Set(saved.collapsed || []);
    this.openKey = saved.openKey || null;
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
    const fixed = embedded();
    if (fixed) {
      this.readonly = true;
      if (this.tab === 'queue') this.tab = 'spec';
      this.pane = 'tree';
      this.info = { root: '', name: fixed.title, title: fixed.title, file: '' };
      this.model = buildModel(fixed.spec);
      document.title = `${fixed.title} spec`;
      this.emit();
      return;
    }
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
    if (this.readonly) return;
    try {
      const side = await getSpec();
      if (side.version === this.version && this.model) return;
      this.model = buildModel(JSON.parse(side.text));
      this.version = side.version;
      if (!this.tabChosen) {
        this.tabChosen = true;
        const hasQueue = queueNodes(this.model, { show: '', q: '' }).length > 0;
        this.tab = hasQueue ? 'queue' : 'spec';
        this.pane = hasQueue ? 'queue' : 'tree';
        this.filters = filtersFor(this.filters, this.tab);
      }
      if (this.form && !this.model.byKey.has(this.form.key)) this.form = null;
      this.banner = '';
    } catch {
      this.banner = this.model ? 'Could not read docs/spec.json. This page shows the last copy it read.' : 'Could not read docs/spec.json.';
    }
    this.emit();
  }

  toast(text: string, action?: () => void, name = 'Undo') {
    toast(text, {
      duration: 6000,
      action: action ? { label: name, onClick: action } : undefined,
    });
  }

  saveUi() {
    store.set('spec.tree', { ...this.filters, collapsed: [...this.collapsed], openKey: this.openKey, queueKey: this.queueKey });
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
    return filtering(this.filters) ? !this.filterCollapsed.has(g.key) : !this.collapsed.has(g.key);
  }

  setExpanded(g: SpecNode, value: boolean) {
    const set = filtering(this.filters) ? this.filterCollapsed : this.collapsed;
    if (value) set.delete(g.key);
    else set.add(g.key);
  }

  visibleRows() {
    const rows: SpecNode[] = [];
    if (!this.model) return rows;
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
    this.tabChosen = true;
    if (tab === this.tab) return;
    this.tab = tab;
    this.filters = filtersFor(this.filters, tab);
    this.filterCollapsed.clear();
    this.form = null;
    this.pane = tab === 'queue' ? 'queue' : 'tree';
    if (tab !== 'queue') this.current = null;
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
    this.tabChosen = true;
    this.tab = tabOf(this.model!, n);
    this.filters = filtersFor(this.filters, this.tab);
    for (let g = n.parent; g; g = g.parent) this.setExpanded(g, true);
    if (n.type === 'entry') this.openKey = key;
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
      const next = this.queueKey === key ? null : key;
      this.queueInner = null;
      this.setQueue(next, false);
      return;
    }
    this.queueInner = this.queueInner === key ? null : key;
    this.focus = { pane: 'queue', key, scroll: '' };
    this.emit();
  }

  moveQueue(delta: number) {
    if (!this.model) return;
    const list = queueNodes(this.model, this.filters);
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

  toggle(key: string, fromClick = false) {
    const n = this.node(key);
    if (!n) return;
    if (n.type === 'group') {
      const next = !this.isExpanded(n);
      this.setExpanded(n, next);
      if (!next && this.openKey && n.nodes.some(c => c.key === this.openKey)) this.openKey = null;
      if (fromClick) {
        this.current = null;
        this.saveUi();
        this.emit();
        return;
      }
    } else if (this.openKey === key) {
      this.openKey = null;
      if (fromClick) {
        this.current = null;
        this.saveUi();
        this.emit();
        return;
      }
    } else {
      this.openKey = key;
    }
    this.refresh(key);
  }

  toggleCard(key: string) {
    if (this.openKey === key) {
      this.openKey = null;
      this.current = null;
      this.saveUi();
      this.emit();
    } else {
      this.openKey = key;
      this.refresh(key);
    }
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
    if (this.openKey !== n.key) {
      this.openKey = n.key;
      this.refresh(n.key);
    }
  }

  goOut() {
    const n = this.node(this.current);
    if (!n) return;
    if (n.type === 'entry' && this.openKey === n.key) {
      this.openKey = null;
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
    const set = filtering(this.filters) ? this.filterCollapsed : this.collapsed;
    set.clear();
    if (!value) {
      for (const n of this.model.all) if (n.type === 'group') set.add(n.key);
      this.openKey = null;
      this.current = null;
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

  private undo(before: string, then?: () => void) {
    const after = this.version;
    return async () => {
      const side = await getSpec();
      if (side.version !== after || !(await putSpec(before, side.version))) {
        this.toast('Cannot undo: the spec changed after that.');
        return;
      }
      if (then) then();
      await this.load();
    };
  }

  private rekey(n: SpecNode, id: string) {
    const from = label(n);
    const to = from.replace(/[^.]+$/, id);
    const map = (key: string) => {
      if (n.type === 'entry') return key === from ? to : key;
      const mark = key.startsWith('g:') ? 'g:' : '';
      const rest = key.slice(mark.length);
      if (rest === from) return mark ? mark + to : key;
      return rest.startsWith(from + '.') ? mark + to + rest.slice(from.length) : key;
    };
    this.collapsed = new Set([...this.collapsed].map(map));
    this.openKey = this.openKey && map(this.openKey);
    this.current = this.current && map(this.current);
    this.queueKey = this.queueKey && map(this.queueKey);
    this.saveUi();
    return map(n.key);
  }

  private failed(n: SpecNode) {
    this.busy.delete(n.key);
    this.emit();
    this.toast('Could not save. Check that `specloop ui` is still running in the terminal.');
    return false;
  }

  private showCard(n: SpecNode) {
    if (this.pane === 'queue' && coveringGroup(n)) this.queueInner = n.key;
    else if (this.pane === 'queue') this.queueKey = n.key;
    else {
      this.openKey = n.key;
      this.current = n.key;
    }
    this.saveUi();
  }

  startAdd(key: string | null) {
    if (!this.model) return;
    const row = this.node(key);
    const n = row || this.node(this.tab === 'definitions' ? 'g:definitions' : 'g:guidelines')!;
    const choice = !row && this.tab === 'spec' ? 'after' : addChoices(n)[0].value;
    this.form = { key: n.key, choice, id: '', idEdited: false, text: '', title: '', description: '', error: '' };
    this.pane = 'tree';
    if (row) this.current = row.key;
    this.emit();
  }

  startEdit(key: string | null) {
    const n = this.item(key);
    if (!n) return;
    const e = n.item!;
    if (this.pane !== 'queue') {
      this.current = n.key;
      this.saveUi();
    }
    this.form = { key: n.key, choice: null, id: e.id, idEdited: true, text: e.text || '', title: e.title || (n.kind === 'definition' ? e.id : ''), description: e.description || '', error: '' };
    this.emit();
  }

  setForm(patch: Partial<Fields & { choice: string }>) {
    const f = this.form;
    const n = f && this.node(f.key);
    if (!f || !n) return;
    Object.assign(f, patch, { error: '' });
    if (f.choice !== null) {
      if ('id' in patch) f.idEdited = !!patch.id;
      if (!f.idEdited) f.id = freeId(this.model!, n, f.choice, named(kindOf(n, f.choice)) ? f.title : f.text);
    }
    this.emit();
  }

  cancelForm() {
    const f = this.form;
    if (!f) return;
    this.form = null;
    if (f.choice === null) this.focusTarget(f.key);
    else if (this.current) this.setCurrent(this.current, false);
    else this.emit();
  }

  async submitForm() {
    const f = this.form;
    const n = f && this.node(f.key);
    if (!f || !n || this.busy.has('form')) return;
    const kind = kindOf(n, f.choice);
    const d: Fields = { id: f.id.trim(), text: f.text.trim(), title: f.title.trim(), description: f.description.trim() };
    f.error = missing(kind, d) || idProblem(this.model!, n, f.choice, d.id);
    if (!f.error) this.busy.add('form');
    this.emit();
    if (f.error) return;
    try {
      if (f.choice === null) await this.saveEdit(n, d);
      else await this.saveAdd(n, f.choice, d);
    } catch {
      f.error = 'Could not save. Check that `specloop ui` is still running in the terminal.';
    }
    this.busy.delete('form');
    this.emit();
  }

  private async saveAdd(n: SpecNode, choice: string, d: Fields) {
    let key = '';
    const before = await this.edit(spec => {
      key = insertItem(spec, n, choice, newItem(kindOf(n, choice), d));
    });
    this.form = null;
    await this.load();
    const added = this.node(key);
    for (let g = added && added.parent; g; g = g.parent) this.setExpanded(g, true);
    this.setCurrent(key, true);
    this.toast(`Added ${key.replace(/^g:/, '')}.`, this.undo(before));
  }

  private async saveEdit(n: SpecNode, d: Fields) {
    const was = n.item!.id;
    const before = await this.edit(spec => {
      const item = fill(findItem(spec, n.target), n.kind, d);
      if (d.id === was) return;
      item.id = d.id;
      if (n.kind === 'definition') relink(spec, was, d.id);
    });
    this.form = null;
    const key = d.id === was ? n.key : this.rekey(n, d.id);
    await this.load();
    const now = this.node(key);
    this.toast(`Changed ${label(n)}.`, this.undo(before, () => now && d.id !== was && this.rekey(now, was)));
    this.focusTarget(key);
  }

  async remove(key: string | null, sure = false) {
    const n = this.item(key);
    if (!n || this.busy.has(n.key)) return;
    if (n.nodes.length && !sure) {
      const inside = [plural(n.entries.length, 'entry', 'entries'), plural(n.nodes.length - n.entries.length, 'group', 'groups')].filter(x => !x.startsWith('0 '));
      this.toast(`${n.title} holds ${inside.join(' and ')}.`, () => this.remove(key, true), 'Delete all');
      return;
    }
    const rows = this.visibleRows();
    const i = rows.indexOf(n);
    this.busy.add(n.key);
    this.emit();
    try {
      const before = await this.edit(spec => removeItem(spec, n.target));
      this.busy.delete(n.key);
      if (this.current === n.key || (this.current && this.model!.byKey.get(this.current) && n.nodes.includes(this.model!.byKey.get(this.current)!))) this.current = i > 0 ? rows[i - 1].key : null;
      if (this.queueKey === n.key) this.queueKey = null;
      await this.load();
      this.saveUi();
      this.toast(`Deleted ${label(n)}.`, this.undo(before));
    } catch {
      this.failed(n);
    }
  }

  private decide(n: SpecNode, decision: 'accepted' | 'rejected' | null, text: string, note: string) {
    return this.change(n, text, spec => {
      const item = findItem(spec, n.target);
      const p = item.proposal!;
      if (decision) p.decision = decision;
      else delete p.decision;
      if (decision && n.type === 'group' && p.op === 'add') for (const inner of proposalsInside(item)) if (!inner.decision) inner.decision = decision;
      if (note) item.thread = (item.thread || []).concat({ from: 'owner', text: note });
    });
  }

  private item(key: string | null) {
    const n = this.node(key);
    return n && n.item ? n : null;
  }

  private async markProposal(key: string | null, decision: 'accepted' | 'rejected') {
    const n = this.item(key);
    const p = n && proposalOf(n);
    if (!n || !p) return;
    const note = (this.drafts.get(n.key) || '').trim();
    const undo = p.decision === decision;
    const text = undo ? `Took back your decision on ${label(n)}.` : `${decision === 'accepted' ? 'Accepted' : 'Rejected'} the proposal on ${label(n)}.`;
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

  private async change(n: SpecNode, text: string, change: (spec: Spec) => void) {
    this.busy.add(n.key);
    this.emit();
    try {
      const before = await this.edit(change);
      this.busy.delete(n.key);
      await this.load();
      this.toast(text, this.undo(before));
      return true;
    } catch {
      return this.failed(n);
    }
  }

  async comment(key: string | null) {
    const n = this.item(key);
    if (!n || this.busy.has(n.key)) return;
    const text = (this.drafts.get(n.key) || '').trim();
    if (!text) {
      this.toast('Write the comment first.');
      return;
    }
    const sent = await this.change(n, `Sent. The agent reads it at its next specloop todo.`, spec => {
      const item = findItem(spec, n.target);
      item.thread = (item.thread || []).concat({ from: 'owner', text });
    });
    if (!sent) return;
    this.clearDraft(n.key);
    this.settleQueue(n.key);
    this.emit();
  }

  async closeThread(key: string | null) {
    const n = this.item(key);
    if (!n || this.busy.has(n.key)) return;
    await this.change(n, `Deleted all the comments on ${label(n)}.`, spec => {
      delete findItem(spec, n.target).thread;
    });
  }

  async deleteComment(key: string | null, index: number) {
    const n = this.item(key);
    const m = n && (n.item!.thread || [])[index];
    if (!n || !m || this.busy.has(n.key)) return;
    await this.change(n, `Deleted ${isAgent(m.from) ? "the agent's comment" : 'your comment'} on ${label(n)}.`, spec => {
      const item = findItem(spec, n.target);
      const thread = item.thread || [];
      const at = thread[index] && thread[index].from === m.from && thread[index].text === m.text ? index : thread.findIndex(x => x.from === m.from && x.text === m.text);
      if (at < 0) return;
      thread.splice(at, 1);
      if (thread.length) item.thread = thread;
      else delete item.thread;
    });
  }

  startComment(key: string | null) {
    const n = this.item(key);
    if (!n) return;
    this.showCard(n);
    if (this.form && this.form.choice === null && this.form.key === n.key) this.form = null;
    this.focus = { pane: this.pane, key: n.key, scroll: '', comment: true };
    this.emit();
  }

  act(name: string, key: string, index = 0) {
    if (this.readonly && name !== 'toggleCard') return;
    if (name === 'comment') this.comment(key);
    else if (name === 'deleteComment') this.deleteComment(key, index);
    else if (name === 'closeThread') this.closeThread(key);
    else if (name === 'toggleCard') this.toggleCard(key);
    else if (name === 'acceptProposal') this.acceptProposal(key);
    else if (name === 'rejectProposal') this.rejectProposal(key);
    else if (name === 'add') this.startAdd(key);
    else if (name === 'edit') this.startEdit(key);
    else if (name === 'delete') this.remove(key);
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
      this.act(button.dataset.act!, card ? card.dataset.id! : row!.dataset.row!, Number(button.dataset.index || 0));
      return;
    }
    if (card) {
      if (!target.closest('a, textarea, input, button')) this.focusTarget(card.dataset.id!);
      return;
    }
    if (row && !row.classList.contains('editing') && !target.closest('form, input, textarea, button, a')) {
      if (name === 'queue') this.toggleQueue(row.dataset.row!);
      else this.toggle(row.dataset.row!, true);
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
    if (this.help || !this.model) return;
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
      a: () => this.acceptProposal(this.target()),
      r: () => this.rejectProposal(this.target()),
      c: () => this.startComment(this.target()),
      x: () => this.remove(this.target()),
      n: () => !queue && this.startAdd(this.current),
      e: () => this.startEdit(this.target()),
      '/': () => document.getElementById('search')?.focus(),
    };
    keys.ArrowDown = keys.j;
    keys.ArrowUp = keys.k;
    keys.ArrowRight = keys.l;
    keys.ArrowLeft = keys.h;
    keys['Shift+ArrowRight'] = keys.L;
    keys['Shift+ArrowLeft'] = keys.H;
    const action = keys[name];
    if (!action || (this.readonly && 'arcxne'.includes(name))) return;
    e.preventDefault();
    action();
  }
}
