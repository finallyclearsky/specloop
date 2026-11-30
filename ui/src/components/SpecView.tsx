import { Button } from '@base-ui/react/button';
import { Collapsible } from '@base-ui/react/collapsible';
import { Fragment, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { Controller } from '../lib/controller';
import { COVERS, filtering, isWaiting, proposalOf, queueNodes, queueRows } from '../lib/model';
import type { Pane, SpecNode } from '../lib/types';
import { Card } from './Card';
import { ItemForm } from './ItemForm';
import { ContextRow, Row } from './Row';

type Phase = 'starting' | 'open' | 'ending';
type AnimatedEntry<T> = { key: string; item: T; phase: Phase };

function mergeEntries<T>(prev: AnimatedEntry<T>[], next: T[], getKey: (item: T) => string): AnimatedEntry<T>[] {
  const nextByKey = new Map(next.map(item => [getKey(item), item]));
  const prevPhase = new Map(prev.map(e => [e.key, e.phase]));
  const out: AnimatedEntry<T>[] = [];
  const emitted = new Set<string>();
  let ni = 0;

  const pushNext = (item: T) => {
    const key = getKey(item);
    if (emitted.has(key)) return;
    emitted.add(key);
    const old = prevPhase.get(key);
    out.push({ key, item, phase: !old || old === 'ending' ? 'starting' : old });
  };

  for (const e of prev) {
    if (!nextByKey.has(e.key)) {
      out.push({ key: e.key, item: e.item, phase: 'ending' });
      continue;
    }
    while (ni < next.length && getKey(next[ni]) !== e.key) pushNext(next[ni++]);
    if (ni < next.length) pushNext(next[ni++]);
  }
  while (ni < next.length) pushNext(next[ni++]);
  return out;
}

function useAnimatedList<T>(items: T[], getKey: (item: T) => string, resetKey: string, version: unknown): AnimatedEntry<T>[] {
  const [entries, setEntries] = useState<AnimatedEntry<T>[]>(() =>
    items.map(item => ({ key: getKey(item), item, phase: 'open' })),
  );
  const resetRef = useRef(resetKey);
  const initRef = useRef(items.length > 0);
  const sig = items.map(getKey).join('\n');

  useEffect(() => {
    const reset = resetRef.current !== resetKey || (!initRef.current && items.length > 0);
    resetRef.current = resetKey;
    if (items.length > 0) initRef.current = true;
    if (reset) {
      setEntries(items.map(item => ({ key: getKey(item), item, phase: 'open' })));
      return;
    }
    setEntries(prev => mergeEntries(prev, items, getKey));
  }, [sig, resetKey, version]);

  useEffect(() => {
    const hasStarting = entries.some(e => e.phase === 'starting');
    const hasEnding = entries.some(e => e.phase === 'ending');
    let raf1 = 0;
    let raf2 = 0;
    let timer = 0;
    if (hasStarting) {
      raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          setEntries(prev => prev.map(e => (e.phase === 'starting' ? { ...e, phase: 'open' } : e)));
        });
      });
    }
    if (hasEnding) {
      timer = window.setTimeout(() => {
        setEntries(prev => prev.filter(e => e.phase !== 'ending'));
      }, 190);
    }
    return () => {
      if (raf1) cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
      if (timer) clearTimeout(timer);
    };
  }, [entries]);

  return entries;
}

function Detail({ ctl, n, pane, open }: { ctl: Controller; n: SpecNode; pane: Pane; open: boolean }) {
  return (
    <Collapsible.Root open={open}>
      <Collapsible.Panel className="detail-panel">
        <div className="detail" style={{ '--depth': n.depth } as CSSProperties}>
          <Card ctl={ctl} n={n} pane={pane} />
        </div>
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}

function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children}
    </div>
  );
}

function EditRow({ ctl, n }: { ctl: Controller; n: SpecNode }) {
  const form = ctl.form!;
  return (
    <div className="row editing" data-row={n.key} style={{ '--depth': n.depth } as CSSProperties}>
      <span className="tw" aria-hidden="true" />
      <ItemForm ctl={ctl} form={form} n={n} />
    </div>
  );
}

function isEditing(ctl: Controller, n: SpecNode) {
  return !!ctl.form && ctl.form.choice === null && ctl.form.key === n.key;
}

function QueueItem({ ctl, n }: { ctl: Controller; n: SpecNode }) {
  const row = (c: SpecNode, open: boolean) =>
    isEditing(ctl, c) ? (
      <EditRow ctl={ctl} n={c} />
    ) : (
      <Row n={c} pane="queue" current={open} open={open} busy={ctl.busy.has(c.key)} cardOn={false} filters={ctl.filters} readonly={false} />
    );
  const open = n.key === ctl.queueKey;
  const whole = open && n.type === 'group' && COVERS[proposalOf(n)!.op];
  return (
    <>
      {row(n, open)}
      <Detail ctl={ctl} n={n} pane="queue" open={open && !isEditing(ctl, n)} />
      {whole && n.nodes.map(c => (
        <Fragment key={c.key}>
          {row(c, ctl.queueInner === c.key)}
          <Detail ctl={ctl} n={c} pane="queue" open={ctl.queueInner === c.key && !isEditing(ctl, c)} />
        </Fragment>
      ))}
    </>
  );
}

