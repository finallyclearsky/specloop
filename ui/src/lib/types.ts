export type Message = { from: 'owner' | 'agent' | 'claude'; text: string };

export type Op = 'add' | 'update' | 'remove';

export type Proposal = {
  op: Op;
  reason?: string;
  decision?: 'accepted' | 'rejected';
  text?: string;
  title?: string;
  description?: string;
  test?: string | string[];
  kind?: string;
  id?: string;
  needs?: string[];
};

export type Item = {
  id: string;
  text?: string;
  title?: string;
  description?: string;
  test?: string | string[];
  status?: string;
  needs?: string[];
  thread?: Message[];
  proposal?: Proposal;
  behaviors?: Item[];
  guidelines?: Item[];
  groups?: Item[];
};

export type Spec = {
  principles?: Item[];
  definitions?: Item[];
  groups?: Item[];
  config?: { title?: string; testFolders?: Record<string, string> };
};

export type Kind = 'group' | 'behavior' | 'guideline' | 'definition' | 'principle';

export type Target = { kind: Kind; path?: string[]; id?: string };

export type SpecNode = {
  type: 'group' | 'entry';
  kind: Kind;
  key: string;
  item: Item | null;
  target: Target;
  title: string;
  description: string;
  depth: number;
  parent: SpecNode | null;
  children: SpecNode[];
  entries: SpecNode[];
  nodes: SpecNode[];
};

export type Filters = { comment: string; status: string; proposal: string; kind: string; q: string };

export type Tab = 'spec' | 'definitions';

export type Pane = 'tree' | 'queue';

export type Fields = { id: string; text: string; title: string; description: string };

export type Form = Fields & { key: string; choice: string | null; idEdited: boolean; error: string };

export type Model = {
  spec: Spec;
  roots: SpecNode[];
  byKey: Map<string, SpecNode>;
  all: SpecNode[];
  definitions: Map<string, string>;
};

export type Info = { root: string; name: string; title: string; file: string };

export type Side = { text: string; version: string };
