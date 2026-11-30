import { Fragment, type CSSProperties, type ReactNode } from 'react';
import type { Controller } from '../lib/controller';
import { Button } from '@base-ui/react/button';
import { COVERS, filtering, isWaiting, proposalOf, queueNodes, queueRows } from '../lib/model';
import type { Pane, SpecNode } from '../lib/types';
import { Card } from './Card';
import { ItemForm } from './ItemForm';
import { ContextRow, Row } from './Row';

function Detail({ ctl, n, pane }: { ctl: Controller; n: SpecNode; pane: Pane }) {
  return (
    <div className="detail" style={{ '--depth': n.depth } as CSSProperties}>
      <Card ctl={ctl} n={n} pane={pane} />
    </div>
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

function QueueItem({ ctl, n }: { ctl: Controller; n: SpecNode }) {
  const row = (c: SpecNode, open: boolean) => (
    <Row n={c} pane="queue" current={open} open={open} busy={ctl.busy.has(c.key)} cardOn={false} filters={ctl.filters} readonly={false} />
  );
  if (n.key !== ctl.queueKey) return row(n, false);
  const whole = n.type === 'group' && COVERS[proposalOf(n)!.op];
  return (
    <>
      {row(n, true)}
      <Detail ctl={ctl} n={n} pane="queue" />
      {whole && n.nodes.map(c => (
        <Fragment key={c.key}>
          {row(c, ctl.queueInner.has(c.key))}
          {ctl.queueInner.has(c.key) && <Detail ctl={ctl} n={c} pane="queue" />}
        </Fragment>
      ))}
    </>
  );
}

export function SpecView({ ctl }: { ctl: Controller }) {
  const m = ctl.model;
  if (!m) return null;
  const rows = ctl.visibleRows();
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
  if (ctl.tab === 'queue') {
    const list = queueNodes(m, ctl.filters);
    const queue = queueRows(m, ctl.filters);
    let section = 0;
    return (
      <section className="queue" aria-labelledby="queueTitle">
        <h2 className="pane-title" id="queueTitle">
          Review queue <span className="count">{list.filter(isWaiting).length} of {list.length} undecided</span>
        </h2>
        <div className="tree" id="queue" role="tree" aria-labelledby="queueTitle" {...paneProps('queue')}>
          {!queue.length && <Empty title={filtering(ctl.filters) ? 'No proposals match.' : 'No proposals.'} />}
          {queue.map(({ n, context, divider }) => {
            if (divider) {
              section++;
              return <div key="divider" className="divider">Decided, or waiting for the agent</div>;
            }
            const key = `${section}:${context ? 'c' : 'n'}:${n!.key}`;
            return context ? <ContextRow key={key} g={n!} /> : <QueueItem key={key} ctl={ctl} n={n!} />;
          })}
        </div>
      </section>
    );
  }
  return (
    <>
      <h2 className="pane-title" id="treeTitle">
        {defs ? 'Definitions' : 'Spec'}
        {!ctl.readonly && <Button className="btn" title={defs ? 'Add a definition at the top' : 'Add a group at the top'} onClick={() => ctl.startAdd(null)}>{defs ? 'Add definition' : 'Add group'}</Button>}
      </h2>
      <div className="tree" id="tree" role="tree" aria-labelledby="treeTitle" {...paneProps('tree')}>
        {formAt < 0 && form}
        {!rows.length && !form && (filtering(ctl.filters) ? <Empty title="Nothing matches.">Clear the search or show everything.</Empty> : <Empty title="Nothing here yet." />)}
        {rows.map((n, i) => {
          const card = !!n.item && ctl.open.has(n.key);
          const open = n.type === 'group' ? ctl.isExpanded(n) : ctl.open.has(n.key);
          return (
            <Fragment key={n.key}>
              <Row n={n} pane="tree" current={n.key === ctl.current} open={open} busy={ctl.busy.has(n.key)} cardOn={card} filters={ctl.filters} readonly={ctl.readonly} />
              {card && <Detail ctl={ctl} n={n} pane="tree" />}
              {i === formAt && form}
            </Fragment>
          );
        })}
      </div>
    </>
  );
}
