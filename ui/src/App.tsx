import { Button } from '@base-ui/react/button';
import { Dialog } from '@base-ui/react/dialog';
import { Input } from '@base-ui/react/input';
import { Tabs } from '@base-ui/react/tabs';
import { Toast } from '@base-ui/react/toast';
import { Tooltip } from '@base-ui/react/tooltip';
import { useEffect, useLayoutEffect, useSyncExternalStore } from 'react';
import { Picker, type PickerItem } from './components/Picker';
import { SpecView } from './components/SpecView';
import { Controller, toasts } from './lib/controller';
import { coveringGroup, isWaiting, plural, proposalOf, tabOf } from './lib/model';
import { Definitions } from './lib/text';
import type { Filters, Tab } from './lib/types';

const ctl = new Controller();
const ANY = '*';

const FILTERS: { key: keyof Filters; label: string; items: PickerItem[] }[] = [
  { key: 'comment', label: 'Comments', items: [
    { value: ANY, label: 'Any comments' }, { value: 'any', label: 'Has comments' }, { value: 'agent', label: 'Agent replied' },
    { value: 'owner', label: 'Waiting for agent' },
  ] },
  { key: 'status', label: 'Status', items: [
    { value: ANY, label: 'Any status' }, { value: 'open defect', label: 'Open defect' }, { value: 'not checked', label: 'Not checked' },
    { value: 'current', label: 'Current' }, { value: 'decision', label: 'Has a decision' }, { value: 'towrite', label: 'Test to write' },
    { value: 'needs', label: 'Has needs' },
  ] },
  { key: 'proposal', label: 'Proposal', items: [
    { value: ANY, label: 'Any proposal' }, { value: 'any', label: 'Has a proposal' }, { value: 'undecided', label: 'Undecided proposal' },
    { value: 'marked-accepted', label: 'Accepted proposal' }, { value: 'marked-rejected', label: 'Rejected proposal' },
    { value: 'update', label: 'p-update' }, { value: 'remove', label: 'p-remove' }, { value: 'add', label: 'p-add' },
  ] },
  { key: 'kind', label: 'Kind', items: [
    { value: ANY, label: 'Every kind' }, { value: 'behavior', label: 'Behaviors' }, { value: 'guideline', label: 'Guidelines' },
    { value: 'principle', label: 'Principles' },
  ] },
];

const KEYS: [string[][], string][] = [
  [[['j'], ['k']], 'Next or previous row'],
  [[['l']], 'Expand the group or open the entry, then go into it'],
  [[['h']], 'Collapse the group or close the entry, then go up'],
  [[['L']], 'Expand the whole group, with every group inside it'],
  [[['H']], 'Collapse the whole group, with every group inside it'],
  [[['Enter'], ['Space']], 'Open or close the row'],
  [[['a']], 'Accept the proposal'],
  [[['r']], 'Reject the proposal'],
  [[['c']], 'Write a comment for the agent on the entry or the group'],
  [[['e']], 'Edit the entry or the group'],
  [[['x']], 'Delete the entry or the group'],
  [[['n']], 'Add an entry after the entry, or an entry or a group in or after the group'],
  [[['/']], 'Search'],
  [[['Esc']], 'Leave the form, the comment, the search or this list'],
  [[['?']], 'Show or hide this list'],
];

function waitingIn(tab: Tab) {
  const m = ctl.model;
  return m ? m.all.filter(n => proposalOf(n) && !coveringGroup(n) && tabOf(m, n) === tab && isWaiting(n)).length : 0;
}

function TabCount({ tab }: { tab: Tab }) {
  const waiting = waitingIn(tab);
  return waiting ? <span className="count" title={`${plural(waiting, 'proposal waits', 'proposals wait')} for your decision`}>{waiting}</span> : null;
}

