/** What somebody typed or pasted, as it stands. A long one shows how it begins: the answer to it is what one came for. */
import { useState } from 'react';

export function Typed(props: { text: string }) {
  const [all, setAll] = useState(false);
  const long = props.text.length > 700 || props.text.split('\n').length > 9;
  if (!long) return <p>{props.text}</p>;
  return (
    <div className="chat-long" data-all={all}>
      <p>{props.text}</p>
      <button type="button" className="chat-link" aria-expanded={all} onClick={() => setAll((x) => !x)}>
        {all ? 'Show less' : 'Show all of it'}
      </button>
    </div>
  );
}
