import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { apply } from '../index.js';
import { BACKUP_FORMAT, BACKUP_ENCRYPTED_FORMAT, BACKUP_SCHEMA_VERSION, validateBackup, isEncryptedBackup } from '../lib/backup.js';

const API = '/plugins/dsh-media-shelf/api';

const SOURCE_CONFIG = {
  embyUrl: 'http://emby.example:8096',
  embyServerType: 'jellyfin',
  jackettUrl: 'http://jackett.example:9117',
  jackettIndexers: ['tracker-b', 'tracker-a'],
  jackettSelectedIndexers: ['tracker-a'],
  jackettIndexerMeta: [
    { id: 'tracker-b', title: 'Tracker B', description: 'General MOVIES and TV series', language: 'en-US', type: 'public', categories: ['movies', 'tv'] },
    { id: 'tracker-a', title: 'Tracker A', description: 'Anime tracker', language: 'zh-CN', type: 'private', categories: ['anime'] },
  ],
  qbUrl: 'http://qb.example:8080',
  qbUsername: 'qb-user',
  qbVersion: 'v5.0.0',
  qbWebapiVersion: '2.11.0',
  qbDefaultSavePath: '/downloads',
  qnapUrl: 'https://nas.example:5001',
  qnapUsername: 'nas-user',
  mdcxUrl: 'http://mdcx.example:30892',
};

const SOURCE_SECRETS = {
  'dsh-media-shelf/emby': ' emby-key ',
  'dsh-media-shelf/jackett': ' jackett-key ',
  'dsh-media-shelf/qbittorrent': ' qb pass ',
  'dsh-media-shelf/qnap': ' nas pass ',
  'dsh-media-shelf/mdcx': ' mdcx-key ',
};

function createHost(configRef, secretsRef, options = {}) {
  let handler;
  const calls = { modify: 0, remove: 0, edit: 0 };
  const ctx = {
    logger: { warn() {}, info() {}, debug() {} },
    get(name) {
      if (name === 'credentials') {
        return {
          readRecord: async (key) => {
            if (options.failRead) throw new Error('mock read failure');
            return secretsRef.current[key] ? { kind: 'api-key', key: secretsRef.current[key] } : null;
          },
          modifyRecord: async (key, updater) => {
            calls.modify += 1;
            if (options.failModifyOn === key) throw new Error('mock modify failure');
            const record = await updater(undefined);
            secretsRef.current[key] = record.key;
          },
          deleteRecord: async (key) => {
            calls.remove += 1;
            if (options.failDelete) throw new Error('mock delete failure');
            delete secretsRef.current[key];
          },
        };
      }
      if (name === 'configEditor') {
        return {
          edit: async (_entry, updater) => {
            calls.edit += 1;
            if (options.failEdit) throw new Error('mock edit failure');
            configRef.current = await updater(configRef.current);
          },
        };
      }
      return undefined;
    },
    fiber: { entry: { id: 'dsh-media-shelf' } },
    inject(deps, callback) {
      if (deps.includes('webServer')) {
        callback({
          effect: (fn) => fn(),
          webServer: { register: (definition) => { handler = definition.handler; return () => {}; } },
        });
      }
    },
  };
  apply(ctx, configRef.current);
  return { handler, calls };
}

async function callApi(handler, { method = 'GET', path, body } = {}) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
  req.method = method;
  req.url = `${API}${path}`;
  const res = {
    statusCode: 0,
    writableEnded: false,
    setHeader() {},
    end(data) {
      this.writableEnded = true;
      this.body = data ? JSON.parse(String(data)) : null;
    },
  };
  await handler(req, res, { principal: { kind: 'owner' } });
  return { status: res.statusCode, body: res.body };
}

async function exportedBackup() {
  const host = createHost({ current: structuredClone(SOURCE_CONFIG) }, { current: structuredClone(SOURCE_SECRETS) });
  const result = await callApi(host.handler, { method: 'POST', path: '/config/export', body: {} });
  assert.equal(result.status, 200);
  return result.body.backup;
}

