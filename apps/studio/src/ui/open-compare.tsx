import { createContext, useContext } from 'react';
import { Button } from './kit';

/** ADR 0124: begins comparing one workflow with how it is done today, from wherever a workflow is shown. Absent where that is not possible. */
export const OpenCompare = createContext<((workflowId: string) => void) | undefined>(undefined);
export function CompareButton(props: { workflowId: string; label: string }) {
  const open = useContext(OpenCompare);
  return open === undefined ? null : (
    <Button variant="quiet" onClick={() => open(props.workflowId)}>
      {props.label}
    </Button>
  );
}
