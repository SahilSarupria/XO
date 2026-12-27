/**
 * What stands beside a list while a job goes: people's own pages (ADR 0146), or each one's part of a plan (ADR 0150). Both say who the job is
 * for, and both give letters columns that are only there while these are written.
 */
import type { Plan } from '@xo/whole-job';
import { pageColumns, sightOf, type PagesSeen } from '../gather/hook.js';
import { boardColumns, sightOfBoard } from '../placings/letters.js';
import type { Where } from '../ways/service.js';
import type { Sight } from './rows.js';

type Of = Pick<Plan, 'gather' | 'board'>;
export const besideOf = async (c: Where, p: Of): Promise<(Sight & Partial<Pick<PagesSeen, 'settled'>>) | undefined> =>
  p.gather !== undefined ? sightOf(c, p.gather) : p.board !== undefined ? sightOfBoard(c, p.board) : undefined;
export const columnsBeside = async (
  c: Where,
  p: Of,
  values: readonly string[],
): Promise<{ header: string; values: Record<string, string> }[] | undefined> =>
  p.gather !== undefined ? pageColumns(c, p.gather, values) : p.board !== undefined ? boardColumns(c, p.board, values) : undefined;
