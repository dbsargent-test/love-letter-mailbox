const assert = require("node:assert/strict");
const crypto = require("crypto");
const test = require("node:test");

process.env.JWT_SECRET = "test-only-secret-that-is-long-enough";

const {
  createToken,
  isTokenRevoked,
  revokeToken,
  sanitizeDisplayName,
  verifyDeviceKey,
  verifyUserSession,
} = require("./auth");

function requestWithToken(token, extra = {}) {
  return {
    headers: { "x-auth-token": token, ...(extra.headers || {}) },
    query: extra.query || {},
  };
}

test("diagnostics only reports installed dependencies to the configured active user", async t => {
  const { TableClient } = require("@azure/data-tables");
  const handler = require("../auth");
  const config = { STORAGE_ACCOUNT_NAME: "unit", STORAGE_ACCOUNT_KEY: "dGVzdA==",
    MAILBOX_DIAG_OWNER: "operator" };
  for (const [key, value] of Object.entries(config)) {
    const original = process.env[key];
    process.env[key] = value;
    t.after(() => { if (original === undefined) delete process.env[key]; else process.env[key] = original; });
  }
  let revoked = false;
  let mustChangePassword = false;
  let offline = false;
  t.mock.method(TableClient.prototype, "getEntity", async (partition, key) => {
    if (offline) throw new Error("private storage details");
    if (partition === "revoked" && !revoked) throw Object.assign(new Error("missing"), { statusCode: 404 });
    return { rowKey: key, mustChangePassword };
  });
  async function get(headers, action = "diagnostics") {
    const context = { log: { error() {} } };
    await handler(context, { headers, params: { action }, method: "GET" });
    assert.match(context.res.headers["Cache-Control"], /no-store/);
    return context.res;
  }
  const operator = { "x-auth-token": createToken({ username: "operator" }) };
  const ordinary = { "x-auth-token": createToken({ username: "ordinary" }) };
  assert.equal((await get(operator, "profile")).body.canViewDiagnostics, true);
  assert.equal((await get(ordinary, "profile")).body.canViewDiagnostics, false);
  const hidden = await get({});
  assert.equal(hidden.status, 404);
  assert.deepEqual(hidden.body, { error: "Not found" });
  for (const headers of [{ "x-device-key": "unit" }, { "x-auth-token": "invalid" },
    { "x-auth-token": createToken({ username: "ordinary" }) }]) {
    assert.deepEqual(await get(headers), hidden);
  }
  delete process.env.MAILBOX_DIAG_OWNER;
  assert.equal((await get(operator, "profile")).body.canViewDiagnostics, false);
  assert.deepEqual(await get(operator), hidden);
  process.env.MAILBOX_DIAG_OWNER = "operator";
  revoked = true;
  assert.deepEqual(await get(operator), hidden);
  revoked = false;
  mustChangePassword = true;
  assert.equal((await get(operator, "profile")).body.canViewDiagnostics, false);
  assert.deepEqual(await get(operator), hidden);
  mustChangePassword = false;
  const { status, body } = await get(operator);
  assert.equal(status, 200);
  assert.match(body.apiBuildSha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(body.dependencies, {
    "fast-xml-parser": require("../package-lock.json").packages["node_modules/fast-xml-parser"].version,
    sharp: require("sharp").versions.sharp, libvips: require("sharp").versions.vips,
  });
  assert.deepEqual(body.checks, { sessionStorage: "ok", imageEncoding: "ok" });
  offline = true;
  const failed = await get(operator);
  assert.equal(failed.status, 503);
  assert.deepEqual(failed.body, { error: "Service unavailable" });
});

test("revocation does not acknowledge a failed storage write", async () => {
  const store = { upsertEntity: async () => { throw new Error("storage unavailable"); } };
  await assert.rejects(revokeToken(createToken({ username: "testuser" }), store), /storage unavailable/);
});

test("a service identity cannot be used as a web session", async () => {
  assert.equal(await verifyUserSession(requestWithToken(createToken({ username: "system" }))), null);
});

test("recovery address stays unchanged until password and emailed code are verified", async t => {
  const { TableClient } = require("@azure/data-tables");
  const { EmailClient } = require("@azure/communication-email");
  const bcrypt = require("bcryptjs");
  const handler = require("../auth");
  t.mock.method(TableClient.prototype, "getEntity", async (partition) => {
    if (partition === "revoked") throw Object.assign(new Error("not found"), { statusCode: 404 });
    return { ...account };
  });
  let account = { partitionKey: "user", rowKey: "testuser", email: "old@example.invalid",
    etag: "test-version", passwordHash: await bcrypt.hash("test password", 4) };
  t.mock.method(TableClient.prototype, "updateEntity", async (entity, mode, options) => {
    assert.equal(options.etag, account.etag);
    account = mode === "Merge" ? { ...account, ...entity } : { ...entity };
  });
  t.mock.method(TableClient.prototype, "upsertEntity", async () => {});
  const mail = [];
  t.mock.method(EmailClient.prototype, "beginSend", async message => {
    mail.push(message);
    return { pollUntilDone: async () => ({ status: "Succeeded" }) };
  });
  const config = { STORAGE_ACCOUNT_NAME: "unit", STORAGE_ACCOUNT_KEY: "dGVzdA==",
    ACS_ENDPOINT: "https://unit.example.invalid", ACS_KEY: "dGVzdA==" };
  for (const [key, value] of Object.entries(config)) {
    const original = process.env[key];
    process.env[key] = value;
    t.after(() => { if (original === undefined) delete process.env[key]; else process.env[key] = original; });
  }
  const req = requestWithToken(createToken({ username: account.rowKey }));
  Object.assign(req, { method: "POST", params: { action: "update-email" },
    body: { email: "new@example.invalid" } });
  const context = { log: { error: assert.fail, warn: assert.fail } };
  await handler(context, req);
  assert.equal(context.res.status, 401);
  req.body.currentPassword = "test password";
  await handler(context, req);
  assert.equal(context.res.status, 202);
  assert.equal(account.email, "old@example.invalid");
  assert.equal(mail[0].recipients.to[0].address, req.body.email);
  req.body.confirmationCode = mail[0].content.plainText.match(/\b[a-f0-9]{32}\b/)[0];
  await handler(context, req);
  assert.equal(context.res.status, 200);
  assert.equal(account.email, req.body.email);
  assert.equal(account.recoveryVersion, 1);
  assert.equal(account.emailCodeHash, undefined);
  assert.equal(mail[1].recipients.to[0].address, "old@example.invalid");
});

test("revocation lookup fails closed except for entity not found", async () => {
  const notFoundTable = {
    getEntity: async () => {
      const error = new Error("missing");
      error.statusCode = 404;
      throw error;
    },
  };
  assert.equal(await isTokenRevoked("token", notFoundTable), false);

  const unavailableTable = {
    getEntity: async () => {
      const error = new Error("unavailable");
      error.statusCode = 503;
      throw error;
    },
  };
  await assert.rejects(() => isTokenRevoked("token", unavailableTable), /unavailable/);
});

test("session version invalidates every previously issued token", async () => {
  const token = createToken({ username: "sender", partner: "recipient", sessionVersion: 3 });
  const usersTable = {
    getEntity: async () => ({
      rowKey: "sender",
      partner: "recipient",
      mustChangePassword: false,
      sessionVersion: 4,
    }),
  };
  const revokedTable = {
    getEntity: async () => {
      const error = new Error("missing");
      error.statusCode = 404;
      throw error;
    },
  };

  assert.equal(
    await verifyUserSession(requestWithToken(token), usersTable, revokedTable),
    null
  );
});

test("valid session returns current user state", async () => {
  const token = createToken({ username: "sender", partner: "old", sessionVersion: 2 });
  const usersTable = {
    getEntity: async () => ({
      rowKey: "sender",
      partner: "recipient",
      mustChangePassword: true,
      sessionVersion: 2,
    }),
  };
  const revokedTable = {
    getEntity: async () => {
      const error = new Error("missing");
      error.statusCode = 404;
      throw error;
    },
  };

  const user = await verifyUserSession(requestWithToken(token), usersTable, revokedTable);
  assert.equal(user.username, "sender");
  assert.equal(user.partner, "recipient");
  assert.equal(user.mustChangePw, true);
});

test("device authentication ignores query-string credentials", async () => {
  const rawKey = "device-secret";
  const expectedHash = crypto.createHash("sha256").update(rawKey).digest("hex");
  const table = {
    getEntity: async (partitionKey, rowKey) => {
      assert.equal(partitionKey, "devicekey");
      assert.equal(rowKey, expectedHash);
      return { mailbox: "recipient", timeZone: "UTC" };
    },
  };

  assert.equal(
    await verifyDeviceKey({ headers: {}, query: { deviceKey: rawKey } }, table),
    null
  );
  const device = await verifyDeviceKey(
    { headers: { "x-device-key": rawKey }, query: {} },
    table
  );
  assert.equal(device.mailbox, "recipient");
});

test("display name sanitization removes HTML metacharacters without reintroducing tags", () => {
  assert.equal(sanitizeDisplayName(" Doug  Sargent "), "Doug Sargent");
  assert.equal(
    sanitizeDisplayName("<scrip<script>alert(1)</script>t>Doug</script>"),
    "scripscriptalert(1)/scripttDou"
  );
  assert.equal(sanitizeDisplayName("A&B \"Doug\" `test`"), "AB Doug test");
});
