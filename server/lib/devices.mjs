// The devices that may use reminders (v1.8.0): what an unlock creates. No side effects when imported.
//
// A record is { id, label, keyHash, tokenHash, topic, created, lastSync }. The token is given out once, by add(), and
// only its SHA-256 is kept. A device belongs to its key, not only to the key's label: a saved record whose label is gone
// from MP_KEYS, or now has another key, is dropped at start (revocation).
//
// Everything is synchronous, so a check and the change it allows are one step: callers add no await inside. This module
// writes no file: onChange() says when there is something new, statefile.mjs writes snapshot() to DATA_DIR, and what it
// reads back arrives here as `saved` (v1.8.1). Every record that leaves this module is a copy. Lookups are in Maps, so no
// id, label or token can reach a prototype.

import crypto from 'node:crypto';
import { SECRET_SHAPE, newSecret, sha256Hex } from './keys.mjs';

/** The most devices one key (label) may have. */
export const MAX_DEVICES = 10;
/** The shape of an ntfy topic. */
export const TOPIC = /^[A-Za-z0-9_-]{16,64}$/;
/** The shape of a device id: 8 random bytes as hex. */
export const DEVICE_ID = /^[0-9a-f]{16}$/;

/**
 * @param {object} options
 *   keys: parseKeys' Map (label to { label, hash, budget }).
 *   now: () => milliseconds.
 *   saved: records from an earlier snapshot(), already validated by the caller.
 *   onChange: runs once after each add, setTopic, touch and remove that changed something.
 */
export function createDevices({ keys, now, saved = [], onChange = () => {} }) {
  const byId = new Map();
  const byTokenHash = new Map();

  const insert = ({ id, label, keyHash, tokenHash, topic, created, lastSync }) => {
    const record = { id, label, keyHash, tokenHash, topic, created, lastSync };
    byId.set(id, record);
    byTokenHash.set(tokenHash, record);
  };

  for (const record of saved) {
    if (keys.get(record.label)?.hash === record.keyHash) insert(record);
  }

  const ofLabel = (label) => [...byId.values()].filter((record) => record.label === label);

  return {
    /** A new device for the key `entry`: { id, token }, or null when the label already has MAX_DEVICES. */
    add(entry, topic) {
      if (ofLabel(entry.label).length >= MAX_DEVICES) return null;
      let id;
      do id = crypto.randomBytes(8).toString('hex');
      while (byId.has(id));
      const token = newSecret();
      insert({ id, label: entry.label, keyHash: entry.hash, tokenHash: sha256Hex(token), topic, created: now(), lastSync: null });
      onChange();
      return { id, token };
    },

    /**
     * The record of the device that holds `token`, or null. The lookup is by the token's hash: what its timing could
     * tell is about a hash a caller can't steer, never about a token.
     */
    byToken(token) {
      if (typeof token !== 'string' || !SECRET_SHAPE.test(token)) return null;
      const record = byTokenHash.get(sha256Hex(token));
      return record ? { ...record } : null;
    },

    /** A copy of one device's record, or null for an unknown id. */
    get(id) {
      const record = byId.get(id);
      return record ? { ...record } : null;
    },

    /** The device sent its schedule now: set lastSync. False for an unknown id. */
    touch(id) {
      const record = byId.get(id);
      if (!record) return false;
      record.lastSync = now();
      onChange();
      return true;
    },

    /** The devices of one label, oldest first: { id, created, lastSync } only. */
    list(label) {
      return ofLabel(label)
        .sort((a, b) => a.created - b.created)
        .map(({ id, created, lastSync }) => ({ id, created, lastSync }));
    },

    /** Change one device's topic. False for an unknown id. */
    setTopic(id, topic) {
      const record = byId.get(id);
      if (!record) return false;
      if (record.topic !== topic) {
        record.topic = topic;
        onChange();
      }
      return true;
    },

    /** Forget a device of `label`. False for an unknown id, and another label's id is unknown too. */
    remove(label, id) {
      const record = byId.get(id);
      if (!record || record.label !== label) return false;
      byId.delete(id);
      byTokenHash.delete(record.tokenHash);
      onChange();
      return true;
    },

    /** Copies of all records, for a state file. */
    snapshot() {
      return [...byId.values()].map((record) => ({ ...record }));
    },
  };
}
