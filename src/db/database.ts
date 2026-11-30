import Dexie, { type EntityTable } from 'dexie';
import type { Trade } from '../types/trade';

const db = new Dexie('TradeJournalDB') as Dexie & {
  trades: EntityTable<Trade, 'id'>;
};

// Index only string/date fields — never boolean fields (IndexedDB throws DataError on boolean keys)
db.version(1).stores({
  trades: '++id, dateTime, pair, session, setup, status',
});

export { db };
