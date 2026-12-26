import { createContext, useContext } from 'react';
import { Button } from './kit';

/** Opens one company's page, by name, from wherever a company is shown. Absent where there is nowhere to open it. */
export const OpenCompany = createContext<((company: string) => void) | undefined>(undefined);
export function CompanyLink(props: { company: string }) {
  const open = useContext(OpenCompany);
  return open === undefined ? null : (
    <Button variant="quiet" size="sm" onClick={() => open(props.company)}>
      Everything with {props.company}
    </Button>
  );
}
