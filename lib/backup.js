/** Strict, all-or-nothing validation and optional AES-256-GCM encryption for dsh-media-shelf backups. */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { ShelfError, normalizeBaseUrl } from './http.js';
import { isValidIndexerId } from './jackett.js';
import { normalizeIndexerMetadata } from './indexer-categories.js';

export const BACKUP_FORMAT = 'dsh-media-shelf-backup';
export const BACKUP_ENCRYPTED_FORMAT = 'dsh-media-shelf-backup-encrypted';
export const BACKUP_SCHEMA_VERSION = 3;

export const BACKUP_CONFIG_KEYS = Object.freeze([
  'embyUrl',
  'embyServerType',
  'jackettUrl',
  'jackettIndexers',
  'jackettSelectedIndexers',
  'jackettIndexerMeta',
  'qbUrl',
  'qbUsername',
  'qbVersion',
  'qbWebapiVersion',
  'qbDefaultSavePath',
  'qnapUrl',
  'qnapUsername',
  'mdcxUrl',
]);

export const BACKUP_SECRET_KEYS = Object.freeze(['emby', 'jackett', 'qbittorrent', 'qnap', 'mdcx']);

const TOP_LEVEL_KEYS = ['format', 'schemaVersion', 'pluginVersion', 'exportedAt', 'config', 'secrets'];
const ENCRYPTED_TOP_LEVEL_KEYS = ['format', 'schemaVersion', 'kdf', 'cipher', 'salt', 'iv', 'tag', 'ciphertext'];
const META_KEYS = ['id', 'title', 'description', 'language', 'type', 'categories'];
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const MAX_INDEXERS = 200;
const MAX_URL_LENGTH = 2048;
const MAX_SECRET_LENGTH = 16384;
const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1 };

