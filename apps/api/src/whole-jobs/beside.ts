/**
 * What stands beside a list while a job goes: people's own pages (ADR 0146), each one's part of a plan (ADR 0150), their steps on the way to a day (ADR 0154), their page to say what counts for them (ADR 0159), or what they said they would do (ADR 0166). All say who the job is
 * for, and give letters columns that are only there while these are written.
 */
import type { Plan } from '@xo/whole-job';
import { pageColumns, sightOf, type PagesSeen } from '../gather/hook.js';
import { boardColumns, sightOfBoard } from '../placings/letters.js';
import { isRoad, roundColumns, sightOfRound } from '../roads/letters.js';
import { isMeeting, meetingColumns, sightOfMeeting } from '../meetings/letters.js';
import { isChoice, sightOfWeighing, weighingColumns } from '../choices/letters.js';
import type { Where } from '../ways/service.js';
import type { Sight } from './rows.js';

type Of = Pick<Plan, 'gather' | 'board'>;
export const besideOf = async (c: Where, p: Of): Promise<(Sight & Partial<Pick<PagesSeen, 'settled'>>) | undefined> =>
  p.gather !== undefined
    ? sightOf(c, p.gather)
    : p.board === undefined
      ? undefined
      : isRoad(p.board)
        ? sightOfRound(c, p.board)
        : isChoice(p.board)
          ? sightOfWeighing(c, p.board)
          : isMeeting(p.board)
            ? sightOfMeeting(c, p.board)
            : sightOfBoard(c, p.board);
export const columnsBeside = async (
  c: Where,
  p: Of,
  values: readonly string[],
): Promise<{ header: string; values: Record<string, string> }[] | undefined> =>
  p.gather !== undefined
    ? pageColumns(c, p.gather, values)
    : p.board === undefined
      ? undefined
      : isRoad(p.board)
        ? roundColumns(c, p.board, values)
        : isChoice(p.board)
          ? weighingColumns(c, p.board, values)
          : isMeeting(p.board)
            ? meetingColumns(c, p.board, values)
            : boardColumns(c, p.board, values);