export function SpecView({ ctl }: { ctl: Controller }) {
  const m = ctl.model;
  const rows = m ? ctl.visibleRows() : [];
  const queue = m && ctl.tab === 'queue' ? queueRows(m, ctl.filters) : [];
  const resetKey = `${ctl.tab}:${ctl.filters.show}:${ctl.filters.q}`;
  const keyedQueue = (() => {
    let section = 0;
    return queue.map(entry => {
      if (entry.divider) {
        section++;
        return { key: 'divider', entry };
      }
      return { key: `${section}:${entry.context ? 'c' : 'n'}:${entry.n!.key}`, entry };
    });
  })();
  const animatedRows = useAnimatedList(rows, n => n.key, resetKey, m);
  const animatedQueue = useAnimatedList(keyedQueue, q => q.key, resetKey, m);

  if (!m) return null;
  const paneProps = (name: Pane) => ({
    onFocus: () => {
      ctl.pane = name;
    },
    onClick: (e: React.MouseEvent) => ctl.paneClick(name, e),
  });
  const defs = ctl.tab === 'definitions';
  const adding = ctl.form && ctl.form.choice !== null ? ctl.form : null;
  const anchor = adding ? ctl.node(adding.key) : null;
  const inside = anchor && anchor.type === 'group' && adding!.choice !== 'after';
  const form = adding && anchor ? (
    <div className="detail" style={{ '--depth': anchor.depth + (inside ? 1 : 0) } as CSSProperties}>
      <ItemForm ctl={ctl} form={adding} n={anchor} />
    </div>
  ) : null;
  let formAt = anchor ? rows.indexOf(anchor) : -1;
  if (formAt >= 0 && adding!.choice === 'after') while (formAt + 1 < rows.length && anchor!.nodes.includes(rows[formAt + 1])) formAt++;
  const formAfterKey = formAt >= 0 ? rows[formAt].key : null;
  if (ctl.tab === 'queue') {
    const list = queueNodes(m, ctl.filters);
    return (
      <section className="queue" aria-labelledby="queueTitle">
        <h2 className="pane-title" id="queueTitle">
          Review queue <span className="count">{list.filter(isWaiting).length} of {list.length} undecided</span>
        </h2>
        <div className="tree" id="queue" role="tree" aria-labelledby="queueTitle" {...paneProps('queue')}>
          {!animatedQueue.length && <Empty title={filtering(ctl.filters) ? 'No proposals match.' : 'No proposals.'} />}
          {animatedQueue.map(({ key, item: { entry }, phase }) => (
            <div key={key} className="row-slot" data-phase={phase}>
              <div className="row-slot-inner">
                {entry.divider ? (
                  <div className="divider">Decided, or waiting for the agent</div>
                ) : entry.context ? (
                  <ContextRow g={entry.n!} />
                ) : (
                  <QueueItem ctl={ctl} n={entry.n!} />
                )}
              </div>
            </div>
          ))}
        </div>
      </section>
    );
  }
  return (
    <>
      <h2 className="pane-title" id="treeTitle">
        {defs ? 'Definitions' : 'Spec'}
        <span className="pane-actions">
          {!defs && (
            <>
              <Button className="btn" title="Expand every group" onClick={() => ctl.expandAll(true)}>Expand all</Button>
              <Button className="btn" title="Collapse every group" onClick={() => ctl.expandAll(false)}>Collapse all</Button>
            </>
          )}
          {!ctl.readonly && <Button className="btn" title={defs ? 'Add a definition at the top' : 'Add a group at the top'} onClick={() => ctl.startAdd(null)}>{defs ? 'Add definition' : 'Add group'}</Button>}
        </span>
      </h2>
      <div className="tree" id="tree" role="tree" aria-labelledby="treeTitle" {...paneProps('tree')}>
        {formAt < 0 && form}
        {!animatedRows.length && !form && (filtering(ctl.filters) ? <Empty title="Nothing matches.">Clear the search or show everything.</Empty> : <Empty title="Nothing here yet." />)}
        {animatedRows.map(({ key, item: n, phase }) => {
          const editing = phase !== 'ending' && isEditing(ctl, n);
          const card = phase !== 'ending' && !editing && !!n.item && ctl.openKey === n.key;
          const open = n.type === 'group' ? ctl.isExpanded(n) : ctl.openKey === n.key;
          return (
            <Fragment key={key}>
              <div className="row-slot" data-phase={phase}>
                <div className="row-slot-inner">
                  {editing ? (
                    <EditRow ctl={ctl} n={n} />
                  ) : (
                    <Row n={n} pane="tree" current={n.key === ctl.current} open={open} busy={ctl.busy.has(n.key)} cardOn={card} filters={ctl.filters} readonly={ctl.readonly} />
                  )}
                  {!!n.item && <Detail ctl={ctl} n={n} pane="tree" open={card} />}
                </div>
              </div>
              {phase !== 'ending' && n.key === formAfterKey && form}
            </Fragment>
          );
        })}
      </div>
    </>
  );
}
