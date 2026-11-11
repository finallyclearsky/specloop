import { Fragment, type CSSProperties, type ReactNode } from 'react';
import type { Controller } from '../lib/controller';
import { COVERS, isWaiting, proposalOf, queueNodes, queueRows } from '../lib/model';
import type { Pane, SpecNode } from '../lib/types';
import { Card } from './Card';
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
    <Row n={c} pane="queue" current={open} open={open} busy={ctl.busy.has(c.key)} cardOn={false} filters={ctl.filters} />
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

export function Review({ ctl }: { ctl: Controller }) {
  const m = ctl.model;
  if (!m) return null;
  const list = queueNodes(m, ctl.tab);
  const queue = queueRows(m, ctl.tab);
  const rows = ctl.visibleRows();
  const paneProps = (name: Pane) => ({
    onFocus: () => {
      ctl.pane = name;
    },
    onClick: (e: React.MouseEvent) => ctl.paneClick(name, e),
  });
  let section = 0;
  return (
    <>
      <section className="queue" aria-labelledby="queueTitle">
        <h2 className="pane-title" id="queueTitle">
          Review queue <span className="count">{list.filter(isWaiting).length} of {list.length} undecided</span>
        </h2>
        <div className="tree" id="queue" role="tree" aria-labelledby="queueTitle" {...paneProps('queue')}>
          {!queue.length && <Empty title="No proposals." />}
          {queue.map(({ n, context, divider }) => {
            if (divider) {
              section++;
              return <div key="divider" className="divider">Decided or flagged</div>;
            }
            const key = `${section}:${context ? 'c' : 'n'}:${n!.key}`;
            return context ? <ContextRow key={key} g={n!} /> : <QueueItem key={key} ctl={ctl} n={n!} />;
          })}
        </div>
      </section>
      <h2 className="pane-title" id="treeTitle">{ctl.tab === 'definitions' ? 'Definitions' : 'Spec'}</h2>
      <div className="tree" id="tree" role="tree" aria-labelledby="treeTitle" {...paneProps('tree')}>
        {!rows.length && <Empty title="Nothing matches these filters.">Clear a filter to see more.</Empty>}
        {rows.map(n => {
          const card = !!n.item && ctl.cardShown(n);
          const open = n.type === 'group' ? ctl.isExpanded(n) : ctl.open.has(n.key);
          return (
            <Fragment key={n.key}>
              <Row n={n} pane="tree" current={n.key === ctl.current} open={open} busy={ctl.busy.has(n.key)} cardOn={card} filters={ctl.filters} />
              {card && <Detail ctl={ctl} n={n} pane="tree" />}
            </Fragment>
          );
        })}
      </div>
    </>
  );
}
