import type { Section } from '../sectionRoute';
import type { Tab as SettingsTab } from '../SettingsScreen';
import { Everything } from './AskCards';
import '../../styles/pictures.css';

/** ADR 0132 — everything XO does on one page, in pictures: what somebody wants first, then the way to it. */
export function ExploreScreen(props: {
  onOpen: (s: Section, tab?: SettingsTab) => void;
  onAsk: (text: string) => void;
  onFill: (text: string) => void;
}) {
  return (
    <main className="page explore">
      <h1>What do you want to do?</h1>
      <Everything {...props} heading="h2" />
    </main>
  );
}