function invalid(message) {
  return new ShelfError(`导入失败，未导入任何配置：${message}`, 'INVALID_BACKUP', 400);
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertExactKeys(value, expected, label) {
  const actual = Object.keys(value);
  const missing = expected.filter((key) => !Object.prototype.hasOwnProperty.call(value, key));
  const extra = actual.filter((key) => !expected.includes(key));
  if (missing.length === 0 && extra.length === 0) return;
  const parts = [];
  if (missing.length > 0) parts.push(`缺少字段 ${missing.join('、')}`);
  if (extra.length > 0) parts.push(`包含无法识别的字段 ${extra.map((key) => key.slice(0, 40)).join('、')}`);
  throw invalid(`${label}${parts.join('；')}`);
}

function validateUrl(value, label) {
  if (typeof value !== 'string') throw invalid(`${label} 缺失或不是字符串`);
  if (value.length > MAX_URL_LENGTH) throw invalid(`${label} 长度超出上限`);
  if (value === '') return '';
  let normalized;
  try {
    normalized = normalizeBaseUrl(value);
  } catch {
    throw invalid(`${label} 不是有效的 HTTP(S) 服务器地址`);
  }
  if (normalized !== value) throw invalid(`${label} 与当前配置格式不匹配`);
  return value;
}

function validateText(value, label, maxLength) {
  if (typeof value !== 'string') throw invalid(`${label} 缺失或不是字符串`);
  if (value.length > maxLength) throw invalid(`${label} 长度超出上限`);
  if (value !== value.trim()) throw invalid(`${label} 与当前配置格式不匹配`);
  return value;
}

function validateIndexerIds(value, label) {
  if (!Array.isArray(value)) throw invalid(`${label} 缺失或不是数组`);
  if (value.length > MAX_INDEXERS) throw invalid(`${label} 数量超出上限`);
  const seen = new Set();
  const out = [];
  for (const item of value) {
    if (typeof item !== 'string' || item !== item.trim() || item === 'all' || item.length > 80 || !isValidIndexerId(item)) {
      throw invalid(`${label} 包含无效的索引器 ID`);
    }
    if (seen.has(item)) throw invalid(`${label} 包含重复的索引器 ID`);
    seen.add(item);
    out.push(item);
  }
  return out;
}

function validateSelectedIndexers(value, indexers, label) {
  if (!Array.isArray(value) || value.length === 0) throw invalid(`${label} 缺失、为空或不是数组`);
  if (value.length > MAX_INDEXERS) throw invalid(`${label} 数量超出上限`);
  let all = false;
  const seen = new Set();
  const out = [];
  for (const item of value) {
    if (item === 'all') {
      all = true;
      continue;
    }
    if (typeof item !== 'string' || item !== item.trim() || item.length > 80 || !isValidIndexerId(item)) {
      throw invalid(`${label} 包含无效的索引器 ID`);
    }
    if (seen.has(item)) throw invalid(`${label} 包含重复的索引器 ID`);
    seen.add(item);
    if (!indexers.includes(item)) throw invalid(`${label} 包含不在 jackettIndexers 中的索引器：${item.slice(0, 80)}`);
    out.push(item);
  }
  if (all && out.length > 0) throw invalid(`${label} 中 all 不能与其他索引器同时存在`);
  return all ? ['all'] : out;
}

function validateIndexerMeta(value, indexers, label) {
  if (!Array.isArray(value)) throw invalid(`${label} 缺失或不是数组`);
  if (value.length > MAX_INDEXERS) throw invalid(`${label} 数量超出上限`);
  const seen = new Set();
  const out = [];
  for (let index = 0; index < value.length; index += 1) {
    const raw = value[index];
    const itemLabel = `${label}[${index}]`;
    if (!isPlainObject(raw)) throw invalid(`${itemLabel} 格式不匹配`);
    assertExactKeys(raw, META_KEYS, itemLabel);
    const normalized = normalizeIndexerMetadata([raw])[0];
    if (!normalized || normalized.id === 'all') throw invalid(`${itemLabel} 包含无效的索引器 ID`);
    const sameCategories = Array.isArray(raw.categories)
      && raw.categories.length === normalized.categories.length
      && raw.categories.every((category, categoryIndex) => category === normalized.categories[categoryIndex]);
    if (raw.id !== normalized.id
      || raw.title !== normalized.title
      || raw.description !== normalized.description
      || raw.language !== normalized.language
      || raw.type !== normalized.type
      || !sameCategories) {
      throw invalid(`${itemLabel} 与当前版本索引器元数据格式不匹配`);
    }
    if (seen.has(normalized.id)) throw invalid(`${label} 包含重复的索引器：${normalized.id.slice(0, 80)}`);
    if (!indexers.includes(normalized.id)) throw invalid(`${label} 包含不在 jackettIndexers 中的索引器：${normalized.id.slice(0, 80)}`);
    seen.add(normalized.id);
    out.push(normalized);
  }
  return out;
}

/**
 * Validate a complete backup against the current schema.
 * Throws ShelfError(INVALID_BACKUP, 400) on any missing or mismatched field.
 * @returns {{config: object, secrets: object, pluginVersion: string, exportedAt: string}}
 */
export function validateBackup(input) {
  if (!isPlainObject(input)) throw invalid('备份文件必须是 JSON 对象');
  assertExactKeys(input, TOP_LEVEL_KEYS, '备份文件');
  if (input.format !== BACKUP_FORMAT) throw invalid('备份格式标识不匹配');
  if (input.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    throw invalid(`备份格式版本不匹配（需要 ${BACKUP_SCHEMA_VERSION}）`);
  }
  if (typeof input.pluginVersion !== 'string' || !SEMVER.test(input.pluginVersion)) {
    throw invalid('插件版本信息缺失或格式不匹配');
  }
  if (typeof input.exportedAt !== 'string' || !Number.isFinite(Date.parse(input.exportedAt))) {
    throw invalid('导出时间缺失或格式不匹配');
  }
  if (!isPlainObject(input.config)) throw invalid('config 缺失或格式不匹配');
  if (!isPlainObject(input.secrets)) throw invalid('secrets 缺失或格式不匹配');
  assertExactKeys(input.config, BACKUP_CONFIG_KEYS, 'config ');
  assertExactKeys(input.secrets, BACKUP_SECRET_KEYS, 'secrets ');

  const raw = input.config;
  const indexers = validateIndexerIds(raw.jackettIndexers, 'jackettIndexers');
  const selectedIndexers = validateSelectedIndexers(raw.jackettSelectedIndexers, indexers, 'jackettSelectedIndexers');
  const indexerMeta = validateIndexerMeta(raw.jackettIndexerMeta, indexers, 'jackettIndexerMeta');

  const embyServerType = raw.embyServerType;
  if (embyServerType !== 'emby' && embyServerType !== 'jellyfin') {
    throw invalid('embyServerType 必须是 emby 或 jellyfin');
  }

  const config = {
    embyUrl: validateUrl(raw.embyUrl, 'embyUrl'),
    embyServerType,
    jackettUrl: validateUrl(raw.jackettUrl, 'jackettUrl'),
    jackettIndexers: indexers,
    jackettSelectedIndexers: selectedIndexers,
    jackettIndexerMeta: indexerMeta,
    qbUrl: validateUrl(raw.qbUrl, 'qbUrl'),
    qbUsername: validateText(raw.qbUsername, 'qbUsername', 256),
    qbVersion: validateText(raw.qbVersion, 'qbVersion', 80),
    qbWebapiVersion: validateText(raw.qbWebapiVersion, 'qbWebapiVersion', 80),
    qbDefaultSavePath: validateText(raw.qbDefaultSavePath, 'qbDefaultSavePath', 1024),
    qnapUrl: validateUrl(raw.qnapUrl, 'qnapUrl'),
    qnapUsername: validateText(raw.qnapUsername, 'qnapUsername', 256),
    mdcxUrl: validateUrl(raw.mdcxUrl, 'mdcxUrl'),
  };

  const TRIMMED_SECRET_KEYS = new Set(['emby', 'jackett', 'mdcx']);
  const secrets = {};
  for (const service of BACKUP_SECRET_KEYS) {
    const value = input.secrets[service];
    if (typeof value !== 'string') throw invalid(`secrets.${service} 缺失或不是字符串`);
    if (value.length > MAX_SECRET_LENGTH) throw invalid(`secrets.${service} 长度超出上限`);
    if (TRIMMED_SECRET_KEYS.has(service) && value !== value.trim()) {
      throw invalid(`secrets.${service} 与当前配置格式不匹配`);
    }
    secrets[service] = value;
  }

  return { config, secrets, pluginVersion: input.pluginVersion, exportedAt: input.exportedAt };
}

export function isEncryptedBackup(input) {
  return isPlainObject(input) && input.format === BACKUP_ENCRYPTED_FORMAT;
}

/** Encrypt a plaintext backup object with AES-256-GCM using a scrypt-derived key. */
export function encryptBackup(backup, passphrase) {
  if (typeof passphrase !== 'string' || passphrase.length < 4 || passphrase.length > 256) {
    throw new ShelfError('加密口令长度须在 4 到 256 个字符之间', 'INVALID_PASSPHRASE', 400);
  }
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = scryptSync(passphrase, salt, 32, SCRYPT_OPTIONS);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(backup), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    format: BACKUP_ENCRYPTED_FORMAT,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    kdf: 'scrypt',
    cipher: 'aes-256-gcm',
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
  };
}

