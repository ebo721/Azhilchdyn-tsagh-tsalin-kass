import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import test from "node:test";
import pg from "pg";

test("identity backfill and rollback preserve names, conflicting profiles and later HR edits", async () => {
  const host = url => new URL(url).hostname.replace("-pooler", "");
  if (!process.env.DATABASE_URL) throw new Error("Development DATABASE_URL is required");
  if (process.env.PRODUCTION_DATABASE_URL && host(process.env.DATABASE_URL) === host(process.env.PRODUCTION_DATABASE_URL)) {
    throw new Error("Refusing production fixture writes");
  }
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  const schema = `identity_fixture_${randomUUID().replaceAll("-", "")}`;
  try {
    await client.query("BEGIN");
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`CREATE TABLE "${schema}".employees(id int PRIMARY KEY, name text, social_insurance_profile jsonb)`);
    await client.query(`INSERT INTO "${schema}".employees VALUES
      (1,'Бат',NULL), (2,'Д.Бат',NULL), (3,'Дорж Бат',NULL),
      (4,'Бат','{"givenName":"Болд","clanName":"Тест"}'), (5,'Болд','{"clanName":"Тест","email":"fixture@example.com"}'),
      (6,'  Дорж  ',NULL)`);
    const sql = async filename => (await readFile(new URL(`../${filename}`, import.meta.url), "utf8")).replaceAll("public.", `"${schema}".`);
    const forward = await sql("20261024_employee_identity_given_name.sql");
    const rollback = await sql("20261024_employee_identity_given_name.rollback.sql");
    const rows = async () => (await client.query(`SELECT * FROM "${schema}".employees ORDER BY id`)).rows;
    await client.query(forward);
    const result = await rows();
    assert.equal(result[0].social_insurance_profile.givenName, "Бат");
    assert.equal(result[1].social_insurance_profile, null);
    assert.equal(result[2].social_insurance_profile, null);
    assert.deepEqual(result[3].social_insurance_profile, { givenName: "Болд", clanName: "Тест" });
    assert.equal(result[4].social_insurance_profile.email, "fixture@example.com");
    assert.equal(result[5].social_insurance_profile.givenName, "Дорж");
    await client.query(forward);
    assert.deepEqual(await rows(), result, "migration rerun is idempotent");
    await client.query(`UPDATE "${schema}".employees SET social_insurance_profile = social_insurance_profile || '{"givenName":"Шинэ"}' WHERE id=5`);
    await client.query(rollback);
    const restored = await rows();
    assert.equal(restored[0].social_insurance_profile.givenName, undefined);
    assert.equal(restored[0].name, "Бат");
    assert.equal(restored[4].social_insurance_profile.givenName, "Шинэ");
    assert.equal(restored[4].social_insurance_profile.email, "fixture@example.com");
    assert.equal(restored[1].social_insurance_profile, null);
    assert.deepEqual(restored[3], result[3]);
  } finally {
    await client.query("ROLLBACK");
    await client.end();
  }
});
