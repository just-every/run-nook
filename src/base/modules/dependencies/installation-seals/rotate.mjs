import { installationKeyId } from '../sealing.mjs';
import { installationSeals, sealInventory } from './declaration.mjs';
import { resealedValue, verifyInstallationValue } from './envelope.mjs';
import { prepareSealedColumns, completeSealedColumn } from './registry.mjs';

const pageSize = 32;

async function* pages(db, {table, id, column}) {
 // A SQLite TEXT PRIMARY KEY can admit NULL unless declared NOT NULL.
 if (await db.prepare(`SELECT 1 AS invalid FROM "${table}" WHERE typeof("${id}") <> 'text' LIMIT 1`).first())
  throw new Error('invalid-installation-seal-row');
 // The write fence admits only TEXT envelopes; a NULL or other value has no key to rotate.
 if (await db.prepare(`SELECT 1 AS invalid FROM "${table}" WHERE typeof("${column}") <> 'text' LIMIT 1`).first())
  throw new Error('invalid-installation-seal-value');
 const select = `SELECT "${id}" AS row_id, "${column}" AS envelope FROM "${table}"`;
 const order = ` ORDER BY "${id}" COLLATE BINARY LIMIT ${pageSize}`;
 let cursor;
 while (true) {
  const query = cursor === undefined ? db.prepare(select + order) :
   db.prepare(select + ` WHERE "${id}" COLLATE BINARY > ?` + order).bind(cursor);
  const { results } = await query.all();
  if (!results.length) return;
  yield results;
  cursor = results.at(-1).row_id;
  if (results.length < pageSize) return;
 }
}

export async function rotateSealedColumns(db, declaration, config, retiredKeys = [], reservePages) {
 const stores = installationSeals(declaration.installationSeals);
 const secrets = [config.INSTALLATION_KEY, config.INSTALLATION_KEY_PREVIOUS, ...retiredKeys];
 const current = await installationKeyId(secrets[0]);
 await prepareSealedColumns(db, stores, current, await installationKeyId(secrets[1]));
 for (const store of stores) {
  if (reservePages) {
   const { n } = await db.prepare(`SELECT count(*) AS n FROM "${store.table}"`).first();
   reservePages(Math.ceil(n / pageSize));
  }
  const update = db.prepare(`UPDATE "${store.table}" SET "${store.column}"=?
    WHERE "${store.id}" COLLATE BINARY=? AND "${store.column}" COLLATE BINARY=?`);
  for await (const page of pages(db, store)) {
   const writes = [];
   for (const { row_id, envelope } of page) {
    const replacement = await resealedValue(secrets, store.domain, row_id, envelope);
    if (replacement !== envelope) writes.push(update.bind(replacement, row_id, envelope));
   }
   if (writes.length) await db.batch(writes);
  }
  // Re-read durable values, including concurrent replacements. A checkpoint
  // from a previous attempt never substitutes for authenticated current-only reads.
  for await (const page of pages(db, store)) {
   for (const { row_id, envelope } of page) await verifyInstallationValue(secrets[0], store.domain, row_id, envelope);
  }
  await completeSealedColumn(db, store, current);
 }
 return sealInventory(stores);
}
