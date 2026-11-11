import { Button } from '@base-ui/react/button';
import { Dialog } from '@base-ui/react/dialog';
import { Input } from '@base-ui/react/input';
import { Tabs } from '@base-ui/react/tabs';
import { Toast } from '@base-ui/react/toast';
import { Tooltip } from '@base-ui/react/tooltip';
import { useEffect, useLayoutEffect, useSyncExternalStore } from 'react';
import { DiffView } from './components/DiffView';
import { Picker, type PickerItem } from './components/Picker';
import { Review } from './components/Review';
import { Controller, toasts } from './lib/controller';
import { coveringGroup, isWaiting, plural, proposalOf, tabOf } from './lib/model';
import { Definitions } from './lib/text';
import type { Filters, Tab } from './lib/types';

const ctl = new Controller();
const ANY = '*';

const FILTERS: { key: keyof Filters; label: string; items: PickerItem[] }[] = [
  { key: 'review', label: 'Review state', items: [
    { value: ANY, label: 'Any review state' }, { value: 'todo', label: 'To review' }, { value: 'flagged', label: 'Flagged' },
    { value: 'accepted', label: 'Accepted' }, { value: 'remove', label: 'Marked for removal' },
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
  [[['a']], 'Accept the proposal, or resolve Claude\'s reply, on an entry or a group'],
  [[['r']], 'Reject the proposal'],
  [[['f']], 'Write a note. Accept, Reject and Flag send it to Claude.'],
  [[['⌘', 'Enter']], 'Flag with the note'],
  [[['x']], 'Mark or unmark the entry or group for removal'],
  [[['/']], 'Search'],
  [[['Esc']], 'Close the note, the search or this list'],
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
          <p className="hint">The arrow keys work like <kbd>h</kbd> <kbd>j</kbd> <kbd>k</kbd> <kbd>l</kbd>. Click an item in the review queue to work there: <kbd>j</kbd> <kbd>k</kbd> move between its items, and a decided or flagged item moves to the bottom. On the Diff tab, <kbd>j</kbd> <kbd>k</kbd> move between changes.</p>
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
  if (f.note) {
    const note = pane.querySelector<HTMLTextAreaElement>(`.card[data-id="${CSS.escape(f.key)}"] textarea`);
    if (note) note.focus();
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
  const review = ctl.tab !== 'diff';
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
                  <Tabs.Tab className="tab" value="diff">Diff</Tabs.Tab>
                </Tabs.List>
                <span className={`live${ctl.live ? '' : ' off'}`} title={ctl.live ? 'This page follows docs/spec.json as it changes' : 'Lost the connection to spec'}>{ctl.live ? 'Live' : 'Offline'}</span>
                <div className="tools">
                  {review && <Button className="btn" title="Expand every group" onClick={() => ctl.expandAll(true)}>Expand all</Button>}
                  {review && <Button className="btn" title="Collapse every group" onClick={() => ctl.expandAll(false)}>Collapse all</Button>}
                  <Button className="btn key" title="Keyboard shortcuts ( ? )" aria-label="Keyboard shortcuts" onClick={() => ctl.setHelp(true)}>?</Button>
                </div>
              </div>
              {review && (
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
              )}
            </header>
            {!ctl.live && <div className="wrap"><div className="banner bad">The connection to spec is lost. Run spec again in the repository, then reload this page.</div></div>}
            {ctl.banner && <div className="wrap"><div className="banner bad">{ctl.banner}</div></div>}
            <main className="wrap">
              <Tabs.Panel className="panel" value="spec"><Review ctl={ctl} /></Tabs.Panel>
              <Tabs.Panel className="panel" value="definitions"><Review ctl={ctl} /></Tabs.Panel>
              <Tabs.Panel className="panel" value="diff"><DiffView ctl={ctl} /></Tabs.Panel>
            </main>
          </Tabs.Root>
          <Help />
          <Toasts />
        </Definitions.Provider>
      </Toast.Provider>
    </Tooltip.Provider>
  );
}
