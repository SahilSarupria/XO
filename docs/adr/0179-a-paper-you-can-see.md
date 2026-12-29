# ADR 0179: A paper you can see

Date: 2026-12-29. Status: accepted (engineering).

## Context

A long letter is exactly what nobody wants to read, and an explanation as long as the letter does not help.

## Decisions

1. **A line of days** from today on (`apps/studio/src/ui/prints/Days.tsx`). Near days have more room than far ones. A full dot is a day to keep, an empty one only
   happens, and the last day to give notice has a shape of its own. A tap says what it is and how it was counted, and where the start can be changed.
2. **What there is to do as rings to tick**, then five tiles with one line each: what it costs, whether the price can change, until when, how to get out, what if
   it is late. A tile with a dashed edge is one nothing was found on.
3. **The paper itself, small, with the places lit** (`Paper.tsx`): what is for this business in one colour, what is for the others in another, what XO read nothing from
   marked too. A tap opens it at that place.
4. **Two versions joined by ribbons** (`Ribbons.tsx`): the paragraphs of both side by side, quiet where nothing changed, coloured where something did, moved ones
   crossing over. A tap on a ribbon goes to the change.
5. **On Home** only a paper with a day coming up, one an assistant handed over, or one whose start is not known.
6. **Nothing is told by colour alone**: shape, words and the order of the list say it too, for the eye and for a screen reader.

## Evidence

`apps/studio/test/ui/prints.test.tsx`. Walked to the end in Chrome at 360, 390 and 1280 pixels, dark and light.
