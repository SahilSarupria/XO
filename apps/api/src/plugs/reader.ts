/**
 * ADR 0130 — an app's kept look-ups as a connected source: each is one document, looked up at every sync. A look-up that fails keeps the
 * document it had and says why; one that a person dropped takes its document with it.
 */
import { FolderError, type FolderItem, type SourceReader } from '@xo/connect';
import { ConnectorError } from '@xo/connectors';
import { XoError } from '@xo/errors';
import { lookUpAll, type LookedUp, type Where } from './service.js';

export function appSourceReader(c: Where, plugId: string): SourceReader {
  let got = new Map<string, LookedUp>();
  return {
    async list() {
      const at = new Date().toISOString();
      try {
        got = new Map((await lookUpAll(c, plugId)).map((x) => [x.lookUp.lookUpId, x]));
      } catch (e) {
        if (e instanceof ConnectorError || e instanceof XoError) throw new FolderError('remote_unavailable', e.message);
        throw e;
      }
      return {
        items: [...got.values()].map((x): FolderItem => ({
          key: x.lookUp.lookUpId,
          name: x.fileName,
          extension: x.extension,
          sizeBytes: x.bytes?.byteLength ?? 0,
          modifiedAt: at,
        })),
        skipped: {},
      };
    },
    async read(item) {
      const x = got.get(item.key);
      if (x?.bytes === undefined) throw new FolderError('remote_unavailable', x?.problem ?? 'this is not looked up any more');
      return x.bytes;
    },
  };
}
