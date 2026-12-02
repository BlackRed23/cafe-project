'use strict';
/** Reuse the EXISTING NH-01..22 production Backend acceptance assertions.
 * Source is transformed only in this opt-in test adapter, never edited.
 * It refuses both the shared cafedb and the original :5004 HTTP target.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const crypto = require('node:crypto');
const dbUrl = new URL(process.env.DATABASE_URL || 'http://invalid');
assert.equal(dbUrl.hostname, '127.0.0.1');
assert.equal(dbUrl.port, '55452');
assert.equal(dbUrl.pathname, '/pur_f2_20261120');
assert.equal(process.env.PUR_F2_DB_CONFIRMED, 'YES');
assert.match(process.env.PUR_F2_RUN_ID || '', /^PUR-F2-20261120-[A-Za-z0-9-]{8,60}$/);
const sourcePath = path.resolve(__dirname, 'purchasing-nh-http.cafedb.cjs');
const original = fs.readFileSync(sourcePath, 'utf8');
let source = original;
const substitute = (before, after) => {
    assert.equal(source.split(before).length - 1, 1, `NH source changed: expected ${before}`);
    source = source.replace(before, after);
};
substitute("'D:/KLTN/cafe-project-artifacts/reports/purchasing'",
    "'D:/KLTN/cafe-project-artifacts/reports/agent/purchasing/f2'");
substitute("database: 'cafedb'", "database: 'pur_f2_20261120'");
substitute("assert.equal(process.env.PURCHASING_CAFEDB_CONFIRMED, 'YES');",
    "assert.equal(process.env.PUR_F2_DB_CONFIRMED, 'YES');");
substitute("assert.equal(uri.pathname, '/cafedb');",
    "assert.equal(uri.pathname, '/pur_f2_20261120');");
substitute("process.env.PURCHASING_DB_PORT || '55432'", "'55452'");
substitute("'http://127.0.0.1:5004/api'", "'http://127.0.0.1:5014/api'");
substitute("assert.equal(dbName,'cafedb');", "assert.equal(dbName,'pur_f2_20261120');");
assert.ok(!source.includes("pathname, '/cafedb'"));
assert.ok(!source.includes('127.0.0.1:5004/api'));
console.log('F2_REUSED_NH_SOURCE_SHA256=' + crypto.createHash('sha256').update(original).digest('hex'));
console.log('F2_NH_TARGET_DB=' + dbUrl.pathname.slice(1) + ' PORT=' + dbUrl.port + ' BACKEND=5014');
// Preserve the original file's __dirname and requires, but no original writes.
const mod = new Module(sourcePath, module);
mod.filename = sourcePath;
mod.paths = Module._nodeModulePaths(path.dirname(sourcePath));
mod._compile(source, sourcePath);