/** Decrypt an encrypted backup envelope back into a plaintext backup object. */
export function decryptBackup(envelope, passphrase) {
  if (!isPlainObject(envelope)) throw invalid('加密备份格式无效');
  assertExactKeys(envelope, ENCRYPTED_TOP_LEVEL_KEYS, '加密备份');
  if (envelope.format !== BACKUP_ENCRYPTED_FORMAT) throw invalid('加密备份格式标识不匹配');
  if (envelope.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    throw invalid(`备份格式版本不匹配（需要 ${BACKUP_SCHEMA_VERSION}）`);
  }
  if (envelope.kdf !== 'scrypt' || envelope.cipher !== 'aes-256-gcm') {
    throw invalid('不支持的备份加密算法');
  }
  if (typeof passphrase !== 'string' || passphrase.length === 0) {
    throw new ShelfError('该备份已加密，请输入解密口令后再导入', 'PASSPHRASE_REQUIRED', 400);
  }
  let salt;
  let iv;
  let tag;
  let ciphertext;
  try {
    salt = Buffer.from(String(envelope.salt), 'base64');
    iv = Buffer.from(String(envelope.iv), 'base64');
    tag = Buffer.from(String(envelope.tag), 'base64');
    ciphertext = Buffer.from(String(envelope.ciphertext), 'base64');
  } catch {
    throw invalid('加密备份数据损坏');
  }
  if (salt.length !== 16 || iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) {
    throw invalid('加密备份参数无效或已损坏');
  }
  let plaintext;
  try {
    const key = scryptSync(passphrase, salt, 32, SCRYPT_OPTIONS);
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    throw new ShelfError('解密失败：口令错误或备份文件已损坏，未导入任何配置', 'INVALID_PASSPHRASE', 400);
  }
  try {
    return JSON.parse(plaintext);
  } catch {
    throw invalid('解密后的备份内容不是有效的 JSON');
  }
}
