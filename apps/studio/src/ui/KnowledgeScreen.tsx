import { useState, type ReactNode } from 'react';
import { Tabs, tabPanelProps } from './kit';

/**
 * Knowledge is one place with one entry in the navigation. What XO knows (approved knowledge, disagreements, what waits for review)
 * and the records it was learned from stay two views of it, because each has its own search and showing both at once would put two
 * unlike searches on one page. The address `/knowledge/search` opens the records view.
 */
export function KnowledgeScreen(props: {
  initial: 'known' | 'business' | 'records';
  known: ReactNode;
  /** How the work runs (the business map), when the workspace's role may see it. */
  business?: ReactNode;
  records: ReactNode;
}) {
  const [tab, setTab] = useState<string>(props.initial);
  return (
    <>
      <Tabs
        label="Knowledge views"
        idBase="kn"
        current={tab}
        onSelect={setTab}
        items={[
          { id: 'known', label: 'What XO knows' },
          ...(props.business !== undefined ? [{ id: 'business', label: 'Your business' }] : []),
          { id: 'records', label: 'Records' },
        ]}
      />
      <div {...tabPanelProps('kn', tab)}>{tab === 'known' ? props.known : tab === 'business' ? props.business : props.records}</div>
    </>
  );
}
