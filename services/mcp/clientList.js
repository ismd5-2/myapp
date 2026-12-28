"use strict";

// Keep grant and bot checks bounded while preserving the query order for every owner.
async function mapClients(query, project) {
  const result = [];
  const batch = [];
  for await (const client of query.lean().cursor({ batchSize: 32 })) {
    batch.push(client);
    if (batch.length === 8) {
      result.push(...(await Promise.all(batch.map(project))));
      batch.length = 0;
    }
  }
  if (batch.length) result.push(...(await Promise.all(batch.map(project))));
  return result;
}
module.exports = { mapClients };
