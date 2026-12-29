# ADR 0182: A crowd you can see

Date: 2026-12-29. Status: accepted (engineering).

## Context

A table of themes with percentages has to be read, and it hides that there are people behind it.

## Decisions

1. **Everybody is a small figure** (`apps/studio/src/ui/voices/Crowd.tsx`), standing with those who spoke of the same thing. How large a crowd is says how many, without a scale.
   Beyond some hundreds one figure stands for several people, and the card says for how many.
2. **The shape says how it was meant**, and the colour says it once more: a full one that smiles, a diamond, a hollow ring, a ring with a dot. A red ring marks what must be read first.
3. **"To improve", "Liked", "Asked"** let the others step back where they stand; the crowds sort themselves by who is left.
4. **A tap on a crowd lets them speak**: their own words, with what is meant lit and the rest quiet. There is no summary to believe.
5. **What is sorted wrong is put right under the words**: how it was meant, where it belongs, answered or not.
6. **Then and now as ten people** (`Then.tsx`): how many of ten were not happy, and how many are. Months are columns to tap.
7. **An answer in the chat shows only those it is about**; everybody else is one tap away.
8. **On Home** a pile comes up when something must be read, when something is new or said more, or when an assistant handed it over.

## Evidence

`apps/studio/test/ui/voices.test.tsx`. Walked to the end in Chrome at 360, 390 and 1280 pixels, dark and light, with piles of 27, 45 and 639.