test('export contains every config field and credential, and round-trips strictly', async () => {
  const backup = await exportedBackup();
  assert.equal(backup.format, BACKUP_FORMAT);
  assert.equal(backup.schemaVersion, BACKUP_SCHEMA_VERSION);
  assert.match(backup.exportedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(backup.config, SOURCE_CONFIG);
  assert.deepEqual(backup.secrets, {
    emby: 'emby-key',
    jackett: 'jackett-key',
    qbittorrent: ' qb pass ',
    qnap: ' nas pass ',
    mdcx: 'mdcx-key',
  });
  assert.doesNotThrow(() => validateBackup(backup));

  const configRef = {
    current: {
      embyUrl: 'http://old-emby.example:8096',
      embyServerType: 'emby',
      jackettUrl: 'http://old-jackett.example:9117',
      jackettIndexers: ['old'],
      jackettSelectedIndexers: ['old'],
      jackettIndexerMeta: [{ id: 'old', title: 'Old', description: '', language: '', type: '', categories: ['other'] }],
      qbUrl: 'http://old-qb.example:8080',
      qbUsername: 'old-qb',
      qbVersion: 'v4',
      qbWebapiVersion: '2.0',
      qbDefaultSavePath: '/old',
      qnapUrl: 'http://old-nas.example:5000',
      qnapUsername: 'old-nas',
      mdcxUrl: 'http://old-mdcx.example:30892',
    },
  };
  const secretsRef = {
    current: {
      'dsh-media-shelf/emby': 'old-emby',
      'dsh-media-shelf/jackett': 'old-jackett',
      'dsh-media-shelf/qbittorrent': 'old-qb-password',
      'dsh-media-shelf/qnap': 'old-nas-password',
      'dsh-media-shelf/mdcx': 'old-mdcx-key',
    },
  };
  const host = createHost(configRef, secretsRef);
  const imported = await callApi(host.handler, { method: 'POST', path: '/config/import', body: { backup } });
  assert.equal(imported.status, 200);
  assert.equal(imported.body.ok, true);
  assert.deepEqual(configRef.current, SOURCE_CONFIG);
  assert.deepEqual(secretsRef.current, {
    'dsh-media-shelf/emby': 'emby-key',
    'dsh-media-shelf/jackett': 'jackett-key',
    'dsh-media-shelf/qbittorrent': ' qb pass ',
    'dsh-media-shelf/qnap': ' nas pass ',
    'dsh-media-shelf/mdcx': 'mdcx-key',
  });
  assert.equal(imported.body.status.emby.url, SOURCE_CONFIG.embyUrl);
  assert.equal(imported.body.status.emby.serverType, 'jellyfin');
  assert.equal(imported.body.status.emby.configured, true);
  assert.deepEqual(imported.body.status.jackett.selectedIndexers, ['tracker-a']);
  assert.deepEqual(imported.body.status.jackett.indexerGroups.map((group) => group.id), ['anime', 'movies', 'tv']);
  assert.equal(imported.body.status.qbittorrent.username, 'qb-user');
  assert.equal(imported.body.status.qbittorrent.version, 'v5.0.0');
  assert.equal(imported.body.status.qnap.configured, true);
  assert.equal(imported.body.status.mdcx.url, SOURCE_CONFIG.mdcxUrl);
  assert.equal(imported.body.status.mdcx.configured, true);
  const serialized = JSON.stringify(imported.body);
  for (const secret of ['emby-key', 'jackett-key', 'qb pass', 'nas pass', 'mdcx-key']) {
    assert.ok(!serialized.includes(secret), 'import response must not echo credentials');
  }

  // DSH recomposes the plugin after configEditor.edit; simulate that fresh instance.
  const reloaded = createHost(configRef, secretsRef);
  const reexported = await callApi(reloaded.handler, { method: 'POST', path: '/config/export', body: {} });
  assert.equal(reexported.status, 200);
  assert.deepEqual({ ...reexported.body.backup, exportedAt: backup.exportedAt }, backup);
});

test('missing, mismatched or inconsistent backup is rejected before any write', async () => {
  const backup = await exportedBackup();
  const cases = [];
  const missingConfig = structuredClone(backup);
  delete missingConfig.config.qnapUrl;
  cases.push(['missing config field', missingConfig]);
  const missingSecret = structuredClone(backup);
  delete missingSecret.secrets.qnap;
  cases.push(['missing secret', missingSecret]);
  const missingMdcxUrl = structuredClone(backup);
  delete missingMdcxUrl.config.mdcxUrl;
  cases.push(['missing MDCx URL', missingMdcxUrl]);
  const missingMdcxSecret = structuredClone(backup);
  delete missingMdcxSecret.secrets.mdcx;
  cases.push(['missing MDCx secret', missingMdcxSecret]);
  const wrongSchema = structuredClone(backup);
  wrongSchema.schemaVersion = BACKUP_SCHEMA_VERSION - 1;
  cases.push(['schema mismatch', wrongSchema]);
  const wrongFormat = structuredClone(backup);
  wrongFormat.format = 'other-plugin-backup';
  cases.push(['format mismatch', wrongFormat]);
  const extraConfigField = structuredClone(backup);
  extraConfigField.config.futureField = true;
  cases.push(['unexpected config field', extraConfigField]);
  const badUrl = structuredClone(backup);
  badUrl.config.embyUrl = 'not a url';
  cases.push(['invalid URL type', badUrl]);
  const missingMetaField = structuredClone(backup);
  delete missingMetaField.config.jackettIndexerMeta[0].language;
  cases.push(['incomplete indexer metadata', missingMetaField]);
  const unmatchedSelection = structuredClone(backup);
  unmatchedSelection.config.jackettSelectedIndexers = ['missing-indexer'];
  cases.push(['selection not in indexers', unmatchedSelection]);
  const nonStringSecret = structuredClone(backup);
  nonStringSecret.secrets.qbittorrent = 123;
  cases.push(['non-string secret', nonStringSecret]);
  const untrimmedApiKey = structuredClone(backup);
  untrimmedApiKey.secrets.emby = ' emby-key ';
  cases.push(['untrimmed API key secret', untrimmedApiKey]);

  for (const [label, badBackup] of cases) {
    const configRef = { current: { embyUrl: 'http://keep.example:8096', qbUsername: 'keep' } };
    const secretsRef = { current: { 'dsh-media-shelf/emby': 'keep-secret' } };
    const host = createHost(configRef, secretsRef);
    const result = await callApi(host.handler, { method: 'POST', path: '/config/import', body: { backup: badBackup } });
    assert.equal(result.status, 400, label);
    assert.equal(result.body.code, 'INVALID_BACKUP', label);
    assert.match(result.body.error, /^导入失败，未导入任何配置/, label);
    assert.deepEqual(configRef.current, { embyUrl: 'http://keep.example:8096', qbUsername: 'keep' }, label);
    assert.deepEqual(secretsRef.current, { 'dsh-media-shelf/emby': 'keep-secret' }, label);
    assert.deepEqual(host.calls, { modify: 0, remove: 0, edit: 0 }, label);
  }
});

test('credential write failure rolls back earlier credential writes and keeps config', async () => {
  const backup = await exportedBackup();
  const originalConfig = {
    embyUrl: 'http://keep.example:8096',
    jackettIndexers: ['old'],
    jackettSelectedIndexers: ['old'],
    jackettIndexerMeta: [],
  };
  const originalSecrets = {
    'dsh-media-shelf/emby': 'keep-emby',
    'dsh-media-shelf/jackett': 'keep-jackett',
    'dsh-media-shelf/qbittorrent': 'keep-qb',
    'dsh-media-shelf/qnap': ' keep-nas ',
    'dsh-media-shelf/mdcx': 'keep-mdcx',
  };
  const configRef = { current: structuredClone(originalConfig) };
  const secretsRef = { current: structuredClone(originalSecrets) };
  const host = createHost(configRef, secretsRef, { failModifyOn: 'dsh-media-shelf/qnap' });
  const result = await callApi(host.handler, { method: 'POST', path: '/config/import', body: { backup } });
  assert.equal(result.status, 500);
  assert.equal(result.body.code, 'IMPORT_FAILED');
  assert.deepEqual(configRef.current, originalConfig);
  assert.deepEqual(secretsRef.current, originalSecrets);
  assert.equal(host.calls.edit, 0);
});

test('config write failure rolls back all credential writes', async () => {
  const backup = await exportedBackup();
  const originalConfig = { embyUrl: 'http://keep.example:8096', jackettIndexers: ['old'], jackettSelectedIndexers: ['old'], jackettIndexerMeta: [] };
  const originalSecrets = {
    'dsh-media-shelf/emby': ' keep-emby ',
    'dsh-media-shelf/jackett': ' keep-jackett ',
    'dsh-media-shelf/qbittorrent': 'keep-qb',
    'dsh-media-shelf/qnap': '',
    'dsh-media-shelf/mdcx': 'keep-mdcx',
  };
  const configRef = { current: structuredClone(originalConfig) };
  const secretsRef = { current: structuredClone(originalSecrets) };
  delete secretsRef.current['dsh-media-shelf/qnap'];
  const expectedSecrets = structuredClone(secretsRef.current);
  const host = createHost(configRef, secretsRef, { failEdit: true });
  const result = await callApi(host.handler, { method: 'POST', path: '/config/import', body: { backup } });
  assert.equal(result.status, 500);
  assert.equal(result.body.code, 'IMPORT_FAILED');
  assert.deepEqual(configRef.current, originalConfig);
  assert.deepEqual(secretsRef.current, expectedSecrets);
  assert.equal(host.calls.edit, 1);
});

test('encrypted backup exports AES-256-GCM envelope, rejects wrong passphrase, and round-trips', async () => {
  const sourceHost = createHost({ current: structuredClone(SOURCE_CONFIG) }, { current: structuredClone(SOURCE_SECRETS) });
  const exported = await callApi(sourceHost.handler, { method: 'POST', path: '/config/export', body: { passphrase: 'my-strong-passphrase' } });
  assert.equal(exported.status, 200);
  assert.equal(exported.body.encrypted, true);
  const envelope = exported.body.backup;
  assert.equal(envelope.format, BACKUP_ENCRYPTED_FORMAT);
  assert.equal(isEncryptedBackup(envelope), true);
  const rawEnvelopeText = JSON.stringify(envelope);
  for (const secret of ['emby-key', 'jackett-key', 'qb pass', 'nas pass', 'mdcx-key', 'emby.example']) {
    assert.ok(!rawEnvelopeText.includes(secret), `encrypted envelope must not contain ${secret}`);
  }

  const targetConfig = { current: { embyUrl: 'http://keep.example:8096', embyServerType: 'emby' } };
  const targetSecrets = { current: { 'dsh-media-shelf/emby': 'keep-secret' } };
  const targetHost = createHost(targetConfig, targetSecrets);

  const missingPass = await callApi(targetHost.handler, { method: 'POST', path: '/config/import', body: { backup: envelope } });
  assert.equal(missingPass.status, 400);
  assert.equal(missingPass.body.code, 'PASSPHRASE_REQUIRED');
  assert.equal(targetConfig.current.embyUrl, 'http://keep.example:8096');

  const wrongPass = await callApi(targetHost.handler, { method: 'POST', path: '/config/import', body: { backup: envelope, passphrase: 'wrong-passphrase' } });
  assert.equal(wrongPass.status, 400);
  assert.equal(wrongPass.body.code, 'INVALID_PASSPHRASE');
  assert.equal(targetSecrets.current['dsh-media-shelf/emby'], 'keep-secret');

  const ok = await callApi(targetHost.handler, { method: 'POST', path: '/config/import', body: { backup: envelope, passphrase: 'my-strong-passphrase' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.imported, true);
  assert.deepEqual(targetConfig.current, SOURCE_CONFIG);
  assert.equal(targetSecrets.current['dsh-media-shelf/emby'], 'emby-key');
  assert.equal(targetSecrets.current['dsh-media-shelf/qbittorrent'], ' qb pass ');
});
