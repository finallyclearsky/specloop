import { Button } from '@base-ui/react/button';
import { Dialog } from '@base-ui/react/dialog';
import { Input } from '@base-ui/react/input';
import { Tabs } from '@base-ui/react/tabs';
import { Tooltip } from '@base-ui/react/tooltip';
import { useEffect, useLayoutEffect, useSyncExternalStore } from 'react';
import { Toaster } from 'sonner';
import { Picker, type PickerItem } from './components/Picker';
import { SpecView } from './components/SpecView';
import { Controller } from './lib/controller';
import { isWaiting, plural, queueNodes } from './lib/model';
import { Definitions } from './lib/text';
import type { Tab } from './lib/types';

const ctl = new Controller();
const ANY = '*';

const SHOW: PickerItem[] = [
  { value: ANY, label: 'Everything' },
  { value: 'agent', label: 'Agent replied' },
  { value: 'owner', label: 'Waiting for agent' },
  { value: 'guideline', label: 'Guidelines' },
];

const OWNER_KEYS = ['a', 'r', 'c', 'e', 'x', 'n'];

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

function QueueCount() {
  const m = ctl.model;
  const waiting = m ? queueNodes(m, ctl.filters).filter(isWaiting).length : 0;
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
            {KEYS.filter(([combos]) => !ctl.readonly || !OWNER_KEYS.includes(combos[0][0])).map(([combos, text]) => (
              <div key={text} className="key-row">
                <dt>{combos.map((combo, i) => <span key={i}>{i > 0 && ' '}{combo.map(k => <kbd key={k}>{k}</kbd>)}</span>)}</dt>
                <dd>{text}</dd>
              </div>
            ))}
          </dl>
          <p className="hint">The arrow keys work like <kbd>h</kbd> <kbd>j</kbd> <kbd>k</kbd> <kbd>l</kbd>.{!ctl.readonly && <> In the review queue, <kbd>j</kbd> <kbd>k</kbd> move between its items, and an item moves to the bottom when you decide it or comment on it. In a form or a comment, <kbd>Enter</kbd> saves or sends and <kbd>Shift</kbd> <kbd>Enter</kbd> starts a new line.</>}</p>
          <Dialog.Close className="btn">Close</Dialog.Close>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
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
      <Definitions.Provider value={ctl.model ? ctl.model.definitions : new Map()}>
        <Tabs.Root className="app" value={ctl.tab} onValueChange={value => ctl.setTab(value as Tab)}>
            <header className="top">
              <div className="wrap bar">
                <h1>{title}</h1>
                <Tabs.List className="tabs" aria-label="Spec parts">
                  {!ctl.readonly && <Tabs.Tab className="tab" value="queue">Review queue<QueueCount /></Tabs.Tab>}
                  <Tabs.Tab className="tab" value="spec">Spec</Tabs.Tab>
                  <Tabs.Tab className="tab" value="definitions">Definitions</Tabs.Tab>
                </Tabs.List>
                <div className="tools">
                  {!ctl.readonly && (
                    <Tooltip.Root>
                      <Tooltip.Trigger
                        render={
                          <span
                            className={`live${ctl.live ? '' : ' off'}`}
                            role="status"
                            tabIndex={0}
                            aria-label={ctl.live ? 'Live' : 'Offline'}
                          />
                        }
                      />
                      <Tooltip.Portal>
                        <Tooltip.Positioner sideOffset={6}>
                          <Tooltip.Popup className="tip">
                            {ctl.live ? 'Live — following docs/spec.json as it changes' : 'Offline — lost the connection to specloop'}
                          </Tooltip.Popup>
                        </Tooltip.Positioner>
                      </Tooltip.Portal>
                    </Tooltip.Root>
                  )}
                  <Button className="btn key" title="Keyboard shortcuts ( ? )" aria-label="Keyboard shortcuts" onClick={() => ctl.setHelp(true)}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <rect x="2" y="5" width="20" height="14" rx="2" />
                      <path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 13h.01M18 13h.01M9 13h6" />
                    </svg>
                  </Button>
                </div>
              </div>
              <div className="wrap filters">
                {!ctl.readonly && <Picker label="Show" value={ctl.filters.show || ANY} items={ctl.tab === 'definitions' ? SHOW.filter(i => i.value !== 'guideline') : SHOW} onChange={value => ctl.setFilter('show', value === ANY ? '' : value)} />}
                <Input
                  id="search"
                  className="search"
                  type="search"
                  placeholder="Search text, IDs and tests"
                  title="Search. Press / to come here."
                  aria-label="Search"
                  defaultValue={ctl.filters.q}
                  onChange={e => ctl.setFilter('q', e.target.value.trim())}
                  onKeyDown={e => {
                    if (e.key !== 'Escape') return;
                    e.preventDefault();
                    e.currentTarget.blur();
                    ctl.pane = ctl.tab === 'queue' ? 'queue' : 'tree';
                    if (ctl.pane === 'queue') ctl.setQueue(ctl.queueKey, true);
                    else if (ctl.current) ctl.setCurrent(ctl.current, true);
                  }}
                />
              </div>
            </header>
            {!ctl.live && !ctl.readonly && <div className="wrap"><div className="banner bad">The connection to specloop is lost. Run `specloop ui` in the repository, then reload this page.</div></div>}
            {ctl.banner && <div className="wrap"><div className="banner bad">{ctl.banner}</div></div>}
            <main className="wrap">
              <Tabs.Panel className="panel" value="queue"><SpecView ctl={ctl} /></Tabs.Panel>
              <Tabs.Panel className="panel" value="spec"><SpecView ctl={ctl} /></Tabs.Panel>
              <Tabs.Panel className="panel" value="definitions"><SpecView ctl={ctl} /></Tabs.Panel>
            </main>
        </Tabs.Root>
        <Help />
        <Toaster position="bottom-center" theme="system" />
      </Definitions.Provider>
    </Tooltip.Provider>
  );
}
