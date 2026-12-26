// The client's address, for rate limits (v1.8.0). No side effects when imported.
//
// Behind a reverse proxy or a tunnel every connection comes from the proxy, which names the client in a header. Two
// settings say when to believe it: CLIENT_IP_HEADER (the header's name) and TRUSTED_PROXY_CIDRS (the networks the proxy
// connects from, such as 172.18.0.0/16). The header counts only when the peer is in one of those networks and its value
// is one plain address; anyone else could write anything into it. Without both settings the peer is the client.
//
// An IPv6 client counts by its /64: one home gets a whole /64, so one computer could otherwise make a new address for
// every try. A mapped IPv4 address (::ffff:a.b.c.d) is the IPv4 address. Nothing here logs an address: the one line it
// can print holds a count.

import net from 'node:net';

const HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/;
const NETWORK = /^([^/%]+)\/([0-9]{1,3})$/;
const WARN_EVERY_MS = 60 * 60 * 1000;

/** The eight 16-bit groups of an address that net.isIPv6 accepts and that has no zone. */
function groupsOf(address) {
  let text = address;
  const dotted = /([0-9]+)\.([0-9]+)\.([0-9]+)\.([0-9]+)$/.exec(text);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(1).map(Number);
    text = `${text.slice(0, dotted.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = text.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const zeros = tail === undefined ? [] : Array(8 - left.length - right.length).fill('0');
  return [...left, ...zeros, ...right].map((group) => Number.parseInt(group, 16));
}

/** { family, address } of one plain address (mapped IPv4 as IPv4), or null. A "%" is not plain. */
function parseAddress(value) {
  if (typeof value !== 'string' || value.includes('%')) return null;
  const family = net.isIP(value);
  if (family === 4) return { family: 'ipv4', address: value };
  if (family !== 6) return null;
  const g = groupsOf(value);
  if (g.slice(0, 5).every((group) => group === 0) && g[5] === 0xffff) {
    return { family: 'ipv4', address: [g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff].join('.') };
  }
  return { family: 'ipv6', address: value };
}

/** What a parsed address counts as: itself for IPv4, its /64 for IPv6 (one spelling, whatever the input's). */
function countedAs({ family, address }) {
  if (family === 'ipv4') return address;
  return `${groupsOf(address).slice(0, 4).map((group) => group.toString(16)).join(':')}::/64`;
}

/** The networks of a TRUSTED_PROXY_CIDRS text: { ok: true, list } or { ok: false, entry } (the number of the bad one). */
function parseNetworks(text) {
  const list = new net.BlockList();
  const entries = text.split(',');
  for (let i = 0; i < entries.length; i += 1) {
    const match = NETWORK.exec(entries[i].trim());
    const family = match ? net.isIP(match[1]) : 0;
    const prefix = match ? Number(match[2]) : 0;
    // A prefix of 0 would trust every peer, though BlockList accepts it.
    if (family === 0 || prefix < 1 || prefix > (family === 4 ? 32 : 128)) return { ok: false, entry: i + 1 };
    list.addSubnet(match[1], prefix, `ipv${family}`);
  }
  return { ok: true, list };
}

/**
 * @param {object} options
 *   env: the environment object it is given (CLIENT_IP_HEADER, TRUSTED_PROXY_CIDRS; absent or '' is unset).
 *   now: () => milliseconds.
 *   log: (line) => void, for the one warning.
 * @returns {{ok: true, who: (req) => string} | {ok: false, reason: string}} The reason never repeats a value.
 */
export function createAddr({ env, now, log }) {
  const headerSetting = env.CLIENT_IP_HEADER ?? '';
  const networkSetting = env.TRUSTED_PROXY_CIDRS ?? '';
  if (headerSetting !== '' && !HEADER_NAME.test(headerSetting)) return { ok: false, reason: 'CLIENT_IP_HEADER is not a header name' };
  const header = headerSetting === '' ? null : headerSetting.toLowerCase();

  let trusted = null;
  if (networkSetting !== '') {
    const parsed = parseNetworks(networkSetting);
    if (!parsed.ok) return { ok: false, reason: `TRUSTED_PROXY_CIDRS entry ${parsed.entry} is not a network such as 172.18.0.0/16` };
    // Else everybody behind the proxy would silently share one limit.
    if (header === null) return { ok: false, reason: 'TRUSTED_PROXY_CIDRS is set but CLIENT_IP_HEADER is not' };
    trusted = parsed.list;
  }

  let ignored = 0;
  let warnedAt = null;
  const warn = () => {
    ignored += 1;
    const at = now();
    // The first one, then the next one that comes an hour or more later (or after a clock set back).
    if (warnedAt !== null && at - warnedAt >= 0 && at - warnedAt < WARN_EVERY_MS) return;
    warnedAt = at;
    log(`mp-server: forwarding header ignored ${ignored} times: check TRUSTED_PROXY_CIDRS`);
  };

  return {
    ok: true,
    /** The client address of `req`, or 'unknown'. Call it once per request: it counts the ignored headers. */
    who(req) {
      // A link-local peer can carry a zone ("%eth0"), which is not part of the address.
      const peer = parseAddress(req.socket?.remoteAddress?.split('%')[0]);
      let client = peer;
      if (header !== null && Object.hasOwn(req.headers, header)) {
        if (peer !== null && trusted !== null && trusted.check(peer.address, peer.family)) {
          client = parseAddress(req.headers[header]) ?? peer;
        } else if (peer !== null) {
          // No peer (a connection already reset) says nothing about the trusted networks.
          warn();
        }
      }
      return client === null ? 'unknown' : countedAs(client);
    },
  };
}
