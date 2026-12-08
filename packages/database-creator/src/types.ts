/** A table XO has already read: its header row and its rows, as cells. The caller adapts whatever read it. */
export type Cell = string | number | boolean | null;

export interface SourceTable {
  /** Where the table came from, for example a file and sheet name. Kept for provenance; becomes the table's identifier when it is safe. */
  readonly source: string;
  readonly header: readonly string[];
  readonly rows: readonly (readonly Cell[])[];
}

export type SqlType = 'INTEGER' | 'REAL' | 'TEXT';

export interface ColumnPlan {
  /** The planned SQL identifier. */
  readonly name: string;
  /** The header it came from, exactly as read. */
  readonly source: string;
  /** Its position in the source table. */
  readonly index: number;
  readonly type: SqlType;
  readonly nullable: boolean;
  /** Every value is present and different from every other. */
  readonly unique: boolean;
}

export interface TablePlan {
  readonly name: string;
  readonly source: string;
  readonly columns: readonly ColumnPlan[];
  readonly rowCount: number;
  /** A column declared PRIMARY KEY: only ever one that is unique and never empty. */
  readonly primaryKey?: string;
}

export interface DatabasePlan {
  readonly tables: readonly TablePlan[];
  /** Things the person should know that the plan could not make exact, for example a float for a decimal amount. */
  readonly notes: readonly string[];
}
