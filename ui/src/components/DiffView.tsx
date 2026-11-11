import { Switch } from '@base-ui/react/switch';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { getRevisions, getSpec, store } from '../lib/api';
import type { Controller } from '../lib/controller';
import { testsText } from '../lib/model';
import { definitionOf, diffTree, proposalOf, type DiffNode, type DiffRow, type DiffTree, type RowState } from '../lib/specDiff';
import { Definitions, DiffText, Rich } from '../lib/text';
import type { Revision, Side, Spec } from '../lib/types';
import { Chip } from './Row';
import { Picker } from './Picker';

const MARK: Record<RowState, string> = { added: '+', removed: '−', changed: '~', moved: '→', same: '' };
const STATES: RowState[] = ['added', 'removed', 'changed', 'moved'];
const TREE = 'tree';

type Options = { all: boolean; review: boolean };

function Field({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function shows(row: DiffRow, opts: Options) {
  return row.state !== 'same' || (opts.review && row.review);
}

function hotSet(diff: DiffTree, opts: Options) {
  const order: DiffNode[] = [];
  const stack = diff.top.slice().reverse();
  while (stack.length) {
    const n = stack.pop()!;
    order.push(n);
    const kids = diff.children(n);
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
  const hot = new Set<DiffNode>();
  for (let i = order.length - 1; i >= 0; i--) {
    const n = order[i];
    if (shows(diff.rows.get(n)!, opts) || diff.children(n).some(c => hot.has(c))) hot.add(n);
  }
  return hot;
}

function reviewText(n: DiffNode) {
  const r = n.item.review;
  const p = n.item.proposal;
  return [r && r.decision, r && r.remove ? 'marked for removal' : '', p && p.decision ? `p-${p.op} ${p.decision}` : '', r && r.thread && r.thread.length ? `${r.thread.length} in thread` : ''].filter(Boolean).join(' · ');
}

function ListDiff({ was, now }: { was?: string[]; now?: string[] }) {
  const a = was || [];
  const b = now || [];
  return (
    <>
      {a.filter(x => !b.includes(x)).map(x => <del key={`-${x}`} className="d-del"><Rich text={x} /></del>)}{' '}
      {b.filter(x => !a.includes(x)).map(x => <ins key={`+${x}`} className="d-ins"><Rich text={x} /></ins>)}
    </>
  );
}

function ProposalFields({ row }: { row: DiffRow }) {
  const n = row.node;
  const p = proposalOf(n);
  const was = row.was && row.state !== 'added' ? proposalOf(row.was) : undefined;
  if (JSON.stringify(p) === JSON.stringify(was)) return null;
  if (!p) return <Field name="Proposal"><del className="d-del">p-{was!.op}</del></Field>;
  const e = n.item;
  return (
    <Field name="Proposal">
      <span className={`chip p-${p.op}`}>p-{p.op}</span>
      {p.reason && <Rich text={p.reason} />}
      {'text' in p && <Field name="Text"><DiffText was={e.text} now={p.text} /></Field>}
      {'title' in p && <Field name="Title"><DiffText was={e.title} now={p.title} /></Field>}
      {'description' in p && <Field name="Description"><DiffText was={e.description} now={p.description} /></Field>}
      {'test' in p && <Field name="Test"><span className="mono"><DiffText was={testsText(e.test)} now={testsText(p.test)} inline /></span></Field>}
      {'kind' in p && <Field name="Kind"><DiffText was={n.kind} now={p.kind} inline /></Field>}
      {'id' in p && <Field name={n.type === 'group' ? 'Path' : 'ID'}><span className="mono"><DiffText was={n.type === 'group' ? n.path : e.id} now={p.id} inline /></span></Field>}
    </Field>
  );
}

function EntryFields({ row }: { row: DiffRow }) {
  const now = definitionOf(row.node);
  if (row.state === 'added') {
    return (
      <>
        {now.test && <Field name="Test"><span className="mono">{now.test}</span></Field>}
        {(now.needs || []).length > 0 && <Field name="Needs">{(now.needs || []).join(', ')}</Field>}
      </>
    );
  }
  const was = definitionOf(row.was!);
  return (
    <>
      {now.kind !== was.kind && <Field name="Kind"><DiffText was={was.kind} now={now.kind} inline /></Field>}
      {now.test !== was.test && <Field name="Test"><span className="mono"><DiffText was={was.test} now={now.test} inline /></span></Field>}
      {now.status !== was.status && <Field name="Status"><DiffText was={was.status} now={now.status} inline /></Field>}
      {JSON.stringify(now.needs || []) !== JSON.stringify(was.needs || []) && <Field name="Needs"><ListDiff was={was.needs} now={now.needs} /></Field>}
    </>
  );
}

function Fields({ row, opts }: { row: DiffRow; opts: Options }) {
  if (row.state === 'removed') return null;
  const wasThread = (row.was && row.was.item.review && row.was.item.review.thread) || [];
  const nowThread = (row.node.item.review && row.node.item.review.thread) || [];
  return (
    <dl className="fields">
      {row.state === 'moved' && <Field name="Moved"><span className="mono"><DiffText was={row.was!.path} now={row.node.path} inline /></span></Field>}
      {row.node.type === 'entry' && <EntryFields row={row} />}
      <ProposalFields row={row} />
      {opts.review && row.review && (
        <>
          <Field name="Review"><DiffText was={reviewText(row.was!)} now={reviewText(row.node)} inline /></Field>
          {nowThread.slice(wasThread.length).map((m, i) => (
            <Field key={i} name={m.from === 'claude' ? 'Claude' : 'You'}><ins className="d-ins"><Rich text={m.text} /></ins></Field>
          ))}
        </>
      )}
    </dl>
  );
}

function MainText({ row, now, was }: { row: DiffRow; now?: string; was?: string }) {
  if (row.state === 'added' || row.state === 'removed' || was === undefined) return <Rich text={now || ''} />;
  return <DiffText was={was} now={now} />;
}

function KindChips({ n }: { n: DiffNode }) {
  if (n.kind === 'guideline') return <Chip text="Guideline" cls="c-kind" tip="A guideline: a rule for how the code is built, with no test of its own" />;
  if (n.kind === 'behavior' && (n.item.needs || []).includes('write the test')) return <Chip text="No test" cls="c-test" tip="The test for this entry is not written yet" />;
  return null;
}

function Branch({ diff, n, depth, hot, opts }: { diff: DiffTree; n: DiffNode; depth: number; hot: Set<DiffNode> | null; opts: Options }) {
  if (hot && !hot.has(n)) return null;
  const row = diff.rows.get(n)!;
  const hit = shows(row, opts) ? ' hit' : '';
  const style = { '--depth': depth } as CSSProperties;
  const was = row.was && row.was.item;
  if (n.type === 'entry') {
    return (
      <div className={`e drow s-${row.state}${hit}`} style={style}>
        <span className="mark">{MARK[row.state]}</span>
        <div className="body">
          <p><KindChips n={n} /><MainText row={row} now={n.item.text} was={was && was.text} /></p>
          <Fields row={row} opts={opts} />
        </div>
        <span className="path">{n.id}</span>
      </div>
    );
  }
  return (
    <details className={`g s-${row.state}`} open>
      <summary className={`drow${hit}`} style={style}>
        <span className="mark">{MARK[row.state]}</span>
        <div className="body">
          <p className="title"><MainText row={row} now={n.item.title} was={was && was.title} /></p>
          {n.item.description && <p className="desc"><MainText row={row} now={n.item.description} was={was && was.description} /></p>}
          <Fields row={row} opts={opts} />
        </div>
        <span className="path">{n.path}</span>
      </summary>
      {diff.children(n).map(c => <Branch key={c.key + (diff.rows.get(c)!.state === 'removed' ? ':removed' : '')} diff={diff} n={c} depth={depth + 1} hot={hot} opts={opts} />)}
    </details>
  );
}

function Summary({ diff }: { diff: DiffTree }) {
  const count: Record<string, Partial<Record<RowState, number>>> = { group: {}, entry: {} };
  let review = 0;
  for (const r of diff.rows.values()) {
    count[r.node.type][r.state] = (count[r.node.type][r.state] || 0) + 1;
    if (r.review) review++;
  }
  const line = (type: string) => STATES.filter(s => count[type][s]).map(s => `${count[type][s]} ${s}`).join(', ');
  const parts = [line('entry') && `Entries: ${line('entry')}.`, line('group') && `Groups: ${line('group')}.`, review && `Review: ${review} changed.`].filter(Boolean);
  return <div className="summary">{parts.join(' ') || 'No changes.'}</div>;
}

export function DiffView({ ctl }: { ctl: Controller }) {
  const [revisions, setRevisions] = useState<Revision[]>([]);
  const [from, setFrom] = useState('HEAD');
  const [to, setTo] = useState(TREE);
  const [sides, setSides] = useState<{ from: Side; to: Side } | null>(null);
  const [error, setError] = useState('');
  const [opts, setOpts] = useState<Options>(() => ({ all: false, review: false, ...store.get<Partial<Options>>('spec.diff', {}) }));
  const box = useRef<HTMLDivElement>(null);
  const at = useRef(-1);

  useEffect(() => {
    getRevisions().then(setRevisions, () => setRevisions([]));
  }, [ctl.version]);

  useEffect(() => {
    let stale = false;
    const rev = (value: string) => (value === TREE ? '' : value);
    Promise.all([getSpec(rev(from)), getSpec(rev(to))]).then(
      ([a, b]) => {
        if (stale) return;
        setSides({ from: a, to: b });
        setError('');
      },
      () => {
        if (!stale) setError(from === 'HEAD' ? 'HEAD holds no docs/spec.json yet. Commit the spec, or pick another side.' : 'Could not read one of the two sides.');
      },
    );
    return () => {
      stale = true;
    };
  }, [from, to, ctl.version]);

  const parsed = useMemo(() => (sides ? { from: JSON.parse(sides.from.text) as Spec, to: JSON.parse(sides.to.text) as Spec } : null), [sides]);
  const diff = useMemo(() => (parsed ? diffTree(parsed.from, parsed.to) : null), [parsed]);
  const definitions = useMemo(() => new Map(((parsed && parsed.to.definitions) || []).map(d => [d.id, d.text || ''])), [parsed]);
  const hot = useMemo(() => (diff && !opts.all ? hotSet(diff, opts) : null), [diff, opts]);

  useEffect(() => {
    at.current = -1;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest('input, textarea, [role="combobox"], [role="listbox"]')) return;
      if (e.key !== 'j' && e.key !== 'k') return;
      const hits = box.current ? [...box.current.querySelectorAll('.hit')] : [];
      if (!hits.length) return;
      if (hits[at.current]) hits[at.current].classList.remove('current');
      at.current = Math.max(0, Math.min(hits.length - 1, at.current + (e.key === 'j' ? 1 : -1)));
      hits[at.current].classList.add('current');
      hits[at.current].scrollIntoView({ block: 'center' });
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [diff, opts]);

  const setOption = (key: keyof Options, value: boolean) => {
    const next = { ...opts, [key]: value };
    setOpts(next);
    store.set('spec.diff', next);
  };
  const items = revisions.map(r => ({ value: r.rev || TREE, label: r.label, detail: r.detail }));
  const hiddenReview = diff && !opts.review ? [...diff.rows.values()].filter(r => r.state === 'same' && r.review).length : 0;
  const visible = diff ? diff.top.filter(n => !hot || hot.has(n)) : [];

  return (
    <div className="diffview">
      <div className="diffbar">
        <Picker label="From" value={from} items={items} onChange={setFrom} wide />
        <span className="arrow" aria-hidden="true">→</span>
        <Picker label="To" value={to} items={items} onChange={setTo} wide />
        {diff && !error && <Summary diff={diff} />}
        <label className="toggle"><Switch.Root className="switch" checked={opts.all} onCheckedChange={v => setOption('all', v)}><Switch.Thumb className="switch-thumb" /></Switch.Root> Unchanged</label>
        <label className="toggle"><Switch.Root className="switch" checked={opts.review} onCheckedChange={v => setOption('review', v)}><Switch.Thumb className="switch-thumb" /></Switch.Root> Review</label>
      </div>
      {ctl.info && !ctl.info.git && <div className="banner">This folder is not a git repository, so there is no earlier revision to compare with.</div>}
      {error && <div className="banner bad">{error}</div>}
      {diff && !error && (
        <Definitions.Provider value={definitions}>
          <div className="diff" ref={box} onClick={e => {
            const link = (e.target as HTMLElement).closest<HTMLElement>('a.def');
            if (!link) return;
            e.preventDefault();
            ctl.reveal('definitions.' + link.dataset.def);
          }}>
            {visible.map(n => <Branch key={n.key + (diff.rows.get(n)!.state === 'removed' ? ':removed' : '')} diff={diff} n={n} depth={0} hot={hot} opts={opts} />)}
            {!visible.length && (
              <div className="empty">
                <strong>No changes.</strong>
                {hiddenReview > 0 && `${hiddenReview === 1 ? '1 review change is' : `${hiddenReview} review changes are`} hidden. Turn on Review to see them.`}
              </div>
            )}
          </div>
          <p className="hint"><kbd>j</kbd> <kbd>k</kbd> move between changes.</p>
        </Definitions.Provider>
      )}
    </div>
  );
}