function Help() {
  return (
    <Dialog.Root open={ctl.help} onOpenChange={open => ctl.setHelp(open)}>
      <Dialog.Portal>
        <Dialog.Backdrop className="backdrop" />
        <Dialog.Popup className="dialog">
          <Dialog.Title className="dialog-title">Keyboard shortcuts</Dialog.Title>
          <dl className="keys">
            {KEYS.map(([combos, text]) => (
              <div key={text} className="key-row">
                <dt>{combos.map((combo, i) => <span key={i}>{i > 0 && ' '}{combo.map(k => <kbd key={k}>{k}</kbd>)}</span>)}</dt>
                <dd>{text}</dd>
              </div>
            ))}
          </dl>
          <p className="hint">The arrow keys work like <kbd>h</kbd> <kbd>j</kbd> <kbd>k</kbd> <kbd>l</kbd>. Click an item in the review queue to work there: <kbd>j</kbd> <kbd>k</kbd> move between its items, and an item moves to the bottom when you decide it or comment on it. In a form or a comment, <kbd>Enter</kbd> saves or sends and <kbd>Shift</kbd> <kbd>Enter</kbd> starts a new line.</p>
          <Dialog.Close className="btn">Close</Dialog.Close>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Toasts() {
  const { toasts: list } = Toast.useToastManager();
  return (
    <Toast.Portal>
      <Toast.Viewport className="toasts">
        {list.map(toast => (
          <Toast.Root key={toast.id} toast={toast} className="toast">
            <Toast.Content className="toast-content">
              <Toast.Description />
              <Toast.Action className="toast-action" />
            </Toast.Content>
          </Toast.Root>
        ))}
      </Toast.Viewport>
    </Toast.Portal>
  );
}

function focusPending() {
  const f = ctl.focus;
  if (!f) return;
  ctl.focus = null;
  const pane = document.getElementById(f.pane);
  if (!pane) return;
  if (f.comment) {
    const box = pane.querySelector<HTMLTextAreaElement>(`.card[data-id="${CSS.escape(f.key)}"] .comment textarea`);
    if (box) box.focus();
    return;
  }
  const row = pane.querySelector<HTMLElement>(`.row[data-row="${CSS.escape(f.key)}"]`);
  if (!row) return;
  row.focus({ preventScroll: true });
  if (f.scroll) row.scrollIntoView({ block: f.scroll });
}

export function App() {
  useSyncExternalStore(ctl.subscribe, ctl.snapshot);
  useEffect(() => ctl.start(), []);
  useLayoutEffect(focusPending);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => ctl.onKey(e);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  const title = ctl.info ? `${ctl.info.title} spec` : 'Spec';
  return (
    <Tooltip.Provider delay={350}>
      <Toast.Provider toastManager={toasts}>
        <Definitions.Provider value={ctl.model ? ctl.model.definitions : new Map()}>
          <Tabs.Root className="app" value={ctl.tab} onValueChange={value => ctl.setTab(value as Tab)}>
            <header className="top">
              <div className="wrap bar">
                <h1>{title}</h1>
                <Tabs.List className="tabs" aria-label="Spec parts">
                  <Tabs.Tab className="tab" value="spec">Spec<TabCount tab="spec" /></Tabs.Tab>
                  <Tabs.Tab className="tab" value="definitions">Definitions<TabCount tab="definitions" /></Tabs.Tab>
                </Tabs.List>
                <span className={`live${ctl.live ? '' : ' off'}`} title={ctl.live ? 'This page follows docs/spec.json as it changes' : 'Lost the connection to spec'}>{ctl.live ? 'Live' : 'Offline'}</span>
                <div className="tools">
                  <Button className="btn" title="Expand every group" onClick={() => ctl.expandAll(true)}>Expand all</Button>
                  <Button className="btn" title="Collapse every group" onClick={() => ctl.expandAll(false)}>Collapse all</Button>
                  <Button className="btn key" title="Keyboard shortcuts ( ? )" aria-label="Keyboard shortcuts" onClick={() => ctl.setHelp(true)}>?</Button>
                </div>
              </div>
              <div className="wrap filters">
                {FILTERS.map(f => (
                  <Picker key={f.key} label={f.label} value={ctl.filters[f.key] || ANY} items={f.items} onChange={value => ctl.setFilter(f.key, value === ANY ? '' : value)} />
                ))}
                <Input
                  id="search"
                  className="search"
                  type="search"
                  placeholder="Search text, IDs, tests and needs"
                  title="Search. Press / to come here."
                  aria-label="Search"
                  defaultValue={ctl.filters.q}
                  onChange={e => ctl.setFilter('q', e.target.value.trim())}
                  onKeyDown={e => {
                    if (e.key !== 'Escape') return;
                    e.preventDefault();
                    e.currentTarget.blur();
                    ctl.pane = 'tree';
                    if (ctl.current) ctl.setCurrent(ctl.current, true);
                  }}
                />
              </div>
            </header>
            {!ctl.live && <div className="wrap"><div className="banner bad">The connection to specloop is lost. Run `specloop ui` in the repository, then reload this page.</div></div>}
            {ctl.banner && <div className="wrap"><div className="banner bad">{ctl.banner}</div></div>}
            <main className="wrap">
              <Tabs.Panel className="panel" value="spec"><SpecView ctl={ctl} /></Tabs.Panel>
              <Tabs.Panel className="panel" value="definitions"><SpecView ctl={ctl} /></Tabs.Panel>
            </main>
          </Tabs.Root>
          <Help />
          <Toasts />
        </Definitions.Provider>
      </Toast.Provider>
    </Tooltip.Provider>
  );
}
